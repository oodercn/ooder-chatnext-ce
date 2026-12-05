/**
 * chatnext/core/EventTypes.js — 事件类型注册表（新架构单一来源）
 *
 * 职责：把"事件"从散落的字符串常量收敛为**带元数据的注册表**：
 *   - 所属域（domain）：决定由哪个 Domain 插件消费
 *   - 嵌套类型（kind）：决定在事件树中的层级语义（B1）
 *   - 兼容别名（alias）：仅用于统一展示名，不改变分发（避免双消费）
 *   - 通道（channel）：chat / flow / conv
 *
 * 与旧架构的关系：**参考** 旧 `NlpChatInlineNetwork.js` 的监听名单与
 * `ChatBus.js` 的 SSE_TYPES/别名，但本文件为独立重写，不引用旧代码。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';

    /** 域常量 */
    var DOMAIN = {
        CONN: 'conn', STREAM: 'stream', TOOL: 'tool', FLOW: 'flow', PHASE: 'phase',
        HUMAN: 'human', SKILL: 'skill', AGENT: 'agent', COLLAB: 'collab', DOCCTX: 'docctx',
        // ★ G3-c（扩展）：工作台域 —— 独立 SSE 通道 /api/workbench/events/stream
        WB: 'wb'
    };

    /** 树节点类型（B1.1 kind） */
    var KIND = {
        SESSION: 'session', PROCESS: 'process', PHASE: 'phase', ACTIVITY: 'activity',
        TOOL: 'tool', STREAM: 'stream', HUMAN: 'human', AGENT: 'agent', ARTIFACT: 'artifact',
        NOTICE: 'notice', ERROR: 'error'
    };

    /**
     * ★ Q12（批次 D，2026-09-12）：**四象限标识**（归属以 §10.2 权威口径为准 —— 象限＝发起方×执行方，
     * 与「触发通道」正交）。只标注**协作类**事件；纯流式/流程事件为 null（不属四象限）。
     *   - `P2P` 人→人（`collab_request`：分享/受托通知）
     *   - `P2A` 人→Agent（发起侧动作，无独立 SSE 事件；前端操作栏 `DELEGATE_H2A/H2T` 体现）
     *   - `A2P` Agent→人（`human_confirm` / `human_auto_passed` / `guard_escalation`：确认与例外介入）
     *   - `A2A` Agent↔Agent（`a2a_message` / `a2a_failed` / `a2a_record` / `agent_message` / `sg_message`）
     */
    var QUADRANT = { P2P: 'P2P', P2A: 'P2A', A2P: 'A2P', A2A: 'A2A' };

    /**
     * ★ 2026-09-12（对齐上游实现，以新架构设计为准）：**A2A 事件的两条实际通道**。
     *
     * <p><b>① 首选（上游 d75fe92c 起）：独立 SSE 事件名</b> ——
     * `SseA2AEventPort.messageEmitted` 优先走 `SseEventPushService.broadcastToConversation(conversationId, eventType, data)`，
     * 事件名**原样透传** → 浏览器收到 `event: a2a_message` / `event: a2a_failed`（身份见下表 `a2a_message/a2a_failed`）。
     * 该通道**只有该会话有活跃订阅者时**才送达（故前端必须有会话订阅长连接，见 `ConvoStream`）。</p>
     *
     * <p><b>② 降级（无订阅者 / 旧 jar）：`skill_progress` 子类型</b> ——
     * `SseA2AEventPort` 的降级链会走 `SseEventEmitter.publishFlowEvent`
     * → `FlowEventPublisher.fireSkillProgress` → `SseEventPushListener.onSkillProgress`
     * → `pushSseEvent("skill_progress", data)`；此时**事件名恒为 `skill_progress`**，A2A 语义由载荷
     * `progressType` 区分（`a2a_message`/`a2a_failed`），由 `SkillDomain` 分流到 A2A 单一入口。</p>
     *
     * 两条来路都必须消费（否则"某条降级路径静默丢失"）；`A2A_PROGRESS_TYPES` 只用于②的识别。
     */
    var A2A_PROGRESS_TYPES = ['a2a_message', 'a2a_failed'];

    function isA2AProgress(progressType) {
        return !!progressType && A2A_PROGRESS_TYPES.indexOf(String(progressType)) >= 0;
    }

    /** 事件 → {domain, kind, channel, title} */
    var REGISTRY = {
        /* ---- 连接域 ---- */
        connected: { domain: DOMAIN.CONN, kind: KIND.SESSION, channel: 'chat', title: '连接建立' },
        complete: { domain: DOMAIN.CONN, kind: KIND.NOTICE, channel: 'chat', title: '本轮完成' },
        error: { domain: DOMAIN.CONN, kind: KIND.ERROR, channel: 'chat', title: '错误' },
        infrastructure_check: { domain: DOMAIN.CONN, kind: KIND.NOTICE, channel: 'flow', title: '基础设施检查' },
        infrastructure_repaired: { domain: DOMAIN.CONN, kind: KIND.NOTICE, channel: 'flow', title: '基础设施已修复' },

        /* ---- 流式域 ---- */
        token: { domain: DOMAIN.STREAM, kind: KIND.STREAM, channel: 'chat', title: '正文流' },
        thinking: { domain: DOMAIN.STREAM, kind: KIND.STREAM, channel: 'chat', title: '思考' },
        step: { domain: DOMAIN.STREAM, kind: KIND.STREAM, channel: 'chat', title: '步骤' },
        progress: { domain: DOMAIN.STREAM, kind: KIND.STREAM, channel: 'chat', title: '进度' },
        tool_call: { domain: DOMAIN.TOOL, kind: KIND.TOOL, channel: 'chat', title: '工具调用' },

        /* ---- 流程域 ---- */
        flow_plan: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '流程计划' },
        flow_start: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '流程启动' },
        flow_route: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '路由解析' },
        flow_step: { domain: DOMAIN.FLOW, kind: KIND.ACTIVITY, channel: 'flow', title: '流程步骤' },
        flow_complete: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '流程完成' },
        flow_completed: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '流程完成' },
        flow_failed: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '流程失败' },
        flow_paused: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '流程暂停' },
        flow_paused_summary: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '暂停摘要' },
        // ★★★ D5 修复(2026-09-28)：`flow_resumed` 此前**未登记**（服务端 /confirm 成功必推，前端却无此事件）
        //   ⇒ ① 事件被丢弃（status 停在 paused）；② 一旦 FlowDomain 声明该处理器，Bus.useDomain 的
        //   `ET.isKnown` 校验会直接抛 "domain flow declares unknown event: flow_resumed" **导致前端启动失败**。
        //   故此处必须与 domains/FlowDomain.js、events.contract.json 三处同步登记。
        flow_resumed: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '流程恢复' },
        flow_archived: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '流程归档' },
        // ★★★ E2 修复(2026-09-28)：`flow_terminated` 此前**未登记**（服务端 SkillFlowEngine.terminate
        //   成功后由 SseEventPushListener 必推，前端却无此事件）⇒ 用户点击「终止」后流程实例已 CANCELLED，
        //   面板却停在旧状态。须与 domains/FlowDomain.js、events.contract.json 三处同步登记。
        flow_terminated: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '流程终止' },
        flow_heartbeat: { domain: DOMAIN.FLOW, kind: KIND.PROCESS, channel: 'flow', title: '心跳' },
        flow_artifact: { domain: DOMAIN.FLOW, kind: KIND.ARTIFACT, channel: 'flow', title: '产物' },
        // ★ 2026-11-09（R1-7 前端接线）：建模/生成完成后由后端推送，前端据此打开页面。
        page_ready: { domain: DOMAIN.FLOW, kind: KIND.ARTIFACT, channel: 'flow', title: '页面就绪' },
        flow_result_table: { domain: DOMAIN.FLOW, kind: KIND.ARTIFACT, channel: 'flow', title: '结果表' },

        /* ---- 阶段域 ---- */
        phase_started: { domain: DOMAIN.PHASE, kind: KIND.PHASE, channel: 'flow', title: '阶段开始' },
        phase_paused: { domain: DOMAIN.PHASE, kind: KIND.PHASE, channel: 'flow', title: '阶段暂停' },
        phase_advanced: { domain: DOMAIN.PHASE, kind: KIND.PHASE, channel: 'flow', title: '阶段推进' },
        phase_closed: { domain: DOMAIN.PHASE, kind: KIND.PHASE, channel: 'flow', title: '阶段关闭' },
        phase_rolled_back: { domain: DOMAIN.PHASE, kind: KIND.PHASE, channel: 'flow', title: '阶段回退' },
        phase_summary: { domain: DOMAIN.PHASE, kind: KIND.PHASE, channel: 'flow', title: '阶段摘要' },
        // ★ P2-2：重连/重附着时由服务端补发的阶段快照（devLoopId + 当前阶段 + attempt + evidence）
        phase_snapshot: { domain: DOMAIN.PHASE, kind: KIND.PHASE, channel: 'flow', title: '阶段快照' },

        /* ---- 人工域（★ Q12：全部 A2P —— Agent→人 的确认/介入） ---- */
        human_confirm: { domain: DOMAIN.HUMAN, kind: KIND.HUMAN, channel: 'flow', title: '等待人工确认', quadrant: QUADRANT.A2P },
        human_auto_passed: { domain: DOMAIN.HUMAN, kind: KIND.HUMAN, channel: 'flow', title: '人工自动通过', quadrant: QUADRANT.A2P },
        // ★ 2026-11-08（H-2）：门失效但**未确认**（流程已推进/终结）——与"自动通过"语义严格区分
        human_gate_invalidated: { domain: DOMAIN.HUMAN, kind: KIND.HUMAN, channel: 'flow', title: '人工门失效（未确认）', quadrant: QUADRANT.A2P },
        // ★ Q16（批次 B，2026-09-12）：例外介入（loop>3 / BACKWARD 重试耗尽 → noMatchPolicy=ESCALATE_HUMAN）。
        //   生产者：SseEventPushListener.onGuardEscalation（该事件**唯一 SSE 出口**，载荷含
        //   humanMode=EXCEPTION_INTERVENTION / pendingOperation=INTERVENE_EXCEPTION / availableOperations / confirmId）；
        //   消费：HumanDomain → HumanStore（复用确认卡渲染管线；EXCEPTION_INTERVENTION 永不自动通过）。
        guard_escalation: { domain: DOMAIN.HUMAN, kind: KIND.HUMAN, channel: 'flow', title: '例外介入', quadrant: QUADRANT.A2P },

        /* ---- 工具流域 ---- */
        flow_thinking: { domain: DOMAIN.STREAM, kind: KIND.STREAM, channel: 'flow', title: '流程思考' },
        flow_tool_call: { domain: DOMAIN.TOOL, kind: KIND.TOOL, channel: 'flow', title: '流程工具调用' },
        flow_tool_progress: { domain: DOMAIN.TOOL, kind: KIND.TOOL, channel: 'flow', title: '工具进度' },
        flow_tool_output: { domain: DOMAIN.TOOL, kind: KIND.TOOL, channel: 'flow', title: '工具输出' },
        // ★ 2026-10-31（chatnext CLI P0）：命令生命周期（start/exit）—— 与 flow_tool_call 并行，
        //   承载 command/cwd/risk/needsConfirm/exitCode；旧链 RAD 已实现命令卡，本链先登记消费入口。
        cli_command: { domain: DOMAIN.TOOL, kind: KIND.TOOL, channel: 'flow', title: '命令执行' },

        /* ---- 技能/编排域 ---- */
        skill_match: { domain: DOMAIN.SKILL, kind: KIND.ACTIVITY, channel: 'flow', title: '技能匹配' },
        skill_result: { domain: DOMAIN.SKILL, kind: KIND.ACTIVITY, channel: 'flow', title: '技能结果' },
        skill_orchestrate: { domain: DOMAIN.SKILL, kind: KIND.ACTIVITY, channel: 'flow', title: '技能编排' },
        skill_execution_plan: { domain: DOMAIN.SKILL, kind: KIND.ACTIVITY, channel: 'flow', title: '执行计划' },
        // ★ 双语义：常规技能进度 + A2A 事件（`progressType ∈ A2A_PROGRESS_TYPES`，见 SkillDomain 分流）
        skill_progress: { domain: DOMAIN.SKILL, kind: KIND.ACTIVITY, channel: 'flow', title: '技能进度' },
        config_result: { domain: DOMAIN.SKILL, kind: KIND.NOTICE, channel: 'flow', title: '配置结果' },
        config_updated: { domain: DOMAIN.SKILL, kind: KIND.NOTICE, channel: 'flow', title: '配置更新' },
        tool_result: { domain: DOMAIN.SKILL, kind: KIND.TOOL, channel: 'flow', title: '工具结果' },
        scene_switch: { domain: DOMAIN.SKILL, kind: KIND.NOTICE, channel: 'flow', title: '场景切换' },
        harness_plan: { domain: DOMAIN.SKILL, kind: KIND.ACTIVITY, channel: 'flow', title: 'Harness 计划' },
        harness_step: { domain: DOMAIN.SKILL, kind: KIND.ACTIVITY, channel: 'flow', title: 'Harness 步骤' },
        harness_close_loop: { domain: DOMAIN.SKILL, kind: KIND.ACTIVITY, channel: 'flow', title: 'Harness 闭环' },
        harness_interrupt: { domain: DOMAIN.SKILL, kind: KIND.ACTIVITY, channel: 'flow', title: 'Harness 中断' },
        harness_resume: { domain: DOMAIN.SKILL, kind: KIND.ACTIVITY, channel: 'flow', title: 'Harness 恢复' },

        /* ---- 协同/Agent 域（★ Q12：P2P 人→人通知 / A2A 跨执行体） ---- */
        a2a_record: { domain: DOMAIN.AGENT, kind: KIND.AGENT, channel: 'conv', title: 'A2A 记录', quadrant: QUADRANT.A2A },
        // ★ 2026-09-12：A2A 事件**首选通道**（上游 d75fe92c 独立事件名，经会话订阅送达；见文件头 A2A 两通道说明）
        a2a_message: { domain: DOMAIN.AGENT, kind: KIND.AGENT, channel: 'conv', title: 'A2A 消息', quadrant: QUADRANT.A2A },
        a2a_failed: { domain: DOMAIN.AGENT, kind: KIND.AGENT, channel: 'conv', title: 'A2A 失败', quadrant: QUADRANT.A2A },
        collab_request: { domain: DOMAIN.AGENT, kind: KIND.AGENT, channel: 'conv', title: '协同请求', quadrant: QUADRANT.P2P },
        im_shell_update: { domain: DOMAIN.COLLAB, kind: KIND.NOTICE, channel: 'conv', title: '会话壳更新' },
        agent_message: { domain: DOMAIN.AGENT, kind: KIND.AGENT, channel: 'conv', title: 'Agent 消息', quadrant: QUADRANT.A2A },

        /* ---- 文档/上下文域 ---- */
        // ★ 2026-11-04（P0 能力缺口）：工具层“缺能力”事件 —— 由 tool_gap_report 推送，前端渲染缺口卡
        capability_gap: { domain: DOMAIN.SKILL, kind: KIND.NOTICE, channel: 'flow', title: '能力缺口' },
        // ★ 2026-11-04（P3 独立授权卡）：写类工具被能力级门禁拦截 —— 由 BaseChatScene 推送，
        //   前端渲染「授权卡」（仅本次/本会话/24h/拒绝，直连 /api/chat/authz/grant）
        tool_authorization_required: { domain: DOMAIN.HUMAN, kind: KIND.HUMAN, channel: 'flow', title: '需要授权', quadrant: QUADRANT.A2P },
        docview_render: { domain: DOMAIN.DOCCTX, kind: KIND.ARTIFACT, channel: 'flow', title: '文档渲染' },
        doc_command: { domain: DOMAIN.DOCCTX, kind: KIND.NOTICE, channel: 'flow', title: '文档命令' },
        tool_command: { domain: DOMAIN.DOCCTX, kind: KIND.NOTICE, channel: 'flow', title: '工具命令' },
        annotation_change: { domain: DOMAIN.DOCCTX, kind: KIND.NOTICE, channel: 'flow', title: '标注变更' },
        context_attachment: { domain: DOMAIN.DOCCTX, kind: KIND.NOTICE, channel: 'flow', title: '上下文附件' },
        attachment_analysis: { domain: DOMAIN.DOCCTX, kind: KIND.NOTICE, channel: 'flow', title: '附件解析' },
        field_suggestion: { domain: DOMAIN.DOCCTX, kind: KIND.NOTICE, channel: 'flow', title: '字段建议' },
        file_progress: { domain: DOMAIN.DOCCTX, kind: KIND.NOTICE, channel: 'flow', title: '文件进度' },
        file_change: { domain: DOMAIN.DOCCTX, kind: KIND.NOTICE, channel: 'flow', title: '文件变更' },
        // 设计器渲染：后端 DesignerRenderingCapability 推送该事件（独立页无设计器容器时也必须可分发，
        //   故在此登记；本注册表只描述**事件元数据**，不描述"哪个插件启用才有意义"——
        //   展示策略与消费者见各插件文件（★ T10-6 B7b：策略注释已移入插件）
        flow_designer_render: { domain: DOMAIN.DOCCTX, kind: KIND.ARTIFACT, channel: 'flow', title: '设计器渲染' },
        flow_designer_switch: { domain: DOMAIN.DOCCTX, kind: KIND.NOTICE, channel: 'flow', title: '设计器切换' },
        // 画布刷新（生产者：页面侧刷新动作；消费者与呈现方式见插件文件）
        bpm_process_refresh: { domain: DOMAIN.DOCCTX, kind: KIND.NOTICE, channel: 'flow', title: '流程画布刷新' },
        // 属性建议（生产者：FlowPropertyCapability#pushSuggestEvent 经 StudioChatController#pushFlowEvent；
        //   消费者与呈现方式见插件文件）
        flow_property_suggest: { domain: DOMAIN.DOCCTX, kind: KIND.ARTIFACT, channel: 'flow', title: '属性建议' },

        /* ---- ★ G3-c（扩展）：工作台域（独立 SSE 通道 /api/workbench/events/stream） ---- */
        scene_event: { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '场景事件' },
        sg_message: { domain: DOMAIN.WB, kind: KIND.AGENT, channel: 'wb', title: '场景组消息', quadrant: QUADRANT.A2A },
        'workbench.todo.created': { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '待办创建' },
        'workbench.todo.updated': { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '待办更新' },
        'workbench.todo.completed': { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '待办完成' },
        'workbench.todo.relay.received': { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '待办接力接收' },
        'workbench.todo.relay.completed': { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '待办接力完成' },
        'workbench.todo.relay.complete-back': { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '待办完成回传' },
        'workbench.todo.delegated.remote': { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '跨节点委派' },
        'workbench.collaboration.updated': { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '协同确认' },
        'workbench.collaboration.assigned': { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '协同指派' },
        // ★ 入口闭环 T7(2026-09-24)：流程定义变更（保存/发布后由 ProcessDefChangeNotifier 广播）
        process_def_updated: { domain: DOMAIN.WB, kind: KIND.NOTICE, channel: 'wb', title: '流程定义更新' }
    };

    /** 兼容别名：仅用于展示/统计归并，不改变分发目标 */
    var ALIASES = {
        flow_completed: 'flow_complete',
        flow_paused_summary: 'flow_paused'
    };

    /** 本地伪事件（非 SSE，但需纳入总线统一管理） */
    var LOCAL_EVENTS = ['_confirm_response', 'visibilitychange'];

    /** 连接类事件不受前台门控限制 */
    var ALWAYS_DISPATCH = ['connected', 'complete', 'error', 'flow_heartbeat'];

    /** 无需业务活性的心跳类 */
    var HEARTBEAT_EVENTS = ['flow_heartbeat'];

    var TYPES = Object.keys(REGISTRY);

    /** 按域分组（供 DomainRegistry 装配与审计） */
    function byDomain() {
        var m = {};
        TYPES.forEach(function (t) {
            var d = REGISTRY[t].domain;
            (m[d] = m[d] || []).push(t);
        });
        return m;
    }

    /**
     * ★ 2026-09-12：**按通道分组**（chat / flow / conv / wb）。
     *
     * <p>为什么需要：`conv` 是**通道**（`channel: 'conv'`）而不是**域**（域是 `agent`/`collab`），
     * 故"按域取类型"（`byDomain()['conv']`）恒为空 —— 会话订阅长连接（`ConvoStream`）据此取监听清单时
     * 会得到 0 类、事件被静默丢弃（真机实测暴露：`[ChatNext.Convo] 会话订阅已连接（监听 0 类）`）。</p>
     */
    function byChannel(channel) {
        return TYPES.filter(function (t) { return REGISTRY[t].channel === channel; });
    }

    /** 全部通道名（诊断/契约分组用） */
    function channels() {
        var s = [];
        TYPES.forEach(function (t) { if (s.indexOf(REGISTRY[t].channel) < 0) s.push(REGISTRY[t].channel); });
        return s;
    }

    /** 取域；未知事件归 'conn' 并告警（不静默） */
    function domainOf(type) {
        var e = REGISTRY[type];
        if (!e) return null;
        return e.domain;
    }

    function kindOf(type) {
        var e = REGISTRY[type];
        return e ? e.kind : KIND.NOTICE;
    }

    /** ★ Q12：取四象限标识（未标注 → null，**不臆造**） */
    function quadrantOf(type) {
        var e = REGISTRY[type];
        return (e && e.quadrant) ? e.quadrant : null;
    }

    function canonical(type) { return ALIASES[type] || type; }
    function isKnown(type) { return !!REGISTRY[type]; }
    function isAlways(type) { return ALWAYS_DISPATCH.indexOf(type) >= 0; }
    function isHeartbeat(type) { return HEARTBEAT_EVENTS.indexOf(type) >= 0; }

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.EventTypes = {
        DOMAIN: DOMAIN, KIND: KIND, QUADRANT: QUADRANT, REGISTRY: REGISTRY, ALIASES: ALIASES,
        LOCAL_EVENTS: LOCAL_EVENTS, TYPES: TYPES,
        A2A_PROGRESS_TYPES: A2A_PROGRESS_TYPES, isA2AProgress: isA2AProgress,   // ★ A2A 子类型（skill_progress 通道）
        byDomain: byDomain, byChannel: byChannel, channels: channels, domainOf: domainOf, kindOf: kindOf,
        quadrantOf: quadrantOf,
        canonical: canonical, isKnown: isKnown, isAlways: isAlways, isHeartbeat: isHeartbeat
    };
})(window);
