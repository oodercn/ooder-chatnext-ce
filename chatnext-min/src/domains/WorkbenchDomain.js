/**
 * chatnext/domains/WorkbenchDomain.js — 工作台域（G3-c 扩展，11 类事件）
 *
 * 来源：独立通道 `GET /api/workbench/events/stream`（EventSseBridge.broadcast）
 * 事件（经代码核实，SseEventType.java#L21-L56）：
 *   scene_event · sg_message
 *   workbench.todo.created / .updated / .completed
 *   workbench.todo.relay.received / .relay.completed / .relay.complete-back / .delegated.remote
 *   workbench.collaboration.updated / .assigned
 *
 * 载荷字段（WorkbenchTodoEventDto）：todoId/sceneGroupId/title/assigneeId/oldStatus/newStatus/
 *   subStatus/result/completedTime/sourceTodoId/sourceInstanceId/relayTodoId/completedBy/
 *   targetAssigneeId/relayCount
 * （WorkbenchCollaborationEventDto）：sceneGroupId/action/confirmId/targetActivityDefId/
 *   nextAssigneeId/nextAssigneeType/assignedBy
 *
 * ★ 注意：`.updated` 是**多动作复用**事件（assign/cancel/accept/reject/start/pause/resume/
 *   retry/claim/delegate 均发它，以 `newStatus` 区分），故本域以 `newStatus` 为状态权威。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.domains = global.ChatNext.domains || {};
    var ET = global.ChatNext.EventTypes;

    function wb(ctx) { return ctx.state.wb; }

    /** 待办事件 → 归并键（relay/delegate 场景下 todoId 可能缺失，按语义回退） */
    function todoKey(d) {
        return d.todoId || d.relayTodoId || d.sourceTodoId || ('todo_' + (d.title || Date.now()));
    }

    function titleOf(type) {
        var m = ET.REGISTRY[type];
        return (m && m.title) || type;
    }

    /** 待办 upsert（属性合并，不重建；视图按 id 键控复用） */
    function upsertTodo(ctx, type, d) {
        var s = wb(ctx);
        var id = todoKey(d);
        var t = s.todos[id] || (s.todos[id] = { id: id, events: 0, firstAt: Date.now(), title: d.title || '' });
        t.events++;
        t.lastAt = Date.now();
        t.lastType = type;
        t.lastTitle = titleOf(type);
        if (d.title) t.title = d.title;
        if (d.sceneGroupId) t.sceneGroupId = d.sceneGroupId;
        if (d.assigneeId !== undefined) t.assigneeId = d.assigneeId;
        if (d.targetAssigneeId) t.targetAssigneeId = d.targetAssigneeId;
        if (d.completedBy) t.completedBy = d.completedBy;
        // ★ 状态权威：newStatus 优先（.updated 多动作复用以它区分）
        var st = d.newStatus || (type === 'workbench.todo.completed' ? 'COMPLETED' : '') || d.status || '';
        if (st) t.status = st;
        if (d.subStatus) t.subStatus = d.subStatus;
        if (d.result !== undefined) t.result = d.result;
        if (d.relayCount !== undefined) t.relayCount = d.relayCount;
        if (d.sourceInstanceId) t.sourceInstanceId = d.sourceInstanceId;
        s.lastAt = Date.now();
        s.counts[type] = (s.counts[type] || 0) + 1;
        ctx.resolver.apply(ctx.store, type, d);
        if (ctx.ui && ctx.ui.wbPanel) ctx.ui.wbPanel.todo(t);
        return t;
    }

    /** 通知（场景事件 / 场景组消息 / 协同确认-指派） */
    function pushNotice(ctx, type, d) {
        var s = wb(ctx);
        var n = {
            at: Date.now(), type: type, title: titleOf(type),
            text: d.title || d.eventType || d.messageType || d.action || d.eventCode || '',
            sceneGroupId: d.sceneGroupId || d.sourceGroupId || '',
            assignee: d.nextAssigneeId || d.assigneeId || '',
            assigneeType: d.nextAssigneeType || '',
            by: d.assignedBy || d.source || ''
        };
        s.notices.push(n);
        if (s.notices.length > 50) s.notices.shift();
        s.lastAt = Date.now();
        s.counts[type] = (s.counts[type] || 0) + 1;
        ctx.resolver.apply(ctx.store, type, d);
        if (ctx.ui && ctx.ui.wbPanel) ctx.ui.wbPanel.notice(n);
        return n;
    }

    global.ChatNext.domains.wb = {
        id: 'wb', priority: 52,
        // ★ 显式字面键（不用动态生成）：契约生成器按源码正则提取域覆盖，动态键会被漏掉
        handlers: {
            'workbench.todo.created': function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                upsertTodo(ctx, type, d || {});
            },
            'workbench.todo.updated': function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                upsertTodo(ctx, type, d || {});
            },
            'workbench.todo.completed': function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                upsertTodo(ctx, type, d || {});
            },
            'workbench.todo.relay.received': function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                upsertTodo(ctx, type, d || {});
            },
            'workbench.todo.relay.completed': function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                upsertTodo(ctx, type, d || {});
            },
            'workbench.todo.relay.complete-back': function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                upsertTodo(ctx, type, d || {});
            },
            'workbench.todo.delegated.remote': function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                upsertTodo(ctx, type, d || {});
            },
            scene_event: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                pushNotice(ctx, type, d || {});
            },
            sg_message: function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                pushNotice(ctx, type, d || {});
            },
            'workbench.collaboration.updated': function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                pushNotice(ctx, type, d || {});
            },
            'workbench.collaboration.assigned': function (ctx, d, type) {
                ctx.state.stats[type] = (ctx.state.stats[type] || 0) + 1;
                pushNotice(ctx, type, d || {});
            }
        }
    };

    /** 指标（供诊断/面板徽标） */
    global.ChatNext.wbMetrics = function (state) {
        var s = state.wb || { todos: {}, notices: [], counts: {} };
        var ids = Object.keys(s.todos);
        var open = 0, done = 0;
        ids.forEach(function (id) {
            var st = String(s.todos[id].status || '').toUpperCase();
            if (st === 'COMPLETED' || st === 'CANCELLED' || st === 'REJECTED') done++; else open++;
        });
        return { todos: ids.length, open: open, done: done, notices: s.notices.length, byType: s.counts || {} };
    };
})(window);
