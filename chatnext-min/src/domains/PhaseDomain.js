/**
 * chatnext/domains/PhaseDomain.js — 阶段域（phase_started/paused/advanced/closed/rolled_back/summary）
 * 职责：阶段轨迹维护 + 树节点构建 + 任务面板阶段标签。
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};

    function p(ctx) { return ctx.state.phase; }

    function trace(ctx, entry) {
        p(ctx).trace.push(entry);
        if (p(ctx).trace.length > 200) p(ctx).trace.shift();
    }

    global.ChatNext.domains.phase = {
        id: 'phase', priority: 40,
        handlers: {
            phase_started: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                p(ctx).current = d.phaseId || '';
                trace(ctx, { at: Date.now(), ev: 'started', phaseId: d.phaseId || '', name: d.displayName || '' });
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.taskPanel.phaseTrail(d.phaseId || '', d.displayName || '', d.order, d.attempt);
            },
            phase_advanced: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                p(ctx).advanced++;
                p(ctx).current = d.toPhaseId || d.phaseId || p(ctx).current;
                trace(ctx, { at: Date.now(), ev: 'advanced', to: d.toPhaseId || '' });
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.taskPanel.phaseTrail(d.toPhaseId || d.phaseId || '', d.displayName || '', d.order, d.attempt);
            },
            phase_paused: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                trace(ctx, { at: Date.now(), ev: 'paused', phaseId: d.phaseId || p(ctx).current });
                ctx.resolver.apply(ctx.store, type, d);
            },
            phase_closed: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                p(ctx).closed++;
                trace(ctx, { at: Date.now(), ev: 'closed', phaseId: d.phaseId || p(ctx).current });
                ctx.resolver.apply(ctx.store, type, d);
            },
            phase_rolled_back: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                p(ctx).current = d.toPhaseId || d.phaseId || p(ctx).current;
                trace(ctx, { at: Date.now(), ev: 'rolled_back', phaseId: d.phaseId || p(ctx).current });
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.taskPanel.phaseTrail(d.toPhaseId || d.phaseId || '', d.displayName || '', d.order, d.attempt);
            },
            phase_summary: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                p(ctx).summary = d;
                ctx.resolver.apply(ctx.store, type, d);
            },
            // ★ P2-2：断线重连后服务端补发的阶段快照 —— 把 UI 纠正到真实阶段，不新增推进计数
            phase_snapshot: function (ctx, d, type) {
                p(ctx).current = d.phaseId || '';
                p(ctx).snapshot = d;
                trace(ctx, {
                    at: Date.now(), ev: 'snapshot',
                    phaseId: d.phaseId || '', name: d.displayName || '',
                    attempt: d.attempt, devLoopId: d.devLoopId || ''
                });
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.taskPanel.phaseTrail(d.phaseId || '', d.displayName || '', d.order, d.attempt);
            }
        }
    };
})(window);
