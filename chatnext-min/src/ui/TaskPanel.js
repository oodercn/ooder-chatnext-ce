/**
 * chatnext/ui/TaskPanel.js — 任务步骤面板（执行态可见，★ R3-1 可见性/折叠/上限/增量）
 *
 * 防闪屏：步骤行按 key 复用（Map<key,el>），只改文本/class，不重建。
 *
 * ★ R3-1（2026-09-11）四项修正：
 *   1. **可见性**：旧样式 `NlpChatInline.css` 把 `.rad-chat-task-panel` 设为 `display:none`，
 *      而 chatnext 从未将其置为可见 → 编排计划/活动步骤/进度**全部写入隐藏容器**（审计 P0）。
 *      本文件不改旧样式（旧架构后续统一处理），改由 `chatnext.css` 在 `#chatnext-host` 作用域内覆盖显示。
 *   2. **折叠**：默认**折叠**（仅显示标题 + 当前步骤 + 阶段，点击标题展开），避免长流程文本爆炸；
 *      结束后自动折叠。
 *   3. **步骤上限**：最多 50 行，超出移除最旧并在标题提示「已省略 N 步」。
 *   4. **进度条增量更新**：首次建结构，后续只改 `textContent`/`width`（原实现每次重建 innerHTML 会闪烁）。
 */
(function (global) {
    'use strict';

    var MAX_STEPS = 50;          // 步骤行上限（超出移除最旧）

    /**
     * ★ 2026-11-08（SSE 审计 P-6）：**内部日志不得当用户步骤**。
     *   证据：`流程正在运行，跳过恢复`（幂等/恢复逻辑日志）、`已匹配业务场景：意图分发流程`、
     *   `正在执行: BPM流程助手`、`设计启动事件埋点` 被渲染成 95% 的"双勾已完成"步骤，
     *   用户会以为自己刚触发的操作被"跳过"了。
     *   口径：命中内部日志特征 → 直接不渲染（不是隐藏，而是根本不算一步）。
     */
    var INTERNAL_STEP_RE = /跳过恢复|^流程正在运行|^已匹配业务场景|^正在执行[:：]|事件埋点/;

    function TaskPanel(container) {
        this.el = container;
        this._rows = {};         // key -> el
        this._order = [];
        this._scene = '';
        this._phase = '';
        this._cur = '';
        this._omitted = 0;
        this._collapsed = true;  // ★ R3-1：默认折叠（head 显示当前步骤，信息不丢）
        /** ★ 2026-11-08（SSE 审计 P-3）：上一条步骤文本/键，用于同文重复去重 */
        this._lastKey = '';
        this._lastText = '';
        this._dup = {};
        this._ensure();
        this._bindHead();
    }

    TaskPanel.prototype._ensure = function () {
        if (!this.el) return null;
        if (!this.el.querySelector('.cn-task-head')) {
            this.el.innerHTML =
                '<div class="cn-task-head" data-act="toggle" title="展开 / 折叠任务步骤">' +
                  '<i class="ri-list-check-2"></i>' +
                  '<span class="cn-task-scene">任务步骤</span>' +
                  '<span class="cn-task-phase"></span>' +
                  '<span class="cn-task-cur"></span>' +
                  // ★ 2026-11-11（P1-C2）：**等待可解释** —— 首 token 前显示「已等待 Ns」，
                  //   正文开始回流后改为「已用 Ns」；时间只来自本地时钟与服务端事件，不编造百分比。
                  '<span class="cn-task-elapsed"></span>' +
                  '<span class="cn-task-omitted"></span>' +
                  '<i class="cn-task-caret ri-arrow-down-s-line"></i>' +
                '</div>' +
                '<div class="cn-task-steps"></div>';
            this.el.setAttribute('data-collapsed', this._collapsed ? '1' : '0');
        }
        return this.el.querySelector('.cn-task-steps');
    };

    TaskPanel.prototype._bindHead = function () {
        var self = this;
        var head = this.el && this.el.querySelector('.cn-task-head');
        if (!head || head._bound) return;
        head._bound = true;
        // ★★ UI/UE 审计第二波 U19(2026-09-28)：折叠头是 <div> + cursor:pointer ⇒ 键盘不可达。
        //   披露控件（Disclosure）按 WAI-ARIA 应是可聚焦按钮，并带 aria-expanded 状态。
        head.setAttribute('role', 'button');
        head.setAttribute('tabindex', '0');
        head.setAttribute('aria-expanded', this._collapsed ? 'false' : 'true');
        head.addEventListener('click', function () { self.toggle(); });
        head.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
            e.preventDefault();
            self.toggle();
        });
    };

    /** ★ R3-1：展开/折叠（返回当前折叠态） */
    TaskPanel.prototype.toggle = function (force) {
        this._collapsed = (force === undefined) ? !this._collapsed : !!force;
        if (this.el) this.el.setAttribute('data-collapsed', this._collapsed ? '1' : '0');
        // ★ U19：同步 aria-expanded（读屏用户需知道当前是展开还是折叠）
        var headEl = this.el && this.el.querySelector('.cn-task-head');
        if (headEl) headEl.setAttribute('aria-expanded', this._collapsed ? 'false' : 'true');
        var caret = this.el && this.el.querySelector('.cn-task-caret');
        if (caret) {
            caret.className = 'cn-task-caret ' + (this._collapsed ? 'ri-arrow-down-s-line' : 'ri-arrow-up-s-line');
        }
        return this._collapsed;
    };

    TaskPanel.prototype._setCur = function (text) {
        this._cur = text || '';
        var el = this.el && this.el.querySelector('.cn-task-cur');
        if (el && el.textContent !== this._cur) el.textContent = this._cur;
    };

    TaskPanel.prototype._setOmitted = function () {
        var el = this.el && this.el.querySelector('.cn-task-omitted');
        if (!el) return;
        var t = this._omitted ? ('已省略 ' + this._omitted + ' 步') : '';
        if (el.textContent !== t) el.textContent = t;
    };

    /**
     * ★ 2026-09-27（SSE 文案治理 P0-2）：场景/流程名 → 用户面文案。
     *   后端载荷已带中文（`flowName`/`displayName`/`targetSceneName`），调用方应优先传入；
     *   若只拿到 ID（如 `bank-statement-convert-scene`），走 `Copy.sceneName` 字典或 `#短码`，
     *   **绝不把裸 ID 渲染进用户面**（审计 §3 P0-2）。
     */
    TaskPanel.prototype._sceneLabel = function (rawName, fallbackId) {
        var CP = global.ChatNext && global.ChatNext.Copy;
        if (!rawName && !fallbackId) return '';
        if (CP) return CP.sceneName(rawName, fallbackId);
        return (/[\u4e00-\u9fa5]/.test(String(rawName || ''))) ? rawName : ('流程 #' + String(fallbackId || rawName).slice(0, 8));
    };

    TaskPanel.prototype.reset = function (scene) {
        var box = this._ensure();
        if (!box) return this;
        this._rows = {}; this._order = []; this._omitted = 0;
        this._phases = null;
        box.innerHTML = '';
        this._scene = this._sceneLabel(scene, scene);
        this._renderSceneTitle();
        // ★ 2026-11-08（G2 补）：阶段头部也要清空，否则切会话后仍显示上一会话的
        //   「2/2 步完成 · 本轮未完成」（本次实测：19:19 失败态串到 19:23 会话）。
        var head = this.el && this.el.querySelector('.cn-task-phase');
        if (head) head.textContent = '';
        this.stopClock();                        // ★ 2026-11-11（P1-C2）：换轮/切会话不继承上一轮计时
        this._setCur('');
        this._setOmitted();
        if (this.el) this.el.classList.remove('cn-task-collapsed');
        this._syncVisible();
        return this;
    };

    /** 标题渲染（reset/setScene 共用；文案已由 _sceneLabel 净化） */
    TaskPanel.prototype._renderSceneTitle = function () {
        var s = this.el && this.el.querySelector('.cn-task-scene');
        if (s) s.textContent = '任务步骤' + (this._scene ? ' · ' + this._scene : '');
        return this;
    };

    /**
     * ★ 面板显隐 —— 对齐旧 `_renderTaskPanel`：**无步骤时整体隐藏**，由 JS 控制 display（非 CSS 常显）
     */
    TaskPanel.prototype._syncVisible = function () {
        if (this.el) this.el.style.display = this._order.length ? 'block' : 'none';
        return this;
    };

    /** ★ 2026-11-08（C-02）：行状态计数 —— 完成度唯一口径（done 之外一律算未完成） */
    TaskPanel.prototype._counts = function () {
        var c = { done: 0, running: 0, waiting: 0, failed: 0, total: this._order.length };
        for (var i = 0; i < this._order.length; i++) {
            var row = this._rows[this._order[i]];
            if (!row) continue;
            var s = row.getAttribute('data-status');
            c[s] = (c[s] || 0) + 1;
        }
        return c;
    };

    /** ★ 2026-11-08（C-01）：只收敛 running 行，不碰 done / failed / waiting */
    TaskPanel.prototype._settleRunning = function (status) {
        var self = this;
        this._order.forEach(function (k) {
            var row = self._rows[k];
            if (!row || row.getAttribute('data-status') !== 'running') return;
            row.setAttribute('data-status', status);
            row.className = 'cn-task-step is-' + status;
        });
        return this;
    };

    /**
     * ★ 对齐旧 default 级别过滤：仅保留「非 done」+「最近 2 个 done」+「最后一步」
     * 被过滤行只加 `is-hidden`（DOM 保留、数据不丢），避免长流程文本爆炸
     */
    TaskPanel.prototype._applyLevelFilter = function () {
        var doneIdx = [];
        for (var i = 0; i < this._order.length; i++) {
            var row = this._rows[this._order[i]];
            if (row && row.getAttribute('data-status') === 'done') doneIdx.push(i);
        }
        var keep = {};
        for (var j = Math.max(0, doneIdx.length - 2); j < doneIdx.length; j++) keep[doneIdx[j]] = 1;
        for (var k = 0; k < this._order.length; k++) {
            var r = this._rows[this._order[k]];
            if (!r) continue;
            var hide = r.getAttribute('data-status') === 'done' && !keep[k] && k !== this._order.length - 1;
            r.classList.toggle('is-hidden', !!hide);
        }
        return this;
    };

    /**
     * @param scene   中文流程名（载荷 `flowName`/`displayName`）——优先
     * @param sceneId 流程/场景 ID ——仅当无中文名时用于字典/短码兜底
     */
    TaskPanel.prototype.setScene = function (scene, sceneId) {
        this._scene = this._sceneLabel(scene, sceneId || scene);
        return this._renderSceneTitle();
    };

    TaskPanel.prototype.phase = function (name) {
        this._phase = name || '';
        var p = this.el && this.el.querySelector('.cn-task-phase');
        if (p && p.textContent !== this._phase) p.textContent = this._phase;
        return this;
    };

    /**
     * ★ P2-1：统一阶段轨迹（多前端共用同一套渲染）。
     *
     * <p>按 {@code order} 排序展示"已到达的阶段链"，当前阶段用方括号高亮；
     * 回退只改变高亮位置，不删除已到达节点（保留排查路径）。同一 phaseId 重复到达
     * 只更新次数，不产生重复节点。旧调用 {@link #phase} 仍兼容。</p>
     *
     * @param phaseId 阶段 ID（如 PATCH）
     * @param label   中文名（displayName）
     * @param order   阶段序号（由服务端下发，缺省按到达顺序）
     * @param attempt 第几次尝试（>1 时展示"·第N次"）
     */
    TaskPanel.prototype.phaseTrail = function (phaseId, label, order, attempt) {
        if (!phaseId) return this.phase(label || '');
        if (!this._phases) this._phases = {};
        var prev = this._phases[phaseId] || {};
        var seq = (typeof order === 'number') ? order : (prev.order || (Object.keys(this._phases).length + 1));
        this._phases[phaseId] = {
            label: label || prev.label || phaseId,
            order: seq,
            attempt: attempt || prev.attempt || 1
        };
        this._phase = label || phaseId;
        var host = this.el && this.el.querySelector('.cn-task-phase');
        if (!host) return this;
        var self = this;
        var ids = Object.keys(this._phases).sort(function (a, b) {
            return (self._phases[a].order - self._phases[b].order);
        });
        var parts = [];
        for (var i = 0; i < ids.length; i++) {
            var p = self._phases[ids[i]];
            var t = p.label + (p.attempt > 1 ? '·第' + p.attempt + '次' : '');
            parts.push(ids[i] === phaseId ? ('[' + t + ']') : t);
        }
        var text = parts.join(' › ');
        if (host.textContent !== text) host.textContent = text;
        host.setAttribute('data-phase-id', phaseId);
        host.setAttribute('data-attempt', String(attempt || 1));
        return this;
    };

    /**
     * ★ 2026-11-08（步骤条卡在「发送请求...」）：收敛发送占位行。
     *
     * <p>真机证据：`send()` 先写入 `step('thinking','发送请求...','running')` 占位；随后
     * 后端第一个业务事件若是 `flow_step`（key=`act-*`）、`step`（key=executing/done）或
     * 纯聊天只有 `token`，占位行都**不会被更新** ⇒ 60 秒后步骤条仍显示「发送请求...」running。
     * 现口径：任何真实进展到达即把占位行标记完成（文案改为"请求已发送"），不再悬空。</p>
     */
    TaskPanel.prototype.settlePlaceholder = function () {
        var row = this._rows && this._rows['thinking'];
        if (!row) return this;
        if (row.getAttribute('data-status') !== 'running') return this;
        var t = row.querySelector('.cn-task-txt');
        if (!t || t.textContent !== '发送请求...') return this;
        row.setAttribute('data-status', 'done');
        row.className = 'cn-task-step is-done';
        t.textContent = '请求已发送';
        return this;
    };

    /** 追加/更新一个步骤（key 稳定则复用；★ 上限 50，超出移除最旧） */
    TaskPanel.prototype.step = function (key, text, status) {
        var box = this._ensure();
        if (!box || !key) return this;
        var txtRaw = (text == null) ? '' : String(text);
        // ★ P-6：内部日志一律不进入用户步骤条
        if (txtRaw && INTERNAL_STEP_RE.test(txtRaw)) return this;
        // ★ 2026-11-08：真实步骤到达 → 先收敛发送占位（thinking 自身更新除外）
        if (key !== 'thinking') this.settlePlaceholder();
        // ★ 顺带 1：裸阶段键转成用户可读文案
        if (PHASE_LABELS[txtRaw]) txtRaw = PHASE_LABELS[txtRaw];
        var row = this._rows[key];
        if (!row) {
            /**
             * ★ 2026-11-08（SSE 审计 P-3）：**同文步骤去重**。
             *   证据：post/bpm-03 连续出现「新增节点 50%」×2、「新增连线 65%」×3、
             *   「修改节点 95%」×2，且无编号 → 用户不知道是第几条、是否卡住。
             *   口径：与上一条文案相同的相邻步骤合并为同一行，并显式标注"第 N 次"。
             */
            if (txtRaw && txtRaw === this._lastText && this._lastKey && this._rows[this._lastKey]) {
                var prev = this._rows[this._lastKey];
                var cnt = (this._dup[this._lastKey] || 1) + 1;
                this._dup[this._lastKey] = cnt;
                var ptxt = prev.querySelector('.cn-task-txt');
                if (ptxt) ptxt.textContent = txtRaw + '（第 ' + cnt + ' 次）';
                if (status) {
                    prev.setAttribute('data-status', status);
                    prev.className = 'cn-task-step is-' + status;
                }
                if (status === 'running' || status === 'pending' || !status) this._setCur(txtRaw);
                return this;
            }
            row = document.createElement('div');
            row.className = 'cn-task-step';
            row.innerHTML = '<i class="cn-task-ic ri-loader-4-line"></i><span class="cn-task-txt"></span>';
            box.appendChild(row);
            this._rows[key] = row;
            this._order.push(key);
            this._lastKey = key;
            this._lastText = txtRaw;
            // ★ R3-1：步骤上限（移除最旧，避免 DOM 无界增长）
            while (this._order.length > MAX_STEPS) {
                var oldKey = this._order.shift();
                var oldRow = this._rows[oldKey];
                if (oldRow && oldRow.parentElement) oldRow.remove();
                delete this._rows[oldKey];
                this._omitted++;
            }
            if (this._omitted) this._setOmitted();
            // ★ 对齐旧行为：新步骤到来 → 面板可见、退出"完成淡化"折叠态
            if (this.el && this.el.classList.contains('cn-task-collapsed')) {
                this.el.classList.remove('cn-task-collapsed');
                this.toggle(false);
            }
            this._syncVisible();
        }
        var txt = row.querySelector('.cn-task-txt');
        if (txt && text != null && txt.textContent !== String(text)) txt.textContent = String(text);
        var st = status || 'running';
        if (row.getAttribute('data-status') !== st) {
            row.setAttribute('data-status', st);
            row.className = 'cn-task-step is-' + st;
        }
        if (st === 'running' || st === 'pending') this._setCur(String(text == null ? '' : text));
        return this;
    };

    /**
     * 步骤行（用户面）。
     * ★ 2026-09-27（SSE 文案治理 P0-2）：名称优先级 = `displayAnnotation.stepLabel`（阶段内步骤名）
     *   → `activityName`（后端已中文）→ `displayName/name`（活动定义展示名）→ 兜底 `#短码`。
     *   原实现直接回退 `activityId`（`scene__act-N`）→ 实测用户面出现裸活动 ID。
     */
    TaskPanel.prototype.activity = function (d) {
        var id = d.activityInstId || d.activityId || d.stepId;
        if (!id) return this;
        /**
         * ★ 2026-11-08（C-10）：`paused / waiting` 是**等待人工**，不是进行中。
         *   旧实现只认顶层 `status` 的 completed/done/failed，而人工门 flow_step 的实际载荷
         *   把状态放在 `meta.status`（dump 实证 legacy-01 L145：顶层无 status，`meta.status="paused"`）
         *   ⇒ 4 个人工门全部渲染成 running，随后 flow_paused 再把**所有** running 行批量染蓝。
         */
        var raw = String(d.status || (d.meta && d.meta.status) || '').toLowerCase();
        // ★ 2026-11-14：活动完成帧的顶层常无 status，而以 phase=completed + meta.status=running
        //   下发（实测 form-convert__fc_source_select 完成帧）。只认 status 会把已完成的
        //   人工活动留在 running/waiting，终帧被算成「N/M 步完成 · 1 步未完成」。
        var phase = String(d.phase || '').toLowerCase();
        if (raw !== 'completed' && raw !== 'done' && raw !== 'failed') {
            if (phase === 'completed') raw = 'completed';
            else if (phase === 'failed') raw = 'failed';
            else if (phase === 'paused' && raw !== 'waiting') raw = 'paused';
        }
        var st = (raw === 'completed' || raw === 'done') ? 'done'
               : (raw === 'failed') ? 'failed'
               : ((raw === 'paused' || raw === 'waiting') ? 'waiting' : 'running');
        var anno = d.displayAnnotation || {};
        var rawName = anno.stepLabel || d.activityName || d.displayName || d.name || '';
        var CP = global.ChatNext && global.ChatNext.Copy;
        var label = CP ? CP.activityName(rawName, d.activityId || id) : (rawName || '处理步骤');
        return this.step('act-' + id, label, st);
    };

    /** ★ 2026-11-08（SSE 审计 顺带 1）：阶段键不该原样露给用户（实测进度条只显示 `routing`） */
    var PHASE_LABELS = {
        routing: '正在路由到对应流程…',
        planning: '正在规划处理步骤…',
        executing: '正在执行…',
        thinking: '正在思考…',
        analyzing: '正在分析…',
        responding: '正在生成回复…'
    };

    /** ★ R3-1：进度条（首次建结构，之后只改文本/宽度，避免重建闪烁） */
    TaskPanel.prototype.progress = function (pct, message) {
        var el = this.el && this.el.parentElement ? this.el.parentElement.querySelector('.rad-chat-progress') : null;
        if (!el) return this;
        if (pct == null && !message) { el.style.display = 'none'; return this; }
        el.style.display = 'block';
        if (!el.querySelector('.cn-prog-bar')) {
            el.innerHTML = '<div class="cn-prog-txt"></div><div class="cn-prog-bar"><div class="cn-prog-fill"></div></div>';
        }
        var txt = el.querySelector('.cn-prog-txt');
        var msg = message || '处理中...';
        if (PHASE_LABELS[String(msg).trim()]) msg = PHASE_LABELS[String(msg).trim()];
        if (txt && txt.textContent !== msg) txt.textContent = msg;
        var fill = el.querySelector('.cn-prog-fill');
        if (fill) fill.style.width = (pct != null ? Math.max(0, Math.min(100, pct)) : 30) + '%';
        return this;
    };

    /* ===== ★ 2026-11-11（P1-C2）：等待可解释（本地时钟，不编造百分比） ===== */

    /** 开始计时：`startedAt` 缺省取当前时刻。重复调用会重置起点（新一轮） */
    TaskPanel.prototype.startClock = function (startedAt) {
        var self = this;
        this._waitStart = Number(startedAt) || Date.now();
        this._hasBody = false;
        this._paintElapsed();
        if (this._clockTimer) clearInterval(this._clockTimer);
        this._clockTimer = setInterval(function () { self._paintElapsed(); }, 1000);
        return this;
    };

    /** 已有可见进展（首个正文 token，或服务端 step/progress 到达）→ 措辞由「已等待」切为「已用」 */
    TaskPanel.prototype.markFirstToken = function () {
        this._hasBody = true;
        this._paintElapsed();
        return this;
    };

    /** 停止计时并清空显示（终态/换轮/切会话） */
    TaskPanel.prototype.stopClock = function () {
        if (this._clockTimer) { clearInterval(this._clockTimer); this._clockTimer = null; }
        this._waitStart = 0;
        this._hasBody = false;
        var el = this.el && this.el.querySelector('.cn-task-elapsed');
        if (el) { el.textContent = ''; el.removeAttribute('data-phase'); }
        return this;
    };

    TaskPanel.prototype._paintElapsed = function () {
        var el = this.el && this.el.querySelector('.cn-task-elapsed');
        if (!el || !this._waitStart) return;
        var sec = Math.max(0, Math.round((Date.now() - this._waitStart) / 1000));
        // 只描述"等了多久/跑了多久"，不写百分比；超过 30s 明确告知可以停止
        var txt = (this._hasBody ? '已用 ' : '已等待 ') + sec + 's'
            + ((!this._hasBody && sec >= 30) ? ' · 仍在处理' : '');
        if (el.textContent !== txt) el.textContent = txt;
        el.setAttribute('data-phase', this._hasBody ? 'running' : 'waiting');
        return this;
    };

    TaskPanel.prototype.finish = function (message) {
        // ★ 2026-11-08（C-01）：成功终帧只把 running 收敛为 done，不触碰 failed / waiting
        this._settleRunning('done');
        this.progress(null, null);
        var c = this._counts();
        var p = this.el && this.el.querySelector('.cn-task-phase');
        /**
         * ★ 2026-11-08（C-02）：**存在未完成行时不得宣称"本轮完成"**。
         *   旧实现只数 done 却无条件写 message（`complete` 恒传「本轮完成」），
         *   实测「0/1 步完成 · 本轮完成」「1/11 步完成 · 本轮完成」与蓝色 waiting 行同屏。
         */
        if (p) {
            var unfinished = c.total - c.done;
            p.textContent = unfinished
                ? (c.done + '/' + c.total + ' 步完成 · ' + unfinished + ' 步未完成')
                : (c.done + '/' + c.total + ' 步完成' + (message ? ' · ' + message : ''));
        }
        this._setCur('');
        this._applyLevelFilter();       // ★ 对齐旧 default 级别过滤（只留最近 2 个 done + 最后一步）
        if (this.el) this.el.classList.add('cn-task-collapsed');   // ★ 对齐旧完成态淡化（opacity .7 / hover 1）
        this.toggle(true);              // ★ R3-1：任务结束自动折叠
        this._syncVisible();
        return this;
    };

    /**
     * ★ 2026-11-08（C-01）：**失败 / 终止终帧独立收口** —— running → failed，绝不改判 done。
     *
     * <p>旧实现让 `flow_failed` / `flow_terminated` 复用 {@link #finish}，running 步骤被改成
     * done，失败轮渲染成「3/3 步完成 · 流程失败」全绿。现口径：失败只标记失败，
     * 已 done 的保留（确实做过的事不能抹掉），头写「N/M 步完成 · 失败原因」，
     * 且不自动折叠（用户需要看到哪一步没成）。</p>
     */
    TaskPanel.prototype.fail = function (message) {
        this._settleRunning('failed');
        this.progress(null, null);
        var c = this._counts();
        var p = this.el && this.el.querySelector('.cn-task-phase');
        if (p) p.textContent = c.done + '/' + c.total + ' 步完成' + (message ? ' · ' + message : '');
        this._setCur('');
        this._applyLevelFilter();
        if (this.el) this.el.classList.remove('cn-task-collapsed');
        this.toggle(false);
        this._syncVisible();
        return this;
    };

    /**
     * ★ 2026-11-08（HUMAN 深度升级）：**等待人工**不等于**已完成**。
     *
     * <p>真机证据（Part2 §2.7）：流程暂停等人时调用 `finish('等待人工处理')`，
     * 把 running 步骤全改成 done，头部渲染成「2/2 步完成 · 等待人工处理」，
     * 与同一张卡里的"等待用户确认选择"互相矛盾。</p>
     *
     * <p>现口径：等人工时步骤保持未完成（`is-waiting`），头部只说"等待人工处理（未完成）"，
     * 且不自动折叠——用户需要看得见"还差一步才能继续"。</p>
     */
    TaskPanel.prototype.awaitHuman = function (message, onResume) {
        /**
         * ★ 2026-11-08（C-10）：**只标"当前一步"为等待**，不再把所有 running 行染成 waiting。
         *   证据：post/bpm-04 一次 flow_paused 后 11 行里 10 行变 waiting（含「意图分发完成」
         *   「该步骤」等与人工门无关的行）；post/legacy-01 的 4 个人工门把历史步骤全部拖蓝。
         *   口径：① 已有 waiting 行（flow_step.meta.status=paused 先到，或上一次暂停）→ 不再新增；
         *        ② 否则取**最后一条 running 的真实活动行**（key 以 `act-` 开头；跳过
         *           `step` 事件产生的工具/进度行与发送占位行 thinking）；
         *        ③ 都找不到 → 只更新头部，不凭空造等待行。
         */
        var target = null;
        for (var i = this._order.length - 1; i >= 0; i--) {
            var row = this._rows[this._order[i]];
            if (!row) continue;
            var s = row.getAttribute('data-status');
            if (s === 'waiting') { target = null; break; }
            if (s === 'running' && /^act-/.test(this._order[i])) { target = row; break; }
        }
        if (target) {
            target.setAttribute('data-status', 'waiting');
            target.className = 'cn-task-step is-waiting';
        }
        this.progress(null, null);
        var p = this.el && this.el.querySelector('.cn-task-phase');
        if (p) p.textContent = (message || '等待人工处理') + '（未完成）';
        this._setCur('');
        if (this.el) this.el.classList.remove('cn-task-collapsed');
        this.toggle(false);
        this._syncVisible();
        /**
         * ★ 2026-11-28（P0-03）：暂停态补「继续」入口。
         *   缺陷实证：流程暂停时界面只有「流程已暂停，等待处理继续（未完成）」+ 一句
         *   「请回复「继续」以推进下一阶段」，用户不知道点哪里；演示现场只能手打"继续"。
         *   这里在阶段文案旁挂一个「继续」按钮，点击经 onResume 回调（宿主发一条"继续"消息）。
         */
        this._clearResumeBtn();
        if (typeof onResume === 'function' && p && p.parentNode) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('data-act', 'flow-resume');
            btn.textContent = '继续';
            btn.style.cssText = 'margin-left:8px;padding:0 10px;height:22px;line-height:20px;'
                + 'border:1px solid #2563eb;background:#eff6ff;color:#1d4ed8;border-radius:4px;'
                + 'cursor:pointer;font-size:12px;';
            btn.onclick = function () {
                try {
                    btn.disabled = true;
                    btn.textContent = '继续中…';
                    onResume();
                } catch (e) { /* 宿主回调异常不阻断面板 */ }
            };
            p.parentNode.insertBefore(btn, p.nextSibling);
            this._resumeBtn = btn;
        }
        return this;
    };

    /** 移除暂停态「继续」按钮（恢复/完成时调用）。 */
    TaskPanel.prototype._clearResumeBtn = function () {
        if (this._resumeBtn && this._resumeBtn.parentNode) {
            this._resumeBtn.parentNode.removeChild(this._resumeBtn);
        }
        this._resumeBtn = null;
    };

    /**
     * ★ 2026-11-08（C-02 配套）：人工门恢复后把 waiting 行拉回 running。
     *
     * <p>否则 waiting 永远不被 `finish()` 收敛，恢复后的成功轮也会被算成「K 步未完成」；
     * 同时清掉「xxx（未完成）」的暂停结论，交回阶段轨迹/后续步骤。</p>
     */
    TaskPanel.prototype.resume = function () {
        var self = this;
        this._clearResumeBtn();
        this._order.forEach(function (k) {
            var row = self._rows[k];
            if (!row || row.getAttribute('data-status') !== 'waiting') return;
            row.setAttribute('data-status', 'running');
            row.className = 'cn-task-step is-running';
        });
        var p = this.el && this.el.querySelector('.cn-task-phase');
        if (p && /（未完成）\s*$/.test(p.textContent)) p.textContent = '';
        return this;
    };

    /**
     * ★ 2026-11-08（G2）：**本轮未完成**（失败回执）。
     *
     * <p>与 {@link #finish} 的区别：`finish` 把 running 步骤全部改成 done 并写「本轮完成」；
     * 失败时必须保留"没走完"的事实 —— running 步骤改 failed，头部写「N/M 步完成 · 本轮未完成」，
     * 且**不自动折叠**（用户需要看到哪一步没成）。</p>
     *
     * <p>证据：投递未获受理回执（5000ms）与「2/2 步完成 · 本轮完成」同帧并存。</p>
     */
    TaskPanel.prototype.markIncomplete = function (message) {
        var self = this;
        var done = 0;
        var marked = false;
        this._order.forEach(function (k) {
            var row = self._rows[k];
            if (!row) return;
            if (row.getAttribute('data-status') === 'running') {
                row.setAttribute('data-status', 'failed');
                row.className = 'cn-task-step is-failed';
                marked = true;
            }
            if (row.getAttribute('data-status') === 'done') done++;
        });
        /**
         * ★ 2026-11-08（G2 补）：失败终帧到达时，running 步骤可能已被 `finish()` 收敛为 done。
         *   若一步都没标失败，则把**最后一步**改判 failed —— 否则会出现
         *   「2/2 步完成 · 本轮未完成」这种自相矛盾的头部。
         */
        if (!marked && this._order.length) {
            var lastKey = this._order[this._order.length - 1];
            var lastRow = this._rows[lastKey];
            if (lastRow && lastRow.getAttribute('data-status') === 'done') {
                lastRow.setAttribute('data-status', 'failed');
                lastRow.className = 'cn-task-step is-failed';
                done = Math.max(0, done - 1);
            }
        }
        this.progress(null, null);
        var p = this.el && this.el.querySelector('.cn-task-phase');
        if (p) p.textContent = done + '/' + this._order.length + ' 步完成' + (message ? ' · ' + message : '');
        this._setCur('');
        this._applyLevelFilter();
        if (this.el) this.el.classList.remove('cn-task-collapsed');
        this.toggle(false);
        this._syncVisible();
        return this;
    };

    TaskPanel.prototype.stats = function () {
        return { steps: this._order.length, omitted: this._omitted, collapsed: this._collapsed, cur: this._cur };
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.TaskPanel = TaskPanel;
})(window);
