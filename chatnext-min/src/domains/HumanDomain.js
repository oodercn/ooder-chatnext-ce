/**
 * chatnext/domains/HumanDomain.js — 人工域（human_confirm / human_auto_passed / guard_escalation）
 * 职责：**只做入口归一**，状态与渲染由 HumanStore + ConfirmBar 独立管理（设计 §B2）。
 *   入口三处：① 本域 handler（SSE human_confirm）
 *            ② ToolDomain 的 tool_call(toolName=human_confirm)
 *            ③ ★ Q16（批次 B）：SSE guard_escalation（例外介入）→ 归一后复用确认卡管线
 *   统一收敛到 `ctx.human.receive(payload)`，避免旧架构的多处散落判定。
 *
 * ★ T10-6 B4(2026-09-15)：把**后端已下发**的办理人/待办字幕载荷透传进树节点 data，
 *   供 `ui/TimelineTree.js` 的人工页脚渲染（旧链 `_renderHumanFooter`/`_renderHumanBanner` 的等价面）。
 *   只透传、不兜底、不臆造：键名逐字取后端生产点（`HumanBehaviorAssembler` / `HumanBehaviorKeys`）——
 *   `approvers`（APPROVAL）、`delegateTargets`（DELEGATE）、`pausedSubtitle`、`autoPassedSubtitle`。
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};

    /** 透传键白名单（= 页脚渲染所需的人工载荷子集；后端不发则该键不进 data） */
    var ASSIGNEE_KEYS = ['approvers', 'delegateTargets', 'pausedSubtitle', 'autoPassedSubtitle'];

    /**
     * 把人工载荷子集并入节点 data（节点由 resolver 产出，域不另造 id 口径）。
     * 无节点（如 guard_escalation 被 resolver 判定 IGNORE）或载荷为空 → 无操作。
     */
    function attachAssignees(ctx, evt, node) {
        if (!node || !evt) return;
        var extra = null;
        for (var i = 0; i < ASSIGNEE_KEYS.length; i++) {
            var k = ASSIGNEE_KEYS[i];
            var v = evt[k];
            if (v === null || v === undefined || v === '') continue;
            if (Object.prototype.toString.call(v) === '[object Array]' && !v.length) continue;
            extra = extra || {};
            extra[k] = v;
        }
        if (!extra) return;
        var data = {};
        var base = node.data || {};
        for (var b in base) if (Object.prototype.hasOwnProperty.call(base, b)) data[b] = base[b];
        for (var e in extra) if (Object.prototype.hasOwnProperty.call(extra, e)) data[e] = extra[e];
        ctx.store.update(node.id, { data: data });
    }

    global.ChatNext.domains.human = {
        id: 'human', priority: 35,
        handlers: {
            human_confirm: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                var node = ctx.resolver.apply(ctx.store, type, d);
                attachAssignees(ctx, d, node);      // ★ T10-6 B4：办理人/待办字幕 → 节点 data
                ctx.human.receive(d);
            },
            human_auto_passed: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                /**
                 * ★ 2026-11-08（SSE 审计 H-4）：**异会话事件一律丢弃**。
                 *   证据：post/bpm-05（新会话）首屏收到上一会话 legacy-01 的人工门关闭事件
                 *   （confirmId=820233b8-…），把新会话渲染出"用户已确认意图 / 流程活动执行完成"。
                 *   该事件的流程实例属于别的会话，本会话既无卡片也无用户确认。
                 */
                if (ctx.human && typeof ctx.human.isForeign === 'function' && ctx.human.isForeign(d)) {
                    console.warn('[ChatNext.HumanDomain] 丢弃异会话 human_auto_passed: ' +
                        (d.confirmId || d.processInstId || ''));
                    return;
                }
                var node = ctx.resolver.apply(ctx.store, type, d);
                attachAssignees(ctx, d, node);      // ★ T10-6 B4：autoPassedSubtitle → 节点 data
                /**
                 * ★ 2026-11-08（SSE 审计 H-4）：判定"未确认即关闭"。
                 *   `AUTO_CANCELLED` 只在**用户从未操作过**该门时才算"未确认"；
                 *   用户本人确认后由流程收敛发出的同一事件，仍按"已确认"呈现。
                 */
                var hMode = String(d.humanMode || '').toUpperCase();
                var hCancelled = (hMode === 'AUTO_CANCELLED' || hMode === 'AUTO_REJECT' || hMode === 'CANCELLED');
                var hNode = ctx.human.find ? ctx.human.find(d) : null;
                var cancelled = hCancelled && !(hNode && hNode.userActed);
                if (node) {
                    var data = {};
                    for (var k in (node.data || {})) if (Object.prototype.hasOwnProperty.call(node.data, k)) data[k] = node.data[k];
                    data.autoMode = hMode;
                    data.autoMessage = d.message || '';
                    if (cancelled) data.autoCancelled = true;
                    ctx.store.update(node.id, { status: cancelled ? 'auto_cancelled' : 'auto_passed', data: data });
                }
                ctx.human.onAutoPassed(d);
            },
            /**
             * ★ 2026-11-08（H-2 前端接线）：人工门**失效但未确认**。
             *   生产者：SseEventPushListener.broadcastGatesInvalidated（`human_gate_invalidated`，
             *   载荷 stale=true / actionsDisabled=true / staleReason）。
             *   消费：只标注失效并禁用操作，**不建可点卡片**（与 human_auto_passed 的"已闭环"语义区分）。
             */
            human_gate_invalidated: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                if (ctx.human && typeof ctx.human.isForeign === 'function' && ctx.human.isForeign(d)) {
                    console.warn('[ChatNext.HumanDomain] 丢弃异会话 human_gate_invalidated: ' +
                        (d.confirmId || d.processInstId || ''));
                    return;
                }
                ctx.resolver.apply(ctx.store, type, d);
                ctx.human.onInvalidated(d);
            },
            /**
             * ★ Q16（批次 B，2026-09-12）：例外介入（`guard_escalation`）—— **复用确认卡渲染管线**。
             *
             * 载荷对齐（生产者 `SseEventPushListener.onGuardEscalation`，唯一 SSE 出口）：
             *   `confirmId`=介入活动实例ID、`processInstId`、`humanMode`=EXCEPTION_INTERVENTION、
             *   `pendingOperation`=INTERVENE_EXCEPTION、`availableOperations`（字符串或富对象数组）、
             *   `interventionActivityDefId`/`failedActivityId`、`guardPausedReason`/`guardPausedDetail`。
             *
             * 归一要点：`type` 固定为 CONFIRM（不进 NEVER_AUTO），靠 `humanMode=EXCEPTION_INTERVENTION`
             * 命中 `HumanStore.canAutoPass` 的 NEVER_AUTO_MODE → **永不自动放行**（例外介入必须人工决策）。
             * `availableOperations` **严格透传**（无下发即无按钮，不做本地兜底）。
             */
            guard_escalation: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                ctx.resolver.apply(ctx.store, type, d);
                ctx.human.receive({
                    confirmId: d.confirmId || d.processInstId || '',
                    processInstId: d.processInstId || '',
                    // 介入动作发生在 intervention 活动实例上，取其 def id 作为 activityId（与后端权限口径一致）
                    activityId: d.interventionActivityDefId || d.failedActivityId || '',
                    activityInstId: d.interventionActivityId || d.activityInstId || '',
                    type: 'CONFIRM',
                    humanMode: d.humanMode || 'EXCEPTION_INTERVENTION',
                    uiType: d.humanModeUiType || 'exception_panel',
                    message: d.message || '流程出现阻断，请人工介入决策',
                    displayName: d.failedActivityName || d.failedActivityId || '例外介入',
                    pendingOperation: d.pendingOperation || 'INTERVENE_EXCEPTION',
                    availableOperations: d.availableOperations || [],
                    meta: {
                        guardPausedReason: d.guardPausedReason || '',
                        guardPausedDetail: d.guardPausedDetail || '',
                        reasonCode: d.reasonCode || '',
                        globalBackwardCount: d.globalBackwardCount,
                        interventionActivityId: d.interventionActivityId || ''
                    }
                });
            }
        }
    };
})(window);
