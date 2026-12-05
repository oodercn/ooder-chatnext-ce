/**
 * chatnext/core/EventTreeResolver.js — 事件 → 树节点关系解析（纯函数）
 *
 * 职责：把一条 SSE 事件解析为 {op, nodeId, parentId, kind, title, status, patch}
 * 纯函数、无副作用 → 可单测；渲染层只消费其输出。
 *
 * 嵌套规则（对齐设计 §B1.2）：
 *   session(connected) → process(flow_start/flow_plan) → phase(phase_*) → activity(flow_step)
 *                     → tool(flow_tool_*) / human(human_confirm) / stream(token|thinking)
 *   agent(agent_message/a2a_record/collab_request) 挂在当前 process 下
 *
 * ★ G5 流程可视化深度（2026-09-11）：
 *   1. **多流程实例上下文隔离**：父子流程事件交错到达，`phaseId/activityId/activityInstId`
 *      必须**按 processInstId 分别记忆**（`_byProc`），否则子流程的 phase/activity 会污染父流程，
 *      导致后续步骤被挂到错误父节点（旧架构用 `_flowInstances` 实例表解决同一问题）。
 *   2. **子流程嵌套挂载**：后端在子流程 `flow_start` 上带
 *      `parentInstId/parentProcessInstId/parentActivityId`（SseEventPushListener.java#L274-L292），
 *      据此把子流程 process 节点挂到**父活动**（无 parentActivityId 则挂父流程）之下。
 *   3. **活动日志**：`step`/`progress` 不再丢弃，转为当前活动节点的 `LOG` 条目
 *      （对齐旧 `_appendActivityLog`：按 running 活动聚合、上限截断）。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';
    var ET = global.ChatNext.EventTypes;
    var KIND = ET.KIND;

    function Resolver() {
        this._sessionId = '';
        this._lastPid = '';
        // ★ G5-1：按流程实例隔离的上下文（pid -> {phaseId, activityId, activityInstId}）
        this._byProc = {};
    }

    /** 字段归一（后端多来源字段名不一致，统一在此收口） */
    Resolver.normalize = function (d) {
        d = d || {};
        if (!d.processInstId && d.processInstanceId) d.processInstId = d.processInstanceId;
        if (!d.type && d.confirmType) d.type = d.confirmType;
        if (!d.parentProcessInstId && d.parentInstId) d.parentProcessInstId = d.parentInstId;
        return d;
    };

    /** 取（或建）某流程实例的上下文 */
    Resolver.prototype._cur = function (pid) {
        var key = pid || this._lastPid || '';
        var c = this._byProc[key];
        if (!c) c = this._byProc[key] = { processInstId: key, phaseId: '', activityId: '', activityInstId: '' };
        return c;
    };

    /** 供域插件读取"当前上下文"（替代旧 `_current` 属性用法；按 pid 隔离） */
    Resolver.prototype.current = function (pid) { return this._cur(pid); };

    Resolver.prototype._pid = function (d) {
        var pid = d.processInstId || '';
        if (pid) this._lastPid = pid;
        return pid || this._lastPid || '';
    };
    Resolver.prototype._aid = function (d, pid) { return d.activityInstId || this._cur(pid).activityInstId || ''; };
    Resolver.prototype._phase = function (d, pid) { return d.phaseId || this._cur(pid).phaseId || ''; };

    /** ★ G5-2：子流程节点挂载点（父活动优先，其次父流程）
     *  注意：后端 `parentActivityId` 是**活动定义ID**，而树节点键用 **activityInstId**；
     *  故优先用父流程当前活动实例，定义ID 仅作兜底（无 activityInstId 时 flow_step 的键为 `id:attempt`）。
     */
    Resolver.prototype._subflowParent = function (d) {
        var ppid = d.parentProcessInstId || d.parentInstId || '';
        if (!ppid) return null;
        var pcur = this._cur(ppid);
        if (pcur.activityInstId && (!d.parentActivityId || pcur.activityId === d.parentActivityId)) {
            return 'activity:' + ppid + ':' + pcur.activityInstId;
        }
        if (d.parentActivityId) return 'activity:' + ppid + ':' + d.parentActivityId + ':1';
        return 'process:' + ppid;
    };

    /**
     * @returns {op:'ADD'|'UPDATE'|'BUMP'|'LOG'|'IGNORE', nodeId, parentId, kind, title, status, props, entry}
     */
    Resolver.prototype.resolve = function (type, raw) {
        var d = Resolver.normalize(raw);
        var meta = ET.REGISTRY[type] || { kind: KIND.NOTICE, title: type };
        var pid, cur, aid, parentId, nodeId, status = 'running', props = {};

        switch (type) {
            /* ---------- 根：会话 ---------- */
            case 'connected':
                this._sessionId = d.sessionId || '';
                return { op: 'ADD', kind: KIND.SESSION, parentId: null, nodeId: 'session:' + (d.sessionId || 'anon'),
                         title: '会话 ' + (d.sessionId || ''), status: 'done' };

            /* ---------- L1 流程 ---------- */
            case 'flow_plan':
            case 'flow_start': {
                pid = this._pid(d);
                var sfParent = this._subflowParent(d);
                var isSub = !!sfParent;
                return {
                    op: 'ADD', kind: KIND.PROCESS,
                    parentId: isSub ? sfParent : ('session:' + (this._sessionId || 'anon')),
                    nodeId: 'process:' + pid,
                    // 子流程优先用 flowName（后端已替换为父活动 displayName，见 SseEventPushListener#L287-L292）
                    title: (isSub ? (d.flowName || d.processDefId || d.flowId) : (d.processDefId || d.flowId || d.flowName)) || pid || '流程',
                    status: 'running',
                    props: { scene: d.processDefId || d.flowId || '', subflow: isSub,
                             parentPid: d.parentProcessInstId || d.parentInstId || '',
                             parentActivityId: d.parentActivityId || '' }
                };
            }
            case 'flow_archived':
            case 'flow_complete':
            case 'flow_completed':
                pid = this._pid(d);
                return { op: 'UPDATE', nodeId: 'process:' + pid, parentId: null, kind: KIND.PROCESS,
                         title: null, status: 'done', props: { closedAt: Date.now() } };
            case 'flow_failed':
                pid = this._pid(d);
                return { op: 'UPDATE', nodeId: 'process:' + pid, parentId: null, kind: KIND.PROCESS,
                         title: null, status: 'failed', props: { error: d.error || d.message || '' } };
            case 'flow_paused':
                pid = this._pid(d);
                return { op: 'UPDATE', nodeId: 'process:' + pid, parentId: null, kind: KIND.PROCESS,
                         title: null, status: 'waiting', props: { pausedMessage: d.message || '' } };
            case 'flow_paused_summary':
                pid = this._pid(d);
                return { op: 'BUMP', nodeId: 'process:' + pid + ':paused_summary', parentId: 'process:' + pid,
                         kind: KIND.ARTIFACT, title: '暂停摘要', status: 'done', props: { summary: d.summary || d.message || '' } };
            case 'flow_route':
                pid = this._pid(d);
                return { op: 'BUMP', nodeId: 'process:' + pid + ':route', parentId: 'process:' + pid,
                         kind: KIND.NOTICE, title: '路由 → ' + (d.title || d.flowId || d.sceneId || ''), status: 'done',
                         props: { parentPid: d.parentInstId || '' } };
            case 'flow_heartbeat':
                return { op: 'IGNORE' };
            case 'flow_artifact':
            case 'flow_result_table':
                pid = this._pid(d);
                return { op: 'ADD', kind: KIND.ARTIFACT, parentId: 'process:' + pid,
                         nodeId: 'artifact:' + pid + ':' + (d.artifactId || d.name || Date.now()),
                         title: d.name || meta.title, status: 'done' };

            /* ---------- L2 阶段 ---------- */
            case 'phase_started':
                pid = this._pid(d);
                cur = this._cur(pid);
                cur.phaseId = d.phaseId || '';
                return { op: 'ADD', kind: KIND.PHASE, parentId: 'process:' + pid, nodeId: 'phase:' + pid + ':' + cur.phaseId,
                         title: (d.displayName || d.phaseId || '阶段'), status: 'running',
                         props: { classification: d.classification || '', order: d.order } };
            case 'phase_closed':
                pid = this._pid(d);
                cur = this._cur(pid);
                if (d.phaseId) cur.phaseId = d.phaseId;
                return { op: 'UPDATE', nodeId: 'phase:' + pid + ':' + cur.phaseId, parentId: null,
                         kind: KIND.PHASE, title: null, status: 'done' };
            case 'phase_summary':
                pid = this._pid(d);
                cur = this._cur(pid);
                if (d.phaseId) cur.phaseId = d.phaseId;
                return { op: 'BUMP', nodeId: 'phase:' + pid + ':' + cur.phaseId + ':summary',
                         parentId: 'phase:' + pid + ':' + cur.phaseId, kind: KIND.ARTIFACT,
                         title: '阶段摘要', status: 'done', props: { payload: d } };
            case 'phase_advanced':
            case 'phase_paused':
            case 'phase_rolled_back': {
                pid = this._pid(d);
                cur = this._cur(pid);
                var ph = d.phaseId || cur.phaseId || '';
                var st = type === 'phase_paused' ? 'waiting' : 'running';
                return { op: 'UPDATE', nodeId: 'phase:' + pid + ':' + ph, parentId: null, kind: KIND.PHASE,
                         title: null, status: st, props: { lastPhaseEvent: type } };
            }

            /* ---------- L3 活动（流程步骤） ---------- */
            case 'flow_step': {
                pid = this._pid(d);
                cur = this._cur(pid);
                var activityId = d.activityId || d.stepId || '';
                cur.activityId = activityId;
                cur.activityInstId = d.activityInstId || cur.activityInstId;
                var actKey = d.activityInstId || (activityId + ':' + (d.attempt || 1));
                var parent = cur.phaseId ? ('phase:' + pid + ':' + cur.phaseId) : ('process:' + pid);
                var aStatus = (d.status === 'completed' || d.status === 'done') ? 'done'
                            : (d.status === 'failed' ? 'failed' : 'running');
                return { op: 'BUMP', nodeId: 'activity:' + pid + ':' + actKey, parentId: parent,
                         kind: KIND.ACTIVITY, title: d.displayName || d.name || activityId || '步骤',
                         status: aStatus, props: { streamText: d.streamText || '', activityId: activityId } };
            }

            /* ---------- ★ G5-4 活动日志（step/progress → 当前活动节点） ---------- */
            case 'step':
            case 'progress': {
                // ★ 2026-11-03（审计整改 #4）：progress 已改为**纯进度事件**（narrative=false，不带 message），
                //   旁白只由 step 承载；这里不再把 progress 当活动日志，避免同一条文案被记两次。
                if (type === 'progress' && d && d.narrative === false) return { op: 'IGNORE' };
                pid = this._pid(d);
                cur = this._cur(pid);
                var logKey = cur.activityInstId || cur.activityId;
                if (!logKey) return { op: 'IGNORE' };       // 无活动上下文 → 仍由 TaskPanel 消费
                return { op: 'LOG', nodeId: 'activity:' + pid + ':' + logKey, parentId: null, kind: KIND.ACTIVITY,
                         entry: { type: type, text: d.message || d.text || d.statusMessage || d.label || type,
                                  status: d.status || '', time: d.timestamp || Date.now() } };
            }

            /* ---------- L4 工具 ---------- */
            case 'flow_tool_call':
            case 'tool_call': {
                pid = this._pid(d);
                var tName = d.toolName || d.name || 'tool';
                var tKey = d.activityInstId || ('t' + (tName) + ':' + (d.timestamp || Date.now()));
                // ★ 2026-09-17：终态（completed/done）此前被压成 running（与本文件 L185 活动分支口径不一致），
                //   实测时间线里的工具条目执行完仍显示「运行中」，与工具卡片状态自相矛盾。
                return { op: 'BUMP', nodeId: 'tool:' + pid + ':' + tKey, parentId: this._toolParent(pid),
                         kind: KIND.TOOL, title: d.displayName || tName,
                         status: d.status === 'failed' ? 'failed'
                             : ((d.status === 'completed' || d.status === 'done') ? 'done' : 'running'),
                         props: { toolName: tName, toolType: d.toolType || '', payload: d } };
            }
            case 'flow_tool_progress':
                pid = this._pid(d);
                return { op: 'BUMP', nodeId: 'tool:' + pid + ':' + (d.activityInstId || d.toolName || 'tool') + ':progress',
                         parentId: this._toolParent(pid), kind: KIND.TOOL,
                         title: (d.toolName || '工具') + ' 进度', status: 'running',
                         props: { progress: d.progress, statusMessage: d.statusMessage || '' } };
            case 'flow_tool_output':
                pid = this._pid(d);
                return { op: 'BUMP', nodeId: 'tool:' + pid + ':' + (d.activityInstId || d.toolName || 'tool') + ':out',
                         parentId: this._toolParent(pid), kind: KIND.STREAM,
                         title: (d.toolName || '工具') + ' 输出', status: 'running',
                         props: { chunk: d.chunk || '', streamType: d.streamType || '' } };

            /* ---------- L4 人工 ---------- */
            case 'human_confirm': {
                pid = this._pid(d);
                cur = this._cur(pid);
                var cid = d.confirmId || d.activityId || '';
                cur.activityId = d.activityId || cur.activityId;
                var hParent = (cur.activityId && pid && cur.activityInstId)
                    ? ('activity:' + pid + ':' + cur.activityInstId) : ('process:' + pid);
                return { op: 'ADD', kind: KIND.HUMAN, parentId: hParent, nodeId: 'human:' + pid + ':' + cid,
                         title: d.activityDisplayName || d.activityName || '等待确认',
                         status: 'waiting', collapsed: false,
                         props: { confirmId: cid, activityId: d.activityId || '', type: (d.type || d.confirmType || 'CONFIRM'),
                                  humanMode: d.humanMode || 'CONFIRM', message: d.message || '' } };
            }
            case 'human_auto_passed': {
                pid = this._pid(d);
                /**
                 * ★ 2026-11-08（SSE 审计 H-4）：这里只收敛状态，**不覆盖节点原有 data**
                 *   （否则 humanMode/message 等字段会被冲掉）。是否"未确认即关闭"
                 *   由 HumanDomain 结合 `userActed` 判定后再补写 data.autoCancelled。
                 */
                return { op: 'UPDATE', nodeId: 'human:' + pid + ':' + (d.confirmId || d.activityId || ''),
                         parentId: null, kind: KIND.HUMAN, title: null, status: 'auto_passed' };
            }
            case 'human_gate_invalidated': {
                // ★ 2026-11-08（H-2）：失效但未确认 —— 节点置 invalidated（不可点），不写成"已完成"
                pid = this._pid(d);
                return { op: 'UPDATE', nodeId: 'human:' + pid + ':' + (d.confirmId || d.activityId || ''),
                         parentId: null, kind: KIND.HUMAN, title: null, status: 'invalidated' };
            }

            /* ---------- 流式 ---------- */
            case 'thinking':
            case 'flow_thinking': {
                pid = this._pid(d);
                return { op: 'BUMP', nodeId: 'stream:' + pid + ':' + (this._aid(d, pid) || 'think') + ':thinking',
                         parentId: this._streamParent(pid), kind: KIND.STREAM,
                         title: '思考', status: 'running', props: { text: d.detail || d.text || '', streamKind: 'thinking' } };
            }
            case 'token': {
                pid = this._pid(d);
                return { op: 'BUMP', nodeId: 'stream:' + pid + ':' + (this._aid(d, pid) || 'main') + ':token',
                         parentId: this._streamParent(pid), kind: KIND.STREAM,
                         title: '正文', status: 'running', props: { text: d.text || '', streamKind: 'token' } };
            }

            /* ---------- 完成/错误 ---------- */
            case 'complete':
                return { op: 'ADD', kind: KIND.NOTICE, parentId: null, nodeId: 'notice:complete:' + (d.messageId || Date.now()),
                         title: '本轮完成', status: 'done', props: { summary: d.summary || '', content: d.content || '' } };
            case 'error':
                return { op: 'ADD', kind: KIND.ERROR, parentId: null, nodeId: 'error:' + Date.now(),
                         title: '错误', status: 'failed', props: { message: d.message || d.reason || '' } };

            /* ---------- Agent / 协同 ---------- */
            case 'agent_message':
            case 'a2a_record':
            case 'collab_request': {
                pid = this._pid(d);
                var agentKey = (d.traceId || d.messageId || (d.fromAgentId || '') + '>' + (d.toAgentId || '') + ':' + (d.timestamp || Date.now()));
                return { op: 'ADD', kind: KIND.AGENT, parentId: 'process:' + pid,
                         nodeId: 'agent:' + pid + ':' + agentKey,
                         title: (d.messageType || meta.title) + (d.fromAgentId ? ' ' + d.fromAgentId + '→' + (d.toAgentId || '') : ''),
                         status: 'done', props: { messageType: d.messageType || '', from: d.fromAgentId || d.from || '',
                                                  to: d.toAgentId || d.to || '', priority: d.priority, content: d.content } };
            }
            case 'im_shell_update':
                return { op: 'BUMP', nodeId: 'notice:im_shell:' + (d.convId || ''), parentId: null,
                         kind: KIND.NOTICE, title: '会话壳更新', status: 'done', props: { state: d.state || d.type || '' } };

            default:
                return { op: 'IGNORE' };
        }
    };

    Resolver.prototype._toolParent = function (pid) {
        var cur = this._cur(pid);
        var act = cur.activityInstId || cur.activityId;
        return act ? ('activity:' + pid + ':' + act) : ('process:' + pid);
    };
    Resolver.prototype._streamParent = function (pid) {
        var cur = this._cur(pid);
        var act = cur.activityInstId || cur.activityId;
        return act ? ('activity:' + pid + ':' + act) : ('process:' + pid);
    };

    /** 应用解析结果到 store（ADD/UPDATE/BUMP/LOG 四态） */
    Resolver.prototype.apply = function (store, type, raw) {
        var r = this.resolve(type, raw);
        if (!r || r.op === 'IGNORE') return null;
        var spec = {
            id: r.nodeId, parentId: r.parentId, kind: r.kind, title: r.title,
            status: r.status, domain: ET.domainOf(type) || '', collapsed: r.collapsed,
            // ★ Q12：四象限标识随节点携带
            //   （A2A 事件经上游 `skill_progress` 通道到达时，由 SkillDomain 分流为规范类型 `a2a_record`，
            //    故此处按类型表取值即可，无需载荷感知分支 —— 单一机制）
            quadrant: ET.quadrantOf(type) || null
        };
        if (r.op === 'ADD') {
            if (store.has(r.nodeId)) return store.update(r.nodeId, { status: r.status, title: r.title || store.get(r.nodeId).title, data: r.props, t1: Date.now() });
            spec.data = r.props || null;
            return store.add(spec);
        }
        if (r.op === 'UPDATE') {
            if (!store.has(r.nodeId)) { spec.status = r.status; spec.data = r.props || null; return store.add(spec); }
            return store.update(r.nodeId, { status: r.status, title: r.title || undefined, data: r.props, t1: Date.now() });
        }
        if (r.op === 'BUMP') {
            if (!store.has(r.nodeId)) { spec.status = r.status; spec.data = r.props || null; return store.add(spec); }
            return store.bump(r.nodeId, { status: r.status, data: r.props });
        }
        if (r.op === 'LOG') {
            if (!store.has(r.nodeId)) return null;     // 活动节点尚未建立 → 丢弃（TaskPanel 已消费）
            return store.log(r.nodeId, r.entry);
        }
        return null;
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.EventTreeResolver = Resolver;
})(window);
