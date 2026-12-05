/**
 * chatnext/domains/ConnDomain.js — 连接域（connected / complete / error / infrastructure_*）
 * 职责：连接态维护 + **执行**（完成态收尾：渲染总结、关闭流通道、收尾树节点）。
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};

    global.ChatNext.domains.conn = {
        id: 'conn', priority: 10,
        handlers: {
            connected: function (ctx, d, type) {
                ctx.state.conn.sessionId = d.sessionId || '';
                ctx.state.conn.at = Date.now();
                ctx.resolver.apply(ctx.store, type, d);
            },
            complete: function (ctx, d, type) {
                /**
                 * ★ 2026-11-28（TODO-13）：**同一轮 complete 幂等** —— 按 `messageId` 去重。
                 *
                 * 实证：暂停/续跑链上同一轮可能收到两次完成帧（本地流一次 + 续跑/回执一次）。
                 * 第一次已把流式气泡收尾（`finishAssistant` 置空 `_streamEl`），第二次走到
                 * `finishAssistant` 的 "无流式气泡 → append" 分支，正文就多出一整份（TODO-13）。
                 * 口径：同 messageId 只收尾一次；其它（不同 messageId/多 agent）行为不变。
                 */
                var mid = d.messageId || '';
                ctx.state.conn.completeIds = ctx.state.conn.completeIds || [];
                if (mid && ctx.state.conn.completeIds.indexOf(mid) >= 0) {
                    console.info('[ChatNext.conn] 重复的 complete（已收尾过）→ 跳过: messageId=' + mid);
                    return;
                }
                if (mid) {
                    ctx.state.conn.completeIds.push(mid);
                    if (ctx.state.conn.completeIds.length > 50) ctx.state.conn.completeIds.shift();
                }
                ctx.state.conn.completed = true;
                ctx.state.conn.lastComplete = { at: Date.now(), sceneId: d.sceneId || '' };
                ctx.resolver.apply(ctx.store, type, d);
                /**
                 * ★ 2026-11-14（消费归一）：SuperAgent 唯一结果信封。
                 *   - artifactRefs → 产出物横幅（此前 metadata.artifact 无人读）
                 *   - steer → 让用户看见“已按新方向重做”
                 *   - clarify → 收尾按“等待用户回答”处理，不再显示“本轮完成”
                 */
                var sr = (d.metadata && d.metadata.saResult) || null;
                if (sr) {
                    try {
                        if (ctx.ui.artifactBar && ctx.ui.artifactBar.applySaResult) {
                            ctx.ui.artifactBar.applySaResult(sr);
                        }
                    } catch (e) { /* 产物追加失败不影响收尾 */ }
                    try {
                        if (sr.steer && sr.steer.applied) {
                            ctx.ui.taskPanel.step('steer', '已按新方向重做', 'done');
                        }
                    } catch (e) { /* 改向提示失败不影响收尾 */ }
                    /**
                     * ★ 2026-11-14（P0 人工门）：SuperAgent 挂起等待人工确认。
                     *
                     * 与 `human_confirm` 分流：SA 的卡点没有 BPM 流程实例，提交走
                     * `POST /api/studio/superagent/threads/{conversationId}/approval`。
                     * 这里归一为同一条确认卡管线（HumanStore/ConfirmBar），
                     * 仅用 `saApproval=true` 标记提交端点，避免影响既有 BPM 人工门。
                     */
                    try {
                        if (sr.approval && sr.approval.required && ctx.human) {
                            ctx.human.receive({
                                confirmId: sr.approval.approvalId,
                                conversationId: d.conversationId || '',
                                type: 'CONFIRM',
                                humanMode: 'SUPERAGENT_APPROVAL',
                                uiType: 'sa_approval',
                                message: sr.approval.prompt || '需要你确认后继续',
                                displayName: '协作确认',
                                pendingOperation: 'SA_APPROVAL',
                                availableOperations: (sr.approval.options && sr.approval.options.length)
                                    ? sr.approval.options : ['APPROVE', 'REJECT'],
                                saApproval: true
                            });
                            ctx.ui.taskPanel.step('approval', '等待你确认后继续', 'running');
                        }
                    } catch (e) { /* 确认条失败不影响收尾 */ }
                }
                // ★ 2026-09-22：**无 LLM 主题时的标题兜底（方案 A）**。
                //   优先级（实测口径，2026-09-22 复测取证）：
                //     ① `metadata.title` —— **LLM 意图分解返回的主题**（8 字内）。
                //        生产方 IntentDispatchScene 在 onComplete 中**无条件**写入：
                //        `response.getMetadata().put("title", lastRoutePrediction.get("title"))`，
                //        因此它是"LLM 主题"最可靠的载体，不会被下游覆写。
                //     ② `complete.title` —— 后端 `response.title`，**可能已被改写**：
                //        StudioChatRouter#persistMessages 会用"助手回复首句"覆盖它
                //        （extractTitleFromContent 的内容启发式优先于 response.title），
                //        实测出现过标题变成整句「我需要先了解一下您的具体情况，才能准确查询」。
                //     ③ 首条用户消息前 20 字 —— 前端最后兜底，保证会话不再停留在「新对话」。
                //   已在 flow_route（路由时）落地过的标题到此幂等跳过（同标题不发请求）。
                if (typeof ctx.applyConvoTitle === 'function') {
                    var fbTitle = (d.metadata && d.metadata.title) || d.title || '';
                    if (!fbTitle) {
                        var first = ctx.ui.messages.firstUserText ? ctx.ui.messages.firstUserText() : '';
                        first = String(first || '').replace(/[\r\n]+/g, ' ').trim();
                        if (first) fbTitle = first.length > 20 ? first.substring(0, 20) : first;
                    }
                    if (fbTitle) ctx.applyConvoTitle(fbTitle, d.conversationId || '');
                }
                // ★ 执行：收尾流通道 + 收尾仍在 running 的树节点 + 渲染最终答复
                ctx.channels.closeAll();
                var proc = ctx.store.latestByKind('process');
                if (proc) ctx.store.closeDescendants(proc.id, 'done');
                if (proc) ctx.store.update(proc.id, { status: 'done', t1: Date.now() });
                // ★ R3-4：结果性内容以 **content 为权威**（后端已恒带全量）；summary 仅作兜底预览。
                //   原顺序 `summary || content` 会在长答复（>200 字）时用 200 字摘要覆盖正文 → 结果被截断。
                var finalText = d.content || d.summary || '';
                /**
                 * ★★ 2026-11-08（P0-C 不冲掉前文）：complete 收尾从"整条覆盖"改为
                 *   **空则补、非空则追加**。此前 `finishAssistant(finalText)` 无条件覆盖，
                 *   后到的回执/结论会把已流式输出的步骤整段冲掉（财务委派场景实测）。
                 *   判定：final 为空→保留流式；final 以流式为前缀→用 final（正常长答复校正）；
                 *   流式以 final 为前缀→保留流式；两者无关→追加（分隔线），都不丢。
                 */
                var streamed = (ctx.ui.messages.streamText && ctx.ui.messages.streamText()) || '';
                var merged = finalText;
                if (streamed) {
                    if (!finalText) {
                        // ★ 2026-11-09（空帧不冲正文）：显式保留流式原文。
                        //   此前写 `merged=''`，靠 finishAssistant 内部兜底回退 `_streamText`；
                        //   一旦流式文本已被其它收尾路径清空/换气泡，空 complete 就会把已展示内容冲掉。
                        merged = streamed;
                    } else if (finalText.indexOf(streamed) === 0) {
                        merged = finalText;
                    } else if (streamed.indexOf(finalText) === 0) {
                        merged = streamed;
                    } else {
                        merged = streamed + '\n\n---\n\n' + finalText;
                        console.info('[ChatNext.conn] complete 与流式内容不一致 → 追加而非覆盖（流式 ' +
                            streamed.length + ' 字 + 结论 ' + finalText.length + ' 字）');
                    }
                }
                if (d.content && ctx.ui.messages.streamLength &&
                    d.content.length > ctx.ui.messages.streamLength()) {
                    console.info('[ChatNext.conn] 以 complete.content 校正正文（流式 ' +
                        ctx.ui.messages.streamLength() + ' → 权威 ' + d.content.length + ' 字）');
                }
                ctx.ui.messages.finishAssistant(merged);
                // ★ 2026-10-18（Token 计量闭环）：本轮真实用量徽标。
                //   数据源：complete 平铺 promptTokens/completionTokens/totalTokens/llmCalls
                //   （后端 resolveTokenUsage；chat 模式无 processInstId 时取 FC-Loop 累积值）。
                if (typeof ctx.ui.messages.setUsage === 'function') {
                    var metaTok = (d.metadata && d.metadata.tokenUsage) || {};
                    var usage = {
                        prompt: d.promptTokens != null ? d.promptTokens : metaTok.prompt,
                        completion: d.completionTokens != null ? d.completionTokens : metaTok.completion,
                        total: d.totalTokens != null ? d.totalTokens : metaTok.total,
                        llmCalls: d.llmCalls != null ? d.llmCalls
                            : (d.metadata && d.metadata.totalLlmCalls) || 0,
                        contextPercent: d.contextUsagePercent != null ? d.contextUsagePercent
                            : (d.metadata && d.metadata.contextUsagePercent),
                        contextTokens: d.contextTokens != null ? d.contextTokens
                            : (d.metadata && d.metadata.contextTokens),
                        contextBudget: d.contextBudget != null ? d.contextBudget
                            : (d.metadata && d.metadata.contextBudget)
                    };
                    if (Number(usage.total || 0) > 0 || Number(usage.contextPercent || 0) > 0) {
                        ctx.state.stats = ctx.state.stats || {};
                        ctx.state.stats.usage = usage;   // ★ 2026-11-08：右栏「监控/数据」读同一份真实用量
                        ctx.ui.messages.setUsage(usage);
                    }
                }
                /**
                 * ★ 2026-11-08（G2）：本轮存在失败回执时，**不得**再宣称「本轮完成」。
                 *   证据：投递未获受理回执（5000ms）与「2/2 步完成 · 本轮完成」同帧并存，
                 *   用户无法判断到底成没成。失败态由 App 在收到失败 A2A 回执时置
                 *   `state.conn.turnFailure`，这里只负责按同一事实收敛文案。
                 */
                /**
                 * ★ 2026-11-08（G2 补）：**有人在等** 时同样不能宣称「本轮完成」。
                 *   真机证据：门卡「等待用户确认选择」与任务头部「0/1 步完成 · 本轮完成」同帧并存。
                 */
                var pendingHuman = false;
                try {
                    // HumanStore.current 是函数；pending() 才是"当前未决门"的稳定口径
                    var pend = (ctx.human && typeof ctx.human.pending === 'function') ? ctx.human.pending() : null;
                    pendingHuman = !!(pend && pend.length);
                } catch (e) { pendingHuman = false; }
                var turnFailed = !!(ctx.state.conn.turnFailure
                    || (d && d.success === false) || (d && d.error));
                /**
                 * ★ 2026-11-08（C-01/C-02）：收尾口径按**流程终态优先**判定。
                 *   ① failed / terminated：`flow_failed` / `flow_terminated` 已用 `fail()` 收口，
                 *      `complete` 不得再改写（否则会把最后一条 done 翻成 failed，或覆盖失败结论）；
                 *   ② turnFailed：失败回执 → markIncomplete；
                 *   ③ pendingHuman / paused：等人工不是完成，保持 `awaitHuman`；
                 *   ④ 其余：finish（其内部仍会按未完成行降级文案）。
                 */
                var fs = (ctx.state.flow && ctx.state.flow.status) || '';
                if (fs === 'failed' || fs === 'terminated') {
                    /* 已由流程终帧收口，不再改写完成口径 */
                } else if (turnFailed) {
                    if (!ctx.state.conn.turnFailure) {
                        ctx.state.conn.turnFailure = { at: Date.now(), source: 'chat_complete', error: (d && d.error) || '' };
                    }
                    // ★ G1：失败终帧 → 收尾气泡挂「重试上一条 / 换个智能体」
                    if (typeof ctx.onTurnFailed === 'function') {
                        try { ctx.onTurnFailed(d); } catch (e) { /* 操作条失败不影响收尾 */ }
                    }
                    ctx.ui.taskPanel.markIncomplete('本轮未完成');
                } else if (pendingHuman || fs === 'paused'
                        || (sr && sr.clarify && sr.clarify.pending)) {
                    var waitMsg = (sr && sr.clarify && sr.clarify.pending)
                        ? (sr.clarify.question || '等待用户补充信息')
                        : ((ctx.state.flow && ctx.state.flow.pausedMessage) || undefined);
                    ctx.ui.taskPanel.awaitHuman(waitMsg);
                } else {
                    ctx.ui.taskPanel.finish('本轮完成');
                }
                ctx.watchdog && ctx.watchdog.stop && ctx.watchdog.stop();
            },
            error: function (ctx, d, type) {
                var msg = d.message || d.reason || '';
                // ★ 流完成守卫：complete 之后到达的 error 多为"流结束"信号（无业务含义），忽略以免误报
                if (ctx.state.conn.completed) {
                    console.info('[ChatNext.conn] complete 之后的 error 已忽略: ' + (msg || '(empty)'));
                    return;
                }
                if (!msg) { console.info('[ChatNext.conn] 空载荷 error 已忽略'); return; }
                ctx.state.conn.errors.push({ at: Date.now(), message: msg });
                ctx.resolver.apply(ctx.store, type, d);
                // ★ 2026-09-13 对齐旧实现（NlpChatInlineNetwork.js#L4930 → #L5135 `_handleInfrastructureError`）：
                //   基础设施不可用时**尝试自动修复**（诊断 + POST /api/infrastructure/repair），而非只报错。
                //   生产者：SseEventPushService#L629（error=infrastructure_unavailable + suggestion/diagnostics）；
                //   修复端点：DynamicDataController#L981。走应用层能力（域插件不直接发 HTTP）。
                if (d.error === 'infrastructure_unavailable' || d.errorCode === 'infrastructure_unavailable') {
                    ctx.state.conn.infra = 'unavailable';
                    if (typeof ctx.infraRepair === 'function') {
                        console.info('[ChatNext.conn] 基础设施不可用 → 尝试自动修复');
                        ctx.infraRepair(d);
                        return;
                    }
                    console.warn('[ChatNext.conn] 基础设施不可用，但未装配 infraRepair（降级为普通错误展示）');
                }
                ctx.ui.messages.showError(msg);
                ctx.channels.closeAll();
                ctx.watchdog && ctx.watchdog.stop && ctx.watchdog.stop();
            },
            infrastructure_check: function (ctx, d, type) {
                ctx.state.conn.infra = 'check';
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.taskPanel.step('infrastructure_check', d.message || '正在检查基础设施...', 'running');
            },
            infrastructure_repaired: function (ctx, d, type) {
                ctx.state.conn.infra = 'repaired';
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.taskPanel.step('infrastructure_repaired', d.message || '基础设施已修复', 'done');
            }
        }
    };
})(window);
