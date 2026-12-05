/**
 * chatnext/core/ConvoStream.js — **会话级订阅长连接**（消息可达载体 · 2026-09-12）
 *
 * 端点：`GET /api/studio/chat/convo/subscribe?conversationId=…&userId=…`
 *       （`ConversationChannelController.subscribe`：纯监听、不触发编排；30 分钟超时）
 *
 * <p><b>为什么必须有它（消息可达）</b>：上游 d75fe92c 起，A2A 事件的**首选通道**是独立 SSE 事件名，
 * 经 `SseEventPushService.broadcastToConversation(conversationId, eventName, data)` 推送 ——
 * 该推送**只在"该 conversationId 有活跃订阅者"时送达**。而 `Transport` 的 `/api/studio/chat/stream`
 * 是**一次性流**（每轮对话一条、终态即关），无法承载"对话之外"异步到达的协作事件
 * （A2A 派发/回执/失败、P2P 邀请、会话壳更新）。故本类提供**常驻会话订阅**，作为独立事件名的落点。</p>
 *
 * <p><b>与其它通道的边界（避免重复消费）</b>：</p>
 * <ul>
 *   <li>只订阅 **conv 通道**（`EventTypes.byChannel('conv')`）—— 即 `a2a_message/a2a_failed/a2a_record/
 *       collab_request/im_shell_update`（注意：`conv` 是**通道**不是域，取类型必须用 `byChannel`）；</li>
 *   <li>**排除 `agent_message`**：它由 chat 流（`SseEventPushListener.onAgentMessage`）承载，
 *       在本通道不会由后端主动推送，纳入会造成"同一事件两条通道重复消费"的理论风险；</li>
 *   <li>`connected` 是订阅确认（scope=convo），**只在本地记录为订阅回执**，不进 Bus
 *       （避免污染 `ConnDomain` 的会话 sessionId 语义）。</li>
 * </ul>
 *
 * <p><b>重连</b>：长连接语义 → 交由浏览器 EventSource 自动重连（不 close）；
 * 切会话时 `open()` 会先关旧连接（避免跨会话串流）。</p>
 *
 * @since 2026-09-12
 */
(function (global) {
    'use strict';
    var ET = global.ChatNext.EventTypes;

    var SUBSCRIBE_PATH = '/api/studio/chat/convo/subscribe';

    /**
     * 本通道订阅的类型（**按 `channel === 'conv'` 取，不是按域**）。
     *
     * ★ 2026-09-12 真机实测缺陷修复：原实现写 `ET.byDomain()['conv']` —— 但 `conv` 是**通道**
     * （`channel: 'conv'`），而 `domain` 是 `agent`/`collab` → `byDomain()['conv']` **恒为空数组**，
     * 连接日志出现"监听 0 类"，A2A 事件到达但**无监听器 → 被静默丢弃**（后端 `[A2A-SSE] 独立事件名已推送 sent=1`
     * 但前端 `convoStream.stat().received` 恒为 0）。现改为 `ET.byChannel('conv')`。
     *
     * 排除 `agent_message`：它由 chat 流（`SseEventPushListener.onAgentMessage`）承载，
     * 在本通道后端不会主动推送，纳入会造成"同一事件两条通道重复消费"的理论风险。
     */
    function convTypes() {
        try {
            if (ET.byChannel) return ET.byChannel('conv').filter(function (t) { return t !== 'agent_message'; });
            // 兜底（旧 EventTypes 无 byChannel 时）：按通道字面量过滤注册表
            return ET.TYPES.filter(function (t) {
                return ET.REGISTRY[t] && ET.REGISTRY[t].channel === 'conv' && t !== 'agent_message';
            });
        } catch (e) {
            return ['a2a_message', 'a2a_failed', 'a2a_record', 'collab_request', 'im_shell_update'];
        }
    }

    function ConvoStream(options) {
        options = options || {};
        this._onEvent = options.onEvent || function () { };
        this._log = options.log || function () { };
        this._path = options.path || SUBSCRIBE_PATH;
        this._es = null;
        this.conversationId = '';
        this.connected = false;
        this.reconnects = 0;
        this.received = 0;
        this.lastEventAt = 0;
        this.lastError = '';
        this.ack = null;                 // 订阅确认（scope/sessionId/userId/conversationId）
    }

    ConvoStream.prototype.types = convTypes;

    ConvoStream.prototype.url = function (conversationId, userId) {
        var q = 'conversationId=' + encodeURIComponent(conversationId || '');
        if (userId) q += '&userId=' + encodeURIComponent(userId);
        return this._path + '?' + q;
    };

    /**
     * 订阅（切会话时先关旧连接）。同会话重复调用为幂等（不重建连接）。
     * @param conversationId 会话 ID（空则仅关闭，不建连）
     * @param userId         当前用户（点对点路由依据，可空）
     */
    ConvoStream.prototype.open = function (conversationId, userId) {
        var self = this;
        if (!conversationId) { this.close('no-conversation'); return this; }
        if (this._es && this.conversationId === conversationId) return this;   // 幂等
        this.close('switch');
        this.conversationId = conversationId;
        var types = this.types();
        try {
            var es = new EventSource(this.url(conversationId, userId));
            this._es = es;
            es.addEventListener('open', function () {
                self.connected = true;
                self.lastError = '';
                self._log('会话订阅已连接: conv=' + self.conversationId + '（监听 ' + types.length + ' 类）');
            });
            es.addEventListener('error', function () {
                // ★ 长连接：交由浏览器自动重连（不 close）
                if (self.connected) { self.connected = false; self.reconnects++; }
                self.lastError = 'sse-error(reconnect=' + self.reconnects + ')';
                self._log('会话订阅断开（浏览器将自动重连）: conv=' + self.conversationId);
            });
            // 订阅确认（本地留痕，不进 Bus）
            es.addEventListener('connected', function (e) {
                try { self.ack = JSON.parse(e.data); } catch (err) { self.ack = { raw: e.data }; }
                self._log('会话订阅确认: ' + JSON.stringify(self.ack).slice(0, 160));
            });
            types.forEach(function (t) {
                es.addEventListener(t, function (e) {
                    self.received++;
                    self.lastEventAt = Date.now();
                    try { self._onEvent(t, e, self.conversationId); }
                    catch (err) { console.error('[ChatNext.ConvoStream] 分发失败 ' + t, err); }
                });
            });
        } catch (e) {
            this.lastError = 'create-failed:' + (e && e.message);
            this._log('会话订阅创建失败: ' + this.lastError);
            console.error('[ChatNext.ConvoStream] EventSource 创建失败', e);
        }
        return this;
    };

    ConvoStream.prototype.close = function (reason) {
        if (this._es) {
            try { this._es.close(); } catch (e) { /* ignore */ }
            this._log('会话订阅关闭: conv=' + this.conversationId + ' (' + (reason || '') + ')');
        }
        this._es = null;
        this.connected = false;
        this.ack = null;
        return this;
    };

    /** 可观可控：订阅状态（供诊断面板/自检） */
    ConvoStream.prototype.stat = function () {
        return {
            conversationId: this.conversationId,
            connected: this.connected,
            reconnects: this.reconnects,
            received: this.received,
            types: this.types().length,
            lastEventAt: this.lastEventAt,
            lastError: this.lastError,
            ackSessionId: this.ack ? this.ack.sessionId : null
        };
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.ConvoStream = ConvoStream;
})(window);
