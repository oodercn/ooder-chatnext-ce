/**
 * chatnext/plugins/bpm/BpmHumanOps.js — 人工操作码 / 待办动作端点（插件）
 *
 * ★ T10-6 B7b(2026-09-16)（内核污染 R6）：把内核里写死的
 *   · 「特殊操作码集合」（`SPECIAL_SEND/WITHDRAW/RETURN/DELEGATE_H2A|H2H|H2T/APPROVE/INTERVENE_EXCEPTION/ROUTE_TO`）
 *   · 委托目标选择器的候选来源与文案（人 / Agent / 待办）
 *   · 委托**操作角色**（`role: 'delegate-transfer'`，内核"委托办理"入口据此取操作码）与目标上下文形状
 *   · 委托回执文案
 *   · 待办动作端点（`/api/bpm/workbench/todos/{id}/accept|reject`）与回执文案
 *   全部迁入本插件。内核只保留**通用**能力：查表分流 → POST → 回执落位
 *   （见 `App#registerHumanOp` / `#registerTodoAction` / `#submitOperation`）。
 *
 * 行为等价（改造前 → 改造后**逐字节一致**）：
 *   · 操作码 → 端点：9 个码全部 `POST /api/studio/chat/human-op`（body 键序
 *     `processInstId / activityId / operation / conversationId / reason / targetActivityId / delegateContext` 不变）；
 *   · 未注册码 → 内核既有兜底路径（有 node → HumanStore 续跑链，否则 `/confirm`）；
 *   · 委托目标选择：未带目标时先选目标（H2A=Agent / H2T=待办 / H2H=人员），选定后按旧口径拼 `delegateContext`；
 *   · 委托回执条文案（H2A/H2H/H2T）与待办「接受/拒绝」回执文案：与改造前**逐字一致**；
 *   · 待办端点：`/api/bpm/workbench/todos/{todoId}/accept`（无 body）、`/reject`（body `{reason:'用户拒绝协作邀请'}`）。
 *
 * 启用范围：改造前上述分流与端点在**三个 App 入口页**恒生效（与 profile 无关）→ 本插件在三个 profile
 *   的 `plugins` 中显式开启（bpmview 走 MiniChat，其操作分流不经本插件）。
 *
 * 约束：IIFE + 挂 `ChatNext.Plugins.*`（非 ES module）；禁止原生弹窗；异常不静默（console 告警）。
 */
(function (global) {
    'use strict';

    var ID = 'humanOps';

    /** 统一人工操作通道端点（改造前 `App#sendHumanOp` 的同一字面量） */
    var HUMAN_OP_ENDPOINT = '/api/studio/chat/human-op';
    /** 待办服务端点前缀（改造前 `App#_acceptInvite/_rejectInvite` 的同一字面量） */
    var TODO_BASE = '/api/bpm/workbench/todos/';

    /** 需走人工操作通道的操作码（改造前 `App#_isSpecialOp` 的同一集合） */
    var OP_CODES = ['SPECIAL_SEND', 'WITHDRAW', 'RETURN', 'DELEGATE_H2A', 'DELEGATE_H2H', 'DELEGATE_H2T',
        'APPROVE', 'INTERVENE_EXCEPTION', 'ROUTE_TO'];

    /* ---------------- 委托目标选择（候选来源/文案：改造前 `App#_pickDelegateTarget` 同口径） ---------------- */

    function pickAgent() {
        return {
            icon: 'ri-robot-line',
            title: '委托给 Agent（执行体）',
            hint: '选择 Agent —— 提交后将产生 A2A 派发',
            sendLabel: '派发',
            withAgents: true,
            context: function (t, payload) {
                return { targetId: t.targetId, comment: (payload && payload.reason) || '' };
            }
        };
    }

    function pickTask() {
        return {
            icon: 'ri-task-line',
            title: '委托给待办（Task）',
            hint: '选择一个待办作为委托目标（下发 delegateContext.targetId）',
            sendLabel: '委托',
            withTasks: true,
            context: function (t, payload) {
                return { targetId: t.targetId, comment: (payload && payload.reason) || '' };
            }
        };
    }

    function pickUser() {
        return {
            icon: 'ri-user-shared-line',
            title: '委托办理',
            hint: '选择一位受托人，转办后其待办列表出现该任务',
            sendLabel: '委托',
            context: function (t, payload) {
                return {
                    targetId: t.targetId,
                    targetUserId: t.targetUserId,
                    comment: (payload && payload.reason) || ''
                };
            }
        };
    }

    /* ---------------- 委托回执（改造前 `App#_delegateReceipt` 逐字口径） ---------------- */

    function delegateReceipt(opCode, resp, body) {
        var dctx = (body && body.delegateContext) || {};
        var target = dctx.targetId || dctx.targetUserId || '（未提供）';
        if (opCode === 'DELEGATE_H2A') {
            var h = (resp && resp.h2aDispatch) || null;
            if (h && h.dispatched) {
                return '【A2A 派发回执】已委托给 Agent「' + (h.agentName || h.agentId || target) + '」'
                    + '；待办=' + (h.todoId || '（未返回）')
                    + '；远端任务=' + (h.remoteTaskId || '（未返回）')
                    + (h.online === false ? '；该 Agent 当前离线，任务已登记待其上线执行' : '');
            }
            return '【A2A 派发·结果未确认】目标 Agent「' + target + '」未返回派发回执：'
                + ((h && h.reason) || '服务端未返回 h2aDispatch（请检查 Agent 目录与待办登记）');
        }
        if (opCode === 'DELEGATE_H2H') {
            return '【委托回执】已委托给「' + target + '」（范围=' + (dctx.scope || 'todo')
                + '，权限=' + (dctx.permission || 'member') + '）；其待办列表可见该任务';
        }
        if (opCode === 'DELEGATE_H2T') {
            return '【委托回执】已把当前活动委托给待办「' + target + '」（DELEGATE_H2T）';
        }
        return '';
    }

    /* ---------------- 待办动作（改造前 `App#_acceptInvite/_rejectInvite` 逐字口径） ---------------- */

    var TODO_ACTIONS = {
        accept: {
            url: function (todoId) { return TODO_BASE + encodeURIComponent(todoId) + '/accept'; },
            body: function () { return null; },
            receipt: function (ok, resp, todoId) {
                return ok
                    ? '【协作邀请·已接受】待办「' + todoId + '」已流转 ACCEPTED'
                    : '【协作邀请·接受失败】' + ((resp && (resp.error || resp.message)) || '未知错误');
            }
        },
        reject: {
            url: function (todoId) { return TODO_BASE + encodeURIComponent(todoId) + '/reject'; },
            body: function () { return { reason: '用户拒绝协作邀请' }; },
            receipt: function (ok, resp, todoId) {
                return ok
                    ? '【协作邀请·已拒绝】待办「' + todoId + '」已流转 REJECTED'
                    : '【协作邀请·拒绝失败】' + ((resp && (resp.error || resp.message)) || '未知错误');
            }
        }
    };

    /* ---------------- 操作码 → 处理器描述 ---------------- */

    function opsOf() {
        var m = {};
        OP_CODES.forEach(function (code) {
            m[code] = { endpoint: HUMAN_OP_ENDPOINT };
        });
        m.DELEGATE_H2A.pick = pickAgent();
        m.DELEGATE_H2H.pick = pickUser();
        m.DELEGATE_H2T.pick = pickTask();
        // ★ 角色自述：内核（会话列表「委托办理」入口）按角色取操作码，不再写死操作码；
        //   目标上下文形状同样由本插件给出（scope/permission 与后端默认口径一致）
        m.DELEGATE_H2H.role = 'delegate-transfer';
        m.DELEGATE_H2H.contextForTarget = function (targetUserId) {
            return {
                targetId: targetUserId, targetUserId: targetUserId, comment: '',
                scope: 'todo', permission: 'member'
            };
        };
        m.DELEGATE_H2A.receipt = function (resp, body) { return delegateReceipt('DELEGATE_H2A', resp, body); };
        m.DELEGATE_H2H.receipt = function (resp, body) { return delegateReceipt('DELEGATE_H2H', resp, body); };
        m.DELEGATE_H2T.receipt = function (resp, body) { return delegateReceipt('DELEGATE_H2T', resp, body); };
        return m;
    }

    var BpmHumanOps = {
        id: ID,

        OP_CODES: OP_CODES,
        HUMAN_OP_ENDPOINT: HUMAN_OP_ENDPOINT,
        opsOf: opsOf,                     // 纯函数出口（自检/断言直接比对端点与文案）
        TODO_ACTIONS: TODO_ACTIONS,
        delegateReceipt: delegateReceipt,

        create: function () {
            var plugin = this;
            /** 已注册的的操作码（供诊断/自检） */
            var registered = [];

            return {
                id: ID,

                attach: function (handles) {
                    var h = handles || {};
                    if (typeof h.registerHumanOp !== 'function' || typeof h.registerTodoAction !== 'function') {
                        console.warn('[ChatNext.Plugins.humanOps] 宿主未提供注册入口 → 人工操作分流/待办端点未注册');
                        return this;
                    }
                    var ops = plugin.opsOf();
                    Object.keys(ops).forEach(function (code) {
                        h.registerHumanOp(code, ops[code]);
                        registered.push(code);
                    });
                    Object.keys(plugin.TODO_ACTIONS).forEach(function (name) {
                        h.registerTodoAction(name, plugin.TODO_ACTIONS[name]);
                    });
                    console.info('[ChatNext.Plugins.humanOps] 已注册操作码 ' + registered.length + ' 个 + 待办动作 '
                        + Object.keys(plugin.TODO_ACTIONS).join('/'));
                    return this;
                },

                /** 诊断/自检：本插件注册过的操作码 */
                opCodes: function () { return registered.slice(); }
            };
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Plugins = global.ChatNext.Plugins || {};
    global.ChatNext.Plugins[ID] = BpmHumanOps;
    global.ChatNext.Plugins.BpmHumanOps = BpmHumanOps;

    console.log('[ChatNext.Plugins] BpmHumanOps 已加载（id=' + ID + '）');
})(window);
