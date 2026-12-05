/**
 * chatnext/ui/TimelineTree.js — 事件树 + 时间轴视图（设计 §B1，★ G5 深度增强）
 *
 * 防闪屏实现（与 store 的 ADD/UPDATE/TRANSITION/LOG 四态一一对应）：
 *   - 每个 nodeId 对应一个稳定 DOM 元素（`_nodes` Map），复用不重建；
 *   - ADD：只 appendChild 到**尾部**（父容器内单调追加）；
 *   - UPDATE/TRANSITION：只改文本/class/属性，不改结构；
 *   - LOG（G5-4）：只向该节点的日志容器**尾部 append 一行**；
 *   - 不提供 insert/remove/re-parent 路径（折叠只切 `display`，子节点仍在 DOM）。
 *
 * ★ G5 深度（2026-09-11）：
 *   1. **子流程嵌套**：`process` 节点带 `data.subflow` 时渲染「子流程」徽标，并按真实父子层级缩进；
 *   2. **折叠/展开**：点击行切换 `.is-collapsed`（只改 display，不重建、不重排）；
 *   3. **子节点计数**：行尾显示 `▾ N`；
 *   4. **活动日志**：节点内 `.cn-tl-logs` 逐条追加（时间 + 文本，上限 50）。
 *
 * ★ T10-6 B4(2026-09-15) 人工节点**待办页脚**（迁移旧链缺口 B）：
 *   旧链 `NlpChatInlineFlow.js#_renderHumanFooter` L2703 → `_renderHumanBanner` L2658 的实际口径是
 *   **HUMAN 待办横幅**（不是"责任人字段"）：类型标签（等待确认/等待审批/等待表单/等待委托/例外介入/
 *   已自动通过）+「必须处理」标记 + `[活动名] 提示语` + 相对时间；提示语取值 =
 *   `pausedSubtitle || message || 模式兜底文案`（L8154-8170），自动通过 = `autoPassedSubtitle || 模式兜底文案`
 *   （L8042-8052），数据来自 human_confirm / human_auto_passed 事件载荷。
 *   本视图按同一口径从 **节点 data** 渲染 `.cn-tl-human` 补充块；`data` 缺失或无人工语义 → **不渲染空壳**。
 *   载荷若带办理人/候选人（`approvers` / `delegateTargets`，后端 HumanBehaviorAssembler 的 APPROVAL/DELEGATE
 *   模式专属字段）→ 追加一行"审批人/委托目标"（旧链审批/委托面板同源字段，L7770/L7894）。
 */
(function (global) {
    'use strict';

    /* ---------------- ★ T10-6 B4：人工页脚（纯函数，可单测；无 DOM 依赖） ---------------- */

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    /**
     * 页脚类型 → 图标/中文标签/是否强制处理。
     * 与旧链 `_renderHumanBanner#typeMeta`（NlpChatInlineFlow.js L2664-2672）逐项同口径。
     */
    var HUMAN_FOOT_META = {
        waiting_confirm:        { icon: 'ri-shield-check-line',   label: '等待确认',   mandatory: true },
        waiting_approval:       { icon: 'ri-stamp-line',          label: '等待审批',   mandatory: true },
        waiting_form:           { icon: 'ri-file-list-3-line',    label: '等待表单',   mandatory: true },
        waiting_delegate:       { icon: 'ri-user-shared-line',    label: '等待委托',   mandatory: true },
        exception_intervention: { icon: 'ri-alarm-warning-line',  label: '例外介入',   mandatory: true },
        /**
         * ★ 2026-11-08（SSE 审计 H-4）：`human_auto_passed` + `AUTO_CANCELLED`
         *   = 人工门**未获用户确认**即被关闭。旧实现按"已自动通过"渲染，
         *   并采用 subtitles.completed（"用户已确认意图"）⇒ 用户从未点击却显示已确认。
         *   现单列一类，措辞如实为"未确认"。
         */
        auto_cancelled:         { icon: 'ri-close-circle-line',    label: '未确认',     mandatory: false },
        auto_passed:            { icon: 'ri-check-double-line',   label: '已自动通过', mandatory: false }
    };

    /** 等待态兜底文案（旧链 L8157-8170：pausedSubtitle/message 皆缺时按模式兜底） */
    var WAIT_FALLBACK = {
        waiting_confirm: '等待人工确认',
        waiting_approval: '等待人工审批',
        waiting_form: '等待表单填写',
        waiting_delegate: '等待委托选择'
    };

    /** 自动通过兜底文案（旧链 L8044-8052） */
    var AUTO_FALLBACK = {
        APPROVAL: '已自动审批通过',
        CHOICE: '已自动选择默认项',
        FILE_UPLOAD: '已自动跳过文件上传'
    };

    /** 人工模式/节点状态 → 页脚类型（旧链 banner.type 的推导口径） */
    function footTypeOf(node, d) {
        /**
         * ★ 2026-11-08（SSE 审计 H-4）：AUTO_CANCELLED / AUTO_REJECT 优先判为"未确认"。
         *   后端语义 = 人工门未等到用户操作即被关闭，绝非"用户已确认"。
         */
        var mode = String(d.humanMode || '').toUpperCase();
        if (mode === 'AUTO_CANCELLED' || mode === 'AUTO_REJECT' || mode === 'CANCELLED'
                || d.autoCancelled === true || (node && node.autoCancelled === true)) return 'auto_cancelled';
        if ((node && node.status === 'auto_passed') || d.autoPassed === true) return 'auto_passed';
        if (mode === 'EXCEPTION_INTERVENTION') return 'exception_intervention';
        if (mode === 'APPROVAL') return 'waiting_approval';
        if (mode === 'FORM') return 'waiting_form';
        if (mode === 'DELEGATE') return 'waiting_delegate';
        return 'waiting_confirm';       // CONFIRM / FILE_UPLOAD / 未知 → 旧链同样落到 waiting_confirm
    }

    /**
     * 办理人/候选人摘要（旧链审批面板「审批人 (N)」L7770 / 委托面板「委托目标」L7894 的同源字段）。
     * 无数据 → ''（**不臆造候选人**）。
     */
    function assigneeText(v, keys) {
        if (!v) return '';
        var arr = v;
        if (typeof v === 'string') {
            try { arr = JSON.parse(v); } catch (e) { return v; }
        }
        if (!Array.isArray(arr) || !arr.length) return '';
        var names = [];
        for (var i = 0; i < arr.length && i < 6; i++) {
            var it = arr[i];
            var n = '';
            if (it && typeof it === 'object') {
                for (var k = 0; k < keys.length; k++) {
                    if (it[keys[k]]) { n = String(it[keys[k]]); break; }
                }
            } else if (it != null) {
                n = String(it);
            }
            if (n) names.push(n);
        }
        if (!names.length) return '';
        return names.join('、') + (arr.length > names.length ? ' 等 ' + arr.length + ' 个' : '');
    }

    /** 相对时间（旧链横幅 `_formatDuration(...)+'前'` 的等价实现） */
    function agoText(at) {
        if (!at) return '';
        var ms = Date.now() - at;
        if (!isFinite(ms) || ms < 0) return '';
        if (ms < 60000) return '刚刚';
        if (ms < 3600000) return Math.floor(ms / 60000) + '分钟前';
        if (ms < 86400000) return Math.floor(ms / 3600000) + '小时前';
        return Math.floor(ms / 86400000) + '天前';
    }

    /**
     * 页脚模型（数据驱动；**无人工语义 → null**，视图层据此不渲染空壳）。
     * @returns {Object|null} {type, icon, label, mandatory, message, extras:[{label,value}], at}
     */
    function humanFooterModel(node) {
        if (!node || node.kind !== 'human') return null;
        var d = node.data;
        if (!d || typeof d !== 'object') return null;
        if (!d.humanMode && !d.type && !d.message && !d.pausedSubtitle && !d.autoPassedSubtitle
                && !d.autoMode && !d.autoCancelled) return null;
        var ft = footTypeOf(node, d);
        var meta = HUMAN_FOOT_META[ft] || HUMAN_FOOT_META.waiting_confirm;
        var msg;
        if (ft === 'auto_cancelled') {
            // ★ H-4：不使用 autoPassedSubtitle（它可能被映射成"已自动确认通过"）。
            //   只采用后端如实下发的 message；缺省时说明"未获得用户确认"。
            msg = d.autoMessage || d.message || '未获得用户确认，卡片已自动关闭';
        } else if (ft === 'auto_passed') {
            msg = d.autoPassedSubtitle || AUTO_FALLBACK[String(d.humanMode || '').toUpperCase()] || '已自动确认通过';
        } else {
            msg = d.pausedSubtitle || d.message || WAIT_FALLBACK[ft] || '等待人工确认';
        }
        var name = node.title || '';
        var extras = [];
        var approvers = assigneeText(d.approvers, ['name', 'userId', 'id', 'role']);
        if (approvers) extras.push({ label: '审批人', value: approvers });
        var targets = assigneeText(d.delegateTargets, ['name', 'id', 'userId', 'type', 'description']);
        if (targets) extras.push({ label: '委托目标', value: targets });
        return {
            type: ft, icon: meta.icon, label: meta.label, mandatory: meta.mandatory,
            // 旧链 _renderHumanBanner L2678-2680：有活动名时以 `[活动名] 提示语` 呈现
            message: name ? ('[' + name + '] ' + msg) : msg,
            extras: extras, at: node.t0 || 0
        };
    }

    /** 页脚 HTML（模型为空 → ''；调用方据此不渲染空壳） */
    function humanFooterHtml(node) {
        var m = humanFooterModel(node);
        if (!m) return '';
        var h = '<div class="cn-tl-human-foot" data-foot-type="' + esc(m.type) + '">' +
            '<i class="' + m.icon + ' cn-tl-human-icon"></i>' +
            (m.mandatory ? '<span class="cn-tl-human-tag">必须处理</span>' : '') +
            '<span class="cn-tl-human-label">' + esc(m.label) + '</span>' +
            '<span class="cn-tl-human-msg">' + esc(m.message) + '</span>';
        for (var i = 0; i < m.extras.length; i++) {
            h += '<span class="cn-tl-human-assignee">' + esc(m.extras[i].label) + '：' + esc(m.extras[i].value) + '</span>';
        }
        var ago = agoText(m.at);
        if (ago) h += '<span class="cn-tl-human-ago">' + esc(ago) + '</span>';
        return h + '</div>';
    }

    function TimelineTree(container, store, options) {
        this.el = container;
        this.store = store;
        // ★ R2-13：{ onFlowOp(op) } 运行控制入口（暂停/恢复/终止）
        // ★ T10-6 B7b(2026-09-16)（R3）：{ actions() → [{id,label,icon,title}], onAction(id) } 时间轴**扩展动作**
        //   —— 核内只渲染按钮并回调 id；按钮文案/图标/行为由注册方（插件）自述；**无扩展动作则不渲染**
        this.options = options || {};
        this._nodes = {};     // id -> el
        this._visible = false;
        if (store) {
            var self = this;
            store.on('change', function (batch) { self.apply(batch); });
        }
        this._init();
    }

    /** ★ T10-6 B7b：当前扩展动作（注册方通过 `options.actions()` 提供；缺省/异常 → 空数组，不渲染） */
    TimelineTree.prototype._actions = function () {
        if (typeof this.options.actions !== 'function') return [];
        var list;
        try { list = this.options.actions(); }
        catch (e) { console.warn('[ChatNext.TimelineTree] actions() 读取失败（按无扩展动作处理）: ' + ((e && e.message) || e)); return []; }
        if (!list || typeof list.length !== 'number') return [];
        var out = [];
        for (var i = 0; i < list.length; i++) {
            var a = list[i];
            if (a && a.id) out.push(a);
        }
        return out;
    };

    /**
     * 时间轴头部按钮：**先扩展动作、后内置动作**（检查点 / 暂停 / 恢复 / 终止）。
     * 内置动作属通用能力（会话检查点、运行控制），不随插件启停变化。
     */
    TimelineTree.prototype._renderOps = function () {
        if (!this.el) return this;
        var ops = this.el.querySelector('.cn-tl-ops');
        if (!ops) return this;
        var acts = this._actions();
        var html = '';
        for (var i = 0; i < acts.length; i++) {
            var a = acts[i];
            html += '<button class="rad-human-op-btn" data-tl-action="' + esc(a.id) + '"' +
                ' title="' + esc(a.title || a.label || a.id) + '">' +
                (a.icon ? '<i class="' + esc(a.icon) + '"></i> ' : '') + esc(a.label || a.id) + '</button>';
        }
        html +=
              '<button class="rad-human-op-btn" data-tl-action="checkpoint" title="检查点（会话上下文快照）"><i class="ri-history-line"></i> 检查点</button>' +
              '<button class="rad-human-op-btn" data-flow-op="PAUSE" title="暂停流程"><i class="ri-pause-line"></i> 暂停</button>' +
              '<button class="rad-human-op-btn rad-human-op-resume" data-flow-op="RESUME" title="恢复流程"><i class="ri-play-line"></i> 恢复</button>' +
              '<button class="rad-human-op-btn rad-human-op-terminate" data-flow-op="TERMINATE" title="终止流程"><i class="ri-stop-line"></i> 终止</button>';
        ops.innerHTML = html;          // 只重建 ops 容器（head/body 与各节点 DOM 不动，不闪屏）
        return this;
    };

    /** ★ T10-6 B7b：注册方更新扩展动作后调用（重渲染头部按钮；事件委托在 _init 已挂，无需重绑） */
    TimelineTree.prototype.setActions = function () {
        return this._renderOps();
    };

    TimelineTree.prototype._init = function () {
        if (!this.el) return;
        // ★ R2-13：头部增加流程控制入口（暂停/恢复/终止）——复用 NlpChatInline.css 的 .rad-human-op-btn*
        // ★ T10-6 B7b：扩展动作按钮不在此写死（见 _renderOps；无扩展动作则只剩内置动作）
        this.el.innerHTML = '<div class="cn-tl-head"><i class="ri-node-tree"></i> 事件时间轴 / 关系树' +
            '<span class="cn-tl-stat"></span>' +
            '<span class="cn-tl-ops"></span>' +
            '</div><div class="cn-tl-body"></div>';
        this._renderOps();
        this._bindOps();
    };

    /** ★ R2-13 运行控制 / ★ R2-7 检查点入口 / ★ T10-6 B7b 扩展动作（事件委托，_init 重建后重新绑定） */
    TimelineTree.prototype._bindOps = function () {
        var self = this;
        var ops = this.el.querySelector('.cn-tl-ops');
        if (!ops) return;
        ops.addEventListener('click', function (e) {
            // ★ R2-7/T10-6 B7b：`data-tl-action` 区分内置检查点与扩展动作
            var ta = e.target.closest && e.target.closest('[data-tl-action]');
            if (ta) {
                e.stopPropagation();
                var act = ta.getAttribute('data-tl-action');
                if (act === 'checkpoint') {
                    if (self.options.onCheckpoint) self.options.onCheckpoint();
                    else console.warn('[ChatNext.TimelineTree] 未接入 onCheckpoint');
                } else if (self.options.onAction) {
                    // ★ T10-6 B7b（R3）：扩展动作 → 原样回调 id（页面前缀/实例语义由注册方决定）
                    self.options.onAction(act, ta);
                } else {
                    console.warn('[ChatNext.TimelineTree] 未接入 onAction: ' + act);
                }
                return;
            }
            var b = e.target.closest && e.target.closest('[data-flow-op]');
            if (!b) return;
            e.stopPropagation();
            var op = b.getAttribute('data-flow-op');
            if (self.options.onFlowOp) self.options.onFlowOp(op);
            else console.warn('[ChatNext.TimelineTree] 未接入 onFlowOp: ' + op);
        });
    };

    TimelineTree.prototype.toggle = function (force) {
        this._visible = (force === undefined) ? !this._visible : !!force;
        if (this.el) this.el.style.display = this._visible ? 'block' : 'none';
        if (this._visible) this._stat();
        return this._visible;
    };

    TimelineTree.prototype._hms = function (ts) {
        if (!ts) return '';
        var d = new Date(ts);
        var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
        return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
    };

    TimelineTree.prototype._depth = function (node) {
        var d = 0, p = node.parentId, guard = 0;
        while (p && guard++ < 20) {
            var pn = this.store.get(p);
            if (!pn) break;
            d++; p = pn.parentId;
        }
        return d;
    };

    TimelineTree.prototype._el = function (node) {
        var el = this._nodes[node.id];
        if (el) return el;
        el = document.createElement('div');
        el.className = 'cn-tl-node';
        el.setAttribute('data-kind', node.kind);
        el.innerHTML =
            '<div class="cn-tl-row">' +
              '<span class="cn-tl-caret">▾</span>' +
              '<span class="cn-tl-dot"></span>' +
              '<span class="cn-tl-time"></span>' +
              '<span class="cn-tl-title"></span>' +
              '<span class="cn-tl-quad"></span>' +
              '<span class="cn-tl-badge"></span>' +
              '<span class="cn-tl-cnt"></span>' +
            '</div>' +
            '<div class="cn-tl-children"></div>' +
            '<div class="cn-tl-logs"></div>' +
            // ★ T10-6 B4：人工节点才挂页脚容器（无人工语义的节点不产生空壳节点）
            (node.kind === 'human' ? '<div class="cn-tl-human" style="display:none"></div>' : '');
        // 折叠/展开：只切 display（子节点与日志仍留在 DOM，展开不重建）
        var row = el.querySelector('.cn-tl-row');
        row.addEventListener('click', function () {
            var collapsed = !el.classList.contains('is-collapsed');
            el.classList.toggle('is-collapsed', collapsed);
            var ch = el.querySelector('.cn-tl-children');
            var lg = el.querySelector('.cn-tl-logs');
            if (ch) ch.style.display = collapsed ? 'none' : '';
            if (lg) lg.style.display = collapsed ? 'none' : '';
        });
        this._nodes[node.id] = el;
        // 挂到父节点容器（父未建 → body 兜底；遵循"不 re-parent"原则）
        var parentEl = (node.parentId && this._nodes[node.parentId])
            ? this._nodes[node.parentId].querySelector('.cn-tl-children')
            : this.el.querySelector('.cn-tl-body');
        parentEl.appendChild(el);
        return el;
    };

    TimelineTree.prototype._paint = function (el, node) {
        el.style.paddingLeft = (8 + this._depth(node) * 14) + 'px';
        el.setAttribute('data-status', node.status);
        if (node.data && node.data.subflow) el.classList.add('is-subflow');

        var t = el.querySelector('.cn-tl-time');
        var hhmmss = this._hms(node.t0);
        if (t && t.textContent !== hhmmss) t.textContent = hhmmss;

        var title = el.querySelector('.cn-tl-title');
        var label = node.title || node.kind;
        if (node.count > 1) label += ' ×' + node.count;
        if (title && title.textContent !== label) title.textContent = label;

        // ★ Q12（批次 D）：四象限标识（协作类节点才显示；无标注不占位）
        var quadEl = el.querySelector('.cn-tl-quad');
        if (quadEl) {
            var q = node.quadrant || '';
            if (quadEl.textContent !== q) quadEl.textContent = q;
            quadEl.style.display = q ? '' : 'none';
            if (el.getAttribute('data-quadrant') !== (q || '')) el.setAttribute('data-quadrant', q || '');
        }

        var badge = el.querySelector('.cn-tl-badge');
        var btext = ((node.data && node.data.subflow) ? '子流程 · ' : '') + (node.status || '');
        if (badge && badge.textContent !== btext) badge.textContent = btext;

        var kids = (this.store && this.store.childrenOf) ? this.store.childrenOf(node.id).length : 0;
        var cnt = el.querySelector('.cn-tl-cnt');
        var ctext = kids ? String(kids) : '';
        if (cnt && cnt.textContent !== ctext) cnt.textContent = ctext;
        var caret = el.querySelector('.cn-tl-caret');
        if (caret) caret.style.visibility = kids ? 'visible' : 'hidden';

        // ★ T10-6 B4：人工节点页脚（数据存在才渲染；内容未变不重写 —— 与"键控复用"一致）
        if (node.kind === 'human') this._paintHuman(el, node);
    };

    /**
     * ★ T10-6 B4：渲染/隐藏人工页脚。
     * 折叠（`.is-collapsed`）**不影响**页脚可见性 —— 待办提示不应因折叠而消失。
     */
    TimelineTree.prototype._paintHuman = function (el, node) {
        var box = el.querySelector('.cn-tl-human');
        if (!box) return;
        var html = humanFooterHtml(node);
        if (box._html === html) return;
        box._html = html;
        box.innerHTML = html;
        box.style.display = html ? '' : 'none';
    };

    TimelineTree.prototype._appendLog = function (el, entry) {
        if (!el || !entry) return;
        var box = el.querySelector('.cn-tl-logs');
        if (!box) return;
        var row = document.createElement('div');
        row.className = 'cn-tl-log';
        row.setAttribute('data-type', entry.type || '');
        row.textContent = (this._hms(entry.time) + ' ' + (entry.text || entry.type || '')).trim();
        box.appendChild(row);
        while (box.children.length > 50) box.removeChild(box.firstChild);
    };

    /**
     * ★ R3-5：事件树**合帧**渲染
     * 原实现：每次事件（含每 token）同步 `_el`+`_paint`+`_stat()`，其中 `_stat()` 遍历全部节点 O(N)
     * → 高速 token 流下主线程开销大且随会话节点数线性放大。
     * 现改为：op 先入 pending，rAF 一次性 drain；同一 node 的非 LOG op 只渲染**最后一次**（中间态跳过）；
     * LOG 逐条保留（日志不丢）；`_stat()` 节流。
     */
    TimelineTree.prototype.apply = function (batch) {
        if (!batch || !batch.ops) return this;
        if (!this._pending) this._pending = [];
        for (var i = 0; i < batch.ops.length; i++) this._pending.push(batch.ops[i]);
        if (this._scheduled) return this;
        this._scheduled = true;
        var self = this;
        var run = function () { self._scheduled = false; self._drain(); };
        if (typeof global.requestAnimationFrame === 'function') global.requestAnimationFrame(run);
        else setTimeout(run, 50);
        return this;
    };

    TimelineTree.prototype._drain = function () {
        var ops = this._pending || [];
        this._pending = [];
        if (!ops.length) return this;
        var i, op;
        var lastIdx = {};
        for (i = 0; i < ops.length; i++) {
            op = ops[i];
            if (op.op === 'LOG') continue;
            lastIdx[op.node && op.node.id] = i;      // 同 node 只保留最后一次非 LOG
        }
        for (i = 0; i < ops.length; i++) {
            op = ops[i];
            if (op.op !== 'LOG' && lastIdx[op.node && op.node.id] !== i) continue;
            var el = this._el(op.node);
            if (op.op === 'LOG') {
                var logs = op.node && op.node.data && op.node.data.logs;
                this._appendLog(el, op.entry || (logs ? logs[logs.length - 1] : null));
                continue;
            }
            this._paint(el, op.node);
        }
        this._statThrottled();
        return this;
    };

    /** ★ R3-5：状态统计节流（默认 300ms，尾沿保证最终一致） */
    TimelineTree.prototype._statThrottled = function () {
        var gap = Date.now() - (this._statAt || 0);
        if (gap >= 300) { this._statAt = Date.now(); this._stat(); return this; }
        if (this._statTimer) return this;
        var self = this;
        this._statTimer = setTimeout(function () {
            self._statTimer = null; self._statAt = Date.now(); self._stat();
        }, 300 - gap);
        return this;
    };

    TimelineTree.prototype._stat = function () {
        if (!this.el || !this.store) return;
        var s = this.store.stats();
        var el = this.el.querySelector('.cn-tl-stat');
        if (el) el.textContent = '节点 ' + s.total + '（' + Object.keys(s.byKind).map(function (k) { return k + ':' + s.byKind[k]; }).join(' ') + '）';
    };

    TimelineTree.prototype.clear = function () {
        this._nodes = {};
        this._pending = [];          // ★ R3-5：丢弃未 drain 的 op
        this._scheduled = false;
        if (this._statTimer) { clearTimeout(this._statTimer); this._statTimer = null; }
        this._init();
        return this;
    };

    /** 诊断：返回树形结构（供校验脚本断言嵌套/日志） */
    TimelineTree.prototype.snapshot = function () {
        var self = this;
        var walk = function (parentId, depth) {
            return (self.store.childrenOf(parentId) || []).map(function (n) {
                return {
                    id: n.id, kind: n.kind, title: n.title, status: n.status, depth: depth,
                    subflow: !!(n.data && n.data.subflow),
                    logs: (n.data && n.data.logs) ? n.data.logs.length : 0,
                    children: walk(n.id, depth + 1)
                };
            });
        };
        // 根：无父节点的节点（session / notice / error）
        var roots = self.store.all().filter(function (n) { return !n.parentId || !self.store.has(n.parentId); });
        return roots.map(function (n) {
            return { id: n.id, kind: n.kind, title: n.title, status: n.status, depth: 0,
                     subflow: !!(n.data && n.data.subflow),
                     logs: (n.data && n.data.logs) ? n.data.logs.length : 0,
                     children: walk(n.id, 1) };
        });
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.TimelineTree = TimelineTree;
    // ★ T10-6 B4：人工页脚纯函数导出（自检/断言直接调用；与实例渲染同一实现，非第二份）
    TimelineTree.humanFooterModel = humanFooterModel;
    TimelineTree.humanFooterHtml = humanFooterHtml;
})(window);
