/**
 * chatnext/plugins/flow/FlowSnapshot.js — 流程状态快照（跨刷新重建，插件）
 *
 * ★ T10-6 B4(2026-09-15)：迁移旧链**缺口 A**（`flowData` 持久化/恢复）到新架构。
 *
 * 事实核对（先取证再实现，证据行号见报告）：
 *   · 后端端点**存在**：`StudioChatConversationController#saveFlowData`
 *     （`PUT /api/studio/chat/conversations/{conversationId}/flow-data`，
 *      `StudioChatConversationController.java:1967`，DTO `SaveFlowDataRequestDTO`），
 *     落库为一条 content 为空的 assistant 消息（flowData 承载时间线 JSON）；
 *   · 历史字段**存在**：`GET /conversations/{id}/messages` 返回 `MessageDTO.flowData`
 *     （`MessageDTO.java:17`，装配点 `StudioChatConversationController.java:1157`）；
 *   · 旧链调用点：`static/RAD/NlpChatInlineFlow.js#_persistFlowDataToServer` L2817（PUT）、
 *     `_serializeFlowState` L2743（序列化口径）、`_restoreFlowStateFromHistory` L2856（恢复）；
 *   · chatnext 侧**无**"从历史重建树"入口（`core/EventStore.js` 只有 add/update/bump/log/clear，
 *     历史加载 `App.js#_loadHistory` L948 只回填消息气泡）→ 本插件即是该入口。
 *   ⇒ 因此采用方案 **(a)**：新增写路径（节流）+ 历史加载后回灌 Store。
 *
 * 快照信封（**自带版本与来源标记**，与旧链 `{steps:[...]}` 结构不互认、互不干扰）：
 *   `{v:1, source:'chatnext', convId, at, truncated, nodes:[{id,parentId,kind,title,status,quadrant,seq,t0,t1,data}]}`
 *   旧链恢复逻辑以 `state.steps` 判定（NlpChatInlineFlow.js L2873），本信封无 `steps` → 旧链安全跳过。
 *
 * 节流与体量（避免"每条事件一次落库"把消息表撑爆）：
 *   · `throttleMs` 默认 2000ms **纯尾沿节流**：窗口内的连续变更**只写一次**（写的是窗口末的最新状态）；
 *   · 窗口按写入次数**指数退避**（2s → 4s → … → `backoffMs` 上限 32s），使长流程也被覆盖而写入次数可控；
 *   · `maxWrites` 默认 12：节流写入上限（达上限告警一次）；**收尾补写**（流程终态/归档事件）不占该额度，
 *     保证"最后一帧状态"一定落库（长流程结束后刷新仍可重建完整时间线）；
 *   · 树为空（`store.stats().total === 0`，纯问答会话）→ 不写、不建消息；
 *   · 节点 `data` 逐层瘦身（字符串 300 字、数组 12 项、对象 24 键、层级 3 层）+ 总体 256KB 上限，
 *     超限丢**最旧**节点并置 `truncated:true`（如实标注，不静默）。
 *
 * 开关（**默认按 profile 控制**，见 profiles/*.js 的 `plugins.flowSnapshot`）：
 *   · 未声明 / falsy / `{enabled:false}` → 插件不装配（不写不读，行为 = 现状）；
 *   · 装配后仍可被 `options.enabled === false` 显式关闭（本文件内的第二道闸，供灰度与断言）。
 *
 * 约束：IIFE + 挂 `ChatNext.Plugins.*`（非 ES module）；异常不静默（一律 console 告警）；
 *      不引用任何旧 NlpChatInline*.js；不新增后端端点、不改后端 Java。
 */
(function (global) {
    'use strict';

    var ID = 'flowSnapshot';
    var VERSION = 1;
    var SOURCE = 'chatnext';

    /** 缺省参数（可被 profile 的插件 options 覆盖） */
    var DEFAULTS = {
        throttleMs: 2000,        // 树变更节流窗口基准（ms）：首次变更起算，之后按指数退避
        backoffMs: 32000,        // 退避上限（ms）
        maxWrites: 12,           // 单会话最多**节流写入**次数（收尾补写不占此额度）
        maxNodes: 300,           // 快照最多保留节点数（超出丢最旧）
        totalChars: 262144       // 快照 JSON 总长上限（256KB）
    };

    /* 瘦身上限（防止工具入参/输出把快照撑爆；保留页脚所需的办理人/候选人等结构化小字段） */
    var STR_MAX = 300;
    var ARR_MAX = 12;
    var OBJ_MAX = 24;
    var DEPTH_MAX = 3;
    var LOG_KEEP = 10;

    /**
     * 收尾事件类型（终态/归档）→ 强制补写最终快照。
     * 与 `EventTypes.REGISTRY` 的流程终态口径一致（flow_archived/flow_complete/flow_completed/flow_failed）
     * 外加单轮会话终态 complete/error（非流程场景下同样收尾）。
     */
    var TERMINAL_TYPES = ['flow_archived', 'flow_complete', 'flow_completed', 'flow_failed', 'complete', 'error'];

    /* ---------------- 纯函数（可单测） ---------------- */

    /** 字符串瘦身（超长截断并标注，不静默丢弃整段） */
    function _str(v) {
        var s = String(v);
        return s.length > STR_MAX ? (s.slice(0, STR_MAX) + '…[截断:' + s.length + ']') : s;
    }

    /** 值瘦身：仅保留标量 + 有限层级的结构（深度超限 → 类型占位） */
    function _slim(v, depth) {
        if (v === null || v === undefined) return null;
        var t = typeof v;
        if (t === 'string') return _str(v);
        if (t === 'number' || t === 'boolean') return v;
        if (t !== 'object') return String(v);
        if (depth >= DEPTH_MAX) return Array.isArray(v) ? ('[' + v.length + '项]') : ('{' + Object.keys(v).length + '键}');
        if (Array.isArray(v)) {
            var arr = [];
            for (var i = 0; i < v.length && i < ARR_MAX; i++) arr.push(_slim(v[i], depth + 1));
            if (v.length > ARR_MAX) arr.push('…[共' + v.length + '项]');
            return arr;
        }
        var out = {};
        var keys = Object.keys(v);
        for (var k = 0; k < keys.length && k < OBJ_MAX; k++) out[keys[k]] = _slim(v[keys[k]], depth + 1);
        if (keys.length > OBJ_MAX) out['…'] = '共' + keys.length + '键';
        return out;
    }

    /** 节点 data 瘦身（logs 只留尾部 LOG_KEEP 条） */
    function slimData(data) {
        if (!data || typeof data !== 'object') return null;
        var out = {};
        var keys = Object.keys(data);
        for (var i = 0; i < keys.length; i++) {
            var k = keys[i];
            if (k === 'logs') {
                var logs = Array.isArray(data.logs) ? data.logs.slice(-LOG_KEEP) : [];
                out.logs = logs.map(function (e) { return _slim(e, 1); });
                continue;
            }
            out[k] = _slim(data[k], 1);
        }
        return out;
    }

    /** 取流程实例 ID（快照元信息；无流程节点则为空串——不臆造） */
    function processInstIdOf(store) {
        var all = (store && store.all) ? store.all() : [];
        for (var i = all.length - 1; i >= 0; i--) {
            var n = all[i];
            if (n && n.kind === 'process' && String(n.id).indexOf('process:') === 0) {
                return String(n.id).slice('process:'.length);
            }
        }
        return '';
    }

    /**
     * 构建快照对象（纯读，无副作用）。
     * @param {Object} store EventStore
     * @param {string} convId 会话 ID
     * @returns {Object|null} 无节点 → null
     */
    function buildSnapshot(store, convId) {
        var all = (store && store.all) ? store.all() : [];
        if (!all.length) return null;
        var nodes = [];
        for (var i = 0; i < all.length; i++) {
            var n = all[i];
            if (!n || !n.id) continue;
            nodes.push({
                id: n.id,
                parentId: n.parentId || null,
                kind: n.kind || '',
                title: n.title || '',
                status: n.status || '',
                quadrant: n.quadrant || null,
                seq: n.seq || 0,
                count: n.count || 1,
                t0: n.t0 || 0,
                t1: n.t1 || 0,
                data: slimData(n.data)
            });
        }
        return {
            v: VERSION,
            source: SOURCE,
            convId: convId || '',
            at: Date.now(),
            truncated: false,
            dropped: 0,
            nodes: nodes
        };
    }

    /**
     * 序列化为 flowData 字符串（含节点数上限 + 总体积上限；超限丢最旧并标记 truncated）。
     * @returns {string} '' = 不可序列化（调用方跳过写入）
     */
    function serialize(store, convId, options) {
        var opt = options || {};
        var maxNodes = opt.maxNodes || DEFAULTS.maxNodes;
        var totalChars = opt.totalChars || DEFAULTS.totalChars;
        var snap = buildSnapshot(store, convId);
        if (!snap) return '';
        if (snap.nodes.length > maxNodes) {
            snap.dropped += (snap.nodes.length - maxNodes);
            snap.nodes = snap.nodes.slice(snap.nodes.length - maxNodes);
            snap.truncated = true;
        }
        var str;
        try { str = JSON.stringify(snap); }
        catch (e) {
            console.warn('[ChatNext.Plugins.flowSnapshot] 序列化失败（跳过本次写入）: ' + ((e && e.message) || e));
            return '';
        }
        // 体积兜底：从**最旧**节点开始丢，直至进入上限（每次至少丢 1 个，避免死循环）
        while (str.length > totalChars && snap.nodes.length > 1) {
            snap.nodes.shift();
            snap.dropped++;
            snap.truncated = true;
            try { str = JSON.stringify(snap); }
            catch (e2) { return ''; }
        }
        return str;
    }

    /**
     * 解析历史 flowData 字符串。
     * 只认本插件的信封（`v` + `source` + `nodes[]`）；其它格式（含旧链 `{steps:[...]}`）一律返回 null。
     */
    function parseFlowData(str) {
        if (!str || typeof str !== 'string') return null;
        var obj;
        try { obj = JSON.parse(str); }
        catch (e) {
            console.warn('[ChatNext.Plugins.flowSnapshot] 历史 flowData 解析失败（跳过）: ' + ((e && e.message) || e));
            return null;
        }
        if (!obj || obj.v !== VERSION || obj.source !== SOURCE || !Array.isArray(obj.nodes)) return null;
        return obj;
    }

    /**
     * 快照 → Store 回灌（按快照顺序 add，EventStore 只增 seq ⇒ 节点数与顺序可重建）。
     *
     * 已知口径差异（**如实标注，不静默**）：`EventStore` 的 `count` 只有 `bump()` 增量语义、
     * 无 setter → 回灌后计数徽标从 1 起算（节点数/顺序/状态/父子关系/data 全部保真）。
     * @returns {number} 实际回灌节点数
     */
    function restoreInto(store, snap) {
        if (!store || !snap || !snap.nodes) return 0;
        var n = 0;
        var hasCount = false;
        for (var i = 0; i < snap.nodes.length; i++) {
            var s = snap.nodes[i];
            if (!s || !s.id) continue;
            if (s.count > 1) hasCount = true;
            try {
                store.add({
                    id: s.id,
                    parentId: s.parentId || null,
                    kind: s.kind,
                    title: s.title,
                    status: s.status,
                    quadrant: s.quadrant || null,
                    t0: s.t0 || Date.now(),
                    data: s.data || null
                });
                n++;
            } catch (e) {
                console.warn('[ChatNext.Plugins.flowSnapshot] 节点回灌失败(id=' + s.id + '): ' + ((e && e.message) || e));
            }
        }
        if (hasCount) {
            console.info('[ChatNext.Plugins.flowSnapshot] 回灌提示: 节点计数徽标从 1 起算'
                + '（EventStore 的 count 为只增语义，无 setter；节点数与顺序不受影响）');
        }
        return n;
    }

    /* ---------------- 默认写通道（PUT flowData） ---------------- */

    /**
     * 默认 send：`PUT /api/studio/chat/conversations/{id}/flow-data`
     * body `{flowData, processInstId}`（与旧链 `_persistFlowDataToServer` L2840-2843 同形）。
     */
    function defaultPut(convId, body, cb) {
        var Xhr = global.XMLHttpRequest;
        if (typeof Xhr !== 'function') {
            console.warn('[ChatNext.Plugins.flowSnapshot] 宿主无 XMLHttpRequest，跳过持久化（降级，不静默）');
            cb(false, 0);
            return;
        }
        try {
            var xhr = new Xhr();
            xhr.open('PUT', '/api/studio/chat/conversations/' + encodeURIComponent(convId) + '/flow-data', true);
            xhr.setRequestHeader('Content-Type', 'application/json');
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                cb(xhr.status === 200, xhr.status);
            };
            xhr.send(JSON.stringify(body));
        } catch (e) {
            console.warn('[ChatNext.Plugins.flowSnapshot] 持久化请求异常: ' + ((e && e.message) || e));
            cb(false, 0);
        }
    }

    /* ---------------- 插件实例 ---------------- */

    var FlowSnapshot = {
        id: ID,
        buildSnapshot: buildSnapshot,
        serialize: serialize,
        parseFlowData: parseFlowData,
        restoreInto: restoreInto,
        slimData: slimData,
        DEFAULTS: DEFAULTS,

        /**
         * @param {Object} [options] {enabled, throttleMs, backoffMs, maxWrites, maxNodes, totalChars, restore, put}
         *   · `put` 为**宿主注入的写通道**（自检/嵌入场景用；浏览器默认走 XHR PUT）
         */
        create: function (options) {
            var opt = options || {};
            var enabled = (opt.enabled !== false);
            var throttleMs = (opt.throttleMs > 0) ? opt.throttleMs : DEFAULTS.throttleMs;
            var backoffMs = (opt.backoffMs > 0) ? opt.backoffMs : DEFAULTS.backoffMs;
            var maxWrites = (opt.maxWrites > 0) ? opt.maxWrites : DEFAULTS.maxWrites;
            var doRestore = (opt.restore !== false);
            var put = (typeof opt.put === 'function') ? opt.put : defaultPut;

            var store = null;
            var convIdOf = function () { return ''; };
            var dirty = false;
            var timer = null;
            var lastAt = 0;              // 上次写入时间
            var lastChangeAt = 0;        // 上次树变更时间（收尾补写的判定依据）
            var writeCount = 0;          // 节流写入次数
            var finalWritten = false;    // 收尾写入是否已发生
            var limitWarned = false;
            var restored = 0;

            function _conv() {
                try { return String(convIdOf() || ''); } catch (e) {
                    console.warn('[ChatNext.Plugins.flowSnapshot] 会话 ID 读取失败: ' + ((e && e.message) || e));
                    return '';
                }
            }

            /** 窗口长度（指数退避；首窗 = throttleMs） */
            function _windowMs() {
                var w = throttleMs * Math.pow(2, writeCount);
                return (w > backoffMs) ? backoffMs : w;
            }

            /**
             * @param {boolean} force 收尾补写：越过退避与写入上限（每会话至多一次），
             *                        用于流程终态/归档 —— 保证"最后一帧"落库
             */
            function _flush(force) {
                if (timer) { clearTimeout(timer); timer = null; }
                if (!enabled || !store) return false;
                if (!force && writeCount >= maxWrites) {
                    if (!limitWarned) {
                        limitWarned = true;
                        console.warn('[ChatNext.Plugins.flowSnapshot] 已达单会话节流写入上限 ' + maxWrites
                            + ' 次（收尾补写仍可用）；时间线在前端始终实时渲染');
                    }
                    return false;
                }
                if (force && finalWritten) return false;
                // 无待写变更（且收尾写已覆盖最新变更）→ 不写
                var pending = dirty || (lastChangeAt > lastAt);
                if (!pending) return false;
                var convId = _conv();
                if (!convId) return false;                                   // 无会话（未落地）→ 不写
                if (store.stats().total === 0) return false;                 // 空树 → 不写（纯问答会话零开销）
                var str = serialize(store, convId, opt);
                if (!str) return false;
                dirty = false;
                lastAt = Date.now();
                if (force) finalWritten = true; else writeCount++;
                var pid = '';
                try { pid = processInstIdOf(store); } catch (e2) { pid = ''; }
                try {
                    put(convId, { flowData: str, processInstId: pid }, function (ok, status) {
                        if (ok) {
                            console.info('[ChatNext.Plugins.flowSnapshot] 时间线快照已持久化: convo=' + convId
                                + ', len=' + str.length + ', write=' + writeCount + (force ? '(收尾)' : ''));
                        } else {
                            console.warn('[ChatNext.Plugins.flowSnapshot] 时间线快照持久化失败(HTTP ' + status
                                + ')，可重试（下次树变更/收尾时补写）');
                            dirty = true;                                    // 失败 → 允许下次补写
                        }
                    });
                } catch (e3) {
                    console.warn('[ChatNext.Plugins.flowSnapshot] 写通道异常: ' + ((e3 && e3.message) || e3));
                    dirty = true;
                }
                return true;
            }

            function _schedule() {
                if (!enabled || !store) return;
                if (writeCount >= maxWrites) {
                    if (!limitWarned) { limitWarned = true; console.warn('[ChatNext.Plugins.flowSnapshot] 已达单会话节流写入上限 ' + maxWrites + ' 次'); }
                    return;
                }
                if (timer) return;                                           // 窗口内已有挂起 → 合并（纯尾沿：只写一次）
                var wait = _windowMs();
                var gap = Date.now() - lastAt;
                if (lastAt && gap >= wait) wait = 0;                          // 距上次写入已超窗 → 立即写
                timer = setTimeout(function () { timer = null; _flush(false); }, wait);
            }

            return {
                id: ID,

                /**
                 * 通用挂载钩子（内核只传句柄，见 App#_attachPlugins）：
                 *   ① 订阅 `store` 变更批次 → 节流持久化（**不订阅业务事件类型**，与域解耦）；
                 *   ② 订阅收尾事件（流程终态/归档）→ 强制补写最后一帧。
                 */
                attach: function (handles) {
                    var h = handles || {};
                    if (!enabled) {
                        console.info('[ChatNext.Plugins.flowSnapshot] 已装配但显式关闭（options.enabled=false）：不写不读');
                        return this;
                    }
                    store = h.store || null;
                    if (h.conversationId) convIdOf = h.conversationId;
                    if (!store || typeof store.on !== 'function') {
                        console.warn('[ChatNext.Plugins.flowSnapshot] 未取得 store 句柄，快照能力不可用（降级）');
                        return this;
                    }
                    store.on('change', function () { dirty = true; lastChangeAt = Date.now(); _schedule(); });
                    // 收尾补写：总线可用时订阅终态事件（业务类型判定在插件内，内核零改动）
                    var bus = h.bus;
                    if (bus && typeof bus.subscribe === 'function') {
                        try {
                            TERMINAL_TYPES.forEach(function (t) {
                                bus.subscribe(t, 'plugin:' + ID, function () { _flush(true); });
                            });
                        } catch (e) {
                            console.warn('[ChatNext.Plugins.flowSnapshot] 收尾事件订阅失败（退化为仅节流写）: '
                                + ((e && e.message) || e));
                        }
                    }
                    console.info('[ChatNext.Plugins.flowSnapshot] 已挂载: throttleMs=' + throttleMs
                        + ', backoffMs=' + backoffMs + ', maxWrites=' + maxWrites + ', restore=' + doRestore
                        + ', 收尾事件=' + (bus ? TERMINAL_TYPES.length : 0) + '类');
                    return this;
                },

                /**
                 * 历史加载后回灌（App#_pluginHistory 调用）。
                 * 取**最后一条**可识别快照；store 已有实时节点则跳过（避免与实时链重复）。
                 */
                onHistoryLoaded: function (list) {
                    if (!enabled || !doRestore) return 0;
                    if (!store) {
                        console.warn('[ChatNext.Plugins.flowSnapshot] 历史回灌失败：store 句柄缺失');
                        return 0;
                    }
                    if (store.stats().total > 0) {
                        console.info('[ChatNext.Plugins.flowSnapshot] Store 已有节点，跳过历史快照回灌');
                        return 0;
                    }
                    var arr = Array.isArray(list) ? list : [];
                    var snap = null;
                    for (var i = arr.length - 1; i >= 0; i--) {
                        var m = arr[i];
                        if (!m || !m.flowData) continue;
                        snap = parseFlowData(m.flowData);
                        if (snap) break;
                    }
                    if (!snap) return 0;
                    restored = restoreInto(store, snap);
                    console.info('[ChatNext.Plugins.flowSnapshot] 历史快照回灌: nodes=' + restored
                        + '/' + snap.nodes.length + ', at=' + snap.at + (snap.truncated ? ', truncated=true' : ''));
                    return restored;
                },

                /**
                 * 收尾补写（流程终态/归档事件自动触发；也可由调用方显式触发）。
                 * @param {boolean} [force=true] true = 越过退避与写入上限（每会话至多一次）
                 */
                flush: function (force) { return _flush(force !== false); },

                /** 诊断/断言用只读状态 */
                stat: function () {
                    return {
                        id: ID, enabled: enabled, throttleMs: throttleMs, backoffMs: backoffMs,
                        maxWrites: maxWrites, restore: doRestore, writes: writeCount,
                        finalWritten: finalWritten, dirty: dirty, lastWriteAt: lastAt,
                        lastChangeAt: lastChangeAt, restored: restored,
                        attached: !!store, pending: !!timer
                    };
                }
            };
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Plugins = global.ChatNext.Plugins || {};
    global.ChatNext.Plugins[ID] = FlowSnapshot;              // ① 按插件 id 注册（profile.plugins.flowSnapshot）
    global.ChatNext.Plugins.FlowSnapshot = FlowSnapshot;     // ② 具名导出（自检/调试取同一对象）

    console.log('[ChatNext.Plugins] FlowSnapshot 已加载（id=' + ID + '）');
})(window);
