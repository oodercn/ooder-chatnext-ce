/**
 * chatnext/ui/CollabView.js — 协作渲染（G3-2，对齐 /OOD）
 *
 * 对齐点（旧 NlpChatInlineNetwork.js / NlpChatInline.js）：
 *   1. `collab_request`（#L3862）→ 被邀请人弹**邀请条**；同 convId|operator|type 只提示一次（localStorage 去重）
 *   2. `a2a_record`（#L1818）→ 对话流内 **A2A 聚合行**「【A2A 聚合 · from · type】content」
 *
 * 约束：禁止原生弹窗；组件复用（按 key 更新，不重排既有消息）。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';

    var SEEN_KEY = 'cn.collab.invite.seen.v1';

    function CollabView(container, options) {
        this.el = container;             // .rad-chat-messages
        this.options = options || {};
        this._invite = null;
    }

    /* ---------------- 邀请去重（与旧实现同键：convId|operator|type） ---------------- */
    CollabView.prototype._seen = function () {
        try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); } catch (e) { return {}; }
    };

    CollabView.prototype._markSeen = function (key) {
        var seen = this._seen();
        seen[key] = Date.now();
        var keys = Object.keys(seen);
        if (keys.length > 200) {                       // 防膨胀：保留最近 200
            keys.sort(function (a, b) { return seen[a] - seen[b]; });
            for (var i = 0; i < keys.length - 200; i++) delete seen[keys[i]];
        }
        try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch (e) { /* 存储满静默 */ }
    };

    CollabView.prototype.isSeen = function (key) { return !!this._seen()[key]; };

    /* ---------------- 邀请条 ---------------- */
    /**
     * @param cr       collab_request 载荷 {convId, userIds[], operator, type, role, delegate, title}
     * @param onAccept 接受回调（刷新工作项列表）
     */
    CollabView.prototype.showInvite = function (cr, onAccept) {
        if (!this.el || !cr) return this;
        var key = (cr.convId || '') + '|' + (cr.operator || '') + '|' + (cr.type || '');
        if (this.isSeen(key)) return this;             // 同会话同操作人同类型只提示一次
        this._markSeen(key);

        this.hideInvite();
        var self = this;
        var isDelegate = cr.delegate === true;
        var roleLabel = cr.role === 'reader' ? '只读协作' : (isDelegate ? '受托办理' : '协作');
        var bar = document.createElement('div');
        bar.className = 'cn-collab-invite';
        bar.innerHTML = '<i class="' + (isDelegate ? 'ri-user-shared-line' : 'ri-share-forward-line') + ' cn-collab-ic"></i>' +
            '<span class="cn-collab-text">' + this._esc(cr.title || cr.convId || '') +
              ' · ' + this._esc(roleLabel) + '邀请' +
              (cr.operator ? '（' + this._esc(cr.operator) + '）' : '') + '</span>' +
            '<button class="cn-primary" data-act="accept">接受</button>' +
            '<button data-act="reject">拒绝</button>' +
            '<button data-act="ignore">稍后</button>';
        bar.addEventListener('click', function (e) {
            var b = e.target.closest && e.target.closest('[data-act]');
            if (!b) return;
            var act = b.getAttribute('data-act');
            if (act === 'accept') {
                if (self.options.onAccept) self.options.onAccept(cr);
                if (onAccept) onAccept(cr);
            } else if (act === 'reject') {
                // ★ R2-3：拒绝 = 退出协作（leave），对齐旧 _showCollabInvite 的拒绝语义（#L1478-L1482）
                if (self.options.onReject) self.options.onReject(cr);
                else if (onAccept) onAccept(cr);
            }
            self.hideInvite();
        });
        this.el.insertBefore(bar, this.el.firstChild);
        this._invite = bar;
        // ★ R2-3：60s 自动消失（对齐旧 _showCollabInvite）
        clearTimeout(this._inviteTimer);
        this._inviteTimer = setTimeout(function () { self.hideInvite(); }, 60000);
        return this;
    };

    CollabView.prototype.hideInvite = function () {
        clearTimeout(this._inviteTimer);
        this._inviteTimer = null;
        if (this._invite) { this._invite.remove(); this._invite = null; }
        return this;
    };

    /* ---------------- A2A 聚合行（进入对话流） ---------------- */
    /**
     * A2A 台账行（**用户面**，进入消息流）。
     *
     * <p>★ 2026-09-27（SSE 文案治理 P0-1）**净化重写**：原实现把协议面原值直接渲染进用户面 ——
     * `A2A 聚合 · {fromAgentId} → {toAgentId} · TASK_REQUEST` + 裸状态徽标（`PUBLISHED`/`RECV`）+
     * 追踪串 `sg=finance · node=… · mid=<32hex> · ts=<epoch>`。审计实测这三类都真实出现在消息流里。</p>
     *
     * <p>现口径（docs/sse-copy-id-english-audit-and-conversion-plan-20260927.md §3 P0-1 / §6 R1-R3）：</p>
     * <ul>
     *   <li><b>正文只说人话</b>：按消息类型/方向生成叙述（委托/回执/协作），agentId 由
     *       {@code ChatNext.Copy.agentName} 转中文名；</li>
     *   <li><b>状态中文徽标</b>：`PUBLISHED` → 已投递（失败态红色 + 人话化原因）；</li>
     *   <li><b>ID 只做 key</b>：`messageId` 仍写 `data-msg-id`（原位更新的幂等键，**不变**）；
     *       追踪串（topic/sg/ctx/node/mid/ts）只进 `title` 与 `data-trace`（技术面可复制），**不进 innerText**；</li>
     *   <li><b>心跳不渲染</b>（原来会刷屏一行无意义记录）。</li>
     * </ul>
     *
     * <p>渲染口径（原始载荷）由 `_a2aCopy()` 复用主 App 的同一份映射（`ChatNext.Copy`），避免两处漂移。</p>
     */
    CollabView.prototype.appendA2A = function (d) {
        if (!this.el || !d) return this;
        var CP = (global.ChatNext && global.ChatNext.Copy) || null;
        var type = d.messageType || '';
        if (type === 'HEARTBEAT') return this;                 // 心跳不入消息流
        // ★★★ 2026-09-28（审计 P0-1）：FLOW-RELAY 内部中继批次**不产生台账行**。
        //   它不是协作语义而是协作内容的载体（远端流事件），渲染出来就是"一屏原始 JSON"
        //   或 N 行同质的「协同消息处理中…」（实测 7~8 行/会话，纯噪声）。
        if (CP && CP.isRelayInternal && CP.isRelayInternal(d, d.payload)) return this;
        var from = d.fromAgentId || d.from || '';
        var to = d.toAgentId || d.to || '';
        var mid = d.messageId ? String(d.messageId) : '';
        var raw = d.content;
        var txt = '';
        if (raw && typeof raw === 'string') {
            try { var p = JSON.parse(raw); if (p && p.content) raw = p.content; } catch (e) { /* 非 JSON 原文 */ }
            txt = raw.length > 300 ? (raw.slice(0, 300) + '… （共 ' + raw.length + ' 字）') : raw;
        }

        // ★★★ 2026-09-28（双渲染器口径统一）：**陈述句必须与发言人气泡共用唯一文案源**
        //   `ChatNext.Copy.a2aLine` —— 禁止在本文件复写一套。
        //   历史缺陷：本行原写「已完成任务处理并返回结果」，而气泡已按 status 分档（失败如实转述）
        //   ⇒ 同一事件在消息流里出现两种说法（台账行"假成功"）。
        var line1 = (CP && CP.a2aLine) ? CP.a2aLine(d, d.payload) : '';
        // ★ 2026-10-24（A2A 失败话术）：失败陈述句已包含「具体原因 + 处理方法」，
        //   补充正文若再展示同一原因就是重复；此处对失败事件一律不再追加正文。
        var failView = (CP && CP.a2aFailureView) ? CP.a2aFailureView(d, d.payload) : null;
        if (failView) txt = '';
        if (!line1) {
            // ★★★ 2026-09-28（展示审计 P1-6 收口）：**文案源判定"无可呈现内容"时不得伪造兜底行**。
            //   原实现无条件回落 `🤝 协同消息` —— 于是所有被 `Copy.a2aLine` 刻意返回空串的事件
            //   （中继批次、GATE_DECISION 信封、无正文 NOTIFICATION）仍然各出一行
            //   （实测残留 1 行「🤝 协同消息已接收」，messageId=gd_…）。
            //   现口径：`Copy.a2aLine` 可用且返回空 ⇒ 该事件没有用户面语义，**整行不渲染**；
            //   仅当 Copy 本身未加载（极端降级）才用类型中文名兜底。
            if (CP && CP.a2aLine) return this;
            line1 = '🤝 ' + (CP ? CP.a2aType(type) : '协同消息');
        }
        // 补充正文：仅接受**已人话化**（含中文）且与陈述句不重复的内容；
        //   英文枚举/裸 ID 形态一律丢弃（见 Copy.js 顶部"用户面禁令"）；
        //   与状态徽标重复的情形由下方 `txt === stLabel` 归一（既有逻辑）。
        if (txt && CP && CP.hasCJK && !CP.hasCJK(txt)) txt = '';
        // ★★★ 2026-09-28（财务 Agent 展示审计 P0-1 附带）：补充正文**禁止协议原值**。
        //   后端 a2a_record 的 `content` 是排障用摘要（形如 `入站 TASK_RESPONSE fin.tax → p2a-route [RECV]`），
        //   含中文 ⇒ 旧口径 hasCJK 判定会**放行**，于是英文枚举与裸 agentId 混进用户面。
        //   现口径：命中协议枚举/方向原值即整条丢弃（陈述句已由 Copy.a2aLine 给出，信息不丢失）。
        if (txt && /(TASK_REQUEST|TASK_RESPONSE|TASK_STATUS|DATA_REQUEST|DATA_RESPONSE|NOTIFICATION|PUBLISHED|UNDELIVERABLE|LOCAL_CONSUMED|HEARTBEAT|AGENT_RECORD|\bRECV\b|\bSEND\b)/.test(txt)) txt = '';
        if (txt && txt === line1) txt = '';

        // 权威状态徽标（中文；失败态带原因——原因同样人话化，禁原始 error）
        var statusHtml = '';
        var st = d.status ? String(d.status) : '';
        var errTxt = d.error ? String(d.error) : '';
        var stLabel = st ? (CP ? CP.a2aStatus(st) : '处理中') : '';
        // ★ 去重（2026-09-27）：`AgentDomain.normalizeA2A` 缺失 content 时会合成**中文状态短句**，
        //   与徽标文案相同 → 同一句会渲染两遍（实测「已投递 已投递」）。此处等值时不再重复渲染正文。
        if (txt && stLabel && txt === stLabel) { txt = ''; }
        if (st) {
            var isFail = CP ? CP.isFailStatus(st) : /UNDELIVERABLE|FAILED|ERROR/i.test(st);
            var reason = errTxt ? (CP ? CP.humanizeError(errTxt) : '') : '';
            // ★ 2026-10-24：失败陈述句已含「原因 + 处理方法」，徽标不再重复原因
            if (failView) reason = '';
            statusHtml = '<span class="cn-a2a-status' + (isFail ? ' cn-a2a-status-fail' : '') + '"' +
                (errTxt ? (' title="' + this._attr(CP && CP.humanizeError ? CP.humanizeError(errTxt) : errTxt) + '"') : '') + '>' + this._esc(stLabel) +
                (reason ? (' · ' + this._esc(reason)) : '') + '</span>';
        } else if (d.statusUnknown) {
            statusHtml = '<span class="cn-a2a-status cn-a2a-status-unknown">状态未知（协议侧无记录）</span>';
        }

        // 追踪串：仅进 title / data-trace（技术面可复制），不进 innerText
        var trace = [];
        if (d.topic) trace.push('topic=' + d.topic);
        if (d.sceneGroupId) trace.push('sg=' + d.sceneGroupId);
        if (d.contextId) trace.push('ctx=' + d.contextId);
        if (d.targetNodeId) trace.push('node=' + d.targetNodeId);
        if (mid) trace.push('mid=' + mid);
        if (d.timestamp) trace.push('ts=' + d.timestamp);

        // 按 messageId 查找既有行 → 原位更新（状态推进不新增行）；幂等键 **保持原值**
        var line = null;
        if (mid) {
            var kids = this.el.children;
            for (var i = kids.length - 1; i >= 0; i--) {
                if (kids[i].getAttribute && kids[i].getAttribute('data-msg-id') === mid) { line = kids[i]; break; }
            }
        }
        var isNew = !line;
        if (isNew) {
            line = document.createElement('div');
            line.className = 'cn-a2a-line';
            if (mid) line.setAttribute('data-msg-id', mid);
        }
        if (trace.length) {
            line.setAttribute('data-trace', trace.join(' | '));
            line.setAttribute('title', '协议面详情：' + trace.join(' | '));
        }
        line.innerHTML = '<span class="cn-a2a-tag">' + this._esc(line1) + '</span>' +
            '<span class="cn-a2a-body">' + this._esc(txt) + '</span>' +
            statusHtml;
        if (isNew) this.el.appendChild(line);
        this._scrollBottom();
        return this;
    };

    /**
     * ★★★ 2026-09-28（双渲染器口径统一）：**同源刷新**台账行的陈述句。
     *
     * <p>背景：台账行来自事件信封（无 `payload`），而"执行体返回原文/失败原因"只在会话账本里；
     * 若不同步，同一事件会出现两种说法——台账行「已回复（正文同步中…）」而气泡已显示失败原因。
     * `App._applyA2aLedger` 拿到账本原文后调用本方法，把台账行的陈述句刷成**与气泡完全一致**的文案。</p>
     *
     * @param msgId A2A messageId（台账行的幂等键，写在 `data-msg-id`）
     * @param text  `ChatNext.Copy.a2aLine(...)` 的结果（用户面单句）
     * @return 是否命中并更新（同文幂等）
     */
    /**
     * ★★★ 2026-09-28（财务 Agent 展示审计 P1-6）：**同一 messageId 只渲染一次**。
     *
     * <p>审计实测：同一条 A2A 消息既出「发言人气泡」（`[data-msg-id="a2a_<mid>"]`，由
     * {@code App._appendA2aBubble} 创建）又出「台账行」（`.cn-a2a-line[data-msg-id="<mid>"]`，
     * 本视图创建），且两者同为 `.rad-chat-messages` 的子节点 ⇒ 消息流里同一事实出现两次
     * （10 条消息 → 20 处展示）。</p>
     *
     * <p>口径：**气泡为唯一呈现**（带发言人身份、失败态、原文），台账行让位并移除。</p>
     *
     * @param msgId A2A messageId（台账行 data-msg-id 原值）
     * @return 是否移除了重复行
     */
    CollabView.prototype.removeLine = function (msgId) {
        if (!this.el || !msgId) return false;
        var key = String(msgId);
        var line = null;
        var kids = this.el.children;
        for (var i = kids.length - 1; i >= 0; i--) {
            if (kids[i].getAttribute && kids[i].getAttribute('data-msg-id') === key) { line = kids[i]; break; }
        }
        if (!line) return false;
        line.remove();
        return true;
    };

    CollabView.prototype.updateLineText = function (msgId, text) {
        if (!this.el || !msgId || !text) return false;
        var key = String(msgId);
        var line = null;
        var kids = this.el.children;
        for (var i = kids.length - 1; i >= 0; i--) {
            if (kids[i].getAttribute && kids[i].getAttribute('data-msg-id') === key) { line = kids[i]; break; }
        }
        if (!line) return false;
        var tag = line.querySelector('.cn-a2a-tag');
        if (!tag) return false;
        if ((tag.textContent || '') === text) return false;      // 幂等：同文不重写
        tag.textContent = text;
        return true;
    };

    CollabView.prototype._scrollBottom = function () {
        if (this.el) this.el.scrollTop = this.el.scrollHeight;
        return this;
    };

    CollabView.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    /** ★ Q10：属性安全转义（title 等） */
    CollabView.prototype._attr = function (s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.CollabView = CollabView;
})(window);
