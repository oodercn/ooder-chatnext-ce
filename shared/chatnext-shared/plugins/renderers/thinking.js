/**
 * chatnext-shared/plugins/renderers/thinking.js — 思考过程分段渲染器（parts.type=thinking）
 *
 * 通用能力：折叠块 + 纯文本（转义），不含任何业务名词。
 * 载荷：{type:'thinking', text}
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
    var text = (part && part.text) || '';
    if (!String(text).trim()) return '';
    return '<details class="think-block"><summary>思考过程</summary>'
      + '<div class="think-body">' + esc(text) + '</div></details>';
  }

  CN.Renderers.register('thinking', render, { priority: 30 });
  CN.Plugins && CN.Plugins.register('thinking', {
    defaultEnabled: true,
    create: function () { return { render: render }; }
  });
})(window);
