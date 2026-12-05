/**
 * chatnext/domains/StreamDomain.js — 流式域（token / thinking / step / progress / flow_thinking）
 * 职责：把流式片段写入**统一通道**（StreamChannel），由通道批量落 DOM；
 *       step/progress 直接驱动任务面板（不建树节点）。
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};

    function chId(ctx, d, kind) {
        // ★ G5：按 pid 取实例上下文（多流程/子流程并存时不能共用单一 current）
        var rc = ctx.resolver.current ? ctx.resolver.current(d.processInstId) : (ctx.resolver._current || {});
        var a = d.activityInstId || rc.activityInstId || 'main';
        var p = d.processInstId || rc.processInstId || '';
        // ★ 2026-09-27（多 agent 并发 P1）：agentId 一级分道 —— 远端 FLOW-RELAY 事件带 agentId，
        //   同会话多 agent 并发流式互不混轨；本地事件无 agentId → 'local'。
        //   App.sink 从 channelId 首段解析 agentKey（agent:pid:activityInstId:kind），逐尾解析不受影响。
        var ag = d.agentId || 'local';
        return ag + ':' + (p ? p + ':' : '') + a + ':' + kind;
    }

    /** ★ 2026-09-27：远端 agent 显示名登记（App.sink 建 per-agent 气泡时用于发言人行）；
     *  P2-③ 信任级：带 relayNode 的是远端中继事件 → claimed（未验证）；本机 → verified */
    function regAgent(ctx, d) {
        if (d && d.agentId && ctx.ui.messages && ctx.ui.messages.registerAgentName) {
            // ★ 2026-11-07（SA 交互契约 v1）：后端 identityVerdict 优先；
            //   OK/NOT_CONFIGURED = 可信（不显示徽章），UNSIGNED = 未验证。
            var v = d.identityVerdict ? String(d.identityVerdict).toUpperCase() : '';
            var trust = (v === 'OK' || v === 'NOT_CONFIGURED') ? ''
                : (v === 'UNSIGNED' ? 'claimed' : (d.relayNode ? 'claimed' : 'verified'));
            ctx.ui.messages.registerAgentName(d.agentId, d.agentName || d.agentId, trust);
        }
    }

    global.ChatNext.domains.stream = {
        id: 'stream', priority: 20,
        handlers: {
            token: function (ctx, d, type) {
                ctx.state.stream.count[type] = (ctx.state.stream.count[type] || 0) + 1;
                ctx.state.stream.chars = (ctx.state.stream.chars || 0) + String(d.text || '').length;
                ctx.resolver.apply(ctx.store, type, d);
                regAgent(ctx, d);
                // ★ 2026-11-08（步骤条卡在「发送请求...」）：正文已开始回流 → 收敛发送占位。
                //   纯聊天链路只有 token 事件、没有 flow_start/step，占位行否则永远 running。
                // ★ 2026-11-11（P1-C2）：首个正文 token 到达 ⇒ 任务卡计时措辞由「已等待」切「已用」
                if (d.text && ctx.ui.taskPanel) {
                    if (ctx.ui.taskPanel.markFirstToken) ctx.ui.taskPanel.markFirstToken();
                    if (ctx.ui.taskPanel.settlePlaceholder) ctx.ui.taskPanel.settlePlaceholder();
                }
                ctx.channels.push(chId(ctx, d, 'token'), d.text || '', 'token');
            },
            thinking: function (ctx, d, type) {
                ctx.state.stream.count[type] = (ctx.state.stream.count[type] || 0) + 1;
                ctx.resolver.apply(ctx.store, type, d);
                var txt = d.detail || d.text || '';
                if (txt) ctx.channels.push(chId(ctx, d, 'thinking'), txt, 'thinking');
                ctx.ui.taskPanel.step('thinking', txt || '思考中...', 'running');
            },
            flow_thinking: function (ctx, d, type) {
                ctx.state.stream.count[type] = (ctx.state.stream.count[type] || 0) + 1;
                ctx.resolver.apply(ctx.store, type, d);
                // ★ T10-6 B4(2026-09-15) 字段对齐（证据）：后端唯一生产点
                //   `FunctionCallingLoopExecutor#doPushFlowThinkingEvent`（L3103-3119，FETCH 自 FC-Loop）→
                //   `SseEventAssembler.buildFlowThinkingEvent`（L746）→ `FlowThinkingEventDto.chunk`（@JSONField "chunk"）。
                //   原读取 `detail/text/mdContent` 三键后端**均不下发** → 思考正文恒为空（旧链读的正是 `chunk`，
                //   见 NlpChatInlineFlow.js#_handleFlowThinkingEvent L95）。此处补 `chunk` 兜底（保留既有 3 键兼容）。
                var txt = d.detail || d.text || d.mdContent || d.chunk || '';
                regAgent(ctx, d);
                if (txt) ctx.channels.push(chId(ctx, d, 'thinking'), txt, 'thinking');
            },
            step: function (ctx, d, type) {
                ctx.state.stream.count[type] = (ctx.state.stream.count[type] || 0) + 1;
                var c = String(d.text || '');
                // ★ G5-4：同时入事件树（作为当前活动的"活动日志"）
                ctx.resolver.apply(ctx.store, type, d);
                // ★ 2026-11-11（P1-C2）：服务端已有进展 ⇒ 任务卡从「已等待」切「已用」
                //   （本 handler 只接服务端 step；`发送请求...` 占位由 App 直接调 taskPanel.step，不经过这里）
                if (ctx.ui.taskPanel && ctx.ui.taskPanel.markFirstToken) ctx.ui.taskPanel.markFirstToken();
                // 与旧行为对齐：识别"思考/执行/完成"语义步骤
                var k = /思考|analy|think/i.test(c) ? 'thinking'
                      : /完成|done|success/i.test(c) ? 'done' : 'executing';
                ctx.ui.taskPanel.step(d.type || k, c, d.status || 'running');
            },
            progress: function (ctx, d, type) {
                ctx.state.stream.count[type] = (ctx.state.stream.count[type] || 0) + 1;
                ctx.state.stream.phase = d.phase || ctx.state.stream.phase;
                // ★ G5-4：同时入事件树（作为当前活动的"活动日志"）
                ctx.resolver.apply(ctx.store, type, d);
                // ★ 2026-11-03（审计整改 #4）：progress 已改为纯进度事件（无 message），
                //   旁白文本只由 step 承载；这里优先取 stepLabel，避免显示内部 phase 键。
                // ★ 2026-11-11（P1-C2）：服务端进度到达即视为"已有进展"（不再显示「已等待」）
                if (ctx.ui.taskPanel && ctx.ui.taskPanel.markFirstToken) ctx.ui.taskPanel.markFirstToken();
                ctx.ui.taskPanel.progress(d.progress != null ? d.progress : null, d.stepLabel || '');
            }
        }
    };
})(window);
