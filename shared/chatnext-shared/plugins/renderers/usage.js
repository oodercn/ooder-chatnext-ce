/**
 * chatnext-shared/plugins/renderers/usage.js — 用量分段渲染器（parts.type=usage）
 *
 * 演示"新增一种消息类型只加插件 + 事件"：页面壳只调用 Renderers.render(parts)。
 * 载荷：{type:'usage', model, tokens, latencyMs}
 *
 * @since 1.0.0 (2026-11-17)
 */
(function (global) {
  'use strict';

  var CN = global.ChatNext = global.ChatNext || {};
  if (!CN.Renderers) return;

  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function render(part) {
    var p = part || {};
    var bits = [];
    if (p.model) bits.push(String(p.model));
    if (p.tokens) bits.push(p.tokens + ' tokens');
    if (p.latencyMs) bits.push((Number(p.latencyMs) / 1000).toFixed(1) + 's');
    if (!bits.length) return '';
    return '<span class="msg-usage" title="模型 / 用量 / 耗时">'
      + esc(bits.join(' · ')) + '</span>';
  }

  CN.Renderers.register('usage', render, { priority: 10 });
  CN.Plugins && CN.Plugins.register('usage', {
    defaultEnabled: true,
    create: function () { return { render: render }; }
  });
})(window);
