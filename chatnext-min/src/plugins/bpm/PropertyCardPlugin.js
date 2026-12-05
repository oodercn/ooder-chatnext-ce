/**
 * chatnext/plugins/bpm/PropertyCardPlugin.js — 属性建议卡（插件）
 *
 * ★ T10-6 B7b(2026-09-16)（内核污染 R4/R10/R13/R14）：把「属性建议卡」从内核装配链
 *   （原 `App.js#propertyCard` 装配点 + `App#applyPropertySuggestion` 拼业务指令 +
 *   `DocCtxDomain` 按名取 `ctx.ui.propertyCard`）下沉为**插件**：
 *   · 插件**自行**经统一装配器挂载 `ui/PropertySuggestCard` 到 `messages` 槽位；
 *   · 插件**自述订阅**（`flow_property_suggest` → 卡片 render）；
 *   · 「属性写回指令文本」（"把活动 X 的 Y 设为 Z"）与"填入输入框 + 发送"由**本插件**完成，
 *     内核只保留通用发送能力（`handles.send` / `handles.composer()`），不再拼任何业务句子；
 *   · 「哪个插件启用才有效」的展示策略注释归位到本文件（R13）。
 *
 * 写通道（与改造前 T10-4 同一口径，勿改）：卡片不直连画布 REST —— 只把建议拼成一条**对话指令**
 *   填入输入区并发送，由 LLM 在既有工具链路内调 `update_activity` 写回，画布由既有页面通道刷新。
 *
 * 启用口径（**与改造前逐项一致**）：
 *   · 装配：`profile.plugins.propertyCard`（未声明时由注册表 `defaultEnabled` 参与装配）；
 *   · 出卡：页面既有开关 `profile.propertyCard !== false`（default-on）—— 改造前三个 App 入口页
 *     （dev/chat/finance）**均默认出卡**（bpmview 走 MiniChat，无消息容器之外的产出面板）；
 *   · 依赖脚本未加载 → `onMissing:'silent'` 静默不出卡（与改造前一致），域自动回退"仅留痕"。
 *
 * 约束：IIFE + 挂 `ChatNext.Plugins.*`（非 ES module）；禁止原生弹窗；异常不静默（console 告警）。
 */
(function (global) {
    'use strict';

    var ID = 'propertyCard';
    var SLOT = 'propertyCard';

    /**
     * 建议值 → 指令文本片段（改造前 `App#_suggestionValueText` 逐字口径：
     * null → 'null'；undefined → '（空）'；对象/数组 → JSON；其余 → String）
     */
    function valueText(value) {
        if (value === null) return 'null';
        if (value === undefined) return '（空）';
        if (typeof value === 'object') {
            try { return JSON.stringify(value); } catch (e) { return String(value); }
        }
        return String(value);
    }

    /**
     * 指令文本（改造前 `App#applyPropertySuggestion` 的拼接口径，**逐字一致**）：
     *   `把活动 <activityId|当前活动> 的 <field|（未标注字段）> 设为 <valueText(value)>`
     */
    function instructionText(activityId, field, value) {
        var target = activityId || '当前活动';
        var name = field || '（未标注字段）';
        return '把活动 ' + target + ' 的 ' + name + ' 设为 ' + valueText(value);
    }

    var PropertyCardPlugin = {
        id: ID,

        /** ★ 注册表自述：未在 `profile.plugins` 声明该 id 的页面也参与装配（保持改造前行为） */
        defaultEnabled: true,

        instructionText: instructionText,        // 纯函数出口（自检/断言直接比对文本）

        create: function (options) {
            var opt = options || {};
            var flag = opt.flag || 'propertyCard';
            var flagMode = opt.flagMode || 'default-on';

            var inst = {
                id: ID,
                slots: {},

                /** ★ 声明式订阅：属性建议事件 → 卡片 render（实例取自本插件自述槽位） */
                subscribes: [
                    { event: 'flow_property_suggest', slot: SLOT, method: 'render' }
                ],

                /** 通用挂载钩子：显式开关判定 + 经**装配器**挂载卡片，并注入指令构造（onApply） */
                attach: function (handles) {
                    var h = handles || {};
                    var resolver = h.resolver;
                    if (!resolver) {
                        console.warn('[ChatNext.Plugins.propertyCard] 未取得装配器句柄 → 不出卡');
                        return this;
                    }
                    if (!resolver.isEnabled(flag, flagMode)) {
                        console.info('[ChatNext.Plugins.propertyCard] 已装配但未启用（profile.' + flag
                            + ' 关闭）→ 不出卡；域按"无插件消费者"留痕');
                        return this;
                    }
                    this.slots[SLOT] = resolver.mount(SLOT, {
                        flag: flag, flagMode: flagMode,
                        ctor: opt.ctor || global.ChatNext.PropertySuggestCard,
                        script: 'ui/PropertySuggestCard.js', elFirst: true,
                        mountPoint: { slot: 'messages' },
                        onMissing: 'silent',
                        options: {
                            /** 卡片「应用」→ 本插件拼指令并交给通用发送通道（内核不含业务文本） */
                            onApply: function (activityId, field, value) {
                                inst.apply(h, activityId, field, value);
                            }
                        }
                    });
                    return this;
                },

                /**
                 * 应用一条建议：拼指令 → 填入输入区并发送（改造前 `App#applyPropertySuggestion` 等价路径）。
                 * 无 composer 时退回通用发送（与改造前 `else this.send(text, this._intensity)` 同路）。
                 */
                apply: function (handles, activityId, field, value) {
                    var h = handles || {};
                    var target = activityId || '当前活动';
                    var name = field || '（未标注字段）';
                    var text = instructionText(activityId, field, value);
                    var c = (typeof h.composer === 'function') ? h.composer() : null;
                    if (c && typeof c.value === 'function' && typeof c.send === 'function') {
                        c.value(text);
                        c.send();           // 复用输入区发送链路（历史入栈 + 清空 + onSend）
                    } else if (typeof h.send === 'function') {
                        h.send(text);
                    } else {
                        console.warn('[ChatNext.Plugins.propertyCard] 缺少发送通道（composer/send）→ 指令未发送: '
                            + text);
                    }
                    console.info('[ChatNext] 应用属性建议: activity=' + target + ', field=' + name);
                    return text;
                }
            };
            return inst;
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Plugins = global.ChatNext.Plugins || {};
    global.ChatNext.Plugins[ID] = PropertyCardPlugin;
    global.ChatNext.Plugins.PropertyCardPlugin = PropertyCardPlugin;

    console.log('[ChatNext.Plugins] PropertyCardPlugin 已加载（id=' + ID + '）');
})(window);
