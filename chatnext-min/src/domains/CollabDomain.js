/**
 * chatnext/domains/CollabDomain.js — 协作域（im_shell_update / collab_request）
 *
 * 职责（G3-2 对齐 /OOD）：
 *   1. `im_shell_update`：会话壳变化 → 左侧列表卡片 **patch**（不重排，防闪屏）；
 *      若为**前台会话**且外部写入（message_ref/binding/process_state）→ **防抖重载消息尾**
 *      （旧 NlpChatInlineNetwork.js#L3820 同语义：自身流式中不刷新，避免自回声）。
 *   2. `collab_request`：被邀请人弹**协作邀请条**（旧 NlpChatInline.js#L1401 `_showCollabInvite`，
 *      localStorage 去重键 convId|operator|type）；接受 → 刷新工作项列表。
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};

    /** 外部写入类型（仅这些才触发前台消息尾刷新） */
    var RELOAD_TYPES = ['message_ref', 'binding', 'process_state'];
    var RELOAD_DEBOUNCE_MS = 600;
    var _reloadTimer = null;      // 模块级防抖（同页单例）

    function handleImShell(ctx, d) {
        if (!d || !d.convId) return;
        if (RELOAD_TYPES.indexOf(d.type) < 0) return;
        if (ctx.meta && ctx.meta.isForeground && !ctx.meta.isForeground(d.convId)) return;   // 只刷新前台会话
        if (ctx.isBusy && ctx.isBusy()) return;                                              // 自身流式中不打扰
        if (_reloadTimer) clearTimeout(_reloadTimer);
        _reloadTimer = setTimeout(function () {
            _reloadTimer = null;
            if (ctx.reloadHistory) {
                ctx.reloadHistory(d.convId);
                console.info('[ChatNext.CollabDomain] im_shell_update 前台重载消息尾: ' + d.convId);
            }
        }, RELOAD_DEBOUNCE_MS);
    }

    global.ChatNext.domains.collab = {
        id: 'collab', priority: 50,
        handlers: {
            im_shell_update: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                ctx.state.collab.imShell = d;
                ctx.resolver.apply(ctx.store, type, d);
                if (d.convId) {
                    ctx.ui.convoList.patch(d.convId, {
                        state: d.state || d.type || '',
                        title: d.title || undefined,
                        summary: d.summary || undefined
                    });
                }
                handleImShell(ctx, d);      // ★ G3-2：前台外部写入 → 防抖重载
            },

            // ★ G3-2：邀请条（与 agent 域并存消费：agent 域记录轨迹，本域负责交互）
            collab_request: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                if (!d || !d.convId) return;
                if (ctx.ui && ctx.ui.collabView) {
                    ctx.ui.collabView.showInvite(d, function () {
                        if (ctx.reloadWorklist) ctx.reloadWorklist();
                    });
                }
            }
        }
    };
})(window);
