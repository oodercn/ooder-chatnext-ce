/**
 * chatnext/plugins/views/DynamicGraphicsPlugin.js — **动态图形视图插件**
 *
 * 定位（2026-10-17）：
 *   把「图表/动态图形」从 DocPanel 内核分支下沉为**通用视图插件**：
 *   · 插件自述 `profile.plugins.dynamicGraphics`（注册表 `defaultEnabled=true`，未声明也参与）；
 *   · 插件在 `attach(handles)` 时经**通用视图扩展点** `handles.views.register('chart', renderer)`
 *     登记渲染器 —— 宿主（DocPanel）不认识 ECharts、不认识业务图表；
 *   · 渲染器本身是零依赖的 `ui/DynamicGraphics.js`（LLM spec → ECharts option 运行时编译）；
 *   · 插件缺席 / 脚本未加载 → DocPanel 回退内置 chart 渲染或文本降级（不静默丢内容）。
 *
 * 与事件域的关系：
 *   `docview_render` 的契约仍由 `DocCtxDomain` 持有（事件登记 + 留痕 + 调 DocPanel），
 *   本插件只负责"chart 这个 format 怎么画"，不抢事件分发，不产生双渲染。
 *
 * @since 2026-10-17（数据决策图集 · 动态图形插件化）
 */
(function (global) {
    'use strict';

    var ID = 'dynamicGraphics';

    var DynamicGraphicsPlugin = {
        id: ID,

        /**
         * 注册表自述：未在 `profile.plugins` 声明该 id 的页面也参与装配。
         * 对老页面无影响 —— 只有引入本脚本的页面才会注册；未引入则装配器告警跳过。
         */
        defaultEnabled: true,

        create: function (options) {
            var opt = options || {};
            var format = opt.format || 'chart';

            return {
                id: ID,

                /**
                 * 通用挂载钩子：只登记视图渲染器，不创建 DOM、不改 DocPanel 内部结构。
                 * 依赖缺失（DynamicGraphics.js 未加载 / 视图扩展点不可用）→ 明确告警并退出。
                 */
                attach: function (handles) {
                    var h = handles || {};
                    if (!h.views || typeof h.views.register !== 'function') {
                        console.warn('[ChatNext.Plugins.dynamicGraphics] 视图扩展点不可用（宿主未提供 handles.views）→ 图表走内置兜底');
                        return this;
                    }
                    var dg = global.ChatNext && global.ChatNext.DynamicGraphics;
                    if (!dg || typeof dg.render !== 'function') {
                        console.warn('[ChatNext.Plugins.dynamicGraphics] ui/DynamicGraphics.js 未加载 → 跳过注册');
                        return this;
                    }
                    h.views.register(format, function (host, content) {
                        return dg.render(host, content);
                    });
                    console.info('[ChatNext.Plugins.dynamicGraphics] 已注册视图渲染器: format=' + format);
                    return this;
                }
            };
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Plugins = global.ChatNext.Plugins || {};
    global.ChatNext.Plugins[ID] = DynamicGraphicsPlugin;
})(window);
