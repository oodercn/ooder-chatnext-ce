/**
 * chatnext/core/WorkbenchStream.js — 工作台事件通道（G3-c 扩展）
 *
 * 与 chat 流**分离的第二条 SSE**：
 *   GET /api/workbench/events/stream   （长连接；后端 EventSseBridge.broadcast 推送）
 *
 * 与 chat 流的关键差异（因此单独成类，不塞进 Transport）：
 *   1. **不按会话路由**：全局广播，scope 固定 `{conversationId:''}`，由 Bus 统一分发；
 *   2. **允许断线重连**：长连接多事件语义（chat 流是一次性、禁止重连）；
 *   3. **只订阅 wb 域类型**（不含 agent_message，避免与 chat 流重复消费）；
 *   4. 后端 `createEmitter` 会在连接建立时**回放最近 100 条历史**（EventSseBridge.java#L94-L103），
 *      故前端无需额外拉取 /recent-events 补种。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';
    var ET = global.ChatNext.EventTypes;

    var WB_URL = '/api/workbench/events/stream';

    function WorkbenchStream(options) {
        options = options || {};
        this.url = options.url || WB_URL;
        this._onEvent = options.onEvent || function () { };
        this._log = options.log || function () { };
        this._es = null;
        this.connected = false;
        this.reconnects = 0;
        this.received = 0;
    }

    /** wb 域类型清单（由注册表派生，避免手工维护两份） */
    WorkbenchStream.prototype.types = function () {
        try { return (ET.byDomain()['wb'] || []).slice(); } catch (e) { return []; }
    };

    WorkbenchStream.prototype.start = function () {
        var self = this;
        if (this._es) return this;
        var types = this.types();
        if (!types.length) { this._log('wb 域无注册类型，跳过'); return this; }
        try {
            var es = new EventSource(this.url);
            this._es = es;
            es.addEventListener('open', function () {
                self.connected = true;
                self._log('workbench 流已连接（监听 ' + types.length + ' 类）');
            });
            es.addEventListener('error', function () {
                // ★ 长连接：交由 EventSource 自动重连（不 close）
                if (self.connected) { self.connected = false; self.reconnects++; }
                self._log('workbench 流断开（浏览器将自动重连）');
            });
            types.forEach(function (t) {
                es.addEventListener(t, function (e) {
                    self.received++;
                    try { self._onEvent(t, e); }
                    catch (err) { console.error('[ChatNext.WorkbenchStream] 分发失败 ' + t, err); }
                });
            });
        } catch (e) {
            this._log('workbench 流创建失败: ' + e.message);
            console.error('[ChatNext.WorkbenchStream] EventSource 创建失败', e);
        }
        return this;
    };

    WorkbenchStream.prototype.stop = function () {
        if (this._es) { try { this._es.close(); } catch (e) { /* ignore */ } }
        this._es = null;
        this.connected = false;
        return this;
    };

    WorkbenchStream.prototype.stat = function () {
        return { url: this.url, connected: this.connected, reconnects: this.reconnects,
                 received: this.received, types: this.types().length };
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.WorkbenchStream = WorkbenchStream;
})(window);
