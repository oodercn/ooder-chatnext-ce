/**
 * chatnext/domains/ToolDomain.js — 工具域（tool_call / flow_tool_call / flow_tool_progress / flow_tool_output）
 * 职责：
 *   - tool_call(toolName ∈ 人工入口工具) → 转交 HumanStore（人工关卡统一入口）；
 *   - 其余工具调用 → 建树节点 + 渲染工具卡片 + 输出片段走统一流通道。
 *
 * ★ T10-6 B7b(2026-09-16)（内核污染 R9）：人工入口工具名由**硬编码判断**改为
 *   「默认常量集合 + 可注册扩展」（`registerHumanEntryTool(name)`）—— 默认集合与改造前逐项一致
 *   （`human_confirm` / `build_user_confirm`），新增入口工具无需改本域。
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};

    /**
     * 人工入口工具名（默认集合；改造前的硬编码值原样保留，语义不变）。
     * 运行时可经 `ChatNext.domains.tool.registerHumanEntryTool(name)` 追加（幂等、不静默）。
     */
    var HUMAN_ENTRY_TOOLS = ['human_confirm', 'build_user_confirm'];

    /** 追加一个"人工入口工具名"（同名重复注册 → 忽略；非字符串/空串 → 告警且不注册） */
    function registerHumanEntryTool(name) {
        var n = String(name == null ? '' : name).trim();
        if (!n) {
            console.warn('[ChatNext.ToolDomain] registerHumanEntryTool 需要非空工具名（已忽略）');
            return false;
        }
        if (HUMAN_ENTRY_TOOLS.indexOf(n) >= 0) return false;
        HUMAN_ENTRY_TOOLS.push(n);
        console.info('[ChatNext.ToolDomain] 人工入口工具已注册: ' + n);
        return true;
    }

    /** 是否人工入口工具（默认集合 + 已注册扩展） */
    function isHumanEntryTool(name) {
        return HUMAN_ENTRY_TOOLS.indexOf(String(name == null ? '' : name)) >= 0;
    }

    global.ChatNext.domains.tool = {
        id: 'tool', priority: 25,
        // ★ T10-6 B7b（R9）：注册/查询入口（自检、插件与诊断可直接调用；实现即上方单一集合）
        registerHumanEntryTool: registerHumanEntryTool,
        isHumanEntryTool: isHumanEntryTool,
        humanEntryTools: function () { return HUMAN_ENTRY_TOOLS.slice(); },
        handlers: {
            tool_call: function (ctx, d, type) {
                ctx.state.tool.count[type] = (ctx.state.tool.count[type] || 0) + 1;
                var name = d.toolName || d.name || '';
                if (isHumanEntryTool(name)) {
                    var payload = d.arguments;
                    if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch (e) { payload = {}; } }
                    payload = payload || {};
                    if (!payload.confirmId && d.confirmId) payload.confirmId = d.confirmId;
                    ctx.human.receive(payload);
                    return;
                }
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.toolCard.upsert(d);
            },
            flow_tool_call: function (ctx, d, type) {
                ctx.state.tool.count[type] = (ctx.state.tool.count[type] || 0) + 1;
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.toolCard.upsert(d);
                // ★ 2026-11-01（沙箱特性消费）：沙箱工具的**终态出参**（output）渲染为
                //   「变更 / 产物」视图（补丁文件清单、git head、构建 exitCode…）。
                //   字幕事件已渲染过同一份数据，此处为幂等重渲染；字幕丢失时仍能保证产出物可见。
                if (d && d.toolName && /^sandbox_/.test(String(d.toolName))
                        && d.output !== undefined && d.output !== null
                        && typeof ctx.ui.toolCard.sandbox === 'function') {
                    try { ctx.ui.toolCard.sandbox(d); } catch (e) { /* 渲染失败不影响主流程 */ }
                }
            },
            // ★ 2026-10-31（chatnext CLI P1）：命令生命周期事件 —— 记账 + **本链渲染命令卡安全元信息**
            //   （风险徽标 / cwd / exitCode / 复制 / 高危拦截说明）。start/exit 按 toolCallId 归并后
            //   交给 ToolCard，卡片由并行的 flow_tool_call 建立（同 toolCallId 同键）。
            cli_command: function (ctx, d, type) {
                ctx.state.tool.count[type] = (ctx.state.tool.count[type] || 0) + 1;
                if (!ctx.state.tool.cli) ctx.state.tool.cli = {};
                var key = d && d.toolCallId;
                var prev = (key && ctx.state.tool.cli[key]) || {};
                var merged = {};
                for (var k in prev) {
                    if (Object.prototype.hasOwnProperty.call(prev, k)) merged[k] = prev[k];
                }
                for (var j in d) {
                    if (!Object.prototype.hasOwnProperty.call(d, j)) continue;
                    if (d[j] === null || d[j] === undefined || d[j] === '') continue;
                    merged[j] = d[j];
                }
                if (key) ctx.state.tool.cli[key] = merged;
                if (ctx.ui && ctx.ui.toolCard && typeof ctx.ui.toolCard.cli === 'function') {
                    ctx.ui.toolCard.cli(merged);
                }
            },
            flow_tool_progress: function (ctx, d, type) {
                ctx.state.tool.count[type] = (ctx.state.tool.count[type] || 0) + 1;
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.toolCard.progress(d);
            },
            /**
             * ★ 2026-09-17（浏览器实测修复）：**本轮结束时收敛遗留的 running 工具卡片**。
             * 根因：工具执行完没有终态事件送达前端 —— 场景侧只推 `tool_call`(running)，
             * 而中间多层 `StreamCallback` 包装类（router/scene）只转发 onContent/onToolCall，
             * 新增/未覆写的回调会落到接口默认空实现被静默吞掉（后端 `onToolResult` 已补齐转发，
             * 但存量包装层难以穷举）⇒ 实测 BPM 场景的 create_activity / create_route 卡片
             * 从发送到回复结束始终显示「running」，业务人员无法判断工具是否执行完。
             * 本轮 `complete` 到达即说明该轮工具已全部返回（执行是同步串行的），
             * 此时仍为 running 的卡片按「已完成」收敛，避免永久卡死。
             */
            complete: function (ctx) {
                try {
                    if (ctx.ui && ctx.ui.toolCard && ctx.ui.toolCard.completeRunning) ctx.ui.toolCard.completeRunning();
                } catch (e) { /* 收敛失败不影响主流程 */ }
            },
            flow_tool_output: function (ctx, d, type) {
                ctx.state.tool.count[type] = (ctx.state.tool.count[type] || 0) + 1;
                ctx.resolver.apply(ctx.store, type, d);
                var chunk = (d.chunk != null) ? d.chunk
                    : (d.content != null ? d.content : (d.output != null ? String(d.output) : ''));
                // ★ 2026-10-23（三帧结构契约）：流程动作（todo.transfer/routeback/takeback/jump）的结果
                //   固定带 summary + openUrl ⇒ 渲染成「概要卡 + 在右侧打开完整界面」按钮，
                //   按钮派发 cn:browser_open，由 WorkspacePanel 在**右侧第三帧**打开完整传统页。
                if (typeof chunk === 'string' && chunk.charAt(0) === '{') {
                    try {
                        var jr = JSON.parse(chunk);
                        if (jr && jr.openUrl && ctx.ui.toolCard && typeof ctx.ui.toolCard.actionLink === 'function') {
                            ctx.ui.toolCard.actionLink({
                                toolName: d.toolName,
                                toolCallId: d.toolCallId,
                                summary: jr.summary,
                                openUrl: jr.openUrl,
                                success: jr.success !== false
                            });
                            return;
                        }
                    } catch (e) { /* 非 JSON：走原通道 */ }
                }
                // ★ 2026-09-13 对齐旧实现（NlpChatInlineFlow.js#L441）：`streamType=tool_subtitle` 是
                //   **流式字幕**，必须按 `toolName` 归位到对应工具卡（running 优先；完成折叠为「摘要」下拉），
                //   与普通工具输出（按 activityInstId 通道，progress 累加）彼此独立、互不覆盖。
                //   生产者：FunctionCallingLoopExecutor.pushToolOutputSubtitle → flow_tool_output{tool_subtitle}
                if (d.streamType === 'tool_subtitle') {
                    // ★ 2026-11-01（沙箱特性消费）：字幕事件自 2026-10-21 起随 `result` 携带
                    //   工具结构化出参（超 6000 字符时为 {truncated,totalChars,preview}）。
                    //   沙箱类工具（补丁 / git / 工程初始化 / 构建）先渲染「变更·产物」视图，
                    //   再走原字幕口子（摘要 + running 滚动），两段在同一张卡内并存。
                    try {
                        if (d.result !== undefined && d.result !== null
                                && typeof ctx.ui.toolCard.sandbox === 'function') {
                            ctx.ui.toolCard.sandbox(d);
                        }
                    } catch (e) { /* 结构化渲染失败不阻断字幕 */ }
                    // ★ 2026-09-17：透传 subtitleMode（生产者声明 replace 时为进度行，覆盖而非累加，见 Panels.ToolCard.subtitle）
                    ctx.ui.toolCard.subtitle({ toolName: d.toolName, chunk: chunk, status: d.status, subtitleMode: d.subtitleMode });
                    return;
                }
                // ★ 2026-10-03（工具卡 SSE 审计 P0/P1）：知识检索结果走**结构化条目**
                //   （来源徽标 + 摘要 + 匹配分，ToolCard.knowledge），不再进 textContent 累加通道；
                //   原"原始 JSON 直出"路径（JSON.toJSONString → progress）已由服务端业务化 +
                //   本分支收口。兼容防御：服务端未升级时 chunk 仍可能是 JSON 字符串 → 解包业务字段。
                if (d.streamType === 'knowledge_result') {
                    var item = { toolCallId: d.toolCallId, toolName: d.toolName, chunk: chunk, index: d.resultIndex, total: d.resultTotal };
                    if (typeof chunk === 'string' && chunk.charAt(0) === '{') {
                        try {
                            var o = JSON.parse(chunk);
                            var src = o.source || o.kbId || '';
                            var snip = o.content || o.text || o.summary || '';
                            var sc = (o.score != null && typeof o.score === 'number') ? ('（匹配分 ' + o.score.toFixed(1) + '）') : '';
                            item.chunk = ((src ? ('【来源:' + src + '】') : '') + String(snip).slice(0, 160) + sc) || chunk;
                        } catch (e) { /* 非 JSON：原样渲染 */ }
                    }
                    if (ctx.ui.toolCard && typeof ctx.ui.toolCard.knowledge === 'function') {
                        ctx.ui.toolCard.knowledge(item);
                        return;
                    }
                    // 老内核（无 knowledge 方法）→ 退回原通道，保证字幕不丢
                }
                var rc = ctx.resolver.current ? ctx.resolver.current(d.processInstId) : (ctx.resolver._current || {});
                var a = d.activityInstId || rc.activityInstId || 'main';
                ctx.channels.push('tool:' + a, chunk, 'tool_output');
            }
        }
    };
})(window);
