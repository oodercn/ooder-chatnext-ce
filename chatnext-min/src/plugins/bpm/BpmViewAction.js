/**
 * chatnext/plugins/bpm/BpmViewAction.js — 时间轴「在流程视图查看」扩展动作（插件）
 *
 * ★ T10-6 B7b(2026-09-16)（内核污染 R3）：把「BPM 页面 URL + 流程实例语义」从内核
 *   （原 `App.js` 的 `openBpmView()` 拼 `bpmview.html?processInstId=…` + 时间轴 `onOpenBpmView` 注入）
 *   下沉为**插件**：
 *   · 内核只提供**通用**的「时间轴扩展动作」槽位（`App#registerTimelineAction` / `TimelineTree#setActions`）；
 *   · 按钮文案/图标/URL/参数拼装全部在本插件；内核不含页面名与实例参数；
 *   · 未注册扩展动作时时间轴**不渲染**该按钮（内核默认只见内置动作：检查点 / 暂停 / 恢复 / 终止）。
 *
 * 行为等价（改造前 → 改造后）：
 *   · 按钮：`data-tl-action="bpmview"`、文案「BPM 视图」、图标 `ri-flow-chart`、
 *     title「在 BPM 视图查看（独立页）」，且**排在扩展位首位**（改造前位于检查点之前）→ 逐字一致；
 *   · 点击：取当前流程实例（无则空串）→ 打开 `bpmview.html`（带 `processInstId` 时附查询参数）；
 *     打不开 → 时间轴内联提示（禁止原生弹窗）；
 *   · 启用范围：改造前该按钮在**三个 App 入口页**（dev/chat/finance）恒在（与 profile 无关）→
 *     本插件在三个 profile 的 `plugins` 中显式开启（bpmview 走 MiniChat，无时间轴）。
 *
 * 约束：IIFE + 挂 `ChatNext.Plugins.*`（非 ES module）；禁止原生弹窗；异常不静默（console 告警）。
 */
(function (global) {
    'use strict';

    var ID = 'bpmView';
    /**
     * ★ 入口闭环 T3(2026-09-24)：页面标签改为**独立工作流设计器** `bpm-workbench.html`。
     *
     * 改造前指向 `bpmview.html`（iframe 只读深链壳，`:62` 内嵌 `/OOD#/mode/architect#/view/bpm`，
     * 只能看不能改）；改造后指向唯一的完整设计器页（画布 + 流程树 + 属性面板 + WS 写通道，可编辑落库）。
     */
    var PAGE = 'bpm-workbench.html';

    var BpmViewAction = {
        id: ID,

        /**
         * 打开流程独立视图（★ 改造前 `App#openBpmView` 的同口径实现）。
         * @param {string} [processInstId] 流程实例 ID；缺省取事件树当前流程实例
         * @param {Object} [app] 应用句柄（`{state, notice}`；缺省仅按传入实例跳转）
         * @return {string} 实际打开的 URL（便于自检断言）
         */
        openBpmView: function (processInstId, app, processDefId) {
            var a = app || {};
            var st = (a.state && a.state.flow) || {};
            var pid = processInstId || st.processInstId || '';
            /**
             * ★ T2/T4 协同：`processDefId` 优先（画布可直接加载），`processInstId` 一并带上
             * （供上下文下发 `bpmProcessInstId` 定位运行实例与产物）。
             * 仅带 `processInstId` 时，由**页面**调 `GET /api/bpm/orchestration/resolve` 自解析
             * —— 这里不做异步反查：`window.open` 必须在用户手势内同步调用，否则被弹窗拦截。
             */
            var defId = processDefId || (a.state && a.state.processDefId) || '';
            var qs = [];
            if (defId) qs.push('processDefId=' + encodeURIComponent(defId));
            if (pid) qs.push('processInstId=' + encodeURIComponent(pid));
            var url = PAGE + (qs.length ? ('?' + qs.join('&')) : '');
            try {
                var w = global.open(url, '_blank');
                if (w) { try { w.opener = null; } catch (e) { /* 老浏览器忽略 */ } }
                console.log('[ChatNext] 打开 BPM 视图: ' + url);
            } catch (e) {
                console.warn('[ChatNext] 打开 BPM 视图失败: ' + e.message + ' url=' + url);
                if (typeof a.notice === 'function') a.notice('打开 BPM 视图失败：' + e.message);
            }
            return url;
        },

        create: function (options) {
            var opt = options || {};
            var plugin = this;

            return {
                id: ID,

                /** 打开流程独立视图（供宿主/自检直接调用；`processInstId` 缺省取当前流程实例） */
                openBpmView: function (processInstId, processDefId) {
                    return plugin.openBpmView(processInstId, opt.app, processDefId);
                },

                /** 通用挂载钩子：注册时间轴扩展动作（内核只渲染按钮并回调 id） */
                attach: function (handles) {
                    var h = handles || {};
                    if (typeof h.registerTimelineAction !== 'function') {
                        console.warn('[ChatNext.Plugins.bpmView] 宿主未提供 registerTimelineAction → 时间轴无该按钮');
                        return this;
                    }
                    h.registerTimelineAction({
                        id: 'bpmview',
                        label: 'BPM 视图',
                        icon: 'ri-flow-chart',
                        title: '在 BPM 视图查看（独立页）',
                        handler: function (info) {
                            var i = info || {};
                            plugin.openBpmView(i.processInstId, {
                                state: i.state,
                                processDefId: i.processDefId || '',
                                notice: (typeof h.notice === 'function') ? h.notice : null
                            }, i.processDefId);
                        }
                    });
                    return this;
                }
            };
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Plugins = global.ChatNext.Plugins || {};
    global.ChatNext.Plugins[ID] = BpmViewAction;
    global.ChatNext.Plugins.BpmViewAction = BpmViewAction;

    console.log('[ChatNext.Plugins] BpmViewAction 已加载（id=' + ID + '）');
})(window);
