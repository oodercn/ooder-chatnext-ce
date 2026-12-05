/**
 * chatnext/domains/SkillDomain.js — 技能/编排域（skill_* / config_* / tool_result / scene_switch / harness_*）
 * 职责：技能匹配与编排状态 + 树节点 + 任务面板标签；harness 闭环单独留痕。
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};

    function s(ctx) { return ctx.state.skill; }

    function harness(ctx, phase, d) {
        var h = s(ctx).harness;
        h.phase = phase; h.lastAt = Date.now();
        h.trace.push({ at: Date.now(), phase: phase, step: d && (d.stepId || d.name) || '' });
        if (h.trace.length > 200) h.trace.shift();
    }

    function simple(label, opts) {
        opts = opts || {};
        return function (ctx, d, type) {
            ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
            ctx.resolver.apply(ctx.store, type, d);
            if (opts.panel) ctx.ui.taskPanel.step(type, (d && (d.name || d.message)) || label, 'running');
            if (opts.set) opts.set(ctx, d);
        };
    }

    /* ---------- ★ h：技能编排计划渲染 ---------- */

    /** 元素名归一（steps/activeGroups 的元素可能是字符串或对象） */
    function nameOf(x) {
        if (x == null) return '';
        if (typeof x === 'string') return x;
        return x.name || x.desc || x.title || x.label || x.displayName || x.id || x.flowId || '';
    }
    function listOf(x) { return (x && x.length) ? x : []; }

    /**
     * 渲染编排计划到任务面板（对齐后端同构 schema：phase=plan 带 plan/steps/activeGroups，
     * 其余 phase = started/completed/failed）。
     * 文本用纯 DOM 写入（无 markdown 解析），步骤按序号键控复用。
     */
    function renderOrchestrate(ctx, d) {
        var ph = (d && d.phase) || '';
        var tp = ctx.ui.taskPanel;
        if (!tp) return;
        if (ph === 'plan') {
            var steps = listOf(d.steps);
            if (!steps.length && d.plan) steps = [d.plan];
            for (var i = 0; i < steps.length; i++) {
                tp.step('orch-' + i, nameOf(steps[i]) || ('步骤 ' + (i + 1)), 'pending');
            }
            var groups = listOf(d.activeGroups).map(nameOf).filter(Boolean).join('、');
            tp.phase('编排计划' + (groups ? ' · ' + groups : '') + (steps.length ? ('（' + steps.length + ' 步）') : ''));
        } else if (ph) {
            tp.phase('编排 ' + ph);
        }
    }

    global.ChatNext.domains.skill = {
        id: 'skill', priority: 45,
        handlers: {
            skill_match: simple('技能匹配', { set: function (ctx, d) { s(ctx).matched.push(d); if (s(ctx).matched.length > 50) s(ctx).matched.shift(); } }),
            skill_result: simple('技能结果', { set: function (ctx, d) { s(ctx).lastResult = d; } }),
            skill_orchestrate: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                ctx.resolver.apply(ctx.store, type, d);
                renderOrchestrate(ctx, d);          // ★ h：编排计划可见（原仅存 state）
                s(ctx).orchestrate = d;
            },
            skill_execution_plan: simple('执行计划', { panel: true, set: function (ctx, d) { s(ctx).plan = d; } }),
            /**
             * ★ 2026-09-12（对齐上游实际通道）：`skill_progress` 是**双语义**通道 ——
             * 上游 A2A 事件在**无会话订阅者/旧 jar 降级**时经
             * `SseA2AEventPort → SseEventEmitter.publishFlowEvent → fireSkillProgress → onSkillProgress`
             * 落到本通道（首选通道是独立事件名 `a2a_message`/`a2a_failed`，见 `EventTypes` 文件头与 `AgentDomain`）。
             * 此时事件名恒为 `skill_progress`，A2A 语义由载荷 `progressType` 区分。
             *
             * 分流规则：`progressType ∈ A2A_PROGRESS_TYPES` → 委派
             * `domains.agent.ingestA2A`（A2A **单一实现**：幂等去重 + 事件树/AgentView/会话 A2A 行同源）。
             * `type` 传**实际通道名 `skill_progress`**（统计保留"消息走的是哪条通道"），
             * 事件树节点由 `ingestA2A` 统一按规范类型 `a2a_record` 入树（单一表示）；其余仍是常规技能进度。
             */
            skill_progress: function (ctx, d, type) {
                var ET = global.ChatNext.EventTypes;
                if (ET && ET.isA2AProgress(d && d.progressType) &&
                    global.ChatNext.domains.agent && global.ChatNext.domains.agent.ingestA2A) {
                    global.ChatNext.domains.agent.ingestA2A(ctx, d, type || 'skill_progress');
                    return;
                }
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                ctx.resolver.apply(ctx.store, type, d);
                s(ctx).progress = d;
            },
            config_result: simple('配置结果', { set: function (ctx, d) { s(ctx).configResult = d; } }),
            config_updated: simple('配置更新', {}),
            tool_result: simple('工具结果', { set: function (ctx, d) { s(ctx).lastToolResult = d; } }),
            scene_switch: simple('场景切换', { set: function (ctx, d) { s(ctx).scene = (d && (d.to || d.sceneId)) || ''; } }),
            harness_plan: function (ctx, d, type) { ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1; harness(ctx, 'plan', d); ctx.resolver.apply(ctx.store, type, d); },
            harness_step: function (ctx, d, type) { ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1; harness(ctx, 'step', d); ctx.resolver.apply(ctx.store, type, d); },
            harness_close_loop: function (ctx, d, type) { ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1; harness(ctx, 'close_loop', d); ctx.resolver.apply(ctx.store, type, d); },
            harness_interrupt: function (ctx, d, type) { ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1; harness(ctx, 'interrupt', d); ctx.resolver.apply(ctx.store, type, d); },
            harness_resume: function (ctx, d, type) { ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1; harness(ctx, 'resume', d); ctx.resolver.apply(ctx.store, type, d); }
        }
    };
})(window);
