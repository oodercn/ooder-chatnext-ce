/**
 * chatnext/core/Transport.js — 流会话传输层（多会话版 · P0-3）
 *
 * 与旧架构差异：
 *   - 旧：包装 window.EventSource 全局接管，旧模块再创建实例时被动登记；
 *   - 新：**由本层主动创建流会话**（GET EventSource / POST fetch-stream），
 *         返回统一 emitter（addEventListener/close），生命周期全部可观测。
 *
 * ★ P0-3 多会话并发：
 *   - 按 conversationId 维护**多条并存流**（`_streams`），互不干扰；
 *   - `open()` 只 supersede **同一会话**的旧流，不再全局单流（原先切会话会杀掉别的会话在跑的流）；
 *   - `close(convoId)` 精确关闭；`stat()` 可观测全部在跑会话。
 *
 * 关键规则：
 *   - 参数字符串 > 1000 字符时改走 POST（避免 Tomcat URI 长度限制）；
 *   - 一次性流：**禁止 EventSource 自动重连**（重连会向后端重复发起同一请求 → 重复执行流程）。
 *
 * @since 2026-09-11（多会话版）
 */
(function (global) {
    'use strict';

    var POST_THRESHOLD = 1000;
    var STREAM_PATH = '/api/studio/chat/stream';
    var DEFAULT_KEY = '__default__';

    function Transport(options) {
        this.options = options || {};
        this._streams = {};        // convoKey -> emitter
        this._lifecycle = [];
        this._maxLog = 200;
    }

    Transport.prototype._key = function (convoId) { return convoId || DEFAULT_KEY; };

    /**
     * ★ 从请求参数串中解析 conversationId，作为流会话 key。
     * 这样调用方无需额外传参（`open(params, hooks)` 也能按会话隔离），
     * 避免"忘记传 convoId → 所有会话共用 __default__ key"导致的串会话。
     */
    Transport.prototype._convoFromParams = function (params) {
        if (!params) return '';
        var m = /(?:^|&)conversationId=([^&]*)/.exec(params);
        if (!m) return '';
        try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
    };

    Transport.prototype._record = function (phase, info) {
        this._lifecycle.push({ phase: phase, at: Date.now(), info: String(info || '').slice(0, 160) });
        if (this._lifecycle.length > this._maxLog) this._lifecycle.shift();
        if (!this.options.silent) {
            try { console.debug('[ChatNext.Transport] ' + phase + ' ' + (info || '')); } catch (e) { }
        }
    };

    /** 关闭指定会话的流（幂等） */
    Transport.prototype.close = function (convoId, reason) {
        var key = this._key(convoId);
        var em = this._streams[key];
        if (em) {
            try { em.close(); } catch (e) { /* ignore */ }
            delete this._streams[key];
            this._record('closed', key + ' ' + (reason || ''));
        }
        return this;
    };

    /** 关闭全部流（页面卸载/停止时用） */
    Transport.prototype.closeAll = function (reason) {
        var self = this;
        Object.keys(this._streams).forEach(function (k) { self.close(k, reason); });
        return this;
    };

    /** 指定会话是否有存活流 */
    Transport.prototype.alive = function (convoId) {
        return !!this._streams[this._key(convoId)];
    };

    /** 在跑的会话列表 */
    Transport.prototype.activeConversations = function () { return Object.keys(this._streams); };

    /**
     * 开启流会话（按会话隔离）。
     * @param params   已 encode 的查询串（不含 '?'）
     * @param hooks    {onOpen,onError,onClose}
     * @param convoId  所属会话（缺省 __default__）
     */
    Transport.prototype.open = function (params, hooks, convoId) {
        hooks = hooks || {};
        var key = this._key(convoId || this._convoFromParams(params));   // ★ 优先显式 convoId，其次从 params 解析
        this.close(key, 'superseded');          // ★ 只关闭同会话旧流
        var usePost = params && params.length > POST_THRESHOLD;
        var emitter = usePost ? this._openPost(params, hooks) : this._openGet(params, hooks);
        this._streams[key] = emitter;
        this._record('created', (usePost ? 'POST ' : 'GET ') + key + ' ' + emitter.url);
        return emitter;
    };

    /* ---------------- GET：标准 EventSource ---------------- */
    Transport.prototype._openGet = function (params, hooks) {
        var url = STREAM_PATH + '?' + params;
        // ★ G1(2026-10-31)：EventSource 无法带自定义头 ⇒ 把工程/租户作用域拼进查询串。
        //   后端 `/stream` 据此把本轮工具调用默认打到**该工程绑定的沙箱实例**（P2 寻址）。
        //   未加载 project-context.js / 无作用域时 URL 原样返回（行为与改造前一致）。
        try {
            if (global.ProjectContext && typeof global.ProjectContext.applyToUrl === 'function') {
                url = global.ProjectContext.applyToUrl(url);
            }
        } catch (e) { /* 作用域拼接失败不得影响开流 */ }
        var es = new EventSource(url);
        var ended = false;
        es.addEventListener('open', function () { hooks.onOpen && hooks.onOpen(); });
        // ★ 一次性流：禁止 EventSource 自动重连（重连会向后端重复发起同一请求 → 重复执行流程）
        es.addEventListener('error', function () {
            if (ended) return;
            ended = true;
            try { es.close(); } catch (e) { /* ignore */ }
            hooks.onError && hooks.onError('sse-error');
        });
        return es;
    };

    /* ---------------- POST：fetch + ReadableStream SSE 解析 ---------------- */

    /**
     * ★ 2026-09-16 修复：query 串 → JSON 对象
     *   后端 `POST /api/studio/chat/stream` 的签名是 `@RequestBody(required=false) Map<String,String> body`
     *   （见 StudioChatSseController.streamMessagePost），即**要求 JSON 对象体**；
     *   而此处原先发的是 `application/x-www-form-urlencoded` + encode 过的查询串 →
     *   Spring 无对应转换器 → 恒返回 **HTTP 415**，表现为对话报「流连接中断：HTTP 415」。
     *   影响面：凡 params > POST_THRESHOLD(1000) 的发送全部失败 —— 典型是 BPM 工作台的对话
     *   （context 带 activities[]/routes[] 必然超长），以及带 kbReferences 的检索增强发送。
     *   这里改为 JSON 下发；各字段仍是"已 encode 的字符串"，与 GET 版口径一致（服务端按 String 读）。
     */
    Transport.prototype._paramsToObject = function (params) {
        var out = {};
        String(params == null ? '' : params).split('&').forEach(function (kv) {
            if (!kv) return;
            var i = kv.indexOf('=');
            var k = i >= 0 ? kv.substring(0, i) : kv;
            var v = i >= 0 ? kv.substring(i + 1) : '';
            try { out[decodeURIComponent(k)] = decodeURIComponent(v); }
            catch (e) { out[k] = v; }      // 非法转义时保持原样，绝不因解析失败丢参数
        });
        return out;
    };

    Transport.prototype._openPost = function (params, hooks) {
        var listeners = {};
        var closed = false;
        var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;

        var emitter = {
            url: STREAM_PATH + ' (POST)',
            addEventListener: function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
            close: function () { closed = true; if (ctrl) { try { ctrl.abort(); } catch (e) { } } }
        };
        var fire = function (type, data) {
            (listeners[type] || []).forEach(function (fn) { fn({ data: data }); });
        };

        fetch(STREAM_PATH, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json;charset=UTF-8', 'Accept': 'text/event-stream' },
            credentials: 'same-origin',
            body: JSON.stringify(this._paramsToObject(params)),
            signal: ctrl ? ctrl.signal : undefined
        }).then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            hooks.onOpen && hooks.onOpen();
            var reader = res.body.getReader();
            var decoder = new TextDecoder('utf-8');
            var buf = '';
            var evType = 'message', dataLines = [];
            var pump = function () {
                return reader.read().then(function (r) {
                    if (r.done || closed) { hooks.onClose && hooks.onClose(); return; }
                    buf += decoder.decode(r.value, { stream: true });
                    var lines = buf.split(/\r?\n/);
                    buf = lines.pop();
                    lines.forEach(function (ln) {
                        if (ln === '') {
                            if (dataLines.length) { fire(evType, dataLines.join('\n')); }
                            evType = 'message'; dataLines = [];
                            return;
                        }
                        if (ln.charAt(0) === ':') return;                     // 注释/心跳
                        if (ln.indexOf('event:') === 0) { evType = ln.slice(6).trim(); return; }
                        if (ln.indexOf('data:') === 0) { dataLines.push(ln.slice(5).replace(/^ /, '')); return; }
                    });
                    return pump();
                });
            };
            return pump();
        }).catch(function (e) {
            if (!closed) hooks.onError && hooks.onError(e.message || String(e));
        });

        return emitter;
    };

    Transport.prototype.stat = function () {
        return {
            streams: Object.keys(this._streams),
            count: Object.keys(this._streams).length,
            lifecycle: this._lifecycle.slice(-20)
        };
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Transport = Transport;
})(window);
