/**
 * chatnext/core/PluginResolver.js — 统一装配器（profile 开关 / 插件 / 挂载点）
 *
 * 定位（★ T10-6 B7a(2026-09-16)，内核污染 R5 + R11 的收敛点）：
 *   把原先散落在装配链各处的三件事收敛到**一处**：
 *     ① `profile.plugins` × 注册表 → 插件实例（规则见 `resolve`，与 B3 已实现口径逐项一致）
 *     ② profile 字段的**启用/显隐**判定（原写作 `profile.x === false || !CN.X` 与 `profile.x === true`
 *        两种口径，散在 3~4 处，每加一个插件都要同步改；现由 `flagMode` 声明）
 *     ③ 「依赖脚本是否加载」与「UI 挂到哪个挂载点」的判定（原每个装配点各写一份判定与告警）
 *
 * **本文件纯通用**：不含任何业务名词，不假设组件用途；业务差异一律由 `profile` 声明 +
 *   具体组件（插件）实现承载 —— 挂载点由 profile（`profile.plugins[id].mountPoint`）
 *   或组件自述（构造器静态属性 `ctor.mountSpec`）给出，装配链不写死 DOM 位置。
 *
 * ★ T10-6 B7b(2026-09-16)（内核污染 R10/R14）追加两件**通用**能力：
 *   ④ `CN.PluginConsumers` —— 插件**声明式订阅**的落点：插件自述「消费哪个事件 / 调用自身哪个方法 /
 *      注入哪个槽位」（`subscribes: [{event, slot, method}]`），域侧只按**事件名**分派（不认识任何插件）；
 *   ⑤ `resolve()` 支持注册表自述 `defaultEnabled` —— 未在 `profile.plugins` 声明的插件也可参与装配
 *      （用于保持"未声明 `profile.plugins` 的页面"与改造前行为一致；显式声明含 `false` 一律优先）。
 *
 * @since T10-6 B7a (2026-09-16)
 */
(function (global) {
    'use strict';

    var CN = global.ChatNext = global.ChatNext || {};

    /**
     * profile 开关口径（与既有三种写法逐一对应，**不引入新语义**）：
     *   · `default-on`：未声明或非 false → 启用（对应既有 `profile.x !== false`）
     *   · `opt-in`    ：仅显式 `true` → 启用（对应既有 `profile.x === true`）
     *   · `truthy`    ：真值即启用（对应既有 `if (profile.x && ...)`）
     */
    var MODES = { DEFAULT_ON: 'default-on', OPT_IN: 'opt-in', TRUTHY: 'truthy' };

    function isEnabled(profile, flag, mode) {
        if (!profile || !flag) return false;
        var v = profile[flag];
        if (mode === MODES.OPT_IN) return v === true;
        if (mode === MODES.TRUTHY) return !!v;
        return v !== false;                       // default-on
    }

    /** 默认日志出口（与 App 的 ctx.log 同形：日志失败不得影响装配） */
    function defaultLog() {
        var c = global.console || {};
        function bind(f) { return function (m) { try { if (f) f.call(c, m); } catch (e) { /* 日志失败忽略 */ } }; }
        return { info: bind(c.info || c.log), warn: bind(c.warn || c.log), error: bind(c.error || c.log) };
    }

    function PluginResolver(profile, options) {
        options = options || {};
        this.profile = profile || {};
        this.registry = options.registry || CN.Plugins || {};
        this.env = options.env || {};
        this.slots = (typeof options.slots === 'function') ? options.slots : null;
        this.log = options.log || defaultLog();
        this._notified = {};                      // 告警去重（同一 key 只出一次，避免各处重复刷屏）
    }

    PluginResolver.MODES = MODES;

    /** profile 字段是否启用（`flagMode` 语义见 MODES） */
    PluginResolver.prototype.isEnabled = function (flag, mode) {
        return isEnabled(this.profile, flag, mode);
    };

    /**
     * 告警/提示的**唯一出口**（同类告警只出一次）。
     * `silent` 为显式静默 —— 仅用于"与改造前的静默行为逐项一致"的装配点，不得用于掩盖异常。
     */
    PluginResolver.prototype._notify = function (level, key, msg) {
        if (level === 'silent') return false;
        var k = String(level) + ':' + key;
        if (this._notified[k]) return false;
        this._notified[k] = true;
        var f = this.log[level] || this.log.warn;
        f(msg);
        return true;
    };

    /**
     * `profile.plugins` → 插件实例数组。
     *
     * 判定规则（与 B3 `App#resolvePlugins` 逐项一致，勿改）：
     *   ① 未声明 / 非对象 / 值为 falsy（false · null · 0 · ''）→ **不启用**
     *   ② 值为 `true` → 启用，无 options
     *   ③ 值为对象 → 启用，对象即 options（`{enabled:false}` = 显式关闭，便于灰度回退）
     *   ④ 实例来源 = `registry[<id>].create(options)`；注册表缺该 id / 缺工厂 → 告警跳过（不静默）
     *   ⑤ `create()` 抛错 → 告警跳过该插件，其余插件继续装配
     *
     * ★ T10-6 B7b(2026-09-16)：追加规则 ⑥（**注册表自述默认参与**，纯通用）：
     *   ⑥ 注册表模块声明 `defaultEnabled === true` 且 `profile.plugins` **未声明该 id** → 参与装配（options={}）。
     *      存在理由：改造前部分页面能力（如卡片）由 `App` 自身按 profile 字段装配、与 `profile.plugins`
     *      无关；这些能力下沉为插件后，若页面未声明 `profile.plugins` 就必须保持原行为不变。
     *      **显式声明优先**：`profile.plugins[id]` 一旦出现（含 `false` / `{enabled:false}`），一律按 ①③ 处理。
     *      同一模块挂在多个注册表键下时**只装配一次**（按模块对象去重）。
     *
     * @param {Object} [profile]  缺省用实例 profile
     * @param {Object} [registry] 缺省用实例 registry（通常 `ChatNext.Plugins`）
     * @return {Array} 插件实例数组
     */
    PluginResolver.prototype.resolve = function (profile, registry) {
        var prof = profile || this.profile || {};
        var reg = registry || this.registry || {};
        var self = this;
        var spec = prof.plugins;
        var declared = (spec && typeof spec === 'object') ? spec : null;   // ① 非对象 → 视同未声明
        var list = [];
        var seenMods = [];            // 已装配的模块对象（同一模块多键 → 只装配一次）
        var declaredMods = [];        // 已被 profile.plugins **显式处理**（含 false / {enabled:false}）的模块

        function instantiate(id, options) {
            var mod = reg[id];
            if (!mod || typeof mod.create !== 'function') {            // ④
                self.log.warn('[ChatNext] 插件未注册或缺 create() 工厂: ' + id + '（已跳过）');
                return;
            }
            if (seenMods.indexOf(mod) >= 0) return;                    // ⑥ 同一模块只装配一次
            try {
                list.push(mod.create(options));
                seenMods.push(mod);
                self.log.info('[ChatNext] 插件已装配: ' + id);
            } catch (e) {                                             // ⑤
                self.log.error('[ChatNext] 插件装配失败: ' + id + ' - ' + ((e && e.message) || e));
            }
        }

        if (declared) {
            Object.keys(declared).forEach(function (id) {
                var v = declared[id];
                var mod = reg[id];
                // 显式声明（无论开/关）→ 记入 declaredMods（同一模块的其它注册表键不得再走 ⑥ 兜底）
                if (mod) declaredMods.push(mod);
                if (!v) return;                                          // ①
                var options = (v === true) ? {} : v;
                if (typeof options !== 'object') {                        // ③ 非法配置（如字符串/数字）
                    self.log.warn('[ChatNext] 插件配置非法（需 true 或对象）: ' + id);
                    return;
                }
                if (options.enabled === false) return;                    // ③ 显式灰度关闭
                instantiate(id, options);
            });
        }

        // ⑥ ★ T10-6 B7b：注册表自述 `defaultEnabled` 的插件（未在 profile.plugins 声明时参与装配）
        Object.keys(reg).forEach(function (id) {
            var mod = reg[id];
            if (!mod || mod.defaultEnabled !== true) return;
            if (declaredMods.indexOf(mod) >= 0) return;                   // 显式声明优先
            instantiate(id, {});
        });
        return list;
    };

    /**
     * 装配一个"profile 开关驱动的 UI 能力"（组件实例）—— 装配链的**唯一出口**。
     *
     * @param {string} name 装配点标识（用于告警文案；建议与 profile 开关同名）
     * @param {Object} spec
     *   · flag           profile 开关字段名（默认 = name）
     *   · flagMode       'default-on' | 'opt-in' | 'truthy'（默认 'default-on'）
     *   · ctor           组件构造器；缺省且无 renderer → 视为依赖脚本未加载（按 onMissing 处理）
     *   · script         依赖脚本名（仅用于"未加载"告警文案）
     *   · elFirst        true → `new ctor(挂载点, options)`；false → `new ctor(options)` + `inst.mount(挂载点)`
     *   · options        传给构造器的选项（其 `mountPoint` 亦可作为挂载点自述）
     *   · mountPoint     挂载点描述符（缺省依次取 options.mountPoint / spec.slot / ctor.mountSpec）
     *   · slot           槽位名（等价 `mountPoint = {slot:'...'}`，由页面骨架声明）
     *   · position       'self'（默认，直接用锚点）| 'append' | 'prepend' | 'before' | 'after'
     *   · container      需要**新建容器**时：`{tag, className, id, style}`（按 position 插入后交给组件）
     *   · renderer       `renderer(el, ctx) → 实例`（构造方式特殊时的入口，优先于 ctor）
     *   · afterMount     `afterMount(inst, el)`（装配后动作：显隐切换、注册通用钩子等）
     *   · onMissing      'warn'（默认）| 'error' | 'silent' —— 依赖缺失时的提示级别
     *   · missingMessage 自定义"依赖脚本未加载"文案（默认按 name/script 生成）
     * @return {Object|null} 组件实例；未启用 / 缺依赖 / 缺挂载点 / 构造失败 → null
     */
    PluginResolver.prototype.mount = function (name, spec) {
        spec = spec || {};
        var key = String(name || '?');
        if (!this.isEnabled(spec.flag || key, spec.flagMode || MODES.DEFAULT_ON)) return null;

        var ctor = spec.ctor;
        if (typeof ctor !== 'function' && typeof spec.renderer !== 'function') {
            this._notify(spec.onMissing || 'warn', 'script:' + key,
                spec.missingMessage || ('[ChatNext] 装配跳过 ' + key + '：依赖脚本未加载（' +
                    (spec.script || (key + '.js')) + '）'));
            return null;
        }
        var el = this._resolveMount(spec, key);
        if (!el) {
            this._notify(spec.onMissing || 'warn', 'mount:' + key,
                '[ChatNext] 装配跳过 ' + key + '：挂载点不可用（' + _describe(_mountSpecOf(spec)) + '）');
            return null;
        }
        var options = spec.options || {};
        var inst = null;
        try {
            if (typeof spec.renderer === 'function') {
                inst = spec.renderer(el, { name: key, profile: this.profile, options: options, env: this.env });
            } else if (spec.elFirst) {
                inst = new ctor(el, options);
            } else {
                inst = new ctor(options);
                if (inst && typeof inst.mount === 'function') inst.mount(el);
            }
        } catch (e) {
            this.log.error('[ChatNext] 装配失败 ' + key + ': ' + ((e && e.message) || e));
            return null;
        }
        if (typeof spec.afterMount === 'function') {
            try { spec.afterMount(inst, el); }
            catch (e) { this.log.warn('[ChatNext] 装配后置动作失败 ' + key + ': ' + ((e && e.message) || e)); }
        }
        return inst;
    };

    /** 挂载点描述符来源（装配点 spec > options 自述 > ctor 自述），供解析与文案共用 */
    function _mountSpecOf(spec) {
        if (spec.mountPoint) return spec.mountPoint;
        if (spec.slot) return { slot: spec.slot };
        if (spec.options && spec.options.mountPoint) return spec.options.mountPoint;
        if (spec.ctor && spec.ctor.mountSpec) return spec.ctor.mountSpec;
        return null;
    }

    function _describe(mp) {
        try {
            if (mp === null || mp === undefined) return '(未声明)';
            if (typeof mp === 'string') return mp;
            if (typeof mp === 'function') return 'function()';
            return JSON.stringify(mp);
        } catch (e) { return '(不可序列化)'; }
    }

    /**
     * 解析挂载点并返回**可用的锚点元素**：
     *   · 描述符自身可携带 `position` / `container`（自述），显式 spec 字段优先
     *   · 需要新建容器时按 position 插入后返回新容器；否则直接返回锚点
     */
    PluginResolver.prototype._resolveMount = function (spec, key) {
        var src = _mountSpecOf(spec);
        if (!src) return null;
        var position = spec.position || null;
        var container = spec.container || null;
        if (src && typeof src === 'object') {
            if (!position && src.position) position = src.position;
            if (!container && src.container) container = src.container;
        }
        var anchor = this._resolveAnchor(src, key);
        if (!anchor) return null;
        if (!container) return anchor;
        return this._insertContainer(container, anchor, position || 'append', key);
    };

    /**
     * 锚点解析（**不写死 DOM 位置**）：支持
     *   · Element                  —— 直接使用
     *   · `function(env, ctx)`      —— 由调用方/组件自述给出
     *   · `{el: Element|function}`  —— 同上，显式字段
     *   · `{slot: 'name'}`          —— 交由页面骨架（slots 回调）解析
     *   · `{root, selector}`        —— 相对定位（root 缺省 = 骨架根节点）
     *   · 'css-selector'            —— 相对骨架根节点
     */
    PluginResolver.prototype._resolveAnchor = function (src, key) {
        var anchor = null;
        var ctx = { name: key, profile: this.profile, env: this.env };
        if (typeof src === 'function') {
            anchor = src(this.env, ctx);
        } else if (src && typeof src === 'object') {
            if (src.el !== undefined) {
                anchor = (typeof src.el === 'function') ? src.el(this.env, ctx) : src.el;
            } else if (src.slot) {
                anchor = this.slots ? this.slots(src.slot) : null;
                if (!anchor) {
                    this._notify('warn', 'slot:' + src.slot,
                        '[ChatNext] 槽位不可用: ' + src.slot + '（装配点 ' + key + '）');
                    return null;
                }
            } else if (src.selector) {
                var root = (typeof src.root === 'function') ? src.root(this.env, ctx)
                    : (src.root || (this.env && this.env.shell && this.env.shell.root) || global.document);
                anchor = (root && root.querySelector) ? root.querySelector(src.selector) : null;
            }
        } else if (typeof src === 'string') {
            var r = (this.env && this.env.shell && this.env.shell.root) || global.document;
            anchor = (r && r.querySelector) ? r.querySelector(src) : null;
        } else {
            anchor = src || null;
        }
        return anchor || null;
    };

    /** 在锚点处新建并插入容器（position: append/prepend/before/after） */
    PluginResolver.prototype._insertContainer = function (cfg, anchor, position, key) {
        var doc = global.document;
        if (!doc || typeof doc.createElement !== 'function') return null;
        var parent = anchor.parentNode;
        if (!parent || typeof parent.insertBefore !== 'function') {
            this.log.warn('[ChatNext] 容器无法插入（锚点无父节点）: ' + key);
            return null;
        }
        var el = doc.createElement(cfg.tag || 'div');
        if (cfg.className) el.className = cfg.className;
        if (cfg.id) el.id = cfg.id;
        if (cfg.style) el.style.cssText = cfg.style;
        if (position === 'before') parent.insertBefore(el, anchor);
        else if (position === 'after') parent.insertBefore(el, anchor.nextSibling);
        else if (position === 'prepend') anchor.insertBefore(el, anchor.firstChild || null);
        else anchor.appendChild(el);
        return el;
    };

    /* ===================================================================================
     * ★ T10-6 B7b(2026-09-16)（内核污染 R10/R14）：通用**声明式订阅**注册表
     * ===================================================================================
     *
     * 解决的问题：改造前，域（如 DocCtxDomain）直接按名取具体插件实例
     *   （`ctx.ui.designerCard` / `ctx.ui.propertyCard`）→ 域与具体插件**硬绑定**，
     *   新增/停用插件都要改域。
     *
     * 现方案（**全通用、零业务名词**）：
     *   ① 插件在 `create()` 返回的实例上**自述**订阅：
     *        `subscribes: [{event: 'flow_designer_render', slot: 'designerCard', method: 'render'}]`
     *        · `event`  要消费的事件名
     *        · `slot`   可选：实例取自 `插件实例.slots[slot]`（UI 组件实例）；省略 = 取**插件实例自身**
     *        · `method` 被调用的方法名（签名 `method(payload, type)`）
     *   ② 装配期由 `App` 统一登记（`register(ownerId, owner, subscribes)`）；
     *   ③ 域侧只按**事件名**分派：`ctx.consumers.invoke(event, d, type)` →
     *      返回成功调用数（0 = 无消费者，域按既有口径**留痕**，不静默）。
     *
     * 为什么域侧用「按事件分派」而不是让插件直接 `bus.subscribe`：
     *   · 事件树/统计（`resolver.apply`）必须**先于**渲染发生，且事件在该域只被 Bus 分发**一次**
     *     （B2 的 `handled` 计数口径：新增消费者不得导致双渲染/双计数）；
     *   · 域仍是该事件的**唯一**契约持有者（事件登记 + 留痕），插件只负责"拿到载荷后做什么"。
     *
     * 异常与未就绪均**不静默**：告警后继续（单个消费者故障不影响其它消费者与主链）。
     */
    function PluginConsumers(options) {
        options = options || {};
        this.log = options.log || defaultLog();
        this._byEvent = {};      // event -> [{id, slot, method, owner}]
        this._total = 0;
    }

    /**
     * 登记一个插件的订阅声明。
     * @param {string} ownerId 插件标识（告警/诊断用）
     * @param {Object} owner   插件实例（需自述 `slots`；省略则方法取插件实例自身）
     * @param {Array}  subs    `[{event, slot?, method}]`
     * @return {number} 实际登记的条数（非法项告警跳过）
     */
    PluginConsumers.prototype.register = function (ownerId, owner, subs) {
        if (!subs || typeof subs.length !== 'number' || !subs.length) return 0;
        var id = String(ownerId || '?');
        var n = 0;
        for (var i = 0; i < subs.length; i++) {
            var s = subs[i];
            if (!s || !s.event || !s.method) {
                this.log.warn('[ChatNext] 订阅声明非法（需 {event, method[, slot]}）: ' + id + ' #' + i);
                continue;
            }
            var ev = String(s.event);
            (this._byEvent[ev] = this._byEvent[ev] || []).push({
                id: id, slot: s.slot ? String(s.slot) : '', method: String(s.method), owner: owner || null
            });
            n++;
        }
        this._total += n;
        return n;
    };

    /** 该事件是否已有消费者（域/调用方据此决定是否留痕） */
    PluginConsumers.prototype.has = function (event) {
        var l = this._byEvent[event];
        return !!(l && l.length);
    };

    /** 已登记订阅的事件名（诊断/自检用） */
    PluginConsumers.prototype.events = function () {
        return Object.keys(this._byEvent);
    };

    /** 已登记订阅总条数（诊断/自检用） */
    PluginConsumers.prototype.size = function () { return this._total; };

    /** 取某事件的消费者实例（未就绪 → null；仅供诊断/自检） */
    PluginConsumers.prototype.target = function (entry) {
        if (!entry) return null;
        if (!entry.slot) return entry.owner || null;
        var slots = entry.owner && entry.owner.slots;
        return (slots && slots[entry.slot]) ? slots[entry.slot] : null;
    };

    /**
     * 按事件分派给所有消费者。
     * @param {string} event   事件名
     * @param {Object} payload 事件载荷
     * @param {string} [type]  原始事件名（供消费者区分别名/来源）
     * @return {number} 成功调用次数（0 = 无消费者或消费者未就绪）
     */
    PluginConsumers.prototype.invoke = function (event, payload, type) {
        var list = this._byEvent[event] || [];
        var n = 0;
        for (var i = 0; i < list.length; i++) {
            var e = list[i];
            var t = this.target(e);
            if (!t || typeof t[e.method] !== 'function') {
                this.log.warn('[ChatNext] 消费者未就绪（事件=' + event + ', 插件=' + e.id + ', 槽位=' +
                    (e.slot || '-') + '）');
                continue;
            }
            try {
                t[e.method](payload, type);
                n++;
            } catch (err) {
                this.log.warn('[ChatNext] 消费者异常（事件=' + event + ', 插件=' + e.id + '）: ' +
                    ((err && err.message) || err));
            }
        }
        return n;
    };

    CN.PluginResolver = PluginResolver;
    CN.PluginConsumers = PluginConsumers;
})(window);
