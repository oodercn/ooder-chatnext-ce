/**
 * chatnext/core/Contract.js — 事件契约（前后端 + 总线 + 消费方 四方对齐）
 *
 * 契约单一来源：`/shared/chatnext-base/events.contract.json`（由 _deploy/gen-contract.js 同源生成）。
 * ★ 2026-09-23：随 chatnext 底座从 `RAD/chatnext/` 迁至 `shared/chatnext-base/` 同步改指。
 * 自检项（加载即校验，问题不静默）：
 *   1. 注册表 ↔ 契约：类型集合一致
 *   2. 别名指向存在
 *   3. 每个类型至少有 1 个消费者（由 Bus 注入 consumerOf）
 *   4. 观测到但未登记的事件（observedOnly）→ 必须显式登记或加入豁免
 *   5. ★ Q13（批次 D，2026-09-12）：**payloadKey 引用探测** —— 契约声明但前端源码零引用的键
 *      （生成器 `gen-contract.js` 静态扫描结果 `unreferencedPayloadKeys`）→ 汇总为 **warnings**
 *      （只提示不阻塞：部分键是有意透传，如 `meta`）。此前该盲区使「声明了却没人消费」恒绿（R4）。
 *
 * @since 2026-09-11
 * @updated 2026-09-12 批次 D（Q13 payloadKey 引用探测）
 */
(function (global) {
    'use strict';
    var ET = global.ChatNext.EventTypes;

    function Contract(options) {
        options = options || {};
        // ★ 2026-09-28：契约 URL 附带版本串，避免浏览器缓存旧契约（契约新增事件后前端仍按旧表校验会误报）
        this.url = options.url || '/shared/chatnext-base/events.contract.json?v=20260928d5';
        this.data = null;
        this.issues = [];
        this.warnings = [];        // ★ Q13：非阻塞提示（unreferenced payloadKeys 等）
        this.observedOnly = [];
        this._observed = {};       // 运行时观测到的类型
        this._consumerOf = null;   // function(type) -> {plugin:bool, legacy:bool}
    }

    Contract.prototype.setConsumerProbe = function (fn) { this._consumerOf = fn; return this; };

    /** 记录运行时观测（用于 observedOnly 检测） */
    Contract.prototype.observe = function (type) {
        this._observed[type] = (this._observed[type] || 0) + 1;
        return this;
    };

    Contract.prototype.load = function (cb) {
        var self = this;
        var done = function () { if (cb) cb(self); };
        try {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', this.url, true);
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                if (xhr.status === 200) {
                    try { self.data = JSON.parse(xhr.responseText); self._validate(); }
                    catch (e) { self.issues.push('contract parse failed: ' + e.message); }
                } else {
                    self.issues.push('contract load failed: HTTP ' + xhr.status);
                }
                done();
            };
            xhr.send();
        } catch (e) {
            self.issues.push('contract request error: ' + e.message);
            done();
        }
        return this;
    };

    Contract.prototype._validate = function () {
        var d = this.data || {};
        var types = (d.types || []).map(function (t) { return typeof t === 'string' ? t : t.type; });
        var set = {};
        types.forEach(function (t) { set[t] = true; });

        // 1) 注册表 ↔ 契约
        ET.TYPES.forEach(function (t) { if (!set[t]) this.issues.push('registered but not in contract: ' + t); }, this);
        types.forEach(function (t) { if (!ET.REGISTRY[t]) this.issues.push('in contract but not registered: ' + t); });

        // 2) 别名指向
        Object.keys(ET.ALIASES).forEach(function (k) {
            if (!ET.REGISTRY[ET.ALIASES[k]]) this.issues.push('alias target missing: ' + k + ' -> ' + ET.ALIASES[k]);
        }, this);

        // ★ Q13（批次 D）：payloadKey 引用探测 → warnings（非阻塞）
        var unref = d.unreferencedPayloadKeys || {};
        this.warnings = [];
        Object.keys(unref).forEach(function (t) {
            this.warnings.push('payloadKeys 未被前端源码引用: ' + t + ' → [' + unref[t].join(', ') + ']');
        }, this);
    };

    /** 汇总（供 faContract()/诊断） */
    Contract.prototype.summary = function () {
        var d = this.data || {};
        var types = (d.types || []).map(function (t) { return typeof t === 'string' ? t : t.type; });
        var self = this;
        this.observedOnly = Object.keys(this._observed).filter(function (t) { return types.indexOf(t) < 0; });
        var missingConsumer = [];
        if (this._consumerOf) {
            ET.TYPES.forEach(function (t) {
                var c = self._consumerOf(t);
                if (!c.plugin && !c.legacy) missingConsumer.push(t);
            });
        }
        return {
            loaded: !!this.data,
            version: d.version || '(unknown)',
            counts: {
                registered: ET.TYPES.length,
                contract: types.length,
                local: ET.LOCAL_EVENTS.length,
                observed: Object.keys(this._observed).length
            },
            issues: this.issues.slice(),
            warnings: this.warnings.slice(),                                   // ★ Q13
            unreferencedPayloadKeys: (d.unreferencedPayloadKeys || {}),        // ★ Q13
            observedOnly: this.observedOnly,
            missingConsumer: missingConsumer
        };
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Contract = Contract;
})(window);
