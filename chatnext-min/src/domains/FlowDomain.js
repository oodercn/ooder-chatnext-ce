/**
 * chatnext/domains/FlowDomain.js — 流程域（flow_* 共 13 类）
 * 职责：流程生命周期状态机 + 树节点构建 + 任务面板标题同步。
 * 说明：别名 flow_completed → flow_complete 仅用于统计归并，不改变分发。
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};

    function f(ctx) { return ctx.state.flow; }

    global.ChatNext.domains.flow = {
        id: 'flow', priority: 30,
        handlers: {
            flow_plan: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                f(ctx).plan = d;
                ctx.resolver.apply(ctx.store, type, d);
                // ★ 2026-09-27（文案治理 P0-2）：优先载荷中文名，ID 仅作字典/短码兜底（禁裸 ID 入用户面）
                ctx.ui.taskPanel.setScene(d.flowName || d.sceneName || d.displayName,
                    d.targetSceneId || d.processDefId || d.flowId || '');
            },
            flow_start: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                var st = f(ctx);
                st.processInstId = d.processInstId || d.processInstanceId || st.processInstId;
                st.scene = d.processDefId || d.flowId || st.scene;
                st.startedAt = Date.now();
                st.status = 'running';
                ctx.resolver.apply(ctx.store, type, d);
                // ★ 2026-09-27（文案治理 P0-2）：重置标题用**中文流程名**（载荷 `flowName`），无则字典/短码
                ctx.ui.taskPanel.reset(d.flowName || d.displayName || d.sceneName || st.scene);
            },
            flow_route: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                f(ctx).route = d.flowId || d.sceneId || '';
                ctx.resolver.apply(ctx.store, type, d);
                // ★ 2026-09-22：**路由时更新会话标题并刷新前端**。
                //   `flow_route.title` 是 LLM 在意图分解阶段返回的"主题"（IntentDispatchScene
                //   固定 system prompt 要求 JSON 带 `title`（8字以内），经
                //   StudioChatSseController→SseEventPushService.flowRouteTitleCache→
                //   SseEventPushListener.onProcessStarted 注入本事件）。
                //   命中即"路由即命名"；未命中（零 LLM 关键词预路由等）交由 complete 兜底，见 ConnDomain。
                if (d.title && typeof ctx.applyConvoTitle === 'function') {
                    ctx.applyConvoTitle(d.title, d.conversationId || '');
                }
            },
            flow_step: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                ctx.resolver.apply(ctx.store, type, d);
                var st = f(ctx);
                st.steps.push({ at: Date.now(), activityId: d.activityId || d.stepId || '', status: d.status || '' });
                if (st.steps.length > 500) st.steps.shift();
                if (d.streamText) ctx.ui.messages.streamAssistant(d.streamText);
                ctx.ui.taskPanel.activity(d);
                // ★ 2026-11-08（HUMAN 深度升级）：flow_step 才是 availableOperations/
                //   operationPermissions/phaseOptions 的真实下发点（human_confirm 不带），
                //   在途人工节点据此补齐操作集与阶段决策；未建节点则暂存等 human_confirm 并入。
                if (ctx.human && typeof ctx.human.mergeStep === 'function') ctx.human.mergeStep(d);
            },
            flow_complete: function (ctx, d, type) { done(ctx, 'completed', d); },
            flow_completed: function (ctx, d, type) { done(ctx, 'completed', d); },
            flow_failed: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                f(ctx).status = 'failed'; f(ctx).error = d.error || d.message || '';
                ctx.resolver.apply(ctx.store, type, d);
                // ★ 2026-11-08（C-01）：失败终帧不得复用 finish（会把 running 改判 done）
                ctx.ui.taskPanel.fail('流程失败');
            },
            flow_paused: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                /**
                 * ★ 2026-11-08（C-02）：`transient/autoDriveHint` 是引擎"自动继续"的**瞬时暂停**，
                 *   不是人工门。dump 实证（post/bpm-04 L89）：
                 *   `{"status":"paused","transient":true,"autoDriveHint":true,
                 *     "message":"正在处理「流程分析」…（完成后自动继续）"}`。
                 *   旧实现一律 awaitHuman ⇒ 整块步骤变 waiting，回合结束时又被算作"未完成"。
                 */
                var transient = d.transient === true || d.autoDriveHint === true;
                if (!transient) {
                    f(ctx).status = 'paused'; f(ctx).pausedMessage = d.message || '';
                }
                ctx.resolver.apply(ctx.store, type, d);
                if (!transient) {
                    // ★ 2026-11-28（P0-03）：暂停态给一个可见的「继续」入口（点一下发"继续"消息），
                    //   不再要求用户自己读懂「请回复『继续』以推进下一阶段」。
                    var resume = (ctx.ui && typeof ctx.ui.sendText === 'function')
                        ? function () { ctx.ui.sendText('继续'); }
                        : null;
                    ctx.ui.taskPanel.awaitHuman(d.message || '等待人工处理', resume);
                }
            },
            flow_paused_summary: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                /**
                 * ★★★ 2026-10-01（SSE 格式审计 P0-2）：**字段错配修复**。
                 *   服务端 `flow_paused_summary` 载荷字段为 `pausedMessage`（中文可读）与 `mdContent`
                 *   （Markdown 任务摘要），**没有** `summary` / `message` —— 原实现读后两者 ⇒ 恒为
                 *   `''` ⇒ `streamAssistant('')` ⇒ **暂停摘要永久不显示**（旧链
                 *   `RAD/NlpChatInlineFlow.js:4738` 读的正是 `pausedMessage`，口径以旧链为准）。
                 */
                f(ctx).pausedSummary = d.pausedMessage || d.mdContent || d.summary || d.message || '';
                ctx.resolver.apply(ctx.store, type, d);
                if (f(ctx).pausedSummary) ctx.ui.messages.streamAssistant(f(ctx).pausedSummary);
            },
            /**
             * ★★★ D5 修复(2026-09-28)：补 `flow_resumed` 消费。
             *
             * <p>缺陷：服务端在 `/confirm`（上传/选择/确认）成功后**必推** `flow_resumed`
             * （`{processInstId, action, message, timestamp}`，见 `StudioChatSseController`），
             * 但前端 FlowDomain **没有该事件的处理器** ⇒ 事件被丢弃：`state.flow.status` 永远停在
             * `paused`、暂停文案不清理、任务面板停在"等待人工处理"，与后端已 RUNNING 的真实状态背离
             * （用户观感：点了确认/上传后界面像没反应）。</p>
             */
            flow_resumed: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                var st = f(ctx);
                st.status = 'running';
                st.pausedMessage = '';
                ctx.resolver.apply(ctx.store, type, d);
                // ★ 2026-11-08（C-02 配套）：等待行回到 running，否则成功轮会被 waiting 拖成"未完成"
                if (ctx.ui.taskPanel && typeof ctx.ui.taskPanel.resume === 'function') ctx.ui.taskPanel.resume();
                // 任务面板从"等待人工处理"回到进行中（仅在携带活动锚点时更新行，避免造出伪步骤）
                if (d.activityId && ctx.ui.taskPanel && typeof ctx.ui.taskPanel.activity === 'function') {
                    ctx.ui.taskPanel.activity({
                        activityId: d.activityId,
                        activityInstId: d.activityInstId || '',
                        displayName: d.activityName || d.displayName || '',
                        message: d.message || '流程已恢复，正在继续处理',
                        status: 'running'
                    });
                }
            },
            flow_archived: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                f(ctx).status = 'archived';
                ctx.resolver.apply(ctx.store, type, d);
                var proc = ctx.store.latestByKind('process');
                if (proc) ctx.store.closeDescendants(proc.id, 'done');
            },
            // ★★★ E2 修复(2026-09-28)：流程终止（SkillFlowEngine.terminate → flow_terminated）。
            //   此前该事件前端未登记 ⇒ 用户「终止」后实例已 CANCELLED，面板却停在旧状态（假存活）。
            flow_terminated: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                var st = f(ctx);
                st.status = 'terminated';
                st.terminatedAt = Date.now();
                st.terminateReason = d.reason || d.message || '';
                ctx.resolver.apply(ctx.store, type, d);
                var proc = ctx.store.latestByKind('process');
                if (proc) ctx.store.closeDescendants(proc.id, 'done');
                // ★ 2026-11-08（C-01）：终止 = 未完成，running 改 failed，不得改判 done
                ctx.ui.taskPanel.fail('流程已终止');
            },
            flow_heartbeat: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                f(ctx).lastHeartbeat = Date.now();
            },
            flow_artifact: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                f(ctx).artifacts.push(d);
                if (f(ctx).artifacts.length > 100) f(ctx).artifacts.shift();
                ctx.resolver.apply(ctx.store, type, d);
                // ★ P1-2(2026-09-26)：**产出物横幅即时追加**（最底部）—— 带下载地址或本地路径的产物都进横幅。
                //   即时 push 只为"零延迟可见"；随后 `scheduleLoad()` 拉一次服务端权威清单，
                //   补齐"非本连接期间产生"的产物（如审计报告落盘产物）。
                var bar = ctx.ui && ctx.ui.artifactBar;
                if (bar && typeof bar.push === 'function'
                        && (d.downloadUrl || d.url || d.dailyUrl || d.previewUrl || d.path || d.localPath)) {
                    bar.push(d);
                    if (typeof bar.scheduleLoad === 'function') bar.scheduleLoad();
                }
                // ★ 2026-09-22 修复：**产物带下载地址 → 渲染可点下载链接**。
                //   根因：本域原只把 artifact 存进 state，全 chatnext 无任何 UI 载体渲染 `downloadUrl`
                //   → 实测"转换成功却看不到下载按钮"（此前下载链接只靠 LLM 正文恰好写了 markdown 链接）。
                //   同一 URL 只渲染一次（事件重放/重连不重复刷屏）。
                var url = d.downloadUrl || d.url || d.dailyUrl || '';
                if (!url) return;
                var seen = ctx.state._artifactUrls || (ctx.state._artifactUrls = {});
                if (seen[url]) return;
                seen[url] = 1;
                var name = d.name || d.title || d.downloadFileName || d.dailyFileName || '下载产物';
                if (ctx.ui && ctx.ui.messages && typeof ctx.ui.messages.append === 'function') {
                    ctx.ui.messages.append('assistant', '📥 **产物已生成**：[' + name + '](' + url + ')');
                }
            },
            // ★ 2026-11-09（R1-7）：页面就绪 → 打开设计器/预览。同一页面只打开一次（防重放重复开页）。
            //   载荷约定：{processInstId, projectId|projectName, formRef|className, pagePath|cls, action}
            page_ready: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                var className = d.formRef || d.className || d.cls || '';
                var pagePath = d.pagePath || d.cls || className;
                var project = d.projectId || d.projectName || '';
                if (!pagePath) {
                    ctx.log && ctx.log('warn', '[page_ready] 缺少 pagePath/className，忽略');
                    return;
                }
                var key = project + '|' + pagePath;
                var seen = ctx.state._pageReady || (ctx.state._pageReady = {});
                if (seen[key]) return;
                seen[key] = 1;
                try {
                    if (global.SPA && typeof global.SPA.openCls === 'function') {
                        global.SPA.openCls(null, { id: className || pagePath, className: className || pagePath, path: pagePath });
                        ctx.log && ctx.log('info', '[page_ready] 已打开页面: project=' + project + ', path=' + pagePath);
                    } else {
                        ctx.log && ctx.log('warn', '[page_ready] SPA.openCls 不可用，仅提示产物');
                    }
                } catch (e) {
                    ctx.log && ctx.log('warn', '[page_ready] 打开失败: ' + (e && e.message));
                }
                if (ctx.ui && ctx.ui.messages && typeof ctx.ui.messages.append === 'function') {
                    ctx.ui.messages.append('assistant', '📄 **页面已就绪**：' + pagePath);
                }
            },
            flow_result_table: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                f(ctx).resultTable = d;
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.messages.resultTable(d);
            }
        }
    };

    function done(ctx, status, d) {
        var type = 'flow_complete';
        ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
        f(ctx).status = status; f(ctx).completedAt = Date.now();
        ctx.resolver.apply(ctx.store, type, d);
        ctx.ui.taskPanel.finish('流程完成');
    }
})(window);
