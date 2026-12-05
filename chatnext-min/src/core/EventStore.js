/**
 * chatnext/core/EventStore.js — 事件树 + 时间轴 存储（单一事实来源）
 *
 * 硬约束（对齐设计 §B1.3，杜绝闪屏的结构性根因）：
 *   1. `seq` 只增不改 → 时间轴永不重排；
 *   2. 只允许 ADD（尾部追加）/ UPDATE（改属性）/ TRANSITION（改状态）；
 *   3. **禁止** middle insert、remove、re-parent —— 本类不提供这三个方法（API 层面杜绝）。
 *
 * 通知模型：store.on('change', fn)，fn(batch) 收到 **分类后的增量批次**，
 * 视图据此做键控复用，不做全量重绘。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';
    var KIND = global.ChatNext.EventTypes.KIND;

    function EventStore() {
        this._nodes = {};        // id -> node
        this._order = [];        // id[]，按 seq 升序（只 push）
        this._children = {};     // parentId -> id[]
        this._seq = 0;
        this._listeners = [];
    }

    EventStore.prototype.on = function (evt, fn) { this._listeners.push({ evt: evt, fn: fn }); return this; };

    EventStore.prototype._emit = function (batch) {
        for (var i = 0; i < this._listeners.length; i++) {
            try { this._listeners[i].fn(batch); }
            catch (e) { try { console.error('[ChatNext.EventStore] listener error', e); } catch (x) { } }
        }
    };

    /** 新节点 id：稳定键，同 id 重复 ADD 自动降级为 UPDATE */
    EventStore.prototype.nodeId = function (kind, parts) {
        var k = parts.filter(function (p) { return p !== undefined && p !== null && p !== ''; }).join('|');
        return kind + ':' + (k || ('anon' + (this._seq + 1)));
    };

    EventStore.prototype.has = function (id) { return !!this._nodes[id]; };
    EventStore.prototype.get = function (id) { return this._nodes[id]; };
    EventStore.prototype.all = function () {
        var self = this;
        return this._order.map(function (id) { return self._nodes[id]; });
    };
    EventStore.prototype.childrenOf = function (id) {
        var self = this;
        return (this._children[id] || []).map(function (c) { return self._nodes[c]; });
    };
    EventStore.prototype.latestByKind = function (kind) {
        for (var i = this._order.length - 1; i >= 0; i--) {
            var n = this._nodes[this._order[i]];
            if (n.kind === kind) return n;
        }
        return null;
    };

    /** ADD：只允许追加到尾部（新 parent 由 resolver 计算） */
    EventStore.prototype.add = function (spec) {
        var id = spec.id || this.nodeId(spec.kind || KIND.NOTICE, [spec.domain, spec.title]);
        if (this._nodes[id]) { return this.update(id, spec); }         // 幂等：同 id 自动转 UPDATE

        var node = {
            id: id,
            parentId: spec.parentId || null,
            kind: spec.kind || KIND.NOTICE,
            domain: spec.domain || '',
            title: spec.title || '',
            status: spec.status || 'running',
            // ★ Q12（批次 D）：四象限标识必须在白名单内，否则 resolver 传入的 quadrant 被静默丢弃
            //   （2026-09-12 运行时实测暴露：节点 quadrant 恒为 undefined → 树上无象限标识）
            quadrant: spec.quadrant || null,
            seq: ++this._seq,
            t0: spec.t0 || Date.now(),
            t1: 0,
            collapsed: spec.collapsed !== false,
            count: 1,
            data: spec.data || null
        };
        this._nodes[id] = node;
        this._order.push(id);
        if (node.parentId) (this._children[node.parentId] = this._children[node.parentId] || []).push(id);

        this._emit({ ops: [{ op: 'ADD', id: id, node: node }], added: 1, updated: 0 });
        return node;
    };

    /** UPDATE：只改允许变更的字段（status/title/t1/count/data/collapsed/quadrant） */
    EventStore.prototype.update = function (id, patch) {
        var n = this._nodes[id];
        if (!n) return null;
        var before = n.status;
        if (patch === undefined) return n;
        if (typeof patch === 'object') {
            if (patch.title !== undefined) n.title = patch.title;
            if (patch.status !== undefined) n.status = patch.status;
            if (patch.t1 !== undefined) n.t1 = patch.t1;
            if (patch.data !== undefined) n.data = patch.data;
            if (patch.collapsed !== undefined) n.collapsed = patch.collapsed;
            if (patch.quadrant !== undefined) n.quadrant = patch.quadrant;   // ★ Q12
            if (patch.bump) n.count++;
        }
        this._emit({
            ops: [{
                op: (before !== n.status) ? 'TRANSITION' : 'UPDATE',
                id: id, node: n, from: before, to: n.status
            }], added: 0, updated: 1
        });
        return n;
    };

    /** 同 id 累加计数（高频重复事件，如 flow_tool_progress） */
    EventStore.prototype.bump = function (id, patch) {
        var n = this._nodes[id];
        if (!n) return this.add(Object.assign({ id: id }, patch || {}));
        n.count++;
        n.t1 = Date.now();
        if (patch) {
            if (patch.status !== undefined) n.status = patch.status;
            if (patch.data !== undefined) n.data = patch.data;
        }
        this._emit({ ops: [{ op: 'UPDATE', id: id, node: n }], added: 0, updated: 1 });
        return n;
    };

    var LOG_CAP = 50;

    /**
     * ★ G5-4 LOG：向节点追加一条**活动日志**（对齐旧 `_appendActivityLog`）
     * 尾部追加 + 上限截断；不改结构、不重排，视图侧只 append 一行。
     */
    EventStore.prototype.log = function (id, entry) {
        var n = this._nodes[id];
        if (!n) return null;
        if (!n.data) n.data = {};
        if (!n.data.logs) n.data.logs = [];
        n.data.logs.push(entry);
        if (n.data.logs.length > LOG_CAP) n.data.logs.shift();
        n.count++;
        n.t1 = Date.now();
        this._emit({ ops: [{ op: 'LOG', id: id, node: n, entry: entry }], added: 0, updated: 1 });
        return n;
    };

    /** 关闭某个父节点下所有仍 running 的子节点（如流程归档/完成时收尾） */
    EventStore.prototype.closeDescendants = function (parentId, status) {
        var self = this;
        var ids = (this._children[parentId] || []).slice();
        var ops = [];
        var walk = function (pid) {
            (self._children[pid] || []).forEach(function (cid) {
                var n = self._nodes[cid];
                if (n && n.status === 'running') { n.status = status || 'done'; n.t1 = Date.now(); ops.push({ op: 'TRANSITION', id: cid, node: n }); }
                walk(cid);
            });
        };
        walk(parentId);
        if (ops.length) this._emit({ ops: ops, added: 0, updated: ops.length });
        return ops.length;
    };

    /** 快照（诊断用） */
    EventStore.prototype.snapshot = function () {
        return this.all().map(function (n) {
            return n.kind + '/' + n.title + '#' + n.id + '[' + n.status + ']';
        });
    };

    /**
     * ★ R3-12：清空事件树（**会话切换**时调用）
     * 原实现跨会话累积（`_order` 只增、`_nodes` 无上限）→ 长会话/多会话下内存单调增长，
     * 且切换会话后仍显示上一会话的执行树（视图混用）。
     */
    EventStore.prototype.clear = function () {
        this._nodes = {};
        this._order = [];
        this._children = {};
        this._seq = 0;
        this._emit({ ops: [], added: 0, updated: 0, reset: true });
        return this;
    };

    EventStore.prototype.stats = function () {
        var byKind = {};
        this.all().forEach(function (n) { byKind[n.kind] = (byKind[n.kind] || 0) + 1; });
        return { total: this._order.length, seq: this._seq, byKind: byKind };
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.EventStore = EventStore;
})(window);
