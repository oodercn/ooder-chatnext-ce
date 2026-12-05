/**
 * chatnext/domains/AgentDomain.js — *agent 协同域（agent_message / a2a_record / collab_request）
 * 设计 §B3：独立 AgentTrace 域（节点/边/消息/指标），从旧 collab 域拆出。
 *   旧架构：仅 `messages++` 计数（观察），无任何展现 → 本域补齐"展现 + 分析"。
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};

    function trace(ctx) { return ctx.state.agent; }

    function touchAgent(ctx, id) {
        if (!id) return;
        var t = trace(ctx);
        var n = t.nodes[id] = t.nodes[id] || { id: id, msgIn: 0, msgOut: 0, fail: 0, firstSeen: Date.now(), lastSeen: 0 };
        n.lastSeen = Date.now();
    }

    /**
     * ★ 2026-11-08（G5）：时间戳归一。
     *
     * <p>缺陷：台账回放（`replayA2A`）的行带 `created_at`，但 record 一律用 `Date.now()` 作
     * `at` ⇒ 打开 18:31 的会话，协作面板却显示"19:55:48"的委托，看起来像别的会话串进来。</p>
     *
     * <p>口径：优先用事件时间（epoch ms / 秒 / ISO 串），无效才回落当前时间。</p>
     */
    function toMs(v) {
        if (v == null || v === '') return 0;
        var n = Number(v);
        if (isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n;   // 秒 → 毫秒
        var t = Date.parse(String(v));
        return isFinite(t) ? t : 0;
    }

    function record(ctx, kind, d) {
        var t = trace(ctx);
        var from = d.fromAgentId || d.from || '';
        var to = d.toAgentId || d.to || '';
        var mtype = d.messageType || kind;
        var now = Date.now();
        var at = toMs(d.timestamp) || now;

        t.messages.push({
            at: at, kind: kind, from: from, to: to, messageType: mtype, priority: d.priority || 0, content: d.content,
            // ★ Q10（批次 C，2026-09-12）：后端**实际下发**的追踪字段
            //   （生产点：`StudioGossipConfig` 的 a2a 记录构造 / `A2aParallelCoordinator`）
            messageId: d.messageId || '', topic: d.topic || '', sceneGroupId: d.sceneGroupId || '',
            contextId: d.contextId || '', ts: d.timestamp || now
        });
        if (t.messages.length > 500) t.messages.shift();

        touchAgent(ctx, from); touchAgent(ctx, to);
        if (t.nodes[from]) t.nodes[from].msgOut++;
        if (t.nodes[to]) t.nodes[to].msgIn++;
        if (/FAIL|ERROR/i.test(String(mtype)) && t.nodes[from]) t.nodes[from].fail++;

        if (from || to) {
            var eid = from + '>' + to + ':' + mtype;
            var e = t.edges[eid] = t.edges[eid] || { from: from, to: to, messageType: mtype, count: 0, lastAt: 0, samples: [] };
            e.count++; e.lastAt = at;
            e.samples.push(at);
            if (e.samples.length > 100) e.samples.shift();
        }
    }

    /**
     * ★ Q10（批次 C）：A2A 幂等键（★ 2026-09-12 修正：**必须含状态**）。
     *
     * 键构成 = `messageId | 事件类型 | 状态`，三者都不可省：
     *   ① 事件类型：同一 messageId 会先发 `a2a_message`，投递失败时**再发** `a2a_failed`
     *      （同 messageId、不同事件类型）→ 不含类型会把失败事件丢掉（失败不可见）；
     *   ② 状态：上游 `A2AProtocolServiceImpl.sendMessage` 对**同一 messageId** 顺序发多条
     *      `a2a_message`（`SENT` → `LOCAL_CONSUMED`/`PUBLISHED`/`UNDELIVERABLE`/`FAILED`）
     *      → 不含状态会**吞掉状态推进**，会话行永远停在 `SENT`（实测确认）。
     *   ③ 真正的重复（MQTT 回环/重放）三者全同 → 仍被幂等丢弃。
     *
     * 事件类型来源按通道取值：独立事件名（`a2a_message`/`a2a_failed`）→ 由 `type` 参数传入；
     * 降级通道（`skill_progress`）→ 载荷 `progressType`；MQTT `a2a_record` → 载荷 `eventType`（可能缺）。
     * 会话聚合行按 `messageId` **原地更新**（`CollabView.appendA2A`），故状态推进既可见又不产生重复行。
     */
    function a2aKey(d, type) {
        var base = d.messageId
            || ((d.fromAgentId || '') + '>' + (d.toAgentId || '') + ':' + (d.messageType || '') + ':' + (d.timestamp || ''));
        var et = d.eventType || d.progressType || (type === 'a2a_record' ? '' : (type || ''));
        return base + '|' + et + '|' + (d.status || '');
    }

    /**
     * ★ 2026-09-12：**A2A 事件统一入口**（单一实现）。
     *
     * 三条来路共用本函数：
     *   ① `a2a_message` / `a2a_failed`（**首选**：上游 d75fe92c 起 `SseA2AEventPort` 经
     *      `SseEventPushService.broadcastToConversation` 推送的**独立 SSE 事件名**，经会话订阅到达）；
     *   ② `skill_progress` + `progressType ∈ {a2a_message,a2a_failed}`（**降级**：无会话订阅者/旧 jar 时
     *      经 `publishFlowEvent → fireSkillProgress` 落到 `skill_progress`，见 `SkillDomain` 分流）；
     *   ③ `a2a_record`（MQTT 聚合 / 会话壳转发）。
     *
     * 一致性：三条来路最终都由 `CollabView.appendA2A` 渲染为同一条 A2A 行（同 `messageId` 会**更新**该行），
     * 且事件树节点统一按**规范类型 `a2a_record`** 入树（单一表示，不出现三套 A2A 节点）。
     * `type` 仅用于**统计**（保留"消息实际走哪条通道"的可观测性）。
     */
    function ingestA2A(ctx, d, type) {
        ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
        var norm = normalizeA2A(d, type);
        record(ctx, 'a2a', norm);
        ctx.resolver.apply(ctx.store, 'a2a_record', d);       // ★ 规范类型入树（单一表示）
        if (ctx.ui.agentView) ctx.ui.agentView.message(norm);
        var convId = norm.conversationId || '';
        var fg = !ctx.meta || !ctx.meta.isForeground || ctx.meta.isForeground(convId);
        if (fg && ctx.ui.collabView) ctx.ui.collabView.appendA2A(norm);
    }

    /**
     * ★ 2026-09-12：把不同来路的 A2A 载荷归一为**同一种** A2A 记录形态
     * （`progressType → eventType`、缺失 `content` 时按方向/状态组装），保证三条来路渲染一致。
     *
     * ★ 2026-09-27（SSE 文案治理 P0-1 续）：合成 content 时**禁止**使用协议面原值 ——
     *   原实现为 `出站 TASK_REQUEST p2a-route → fin.bank-statement [PUBLISHED]`（英文枚举 + 裸 agentId），
     *   且该 content 会**随 A2A 记录持久化** → 消息流正文与列表预览长期泄漏（实测扫描命中）。
     *   现口径：只出**中文状态短句**（失败态转人话化原因）；方向/类型/agent 由渲染层用 `ChatNext.Copy` 叙述。
     */
    function normalizeA2A(d, type) {
        var n = {};
        var k;
        for (k in d) if (Object.prototype.hasOwnProperty.call(d, k)) n[k] = d[k];
        if (!n.eventType) n.eventType = n.progressType || (type && type !== 'a2a_record' ? type : '');
        if (!n.conversationId && n.convId) n.conversationId = n.convId;
        if (!n.content) {
            var CP = global.ChatNext && global.ChatNext.Copy;
            var errZh = n.error ? (CP ? CP.humanizeError(n.error) : '处理失败') : '';
            // 过渡兜底（Copy 未加载时也不得泄漏英文枚举/ID）：只给通用中文
            var stZh = n.status ? (CP ? CP.a2aStatus(n.status) : '处理中') : '';
            n.content = errZh ? ('未能完成：' + errZh) : (stZh || '协同消息');
        }
        return n;
    }

    /** ★ Q10：幂等集合（LRU 上限 300，避免长会话内存膨胀） */
    function alreadySeen(ctx, key) {
        var t = trace(ctx);
        t.seen = t.seen || {}; t.seenOrder = t.seenOrder || [];
        if (t.seen[key]) return true;
        t.seen[key] = 1; t.seenOrder.push(key);
        while (t.seenOrder.length > 300) delete t.seen[t.seenOrder.shift()];
        return false;
    }

    global.ChatNext.domains.agent = {
        id: 'agent', priority: 48,
        /**
         * ★ 2026-09-12：A2A 事件统一入口（供 `SkillDomain.skill_progress` 的 a2a 子类型分流调用）。
         * 内含幂等去重（键 = messageId|事件类型|状态，见 `a2aKey`）。
         */
        ingestA2A: function (ctx, d, type) {
            if (alreadySeen(ctx, a2aKey(d, type))) return;
            ingestA2A(ctx, d, type);
        },
        handlers: {
            agent_message: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                record(ctx, 'message', d);
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.agentView.message(d);
            },
            a2a_record: function (ctx, d, type) {
                // ★ Q10：先幂等去重（键含事件类型+状态，见 a2aKey）—— MQTT 回环/重复推送不重复入流与计数
                if (alreadySeen(ctx, a2aKey(d, type))) return;
                ingestA2A(ctx, d, type);
            },
            /** ★ 2026-09-12：A2A **首选通道**（独立 SSE 事件名，经会话订阅送达）—— 与 `a2a_record` 同一实现 */
            a2a_message: function (ctx, d, type) {
                if (alreadySeen(ctx, a2aKey(d, type))) return;
                ingestA2A(ctx, d, type);
            },
            /** ★ 2026-09-12：A2A 失败（独立事件名，含 error）—— 与 `a2a_message` 同键不同事件类型，**不会被去重吞掉** */
            a2a_failed: function (ctx, d, type) {
                if (alreadySeen(ctx, a2aKey(d, type))) return;
                ingestA2A(ctx, d, type);
            },
            collab_request: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                record(ctx, 'request', d);
                ctx.resolver.apply(ctx.store, type, d);
                ctx.ui.agentView.message(d);
            }
        }
    };

    /** 指标（供 AgentView 指标卡 / 诊断） */
    global.ChatNext.agentMetrics = function (state) {
        var t = state.agent;
        var msgs = t.messages;
        var lat = [];
        Object.keys(t.edges).forEach(function (k) {
            // ★ 2026-11-08（G5）：回放顺序是「新→旧」，先升序再取相邻差，否则间隔为负数
            var s = t.edges[k].samples.slice().sort(function (a, b) { return a - b; });
            for (var i = 1; i < s.length; i++) {
                var gap = s[i] - s[i - 1];
                if (gap >= 0) lat.push(gap);
            }
        });
        lat.sort(function (a, b) { return a - b; });
        var p95 = lat.length ? lat[Math.floor(lat.length * 0.95)] : 0;
        var byType = {};
        msgs.forEach(function (m) { byType[m.messageType] = (byType[m.messageType] || 0) + 1; });
        return {
            total: msgs.length, agents: Object.keys(t.nodes).length, edges: Object.keys(t.edges).length,
            p95GapMs: p95, byType: byType
        };
    };
})(window);
