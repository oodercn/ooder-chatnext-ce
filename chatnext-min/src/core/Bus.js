/**
 * chatnext/core/Bus.js — 事件总线（新架构唯一消费入口）
 *
 * 与旧 ChatBus 的差异（本次重写要点）：
 *   1. **不再"登记旧监听"**——旧 JS 已移除，总线不再承担 legacy 兼容调度；
 *   2. **域插件即消费者**——每个域插件既维护状态，也触发渲染（观察 + 执行合一）；
 *   3. 统一门控 / watchdog / 异常归一 / 空消费可见 / 统计回执全部内聚于本文件。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';
    var ET = global.ChatNext.EventTypes;

    function Bus(options) {
        options = options || {};
        this._domains = [];         // [{id, priority, handlers:{type:fn}}]
        this._dispatch = {};        // type -> [{domainId, fn, priority}]
        this._subs = {};            // type -> [{id, fn}]  视图/审计等附加消费者
        this._stats = {};           // type -> {received, parsed, handled, dropped, errors}
        this._ctx = {};
        this._bound = false;
        this._parseErrors = 0;
        this._receipts = [];        // 最近回执（供诊断）
    }

    /* ---------------- 装配 ---------------- */

    Bus.prototype.useDomain = function (domain) {
        if (!domain || !domain.id || !domain.handlers) throw new Error('[ChatNext.Bus] invalid domain: ' + (domain && domain.id));
        var self = this;
        this._domains.push(domain);
        this._domains.sort(function (a, b) { return (b.priority || 0) - (a.priority || 0); });
        Object.keys(domain.handlers).forEach(function (t) {
            /**
             * ★ 2026-11-08（滚动发布版本错配）：**不得整页启动失败**。
             *
             * 实测：`EventTypes.js` 被浏览器缓存（入口页 `?v=` 未变）而 `domains/HumanDomain.js`
             * 已更新 ⇒ 这里 `throw` 直接把 Boot 打断，页面显示「【ChatNext】启动失败：
             * [ChatNext.Bus] domain human declares unknown event: human_gate_invalidated」，
             * 所有入口（desktop-chat / bpm / code / page / codeagent）全部不可用。
             *
             * 口径：事件未登记 = 该处理器**不装配**（等价于"这个域没声明它"），只告警，
             * 不影响其它事件与整页初始化；根治仍靠发布时同步 `?v=`（本次已一并 bump）。
             */
            if (!ET.isKnown(t)) {
                console.warn('[ChatNext.Bus] domain ' + domain.id + ' declares unknown event: ' + t
                    + '（已跳过该处理器；通常是静态文件版本错配，请刷新页面/检查入口页 ?v=）');
                return;
            }
            (self._dispatch[t] = self._dispatch[t] || []).push({
                domainId: domain.id, fn: domain.handlers[t], priority: domain.priority || 0
            });
        });
        return this;
    };

    /** 订阅（视图/审计等只读消费者） */
    Bus.prototype.subscribe = function (type, id, fn) {
        (this._subs[type] = this._subs[type] || []).push({ id: id, fn: fn });
        return this;
    };

    /** ★ 2026-10-10：取消订阅（按 type+id）——供视图消费者在卸载/切换时解绑，避免重复订阅与内存泄漏 */
    Bus.prototype.unsubscribe = function (type, id) {
        var list = this._subs[type];
        if (!list) return this;
        this._subs[type] = list.filter(function (s) { return s.id !== id; });
        if (!this._subs[type].length) delete this._subs[type];
        return this;
    };

    /** 消费探针（契约自检用） */
    Bus.prototype.consumerOf = function (type) {
        return { plugin: (this._dispatch[type] || []).length > 0, legacy: false };
    };

    /* ---------------- 绑定 ---------------- */

    Bus.prototype.setContext = function (patch) {
        if (!patch) return this;
        for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) this._ctx[k] = patch[k];
        return this;
    };

    /**
     * 绑定一个流会话。
     * @param emitter 需实现 addEventListener(type, fn)
     * @param scope   {conversationId, sessionId}
     */
    Bus.prototype.bind = function (emitter, scope) {
        var self = this;
        this._scope = scope || {};
        this._emitter = emitter;
        this._types = ET.TYPES;
        this._types.forEach(function (t) {
            // ★ 逐流捕获 scope（多会话并存时不能共用实例级 _scope，否则串会话）
            emitter.addEventListener(t, function (e) { self.dispatch(t, e, scope); });
        });
        // 心跳/错误等由 Transport 负责生命周期，这里只做业务分发
        this._bound = true;
        return this;
    };

    /** 本地伪事件注入（如 _confirm_response / visibilitychange） */
    Bus.prototype.emitLocal = function (type, payload) {
        if (ET.LOCAL_EVENTS.indexOf(type) < 0) throw new Error('[ChatNext.Bus] not a local event: ' + type);
        this.dispatch(type, { data: JSON.stringify(payload == null ? {} : payload) });
        return this;
    };

    /* ---------------- 分发 ---------------- */

    Bus.prototype.dispatch = function (type, event, scope) {
        var canonical = ET.canonical(type);
        var st = this._stats[canonical] = this._stats[canonical] ||
            { received: 0, parsed: 0, handled: 0, dropped: 0, errors: 0 };
        st.received++;

        // 1) watchdog（心跳不刷新业务活性）
        try {
            var wd = this._ctx.watchdog;
            if (wd && wd.touch) {
                wd.touch(type, !ET.isHeartbeat(type));
            }
        } catch (e) { /* watchdog 不影响主流程 */ }

        // 2) 解析（先解析：后台事件需带数据交给 onBackgroundEvent）
        var data = {};
        try {
            data = (event && event.data) ? JSON.parse(event.data) : {};
            st.parsed++;
        } catch (ex) {
            this._parseErrors++;
            st.errors++;
            this._log('error', 'parse failed: type=' + type + ' err=' + ex.message);
        }

        // 3) 前台门控（按**事件所属会话**判定，避免多会话串扰）
        var convoId = (scope && scope.conversationId) || (this._scope && this._scope.conversationId) || '';
        var foreground = true;
        try { foreground = this._ctx.isForeground ? this._ctx.isForeground(convoId) : true; } catch (e) { foreground = true; }
        if (!foreground && !ET.isAlways(type)) {
            st.dropped++;
            // ★ P0-2/P0-3：后台会话事件交回应用层（缓存 human_confirm 等），不消费、不渲染
            try { if (this._ctx.onBackgroundEvent) this._ctx.onBackgroundEvent(convoId, type, data); }
            catch (e) { /* 不影响主流程 */ }
            return this;
        }

        // 4) 域插件（观察 + 执行）
        var list = this._dispatch[canonical] || [];
        for (var i = 0; i < list.length; i++) {
            try { list[i].fn(this._ctx, data, type); st.handled++; }
            catch (err) {
                st.errors++;
                this._log('error', '[domain:' + list[i].domainId + '] ' + canonical + ' → ' + err.message);
            }
        }

        // 5) 附加订阅者
        var subs = this._subs[type] || [];
        for (var j = 0; j < subs.length; j++) {
            try { subs[j].fn(this._ctx, data, type); st.handled++; }
            catch (err2) { st.errors++; this._log('error', '[sub:' + subs[j].id + '] ' + type + ' → ' + err2.message); }
        }

        // 6) 空消费可见
        if (!list.length && !subs.length) {
            st.dropped++;
            this._log('warn', 'no consumer for ' + canonical);
        }

        if (this.contract) this.contract.observe(type);
        return this;
    };

    /* ---------------- 统计 ---------------- */

    Bus.prototype.stats = function () {
        var self = this;
        var agg = { received: 0, parsed: 0, handled: 0, dropped: 0, errors: 0 };
        Object.keys(this._stats).forEach(function (k) {
            Object.keys(agg).forEach(function (m) { agg[m] += self._stats[k][m] || 0; });
        });
        return {
            domains: this._domains.map(function (d) { return d.id; }),
            boundTypes: ET.TYPES.length,
            subTypes: Object.keys(this._subs).length,
            parseErrors: this._parseErrors,
            aggregate: agg,
            byType: this._stats
        };
    };

    Bus.prototype.snapshot = function () {
        var self = this;
        return Object.keys(this._stats).sort().map(function (k) {
            return k + ':' + self._stats[k].received + '/' + self._stats[k].handled;
        }).join(',');
    };

    Bus.prototype._log = function (level, msg) {
        var lg = this._ctx.log;
        if (lg && typeof lg[level] === 'function') { lg[level]('[ChatNext.Bus] ' + msg); return; }
        var c = global.console || {};
        (c[level] || c.log || function () { })('[ChatNext.Bus] ' + msg);
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Bus = Bus;
})(window);
