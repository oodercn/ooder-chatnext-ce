/**
 * chatnext/plugins/page/PageChannelBridge.js — 页面画布通道状态桥（插件，★ P3，2026-09-18）
 *
 * 定位：**不重写协议、不重复重连逻辑**，只做一件内核侧缺失的事 ——
 *   把"画布写指令通道是否可达"作为**标量上下文**下发给后端，让 LLM 知道
 *   "这次对话改页面能不能直接落到画布"（对齐流程侧 `flow_canvas_status` 的语义位，
 *   但**不新造事件名**：状态随发送链以 `context` 键下发）。
 *
 * 为什么不需要自己实现重连（避免重复造轮子）：
 *   `RAD/RadPageChannelInit.js` 已经做了这件事，且是既有唯一实现：
 *     · `:353-384` 绑定 `tabsMain.afterUIValueSet` → `resetInitAttempts()` + `initPageChannel()`
 *       —— **切 Tab 自动重连到新 className**；
 *     · `:375-377` 在同一处 fire `ood.eventBus('page:switched', {className, tabId})`
 *       —— 该事件名与载荷键是**旧链接口**，本页只做"附加键"，不改其键名；
 *     · `:389-393` 导出 `window.initPageChannel` / `window._resetPageChannelInitAttempts`。
 *   故本件仅：读状态（`PageChannel`）→ 出上下文；必要时调既有入口做一次 `resync()`。
 *
 * 契约（对齐 `core/PluginResolver.js`：`registry[id].create(options)` → 插件实例）：
 *   · `context()`  → `{canvasChannel, canvasPage}`（**只出标量**；内核 `_mergeParams` 只接受标量）
 *   · `status()`   → 诊断用的完整状态（不参与发送）
 *   · `resync()`   → 走既有 `window.initPageChannel`（先 `_resetPageChannelInitAttempts`）
 *
 * 键名口径：`canvasChannel ∈ 'connected' | 'connecting' | 'offline'`，`canvasPage` = 当前类的全限定名
 *   （如 `view.Fef`）。取不到即**省略该键**，不发空串占位（避免下游把空串当"已连接"）。
 */
(function (global) {
    'use strict';

    var ID = 'pageChannel';

    /** 当前工程名：优先调用方注入，其次页面全局 `PW`/`currProjectName`，兜底 'test'（同 BaseInterceptor 兜底值） */
    function _projectName(options) {
        var o = options || {};
        if (o.projectName) return String(o.projectName);
        try {
            if (global.PW && global.PW.projectName) return String(global.PW.projectName);
            if (typeof global.currProjectName !== 'undefined' && global.currProjectName) {
                return String(global.currProjectName);
            }
        } catch (e) { /* 忽略：走兜底 */ }
        return 'test';
    }

    /** 当前活动页的类名：优先 `SPA.getCurrentClassName()`，回退活动 Tab 的 `className || id` */
    function _currentClassName() {
        try {
            var spa = global.SPA;
            if (spa && typeof spa.getCurrentClassName === 'function') {
                var c = spa.getCurrentClassName();
                if (c) return String(c);
            }
            var tb = spa && spa.tabsMain;
            var it = tb && tb.getSelectedItem ? tb.getSelectedItem() : null;
            if (it) return String(it.className || it.id || '');
        } catch (e) {
            console.warn('[PageChannelBridge] 读取当前类名失败: ' + ((e && e.message) || e));
        }
        return '';
    }

    /**
     * 通道状态（纯读取）。
     * @return {{available:boolean, connected:boolean, className:string, pageId:string}}
     */
    function status() {
        var out = { available: false, connected: false, className: '', pageId: '' };
        try {
            var pc = global.PageChannel;
            if (!pc) return out;
            out.available = true;
            out.connected = !!(pc.isConnected && pc.isConnected());
            out.className = (pc.getClassName && pc.getClassName()) || _currentClassName();
            out.pageId = (pc.getPageId && pc.getPageId()) || '';
        } catch (e) {
            console.warn('[PageChannelBridge] 读取通道状态失败: ' + ((e && e.message) || e));
        }
        return out;
    }

    /** 通道可达性的**标量**取值（供 context 下发） */
    function channelState() {
        var s = status();
        if (!s.available) return 'offline';
        return s.connected ? 'connected' : 'connecting';
    }

    /**
     * 用既有入口补一次连接（**不自己实现握手**）。
     * @return {boolean} 是否发起了 resync
     */
    function resync() {
        try {
            if (typeof global._resetPageChannelInitAttempts === 'function') {
                global._resetPageChannelInitAttempts();
            }
            if (typeof global.initPageChannel === 'function') {
                global.initPageChannel();
                return true;
            }
            console.warn('[PageChannelBridge] 既有入口不可用（window.initPageChannel 缺失），无法 resync');
        } catch (e) {
            console.warn('[PageChannelBridge] resync 失败: ' + ((e && e.message) || e));
        }
        return false;
    }

    var PageChannelBridge = {
        id: ID,

        status: status,
        channelState: channelState,
        resync: resync,

        /**
         * @param {Object} [options] {projectName, autoResync}
         * @return {Object} 插件实例
         */
        create: function (options) {
            var opt = options || {};
            var bound = false;

            /**
             * 切页时补一次连接。
             * ⚠ 只在**页面**侧 `ood.eventBus` 上监听（与 `RadPageChannelInit` 同一事件名，附加消费，
             *   不改其载荷、不抢占其重连职责）；`RadPageChannelInit` 自身已有重连，这里只处理
             *   "它没连上"的兜底（例如首连发生在设计器就绪之前）。
             */
            function bind() {
                if (bound) return;
                bound = true;
                try {
                    var bus = global.ood && global.ood.eventBus;
                    if (bus && typeof bus.on === 'function') {
                        bus.on('page:switched', function () {
                            var s = status();
                            if (s.available && !s.connected) resync();
                        });
                    } else {
                        console.warn('[PageChannelBridge] ood.eventBus 不可用，切页兜底重连未启用');
                    }
                } catch (e) {
                    console.warn('[PageChannelBridge] 绑定切页兜底失败: ' + ((e && e.message) || e));
                }
            }

            if (opt.autoResync !== false) bind();

            return {
                id: ID,

                /** 随发送链下行：通道可达性 + 当前页（只出标量，空值键不产出） */
                context: function () {
                    var out = {};
                    try {
                        out.canvasChannel = channelState();
                        var s = status();
                        if (s.className) out.canvasPage = s.className;
                        if (s.pageId) out.canvasPageId = s.pageId;
                    } catch (e) {
                        console.warn('[PageChannelBridge] context 采集失败（返回已采集字段）: ' + ((e && e.message) || e));
                    }
                    return out;
                },

                status: status,
                resync: resync,

                /** 诊断：工程名解析口径（便于自检） */
                projectName: function () { return _projectName(opt); }
            };
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Plugins = global.ChatNext.Plugins || {};
    // ① 按插件 id 注册（`profile.plugins = { pageChannel: true }` 的键即查表键）
    global.ChatNext.Plugins[ID] = PageChannelBridge;
    // ② 具名导出（与 ① 同一对象，非第二份实现）
    global.ChatNext.Plugins.PageChannelBridge = PageChannelBridge;

    console.log('[ChatNext.Plugins] PageChannelBridge 已加载（id=' + ID + '）');
})(window);
