/**
 * chatnext-shared/ui/renderers.js — 消息分段渲染器注册表
 *
 * 目标：新增一种消息类型 = 注册一个 renderer，页面壳不感知类型。
 *   ChatNext.Renderers.register('tool', fn, {priority: 20});
 *   var html = ChatNext.Renderers.render(parts, ctx);       // 按 priority 输出各分段
 *   var one  = ChatNext.Renderers.renderOne('usage', part); // 单段渲染（实时事件用）
 *
 * 未知类型：告警一次后跳过（不静默，也不阻断其它分段）。
 *
 * @since 1.0.0 (2026-11-17)
 */
(function (global) {
  'use strict';

  var CN = global.ChatNext = global.ChatNext || {};
  if (CN.Renderers) return;

  var map = {};
  var warned = {};

  function warn(type) {
    if (warned[type]) return;
    warned[type] = 1;
    try { console.warn('[ChatNext.Renderers] 未注册的分段类型（已跳过）: ' + type); } catch (e) { /* ignore */ }
  }

  function renderOne(type, part, ctx) {
    var entry = map[type];
    if (!entry || typeof entry.fn !== 'function') {
      warn(type);
      return '';
    }
    try {
      return entry.fn(part || {}, ctx || {}) || '';
    } catch (e) {
      try { console.warn('[ChatNext.Renderers] 渲染失败 type=' + type + ': ' + ((e && e.message) || e)); } catch (e2) { /* ignore */ }
      return '';
    }
  }

  CN.Renderers = {
    version: '1.0.0',
    register: function (type, fn, opts) {
      if (!type || typeof fn !== 'function') return;
      map[String(type)] = { fn: fn, priority: (opts && opts.priority) || 0 };
    },
    renderOne: renderOne,
    /** parts 中 type=text 由业务侧正文渲染负责，这里只处理非正文分段。 */
    render: function (parts, ctx) {
      var list = (parts || []).filter(function (p) { return p && p.type && p.type !== 'text'; });
      list.sort(function (a, b) {
        var pa = (map[a.type] && map[a.type].priority) || 0;
        var pb = (map[b.type] && map[b.type].priority) || 0;
        return pa - pb;
      });
      var out = '';
      for (var i = 0; i < list.length; i++) {
        out += renderOne(list[i].type, list[i], ctx);
      }
      return out;
    },
    types: function () { return Object.keys(map); }
  };
})(window);
