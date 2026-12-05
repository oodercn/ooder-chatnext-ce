/**
 * chatnext/ui/ScenePicker.js — 场景/技能选择器（h 对齐 /OOD）
 *
 * 对齐旧 `NlpChatInline._workModeScenes`（L100-L119）+ `_switchScene`/`_notifySceneGroupSwitch`：
 *   1. **workMode 驱动场景目录**（architect / business / chat 各一套）；
 *   2. 选中场景 → 更新前端场景上下文 + **通知后端 SceneGroup 切换**
 *      （`POST /api/v1/scene-groups/switch-scene` body `{fromSceneGroupId,toSceneType,projectName,sessionId}`
 *       → 返回 `toSceneGroupId`；失败仅告警，非致命，与旧实现一致）；
 *   3. 场景带 `prompt` 时可直接发起对应任务（对齐旧欢迎卡/场景入口）。
 *
 * 说明：**发送时的 `sceneId` 仍固定 `intent-dispatch`**（旧架构亦如此，见 NlpChatInlineNetwork#L1566-L1568：
 *   统一走意图分发场景，Step 0 负责基础设施检测与自动修复）。本选择器只负责"场景上下文 + SceneGroup 通知"。
 *
 * 约束：禁止原生弹窗；纯 DOM，无第三方依赖。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';

    var SWITCH_URL = '/api/v1/scene-groups/switch-scene';

    /**
     * 场景目录（★ 2026-09-15 统一意图分发：不再按 workMode 分 architect/business/chat 三套目录）。
     *
     * <p>合并背景：模式维度使同一入口页只能看到本模式场景（财务页看不到设计场景、设计器页看不到财务场景），
     * 与"独立页面 + 统一工具装载 + 统一意图分发"冲突。现为**单一目录**：
     * 场景是否命中交由后端意图分发 / matchScore 决定，前端只做"显式锁定"。</p>
     *
     * ★ 2026-10-09（剥离业务污染 R-3）：**业务场景已从底座移出，改由 profile 声明**。
     * <p>缺陷（用户可见）：底座目录里内联了 6 个财务场景 + 专利慧眼 + 费用业务单据审批，而只有
     * `finance-agent` 声明了 `sceneIds` 白名单 ⇒ **其余入口（codeAgent / 知识库 / 研发 / 工作台）
     * 的场景下拉里都能选到"业务数据日报 / 业务单据直付 / 业财对账 / 往来管家 / 税务雷达 / 凭证引擎 /
     * 专利慧眼 / 费用业务单据审批"** —— 与这些入口毫无关系的业务项被展示出来。</p>
     * <p>现口径：本数组只保留**通用 / 设计类**场景（平台自身能力）；业务场景由各入口
     * profile 的 `scenes: [...]` 注入（合并见 `scenes()`；现有声明：`profiles/finance-agent.js`、
     * `profiles/patent-agent.js`）。</p>
     */
    var SCENES = [
        { id: 'rad', desc: 'UI组件设计', icon: 'ri-layout-4-line',
          prompt: '页面构建：我要根据需求构建一个页面组件。' },
        { id: 'deep-design', desc: '深度设计', icon: 'ri-pages-line',
          prompt: '深度设计：我要设计一个复杂的页面布局。' },
        { id: 'svg-deep-design', desc: '图形建模', icon: 'ri-shape-2-line',
          prompt: '图形建模：我要用 SVG 画一张结构图/流程图。' },
        { id: 'bpm', desc: 'BPM流程编排', icon: 'ri-flow-chart',
          prompt: '流程建模：我要设计一个业务流程（含审批节点与办理人）。' },
        { id: 'skillflow', desc: '流程编排', icon: 'ri-node-tree',
          prompt: '流程编排：我要编排一个新的业务流程。' },
        { id: 'page-debug', desc: '页面调试', icon: 'ri-bug-line',
          prompt: '页面调试：帮我检测该页面的四分离完整性与渲染问题。' },
        { id: 'chat', desc: '知识问答', icon: 'ri-chat-3-line',
          prompt: '知识问答：我想咨询一个问题。' },
        { id: 'knowledge-init-pipeline', desc: '知识中枢', icon: 'ri-book-add-line',
          prompt: '知识中枢：我要上传知识文档并建立知识库索引。' }
    ];

    function ScenePicker(options) {
        options = options || {};
        this.options = options;
        this._current = '';
        this._sceneGroupId = '';
        this._userLocked = false; // ★ P1（2026-09-13）：用户显式选中的场景才锁定发送链
        this._el = null;          // 浮层
        this._btn = null;
        this._labelEl = null;
    }

    ScenePicker.prototype.scenes = function () {
        // ★ 2026-09-23：`options.sceneIds` 白名单驱动场景目录显隐（按 Agent Profile 裁剪，见 finance-agent.js）。
        //   未注入（普通入口页）→ 返回全量目录（历史行为不变）；注入 → 只显示名单内场景。
        //
        // ★ 2026-10-09（剥离业务污染 R-3）：**业务场景由 profile 注入**（`options.scenes`），
        //   与底座通用目录按 id 去重合并（同 id 以 profile 声明为准，便于业务侧改文案/图标）。
        var extra = (this.options && this.options.scenes) || [];
        var all = SCENES.slice();
        extra.forEach(function (s) {
            if (!s || !s.id) return;
            for (var i = 0; i < all.length; i++) {
                if (all[i].id === s.id) { all[i] = s; return; }   // profile 覆盖同 id 条目
            }
            all.push(s);
        });
        var ids = this.options && this.options.sceneIds;
        if (!ids || !ids.length) return all;
        var allow = {};
        ids.forEach(function (id) { allow[id] = true; });
        return all.filter(function (s) { return !!allow[s.id]; });
    };
    ScenePicker.prototype.current = function () { return this._current; };
    ScenePicker.prototype.sceneGroupId = function () { return this._sceneGroupId; };

    /**
     * ★ P1（2026-09-13）：场景预选锁定 —— 仅当场景由**用户显式选择**时才返回其 id，
     * 程序化默认（setCurrent）返回空串，发送链据此决定走 intent-dispatch 还是锁定直达。
     */
    ScenePicker.prototype.lockedId = function () { return this._userLocked ? this._current : ''; };

    /**
     * ★ 2026-09-15 统一意图分发：工作模式维度废弃 —— 场景目录已合并为单一目录，
     * 本方法保留为兼容空实现（旧调用点不再影响目录；传参被忽略）。
     */
    ScenePicker.prototype.setWorkMode = function (mode) {
        if (mode) console.log('[ChatNext.ScenePicker] setWorkMode 已废弃（场景目录统一），忽略: ' + mode);
        return this;
    };

    ScenePicker.prototype.mount = function (btnEl, labelEl) {
        var self = this;
        this._btn = btnEl;
        this._labelEl = labelEl;
        if (btnEl) {
            btnEl.addEventListener('click', function (e) { e.stopPropagation(); self.toggle(); });
        }
        this._display();
        return this;
    };

    ScenePicker.prototype._scene = function (id) {
        var list = this.scenes();
        for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
        return null;
    };

    ScenePicker.prototype._display = function () {
        if (!this._labelEl) return this;
        var s = this._scene(this._current);
        var txt = s ? s.desc : '场景';
        if (this._labelEl.textContent !== txt) this._labelEl.textContent = txt;
        return this;
    };

    ScenePicker.prototype.toggle = function () { return this._el ? this.hide() : this.show(); };

    ScenePicker.prototype.show = function () {
        var self = this;
        this.hide();
        var list = this.scenes();
        var html = '<div class="cn-scene-head"><i class="ri-stack-line"></i> 选择场景</div>' +
                   '<div class="cn-scene-list">';
        for (var i = 0; i < list.length; i++) {
            var s = list[i];
            html += '<div class="cn-scene-item' + (s.id === this._current ? ' active' : '') + '" data-id="' + this._attr(s.id) + '">' +
                '<i class="' + this._attr(s.icon || 'ri-apps-2-line') + ' cn-scene-ic"></i>' +
                '<span class="cn-scene-desc">' + this._esc(s.desc || s.id) + '</span>' +
                (s.prompt ? '<span class="cn-scene-run" title="直接发起">发起</span>' : '') +
                (s.id === this._current ? '<i class="ri-check-line cn-scene-check"></i>' : '') +
                '</div>';
        }
        html += '</div>';
        var el = document.createElement('div');
        el.className = 'cn-scene-pop';
        el.innerHTML = html;
        document.body.appendChild(el);
        this._el = el;
        this._position(el, this._btn);
        el.addEventListener('click', function (e) {
            var item = e.target.closest && e.target.closest('.cn-scene-item');
            if (!item) return;
            e.stopPropagation();
            var id = item.getAttribute('data-id');
            var runNow = !!(e.target.closest && e.target.closest('.cn-scene-run'));
            self.hide();
            self.select(id, runNow);
        });
        setTimeout(function () {
            var close = function (e) {
                if (el.contains(e.target) || (self._btn && self._btn.contains(e.target))) return;
                el.remove(); self._el = null;
                document.removeEventListener('click', close);
            };
            document.addEventListener('click', close);
        }, 50);
        return this;
    };

    ScenePicker.prototype.hide = function () {
        if (this._el) { this._el.remove(); this._el = null; }
        return this;
    };

    /** 浮层定位：默认按钮上方（输入区在底部） */
    ScenePicker.prototype._position = function (pop, btn) {
        if (!btn) return;
        var r = btn.getBoundingClientRect();
        var h = pop.offsetHeight || 260;
        var top = r.top - h - 8;
        if (top < 8) top = r.bottom + 8;
        var left = Math.max(8, Math.min(r.left, (global.innerWidth || 1200) - (pop.offsetWidth || 260) - 8));
        pop.style.top = top + 'px';
        pop.style.left = left + 'px';
    };

    /** 设定当前场景（notify=false 时不通知后端；用于启动初始化，避免无谓请求）
     *  ★ P1（2026-09-13）：程序化设定**不**视为用户显式选择 → 清除锁定态 */
    ScenePicker.prototype.setCurrent = function (id, notify) {
        if (!this._scene(id)) return this;
        this._current = id;
        this._userLocked = false;
        this._display();
        if (notify) this._notifySceneGroup(id);
        return this;
    };

    /**
     * 选中场景（用户操作）
     * @param id      场景 id
     * @param runNow  是否立即发起该场景任务（仅当场景带 prompt）
     */
    ScenePicker.prototype.select = function (id, runNow) {
        var s = this._scene(id);
        if (!s) { console.warn('[ChatNext.ScenePicker] 未知场景: ' + id); return this; }
        this._current = id;
        this._userLocked = true;   // ★ P1（2026-09-13）：用户显式选择 → 锁定发送链 sceneId
        this._display();
        this._notifySceneGroup(id);
        if (this.options.onSelect) this.options.onSelect(id, s);
        if (runNow && s.prompt && this.options.onRun) this.options.onRun(s.prompt, s.desc || id);
        return this;
    };

    /** 通知后端 SceneGroup 切换（失败仅告警，非致命 —— 与旧 _notifySceneGroupSwitch 一致） */
    ScenePicker.prototype._notifySceneGroup = function (toSceneType) {
        var self = this;
        var proj = this.options.projectName ? (this.options.projectName() || '') : '';
        var body = {
            fromSceneGroupId: this._sceneGroupId || proj,
            toSceneType: toSceneType || 'rad',
            projectName: proj,
            sessionId: this.options.sessionId ? (this.options.sessionId() || '') : ''
        };
        try {
            var xhr = new XMLHttpRequest();
            xhr.open('POST', SWITCH_URL, true);
            xhr.setRequestHeader('Content-Type', 'application/json');
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                if (xhr.status !== 200) { console.warn('[ChatNext.ScenePicker] SceneGroup 切换 HTTP ' + xhr.status + '（非致命）'); return; }
                try {
                    var r = JSON.parse(xhr.responseText);
                    if (r && r.success) self._sceneGroupId = r.toSceneGroupId || self._sceneGroupId;
                    else console.warn('[ChatNext.ScenePicker] SceneGroup 切换失败: ' + (r && r.error) + '（非致命）');
                } catch (e) { console.warn('[ChatNext.ScenePicker] 切换响应解析失败: ' + e.message); }
            };
            xhr.send(JSON.stringify(body));
        } catch (e) {
            console.warn('[ChatNext.ScenePicker] SceneGroup 切换请求异常（非致命）: ' + e.message);
        }
        return this;
    };

    ScenePicker.prototype._esc = function (s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
    ScenePicker.prototype._attr = function (s) { return String(s == null ? '' : s).replace(/"/g, '&quot;'); };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.ScenePicker = ScenePicker;
    global.ChatNext.SCENE_CATALOG = SCENES;
})(window);
