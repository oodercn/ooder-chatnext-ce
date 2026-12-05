/**
 * ★ 2026-10-01：左栏（唯一对话宿主）的**上下文徽标**（A2A 接收端）。
 *
 * <p>右栏设计器页经 {@code DesignerBridge} 上报 {@code context.record}，本件接收并渲染一个
 * 轻量徽标 —— 于是"对话在左、上下文在左，右栏只剩设计器"这一职责分离形态可被端到端验证。</p>
 *
 * <h3>对外 API（门禁读取，字段名不可改）</h3>
 * <pre>
 *   window.ChatNext.ContextBadge = { start(), stats(), render(text) }
 *   stats() -> { started, received, hasBadge }
 * </pre>
 *
 * <p>通道：同源 {@code BroadcastChannel('chatnext-a2a')}（经本地反代后左右已同源）。
 * 环境不支持时**如实报 started=false**，不伪造收到。</p>
 */
(function (global) {
  'use strict';

  var CHANNEL = 'chatnext-a2a';
  var state = { started: false, received: 0 };
  var badge = null;

  function stats() {
    return {
      started: state.started === true,
      received: state.received,
      hasBadge: !!badge
    };
  }

  /** 渲染（或更新）徽标。 */
  function render(text) {
    try {
      if (!badge) {
        badge = document.createElement('div');
        badge.id = 'cn-context-badge';
        badge.setAttribute('data-cn-badge', '1');
        badge.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:2147483000;'
          + 'max-width:280px;padding:4px 8px;border-radius:10px;'
          + 'background:rgba(0,0,0,.72);color:#fff;font:12px/1.4 system-ui,sans-serif;';
        (document.body || document.documentElement).appendChild(badge);
      }
      badge.textContent = text;
      badge.style.display = '';
    } catch (e) { /* 渲染失败不影响计数 */ }
  }

  function start() {
    if (state.started) { return; }
    try {
      if (global.BroadcastChannel) {
        var ch = new global.BroadcastChannel(CHANNEL);
        ch.onmessage = function (ev) {
          try {
            var d = ev && ev.data;
            if (!d) { return; }
            state.received++;
            var p = d.payload || {};
            render('上下文：' + (p.profile || p.url || d.action || 'a2a'));
          } catch (e) { /* 单条消息异常不影响后续接收 */ }
        };
        state.started = true;
      } else {
        // 不支持 ⇒ 保持 started=false（诚实，不假绿）
        state.started = false;
      }
    } catch (e) {
      state.started = false;
    }
  }

  global.ChatNext = global.ChatNext || {};
  global.ChatNext.ContextBadge = { start: start, stats: stats, render: render };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})(window);
