/**
 * chatnext/domains/DocCtxDomain.js — 文档/上下文域（11 类）
 * 职责：文档渲染/命令、上下文附件、字段建议、文件读写进度 → 状态 + 树节点 + 文档面板。
 * ★ R2-12：新增 `flow_designer_render`/`flow_designer_switch` 最小消费者（仅留痕，无设计器容器）。
 * ★ T10-6 B2(2026-09-15)：追加 `complete` 只读消费者 —— BPM 动作（`d.metadata.bpmActions`）留痕 +
 *   设计器卡刷新提示（职责 5；不做"应用动作"，画布写入由后端 BpmPageCommand 经 WS 完成）。
 * ★ T10-6 B7b(2026-09-16)（内核污染 R10/R14）：本域**不再按名引用任何具体插件实例**
 *   （原 `ctx.ui.designerCard` / `ctx.ui.propertyCard` 已删除）。事件仍由本域登记与留痕（契约不变），
 *   "出卡/刷新提示"改由**通用消费者注册表**（`ctx.consumers.invoke(event, d, type)`）分派给
 *   自述订阅的插件；无消费者时退回留痕（不静默丢弃）。
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};

    function docs(ctx) { return ctx.state.docs; }

    /** 载荷预览（留痕用；不可序列化 → 明确标注，不抛错） */
    function preview(d) {
        try { return JSON.stringify(d || {}).slice(0, 200); } catch (e) { return '(载荷不可序列化)'; }
    }

    /**
     * ★ T10-6 B7b(2026-09-16)（R10/R14）：事件 → **通用消费者**分派。
     *
     * <p>本域不认识任何插件/实例：只按**事件名**把载荷交给注册表（`ctx.consumers`），由自述订阅的
     * 插件实例处理。返回 0 = 无消费者（或消费者未就绪）→ 调用方按既有口径**留痕**（不静默丢弃）。</p>
     *
     * @param {Object} ctx  域上下文
     * @param {string} type 事件名（本域登记的契约类型）
     * @param {Object} d    事件载荷
     * @param {string} label 留痕文案用的中文名（非事件名）
     * @return {number} 成功调用的消费者数
     */
    function consume(ctx, type, d, label) {
        var n = 0;
        try {
            n = (ctx.consumers && typeof ctx.consumers.invoke === 'function')
                ? ctx.consumers.invoke(type, d, type) : 0;
        } catch (e) {
            ctx.log.warn('[ChatNext.DocCtx] 消费者分派异常(' + label + '): ' + ((e && e.message) || e));
            n = 0;
        }
        if (!n) {
            ctx.log.info('[ChatNext.DocCtx] ' + label + '事件（无插件消费者，仅留痕）: ' + preview(d));
        }
        return n;
    }

    /**
     * ★ T10-6 B2(2026-09-15)：BPM 动作留痕开关（职责 5）。
     *
     * <p>读取口径与既有插件一致（见 `ui/ConfigPanel.js#L684`、`ui/Welcome.js#L46`）：
     * 页面注入的 `window.CHATNEXT_PROFILE`（App.js#L21 `options.profile || global.CHATNEXT_PROFILE || {}`
     * 同源）。**仅在域内读取**，不改内核、不新增全局配置项；未声明该字段时默认开启。</p>
     */
    function bpmActionTraceEnabled() {
        var profile = global.CHATNEXT_PROFILE || {};
        return profile.bpmActionTrace !== false;
    }

    /**
     * ★ T10-6 B2(2026-09-15)：职责 5 —— BPM 动作（`metadata.bpmActions`）留痕 + 画布刷新提示。
     *
     * <p><b>载荷承载事件与键路径</b>：`complete`（EventTypes：channel=chat / domain=conn）→ 载荷
     * `d.metadata.bpmActions`。后端生产点 `StudioChatSseController#L903`
     * （`completeData.put("metadata", response.getMetadata())`）；旧链消费点
     * `NlpChatInlineNetwork.js#L2868-2870` → `NlpChatInlineActions.js#L519-531` → `SPA._applyBpmActions`。</p>
     *
     * <p><b>为何不做"应用动作"</b>：`SPA._applyBpmActions` **全仓无定义**（旧路径实为 no-op），真正的画布写入
     * 由后端 `BpmPageChannelManager` + `BpmPageCommand` 经 WS 完成 → 本域只做（a）可观测留痕、（b）刷新提示。</p>
     *
     * <p><b>★ T10-6 B7b</b>：刷新提示不再按名取卡片实例，改由消费者注册表分派（`complete` 事件上自述订阅的
     * 插件处理；无消费者 → 仅留痕）。</p>
     */
    function traceBpmActions(ctx, d) {
        var meta = d && d.metadata;
        var actions = meta && meta.bpmActions;
        // 无动作（缺字段 / 空数组 / 非数组）→ 不产生任何留痕与提示（避免噪音）
        if (!actions || !actions.length || typeof actions.length !== 'number') return;
        if (!bpmActionTraceEnabled()) return;                     // ★ 开关：profile.bpmActionTrace === false → 静默关闭
        var digest = [];
        for (var i = 0; i < actions.length && i < 3; i++) {        // 摘要 ≤3 条，避免留痕膨胀
            var a = actions[i] || {};
            digest.push({
                action: a.action || a.type || '',
                activityId: a.activityId || a.activity_id || a.id || ''
            });
        }
        docs(ctx).bpmActions = { count: actions.length, actions: digest, at: Date.now() };
        console.info('[ChatNext.DocCtx] BPM 动作留痕: count=' + actions.length);
        // ★ T10-6 B7b（R10/R14）：通用分派 —— 有订阅者即由插件完成提示；无订阅者则在 consume 内留痕
        consume(ctx, 'complete', d, '动作留痕');
    }

    /**
     * ★ 2026-11-08（SSE 审计 A-4 / 顺带 5）：**产物入口**。
     *
     * <p>证据：post/bpm-03 的 `complete.metadata` 已带产物路径
     * （如 `process-inst/bpm/artifacts/bpm_design_*.md`），但正文从头到尾没有"查看/下载/产物在哪"；
     * 用户只能自己去画布核对。</p>
     *
     * <p>口径：**只消费后端已下发的真实路径**，不臆造文件名；同一路径每轮只提示一次。</p>
     */
    function surfaceArtifact(ctx, d) {
        var meta = (d && d.metadata) || {};
        var path = meta.artifactVfsPath || meta.artifactPath || '';
        var bar = ctx.ui && ctx.ui.artifactBar;
        // 无论是否带路径：刷新一次服务端权威产物清单（右侧「产出物」页签同源）
        if (bar && typeof bar.scheduleLoad === 'function') { try { bar.scheduleLoad(); } catch (e) { /* 忽略渲染异常 */ } }
        if (!path) return;
        var seen = ctx.state._artifactNotices || (ctx.state._artifactNotices = {});
        if (seen[path]) return;
        seen[path] = 1;
        if (ctx.ui && ctx.ui.messages && typeof ctx.ui.messages.append === 'function') {
            ctx.ui.messages.append('assistant',
                '📦 **本轮产物已生成**：`' + path + '`（可在右侧「产出物」页签查看 / 下载）');
        }
    }

    function simple(label, fn) {
        return function (ctx, d, type) {
            ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
            ctx.resolver.apply(ctx.store, type, d);
            if (fn) fn(ctx, d, type);
        };
    }

    global.ChatNext.domains.docctx = {
        id: 'docctx', priority: 55,
        handlers: {
            // ★ T10-6 B2(2026-09-15)：职责 5 —— `complete` 事件的**追加只读消费者**（BPM 动作留痕 + 刷新提示）。
            //   归属仍是 conn 域（EventTypes.REGISTRY.complete.domain='conn'），本处只是并行订阅：
            //   Bus 按类型分发到**所有**声明该类型的域，故不依赖内核改动；此处**不调用 resolver.apply /
            //   不写 state.stats**，避免与 ConnDomain.complete 双渲染（ConnDomain 已完成正文收尾 + 树节点收口）。
            complete: function (ctx, d) { traceBpmActions(ctx, d); surfaceArtifact(ctx, d); },
            docview_render: simple('文档渲染', function (ctx, d) {
                docs(ctx).renders++;
                docs(ctx).last = { format: d.format || '', tool: d.renderTool || '' };
                ctx.ui.docPanel.render(d);
            }),
            // ★ 2026-11-04（P0 能力缺口）：缺口卡 —— 展示缺什么、能用什么替代、可申请开通
            capability_gap: simple('能力缺口', function (ctx, d) {
                if (ctx.ui && ctx.ui.docPanel && typeof ctx.ui.docPanel.capabilityGap === 'function') {
                    ctx.ui.docPanel.capabilityGap(d);
                }
            }),
            // ★ 2026-11-04（P3 独立授权卡）：写类工具被拦截 → 授权卡（直连 /api/chat/authz/grant）
            tool_authorization_required: simple('需要授权', function (ctx, d) {
                if (ctx.ui && ctx.ui.docPanel && typeof ctx.ui.docPanel.authzRequired === 'function') {
                    ctx.ui.docPanel.authzRequired(d);
                }
            }),
            doc_command: simple('文档命令', function (ctx, d) {
                docs(ctx).commands.push(d);
                if (docs(ctx).commands.length > 50) docs(ctx).commands.shift();
                ctx.ui.docPanel.command(d);
            }),
            tool_command: simple('工具命令'),
            annotation_change: simple('标注变更', function (ctx, d) { ctx.ui.docPanel.annotation(d); }),
            context_attachment: simple('上下文附件', function (ctx, d) {
                docs(ctx).attachments.push({ at: Date.now(), action: d.action || '', label: d.label || '', type: d.type || '' });
                if (docs(ctx).attachments.length > 100) docs(ctx).attachments.shift();
            }),
            attachment_analysis: simple('附件解析'),
            field_suggestion: simple('字段建议'),
            file_progress: simple('文件进度', function (ctx, d) {
                docs(ctx).fileProgress++;
                // ★ 2026-10-14（工具卡审计 §6.5「重复卡」）：`file_read` 的完成快照**归位到对应工具卡**
                //   （按工具事件同一 toolCallId 命中）⇒ 不再在消息流里另起一张"标题=路径"的独立行；
                //   无承接卡（重试路径 / 历史回放未带 toolCallId）→ 回退 DocPanel 行渲染，信息不丢。
                if (ctx.ui && ctx.ui.toolCard && typeof ctx.ui.toolCard.attachFile === 'function'
                    && ctx.ui.toolCard.attachFile(d)) return;
                ctx.ui.docPanel.fileProgress(d);
            }),
            file_change: simple('文件变更', function (ctx, d) { docs(ctx).fileChanges++; ctx.ui.docPanel.fileChange(d); }),
            // ★ T6-3：设计器渲染 → 产出卡（订阅方自述：`flow_designer_render` → 卡片 render + 跳转定位）；
            //   无订阅方时退回 R2-12 的留痕行为，不静默丢弃
            //   ★ T10-6 B7b：不再按名取 `ctx.ui.designerCard`，改由消费者注册表分派
            flow_designer_render: simple('设计器渲染', function (ctx, d, type) {
                docs(ctx).designer = { action: 'render', designer: d.designerType || d.designer || '', at: Date.now() };
                consume(ctx, type, d, '设计器渲染');
            }),
            flow_designer_switch: simple('设计器切换', function (ctx, d, type) {
                docs(ctx).designer = { action: 'switch', designer: d.designerType || d.designer || d.viewId || '', at: Date.now() };
                consume(ctx, type, d, '设计器切换');
            }),
            // ★ T6-3：画布刷新（页面侧生产者）—— 提示产出卡"可刷新"，无订阅方则留痕
            bpm_process_refresh: simple('流程画布刷新', function (ctx, d, type) {
                docs(ctx).designerRefresh = { processInstId: d.processInstId || '', at: Date.now() };
                consume(ctx, type, d, '画布刷新');
            }),
            // ★ T10-4：属性建议（FlowPropertyCapability 生产者）→ 属性建议卡（含"应用"→ 走 update_activity）；
            //   无订阅方时退回"仅留痕"（与 T6-3 同一回退口径，不静默丢弃）
            //   ★ T10-6 B7b：不再按名取 `ctx.ui.propertyCard`
            flow_property_suggest: simple('属性建议', function (ctx, d, type) {
                docs(ctx).propertySuggest = {
                    activityId: d.activityId || '', panelId: d.panelId || '',
                    mode: d.mode || '', designIntensity: d.designIntensity || '',
                    count: (d.suggestions && d.suggestions.length) || 0, at: Date.now()
                };
                consume(ctx, type, d, '属性建议');
            })
        }
    };
})(window);
