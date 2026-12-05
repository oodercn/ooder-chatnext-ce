/**
 * chatnext-shared/core/plugins.js — 轻量插件/profile 装配（浏览器端）
 *
 * 页面只声明能力开关（`window.CHATNEXT_PROFILE.plugins`），具体实现由插件自注册：
 *   ChatNext.Plugins.register('usage', { defaultEnabled: true, create: function () { ... } });
 *   ChatNext.Plugins.enabled('usage');
 *
 * 口径（对齐 chatnext PluginResolver 的最小子集）：
 *   · 未声明 → 取插件 defaultEnabled；
 *   · true / 对象 → 启用（对象可带 options；`{enabled:false}` 显式关闭）；
 *   · false / 0 / '' → 关闭；
 *   · 解析结果惰性计算一次，避免脚本加载顺序问题。
 *
 * @since 1.0.0 (2026-11-17)
 */
(function (global) {
  'use strict';

  var CN = global.ChatNext = global.ChatNext || {};
  if (CN.Plugins) return;

  var registry = {};
  var active = {};
  var resolved = false;

  function declaredValue(spec, id) {
    if (!Object.prototype.hasOwnProperty.call(spec, id)) return null;   // 未声明
    var v = spec[id];
    if (!v) return false;
    if (typeof v === 'object') return v.enabled === false ? false : true;
    return true;
  }

  function resolve(profile) {
    profile = profile || global.CHATNEXT_PROFILE || {};
    var spec = (profile && profile.plugins) || {};
    active = {};
    Object.keys(registry).forEach(function (id) {
      var v = declaredValue(spec, id);
      var on = (v === null) ? registry[id].defaultEnabled === true : v;
      if (on) active[id] = true;
    });
    resolved = true;
    return active;
  }

  CN.Plugins = {
    version: '1.0.0',
    register: function (id, mod) {
      if (!id || !mod) return;
      registry[String(id)] = mod;
      resolved = false;                       // 新插件注册后重新解析
    },
    resolve: resolve,
    enabled: function (id) {
      if (!resolved) resolve();
      return !!active[String(id)];
    },
    registry: function () { return registry; },
    activePlugins: function () { if (!resolved) resolve(); return Object.keys(active); }
  };

  // 便捷别名（页面/验收脚本可直接用 ChatNextPlugins）
  global.ChatNextPlugins = CN.Plugins;
})(window);
