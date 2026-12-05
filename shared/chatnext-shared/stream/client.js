/**
 * chatnext-shared/stream/client.js — SSE 流式客户端（统一解析 + 事件分派）
 *
 * 替代各页面/各插件各自实现的 fetch + 手工拆包逻辑：
 *   · 事件名来自 `contract/events.js`，未知事件只告警一次（不静默、不影响主链）；
 *   · 统一处理 `delta/done/error` 语义：delta 回调增量，done 解析 Promise，error 拒绝；
 *   · 支持自定义 headers（鉴权/租户）与 AbortSignal（页面卸载可中止）。
 *
 * 用法：
 *   ChatNextStream.post('/api/.../messages/stream',
 *     {headers: {'X-Edu-Token': token}, body: {content: '...'}},
 *     {onDelta: function (text) {}, onEvent: function (name, payload) {}}
 *   ).then(function (done) { ... }).catch(function (err) { ... });
 *
 * @since 1.0.0 (2026-11-17)
 */
(function (global) {
  'use strict';

  var EV = global.ChatNextEvents || {};
  var NAMES = EV.names || { DELTA: 'delta', DONE: 'done', ERROR: 'error' };
  var warned = {};

  function warnUnknown(name) {
    if (!name || warned[name]) return;
    warned[name] = 1;
    try { console.warn('[ChatNextStream] 未登记的事件名（按通用事件透传）: ' + name); } catch (e) { /* ignore */ }
  }

  function post(path, opts, handlers) {
    if (typeof opts === 'function') { handlers = opts; opts = {}; }
    opts = opts || {};
    handlers = handlers || {};
    var headers = Object.assign({
      'Content-Type': 'application/json',
      'Accept': 'text/event-stream'
    }, opts.headers || {});
    var body = opts.body;
    if (body !== undefined && body !== null && typeof body !== 'string') {
      body = JSON.stringify(body);
    }
    return fetch(path, {
      method: opts.method || 'POST',
      headers: headers,
      body: body,
      signal: opts.signal
    }).then(function (resp) {
      if (!resp.ok || !resp.body) {
        return resp.text().then(function (text) {
          var msg = 'HTTP ' + resp.status;
          try {
            var j = JSON.parse(text);
            if (j && j.message) msg = j.message;
          } catch (e) { /* 非 JSON 错误体 */ }
          throw new Error(msg);
        });
      }
      var reader = resp.body.getReader();
      var decoder = new TextDecoder('utf-8');
      var buf = '', event = '', data = [], donePayload = null, failure = null;
      // ★ 增量批处理：同一帧内的多个 delta 合并为一次 onDelta（rAF；无 rAF 退化为 16ms）
      var pendingText = '';
      var flushHandle = null;
      var hasRaf = (typeof global.requestAnimationFrame === 'function');
      function flushDelta() {
        flushHandle = null;
        if (!pendingText) return;
        var text = pendingText;
        pendingText = '';
        if (typeof handlers.onDelta === 'function') handlers.onDelta(text);
      }
      function scheduleDelta(text) {
        pendingText += text;
        if (flushHandle !== null) return;
        flushHandle = hasRaf
          ? global.requestAnimationFrame(flushDelta)
          : setTimeout(flushDelta, 16);
      }

      function dispatch() {
        if (!data.length) { event = ''; return; }
        var raw = data.join('\n');
        data = [];
        var payload = null;
        try { payload = JSON.parse(raw); } catch (e) { payload = null; }
        var name = EV.alias ? EV.alias(event) : event;
        if (name !== NAMES.DELTA && name !== NAMES.DONE && name !== NAMES.ERROR
            && EV.isKnown && !EV.isKnown(name)) {
          warnUnknown(name);
        }
        if (name === NAMES.DELTA) {
          if (payload && payload.content) {
            scheduleDelta(payload.content);
          }
        } else if (name === NAMES.DONE) {
          flushDelta();
          donePayload = payload || {};
        } else if (name === NAMES.ERROR) {
          flushDelta();
          failure = new Error((payload && payload.message) || '流式回复失败');
          failure.payload = payload;
        }
        if (typeof handlers.onEvent === 'function') {
          handlers.onEvent(name, payload || {});
        }
        event = '';
      }

      function pump() {
        return reader.read().then(function (r) {
          if (r.done || failure) return null;
          buf += decoder.decode(r.value, {stream: true});
          var idx;
          while ((idx = buf.indexOf('\n')) >= 0) {
            var line = buf.slice(0, idx);
            buf = buf.slice(idx + 1);
            if (line.endsWith('\r')) line = line.slice(0, -1);
            if (line === '') { dispatch(); continue; }
            if (line.indexOf('event:') === 0) event = line.slice(6).trim();
            else if (line.indexOf('data:') === 0) data.push(line.slice(5).trim());
          }
          return pump();
        });
      }

      return pump().then(function () {
        dispatch();
        flushDelta();
        if (failure) {
          try { reader.cancel(); } catch (e) { /* 已断开 */ }
          throw failure;
        }
        if (!donePayload) {
          throw new Error('流式响应结束但未收到 done 事件');
        }
        return donePayload;
      });
    });
  }

  global.ChatNextStream = {
    version: '1.0.0',
    post: post
  };

  if (global.ChatNext && global.ChatNext.Plugins) {
    global.ChatNext.Plugins.register('stream', {
      defaultEnabled: true,
      create: function () { return global.ChatNextStream; }
    });
  }
})(window);
