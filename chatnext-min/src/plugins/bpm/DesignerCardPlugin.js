/**
 * chatnext/plugins/bpm/DesignerCardPlugin.js — 设计器产出卡（插件）
 *
 * ★ T10-6 B7b(2026-09-16)（内核污染 R3/R10/R13/R14）：把「设计器产出卡」从内核装配链
 *   （原 `App.js#designerCard` 装配点 + `DocCtxDomain` 按名取 `ctx.ui.designerCard`）下沉为**插件**：
 *   · 插件**自行**经统一装配器挂载 `ui/DesignerCard` 到 `messages` 槽位（内核不写死组件/挂载点）；
 *   · 插件**自述订阅**（`subscribes`），域只按事件名分派（见 `core/PluginResolver.js#PluginConsumers`）；
 *   · 「哪个插件启用才有效」的展示策略注释归位到本文件（注册表只留元数据，R13）。
 *
 * 展示策略（消费的 4 类事件，均只读）：
 *   | 事件 | 处理 | 说明 |
 *   |---|---|---|
 *   | `flow_designer_render` | `card.render(d, type)` | 出卡/原地更新（同 designerType+artifactPath 一张卡） |
 *   | `flow_designer_switch` | `card.markActive(d)` | 标记当前激活视图 |
 *   | `bpm_process_refresh`  | `card.onProcessRefresh(d)` | 画布已刷新 → 卡片提示"可刷新" |
 *   | `complete`             | 本插件 `onBpmActions(d)` | 载荷 `metadata.bpmActions` 非空 → 转发刷新提示（留痕由域完成） |
 *
 * 启用口径（**与改造前逐项一致**）：
 *   · 装配：`profile.plugins.designerCard`（未声明时由注册表 `defaultEnabled` 参与装配）；
 *   · 出卡：页面既有开关 `profile.designerCard !== false`（default-on），**语义不变**
 *     （dev-agent=true 出卡；chat/finance/bpmview=false 不出卡）；
 *   · 依赖脚本未加载（老页面）→ `onMissing:'silent'` 静默不出卡（与改造前一致），域自动回退"仅留痕"。
 *
 * 约束：IIFE + 挂 `ChatNext.Plugins.*`（非 ES module）；禁止原生弹窗；异常不静默（console 告警）。
 */
(function (global) {
    'use strict';

    var ID = 'designerCard';
    var SLOT = 'designerCard';        // 槽位名（内核只按名查插件自述的实例，不解释用途）

    var DesignerCardPlugin = {
        id: ID,

        /**
         * ★ 注册表自述：未在 `profile.plugins` 声明该 id 的页面也参与装配（保持改造前行为）。
         * 显式声明（`true` / 对象 / `false` / `{enabled:false}`）优先，见 `PluginResolver#resolve` ⑥。
         */
        defaultEnabled: true,

        create: function (options) {
            var opt = options || {};
            var flag = opt.flag || 'designerCard';       // 页面级开关字段（改造前既有，语义不变）
            var flagMode = opt.flagMode || 'default-on';

            return {
                id: ID,

                /** 槽位实例（由本插件在 attach 时经装配器挂载填充；内核按名回挂到 App，便于自检/诊断） */
                slots: {},

                /** ★ 声明式订阅：事件 → 调用哪个方法（`slot` 省略 = 调用插件实例自身的方法） */
                subscribes: [
                    { event: 'flow_designer_render', slot: SLOT, method: 'render' },
                    { event: 'flow_designer_switch', slot: SLOT, method: 'markActive' },
                    { event: 'bpm_process_refresh', slot: SLOT, method: 'onProcessRefresh' },
                    { event: 'complete', method: 'onBpmActions' }
                ],

                /**
                 * 通用挂载钩子：显式开关判定 + 经**装配器**挂载卡片（挂载点 = 消息容器槽位）。
                 * `opt.ctor` 可由宿主注入（自检/嵌入场景）；缺省取 `ChatNext.DesignerCard`（脚本未加载 → null）。
                 */
                attach: function (handles) {
                    var h = handles || {};
                    var resolver = h.resolver;
                    if (!resolver) {
                        console.warn('[ChatNext.Plugins.designerCard] 未取得装配器句柄 → 不出卡');
                        return this;
                    }
                    if (!resolver.isEnabled(flag, flagMode)) {
                        console.info('[ChatNext.Plugins.designerCard] 已装配但未启用（profile.' + flag
                            + ' 关闭）→ 不出卡；域按"无插件消费者"留痕');
                        return this;
                    }
                    this.slots[SLOT] = resolver.mount(SLOT, {
                        flag: flag, flagMode: flagMode,
                        ctor: opt.ctor || global.ChatNext.DesignerCard,
                        script: 'ui/DesignerCard.js', elFirst: true,
                        mountPoint: { slot: 'messages' },
                        onMissing: 'silent'          // 与改造前一致：脚本未加载 → 静默不出卡
                    });
                    return this;
                },

                /** `complete` 事件的插件侧处理（BPM 动作 → 转发画布刷新提示；无卡片/无动作 → 静默不干涉） */
                onBpmActions: function (d) {
                    var meta = d && d.metadata;
                    var actions = meta && meta.bpmActions;
                    if (!actions || !actions.length) return this;
                    var card = this.slots[SLOT];
                    if (card && typeof card.onProcessRefresh === 'function') {
                        card.onProcessRefresh(d);
                        return this;
                    }
                    console.info('[ChatNext.Plugins.designerCard] 收到动作但无卡片实例 → 不做画布刷新提示: count='
                        + actions.length);
                    return this;
                }
            };
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Plugins = global.ChatNext.Plugins || {};
    global.ChatNext.Plugins[ID] = DesignerCardPlugin;              // ① 按插件 id 注册
    global.ChatNext.Plugins.DesignerCardPlugin = DesignerCardPlugin;   // ② 具名导出（同一对象）

    console.log('[ChatNext.Plugins] DesignerCardPlugin 已加载（id=' + ID + '）');
})(window);
