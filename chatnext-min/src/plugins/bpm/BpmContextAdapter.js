/**
 * chatnext/plugins/bpm/BpmContextAdapter.js — BPM 上下文采集 + 架构模式未绑定守卫（插件）
 *
 * ★ T10-6 B3(2026-09-15)：把**旧链的 BPM 业务能力**从内核（App.js）迁出为可插拔插件。
 *   内核只保留**通用插件机制**（`profile.plugins` → `ChatNext.Plugins.<id>.create(options)` →
 *   `context()` / `beforeSend()` / `onScenePick()`），不得出现任何 BPM 业务字面量。
 *
 * 迁入来源（取值口径以旧链为准）：
 *   1. `static/RAD/NlpChatInlineContext.js#_buildBpmContext` L599-686 ——
 *      · L634-635 读 `window.SPA._bpmStore`（无 store / 无 process → 不采集，不抛错）
 *      · L638-639 processId=process.processDefId、processName=process.name
 *      · L643-648 currentActivity → activityId/activityName/activityType/activityCategory
 *      · ~~L650-660 activities[]~~ / ~~L662-672 routes[]~~ / ~~L674-675 hasStart·hasEnd~~
 *        ★ 2026-09-26 **不迁入**（原因见下"未迁入"第 3 条：通道必丢 + 无消费方）
 *      · L680-683 architect 且无 processId → `needsProcessBinding = true`
 *   2. `static/RAD/NlpChatInline.js#_sendMessage` L5259-5266 —— architect 且当前场景为 bpm
 *      且 `needsProcessBinding` → **拦截 + assistant 可见提示 + 不发请求**。
 *
 * **未迁入（明确说明，非遗漏）**：
 *   · 旧链 L607-622 `bpmPageChannelProcessId`（UnifiedChannel / BpmPageChannel 通道探测）——
 *     该字段为**旧对话面板 → 旧画布通道**的专用取值，新架构无消费方：后端
 *     `ChatRequest` / SSE 参数里无该字段（见 `StudioChatSseController` 的 bpm* 参数表），
 *     且 BPM 侧当前流程已由 T9-1 的 `BPMView.getProcessContext()` + postMessage 桥提供。
 *     故不迁入（不产出无消费方的键）。
 *     ★ 2026-09-26：**旧链侧也已同步删除**该键与 `hasStart/hasEnd`
 *     （三键全仓无消费方，见 docs/workflow-toolpage-standalone-audit-20260926.md §9.8）
 *     —— 即"不迁入"与"源头也不再产出"，两侧口径一致。
 *   · 旧链 L645-647 当前活动的 `activityName / activityType / activityCategory` 不单独出键 ——
 *     它们可从 `activities[]` 按 `bpmActivityId` 查到（activities[] 已全量迁入），
 *     避免同一语义出现两处键名（双口径）。
 *   · ★ 2026-09-26 新增（契约收口，见 `harness/workflow/ctx-contract.mjs`）：
 *     旧链 L650-672 的 `activities[] / routes[]` 与 L674-675 的 `hasStart / hasEnd` **不产出** ——
 *     前者是数组，而插件通道（查询串 `_mergeParams`）只接受标量 ⇒ **必丢**；后者虽是标量但
 *     **全仓无消费方** ⇒ 只写不读。二者在页面通道（`context=<JSON>`）上已由工作台 `ctxSnapshot()`
 *     下发且**确有消费方**（`BpmChatScene.buildContext` 的 `contextKeys`），此处不再重复。
 *     如需恢复，必须**成对**补"标量替代键 + 后端消费方"。
 *
 * 键名口径（★ 不二次口径）：输出上下文复用 **T10-1 后端约定**（`ChatRequest.bpmProcessId` /
 *   `StudioChatSseController#applyBpmPageContext`）与前端 `BPMView.getProcessContext()`（T9-1/T10-1）
 *   完全一致的 *bpm*** 键：`bpmProcessId / bpmProcessName / bpmProcessDefId / bpmActivityId /
 *   bpmSelectionId / bpmSelectionType / bpmDesignIntensity`（★ #5 新增 `bpmEnvReset`：BPM 页已挂载
 *   但无打开流程时的显式清空标记，后端据此清除会话内 `_flowEnv`，防陈旧绑定）。
 *   旧链的**语义附加项**（`activities / routes / hasStart / hasEnd / needsProcessBinding`）原样保留，
 *   供守卫与提示使用；旧链键 `processId/processName/activityId/...` 不再另出（避免同值双键）。
 *
 * 约束：IIFE + 挂 `ChatNext.Plugins.*`（非 ES module）；禁止原生弹窗；异常不静默（一律 console 告警）。
 */
(function (global) {
    'use strict';

    var ID = 'bpm';

    /** 守卫可见提示（旧链 L5263 文案的可操作化重写：明确"先绑定流程"的动作与位置） */
    var GUARD_MESSAGE = '⚠️ 当前处于架构（设计）模式，但尚未绑定流程：请先打开 BPM 流程视图（bpmview.html）'
        + '打开或新建一个流程，再发送该指令。设计类指令需要在具体流程上下文中执行。';

    /** 当前工作模式：调用方显式传入 > 页面 profile > business（与 App#profileWorkMode 同优先级） */
    function _workMode(options) {
        var o = options || {};
        if (o.workMode) return String(o.workMode);
        var p = global.CHATNEXT_PROFILE;
        if (p && p.workMode) return String(p.workMode);
        return 'business';
    }

    function _isArchitect(options) {
        return _workMode(options) === 'architect';
    }

    /** 旧链 L634 同口径：`window.SPA._bpmStore`（取不到即 null，不抛错） */
    function _store() {
        try {
            return (global.SPA && global.SPA._bpmStore) || null;
        } catch (e) {
            console.warn('[BpmContextAdapter] 读取流程 Store 失败（跳过采集）: ' + ((e && e.message) || e));
            return null;
        }
    }

    /* ★ 2026-09-26：`_mapActivity` / `_mapRoute` 已随"产出方删除"一并移除 ——
       它们只服务于上面已删除的 `activities/routes`（通道必丢），留着即为死代码。 */

    /**
     * 采集 BPM 上下文（纯读取，无副作用）。
     *
     * 产出的键（取不到即**省略**，不发 null 空串占位，避免下游把空串当"已绑定"）：
     *   · `bpmProcessId` / `bpmProcessDefId` —— 同源（processDefId || id），与 BPMView.getProcessContext 一致
     *   · `bpmProcessName`
     *   · `bpmActivityId` / `bpmSelectionId='<当前活动>'` / `bpmSelectionType='activity'`（选中活动时）
     *   · `bpmSelectionId='<当前路由>'` / `bpmSelectionType='route'`（无选中活动、有选中路由时）
     *   · `bpmDesignIntensity` —— 仅当调用方注入 `options.designIntensity`（BPM 页面无该状态，同 T9-1 口径）
     *   · `bpmEnvReset=true` —— BPM 页已挂载但未打开流程时的显式清空标记（后端据此清 `_flowEnv`）
     *   · `needsProcessBinding=true` —— 仅 architect 且无 processId 时出现（旧链 L680-683 同口径）
     *
     * @param {Object} [options] {workMode, designIntensity}
     * @return {Object} 上下文对象（无 store / 无 process → 至多含 needsProcessBinding，不抛错）
     */
    function buildContext(options) {
        var opt = options || {};
        var out = {};
        try {
            var store = _store();
            var process = store && store.process;          // 旧链 L635：无 store 或无 process → 不采集
            if (process) {
                var defId = process.processDefId || process.id || '';      // 旧链 L638（+ BPMView 的 || id 兜底）
                if (defId) {
                    out.bpmProcessId = defId;
                    out.bpmProcessDefId = defId;
                }
                if (process.name) out.bpmProcessName = process.name;       // 旧链 L639

                /**
                 * ★ 2026-09-26（上下文契约收口）：**移除 4 个"写而不可达/无人读"的键**。
                 *
                 * <p>原实现（照搬旧链 `NlpChatInlineContext:650-675`）在此产出
                 * `activities[] / routes[] / hasStart / hasEnd`，实测两者都不成立：</p>
                 * <ol>
                 *   <li>`activities/routes` 是**数组**，而插件通道 `App._mergePluginContext → _mergeParams`
                 *       明确"只接受标量"（对象/数组一律跳过）⇒ **必然到不了后端**（通道级丢弃）；</li>
                 *   <li>`hasStart/hasEnd` 虽是标量能到后端，但**全仓无消费方**
                 *       （Java 侧无 `get("hasStart")`；静态 JS 里的同名标识符都是各自模块的局部变量），
                 *       属"只写不读"。</li>
                 * </ol>
                 * <p>二者在**页面通道**（`options.context()` → `context=<JSON>`）上都已由工作台
                 * `ctxSnapshot()` 以结构化形式下发，且那里的 `activities/routes` **确有消费方**
                 * （`BpmChatScene.buildContext` 的 `contextKeys`）⇒ 插件侧这份是同值重复且送不到，删除即可。</p>
                 *
                 * <p>判定由 `harness/workflow/ctx-contract.mjs` 静态对账复现（DEAD-CHANNEL / DEAD-KEY）。
                 * 若将来确需这两个数组走插件通道，请**成对**补"标量化的替代键 + 后端消费方"，
                 * 不要只补产出方。</p>
                 */
            } else if (store) {
                // ★ #5(2026-09-17)：BPM 页**已挂载**（Store 存在）但当前没有打开流程 → 显式清空标记。
                //   此前这种情况下"所有 bpm 键全部省略"，后端无法区分"没有流程"与"本次不上报"，
                //   于是同一会话关闭流程后 _flowEnv 残留，下一轮仍按已关闭流程装载 flow 域工具（陈旧绑定）。
                //   无 Store（非 BPM 页面）→ 仍然零影响，不产出任何键。
                out.bpmEnvReset = true;
            }

            // ★ T10-1 选中态（口径同 BPMView.getProcessContext L734-746）：活动优先，否则路由
            if (store && store.currentActivity) {
                var actId = store.currentActivity.activityDefId || store.currentActivity.id || '';
                if (actId) {
                    out.bpmActivityId = actId;
                    out.bpmSelectionId = actId;
                    out.bpmSelectionType = 'activity';
                }
            } else if (store && store.currentRoute) {
                var rtId = store.currentRoute.routeDefId || store.currentRoute.id || '';
                if (rtId) {
                    out.bpmSelectionId = rtId;
                    out.bpmSelectionType = 'route';
                }
            }

            // 设计强度：由调用方注入（App/页面侧持有强度，BPMView 侧为空串，同 T9-1 口径）
            if (opt.designIntensity) out.bpmDesignIntensity = String(opt.designIntensity);
        } catch (e) {
            // 异常不静默：告警后返回已采集字段（绝不因采集失败阻断用户发言）
            console.warn('[BpmContextAdapter] buildContext 采集异常（返回已采集字段）: ' + ((e && e.message) || e));
        }

        // 旧链 L680-683：architect 模式下必须绑定流程，未绑定即标记
        if (_isArchitect(opt) && !out.bpmProcessId) out.needsProcessBinding = true;

        return out;
    }

    /**
     * 是否需要绑定流程（旧链 L680-683 + 守卫前置条件）。
     * @param {string} [workMode] 缺省用 `window.CHATNEXT_PROFILE.workMode`
     * @return {boolean} 仅 architect 且取不到 processId 时为 true；business/chat 恒 false
     */
    function needsProcessBinding(workMode) {
        if (!_isArchitect({ workMode: workMode })) return false;
        return !buildContext({ workMode: workMode }).bpmProcessId;
    }

    /** 守卫可见提示文案（可操作；App 侧以 assistant 气泡呈现） */
    function guardMessage() {
        return GUARD_MESSAGE;
    }

    /**
     * 场景动作（职责 3：场景直切的最小实现，不伪造能力、不改 ScenePicker）。
     *
     * · `sceneId === 'bpm'` 且页面挂载了既有视图切换能力 `window._radSwitchView`（OODShell 注册）
     *   → 调用之并返回 `{kind:'switchView', view:'bpm'}`
     * · `sceneId === 'bpm'` 但该能力不存在（如 dev-agent.html 未挂 OOD 壳）
     *   → 返回 `{kind:'unsupported', message}`，由 App 以可见提示说明（如实降级，不假装切换成功）
     * · 其它场景 → `{kind:'none'}`（本插件不介入，交既有链路）
     *
     * @param {string} sceneId
     * @return {Object} {kind, view?, message?}
     */
    function resolveSceneAction(sceneId) {
        var id = String(sceneId == null ? '' : sceneId).trim();
        if (id !== ID) return { kind: 'none' };
        var fn = (typeof global._radSwitchView === 'function') ? global._radSwitchView : null;
        if (!fn) {
            return {
                kind: 'unsupported', sceneId: id,
                message: '当前页面未挂载视图切换能力（window._radSwitchView 不存在），无法从对话区直切 BPM 视图：'
                    + '请在 /OOD 设计工作台内选择该场景，或直接打开 bpmview.html 进行流程建模。'
            };
        }
        try {
            fn(ID);
        } catch (e) {
            return {
                kind: 'unsupported', sceneId: id,
                message: '切换 BPM 视图失败：' + ((e && e.message) || '未知错误')
            };
        }
        return { kind: 'switchView', view: ID };
    }

    /**
     * 插件注册对象。
     *
     * `create(options)` 返回内核约定的插件实例：
     *   · `context()`          → buildContext()（SSE 参数浅合并用；无 store 时返回 {}）
     *   · `beforeSend(ctx)`    → `{block:true, message}` / `{block:false}`（App 在 send() 最前调用）
     *   · `onScenePick(sceneId)` → resolveSceneAction()
     *
     * `beforeSend` 的拦截条件（**对齐旧链 L5260 的场景前置条件**，避免误伤非 BPM 场景）：
     *   ① `needsProcessBinding()` 为真（architect 且未绑定流程）；
     *   ② 且本次发送落在 BPM 场景（`ctx.sceneId` ∈ `options.scenes`，默认 `['bpm']`；`['*']` = 全场景强制）。
     *   —— dev-agent 等入口的"页面构建 / 数据库设计"等非 BPM 场景**不**被拦截（其设计不需要流程画布上下文）。
     */
    var BpmContextAdapter = {
        id: ID,

        buildContext: buildContext,
        needsProcessBinding: needsProcessBinding,
        guardMessage: guardMessage,
        resolveSceneAction: resolveSceneAction,

        create: function (options) {
            var opt = options || {};
            var scenes = (opt.scenes && opt.scenes.length) ? opt.scenes : [ID];

            function _sceneHit(sceneId) {
                var s = String(sceneId == null ? '' : sceneId);
                for (var i = 0; i < scenes.length; i++) {
                    if (scenes[i] === '*' || scenes[i] === s) return true;
                }
                return false;
            }

            return {
                id: ID,

                /** 随发送链下发的流程上下文（键名见文件头；空值键不产出） */
                context: function () {
                    return buildContext(opt);
                },

                /** 发送前守卫（App#_pluginGuard 调用；block=true 时 App 立即返回，零网络请求） */
                beforeSend: function (ctx) {
                    var c = ctx || {};
                    var wm = c.workMode || _workMode(opt);
                    if (!needsProcessBinding(wm)) return { block: false };
                    if (!_sceneHit(c.sceneId)) return { block: false };
                    return { block: true, message: guardMessage() };
                },

                /** 场景钩子（App 在 ScenePicker.onSelect 后调用） */
                onScenePick: function (sceneId) {
                    return resolveSceneAction(sceneId);
                }
            };
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Plugins = global.ChatNext.Plugins || {};
    // ① 按**插件 id** 注册：`profile.plugins = { bpm: true }` 的键即查表键（App#resolvePlugins 约定）
    global.ChatNext.Plugins[ID] = BpmContextAdapter;
    // ② 具名导出（自检/调试可直接取构造函数；与 ① 指向**同一对象**，非第二份实现）
    global.ChatNext.Plugins.BpmContextAdapter = BpmContextAdapter;

    console.log('[ChatNext.Plugins] BpmContextAdapter 已加载（id=' + ID + '）');
})(window);
