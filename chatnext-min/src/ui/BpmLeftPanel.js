/**
 * chatnext/ui/BpmLeftPanel.js — 工作台左栏（TOOLBOX 元素库 + 场景库 + 拖拽契约）★ M-6(2026-09-16)
 *
 * **复用策略**（与 M-7 复用 `RAD.BPMProcessTree`、M-8 复用 `RAD.BPMPropertyPanel` 同一口径）：
 *   不重写 ~700 行左栏逻辑，而是在工作台页加载 `RAD/BPMView.js`（**顶层只有一行 `ood.Class(...)`，
 *   加载无副作用**，实测）并 `new RAD.BPMView()`（Constructor 极轻），然后**直接调用其原始方法**：
 *
 * | 能力 | 复用的原方法 |
 * |---|---|
 * | TOOLBOX 6 组 8 类型 HTML（含 `allowSubprocess`/`allowCallActivity` 条件渲染） | `_buildElementGroups()` |
 * | 场景库三区 HTML（场景构建库按域分组 + `其他场景组` + `系统场景组（只读）` + `子流程` Gallery） | `_buildSceneGalleryHtml()` |
 * | 场景数据装载 + 自渲染 + 绑拖拽 | `_loadScenarioGroups()` |
 * | 拖放落画布（网格吸附 + `_createNode` + `SG-` 前缀触发场景转换） | `_ensureCanvasDropSupport(canvasWrap)` |
 * | 面板切换（含按 Tab 懒加载） | `_switchLeftTab(tabId)` |
 * | 场景组双击 → 子流程 | `_convertSceneGroupToSubProcess(sgItem, sgId)` |
 * | 导入场景对话框 | `_importSceneToCanvas()` |
 * | 场景配置三按钮 → 定位属性 Tab | `_openSceneConfigTab(tabId)` |
 *
 * **前置条件**（由工作台页与 Shell 保证）：① DOM 锚点 id/class 与旧页一致
 *   （`rad-bpmview-leftTabs/-leftPanel/-elementsPane/-scenesPane/-treePane/-myflowsPane/-elements/-sceneGallery-<hostId>`）；
 *   ② `bv._hostId = 'wb'`；③ `bv._bpmCanvas / _propPanel / _processTree / _currentClassification` 已注入。
 *
 * ⚠ 本件只补**旧页 `_bindEvents()` 里"容器级"绑定的三件事**（旧实现绑在 `_getContainer()` 上，工作台无该容器）：
 *   ① TOOLBOX 元素的 `dragstart` 拖拽契约（`dataTransfer` 载荷 + 120×40 拖影）；
 *   ② 分组/区块标题点击折叠（`rad-bpmview-group-title` / `rad-bpmview-left-header` / `rad-bpmview-tree-cat-header`）；
 *   ③ 场景组 `dblclick` 转子流程、场景库头两按钮（`newSceneGroup`/`refreshScenes`）→ `_onToolbarAction`。
 */
(function (global) {
    'use strict';

    var HOST_ID = 'wb';

    function BpmLeftPanel() {
        this.bv = null;
        this.ctx = null;
        this._bound = false;
    }

    /** @param {{bpmView:object, notify:function}} ctx */
    BpmLeftPanel.prototype.mount = function (ctx) {
        this.ctx = ctx || {};
        this.bv = this.ctx.bpmView;
        if (!this.bv) return this;
        this.renderToolbox();
        this.renderSceneLibrary();
        this.bindEvents();
        return this;
    };

    /** TOOLBOX（元素库）—— 直接取 `BPMView._buildElementGroups()` 的 HTML */
    BpmLeftPanel.prototype.renderToolbox = function () {
        var bv = this.bv;
        if (!bv || typeof bv._buildElementGroups !== 'function') return;
        var host = document.getElementById('rad-bpmview-elements-' + HOST_ID);
        if (!host) return;
        host.innerHTML = bv._buildElementGroups();
    };

    /**
     * 场景库 —— 先本地出 HTML（缓存命中时立即有内容），再交给 `_loadScenarioGroups()`
     * 拉数据并**自渲染 + 自绑拖拽**（其内部会写 `rad-bpmview-sceneGallery-<hostId>`）。
     */
    BpmLeftPanel.prototype.renderSceneLibrary = function () {
        var bv = this.bv;
        if (!bv || typeof bv._buildSceneGalleryHtml !== 'function') return;
        var host = document.getElementById('rad-bpmview-sceneGallery-' + HOST_ID);
        if (host) {
            host.innerHTML = bv._buildSceneGalleryHtml();
            if (typeof bv._bindSceneLibraryDrag === 'function') bv._bindSceneLibraryDrag(host);
        }
        // 拉数据（内部 then 会重新渲染 + 重绑拖拽）；`_scenarioGroupsLoading` 已做并发保护
        if (typeof bv._loadScenarioGroups === 'function') bv._loadScenarioGroups();
    };

    /** 分类变更 → 元素库条件渲染（`allowSubprocess`/`allowCallActivity`）随画像刷新 */
    BpmLeftPanel.prototype.syncClassification = function (cls) {
        var bv = this.bv;
        if (!bv) return;
        bv._currentClassification = cls;
        this.renderToolbox();
    };

    /** 拖放落画布 —— 复用 `BPMView._ensureCanvasDropSupport`（内部含 `_dropSupportBound` 幂等守卫） */
    BpmLeftPanel.prototype.bindCanvasDrop = function (canvasWrap) {
        var bv = this.bv;
        if (!bv || !canvasWrap || typeof bv._ensureCanvasDropSupport !== 'function') return;
        bv._ensureCanvasDropSupport(canvasWrap);
    };

    BpmLeftPanel.prototype.bindEvents = function () {
        if (this._bound) return this;
        this._bound = true;
        var self = this;
        var bv = this.bv;

        // ① 左栏面板 Tab —— 复用 `BPMView._switchLeftTab`（含按 Tab 懒加载）
        var tabsEl = document.getElementById('rad-bpmview-leftTabs-' + HOST_ID);
        if (tabsEl) {
            tabsEl.addEventListener('click', function (e) {
                var tab = e.target.closest ? e.target.closest('.rad-bpmview-left-tab') : null;
                if (!tab) return;
                self.onSwitchTab(tab.getAttribute('data-tab'));
            });
        }

        // ② 拖拽契约（逐字对齐 `BPMView._bindEvents:1735-1768`：同一 `dataTransfer` 载荷 + 120×40 拖影）
        var leftPanel = document.getElementById('rad-bpmview-leftPanel-' + HOST_ID);
        if (leftPanel) {
            leftPanel.addEventListener('dragstart', function (e) {
                var item = e.target.closest ? e.target.closest('.rad-bpmview-el-item') : null;
                if (!item) return;
                var dragData = JSON.stringify({
                    activityType: item.getAttribute('data-activity-type'),
                    name: item.getAttribute('data-activity-name'),
                    activityCategory: item.getAttribute('data-activity-category'),
                    classification: item.getAttribute('data-classification') || '',
                    elementType: 'ACTIVITY',
                    activitysSetSceneGroupId: item.getAttribute('data-activitys-set-scene-group-id') || ''
                });
                e.dataTransfer.setData('application/json', dragData);
                e.dataTransfer.setData('text/plain', dragData);
                e.dataTransfer.effectAllowed = 'copy';
                var ghost = item.cloneNode(true);
                ghost.style.width = '120px';
                ghost.style.height = '40px';
                ghost.style.opacity = '0.8';
                ghost.style.position = 'absolute';
                ghost.style.top = '-1000px';
                ghost.style.left = '0';
                document.body.appendChild(ghost);
                try { e.dataTransfer.setDragImage(ghost, 60, 20); } catch (ex) { /* 浏览器不支持时忽略 */ }
                setTimeout(function () { if (ghost.parentNode) ghost.parentNode.removeChild(ghost); }, 100);
            });

            // ③ 折叠：分组标题 / 区块标题（逐字对齐 `BPMView._bindEvents:1788-1804` 的统一折叠逻辑）
            leftPanel.addEventListener('click', function (e) {
                var sectionHeader = e.target.closest ? e.target.closest('.rad-bpmview-tree-cat-header, .rad-bpmview-left-header') : null;
                if (sectionHeader) {
                    var next = sectionHeader.nextElementSibling;
                    if (next) next.classList.toggle('rad-bpmview-section-collapsed');
                    sectionHeader.classList.toggle('rad-bpmview-tree-cat-header-collapsed');
                    return;
                }
                var groupTitle = e.target.closest ? e.target.closest('.rad-bpmview-group-title') : null;
                if (groupTitle) {
                    var group = groupTitle.closest('.rad-bpmview-group');
                    if (group) group.classList.toggle('collapsed');
                }
            });

            // ④ 场景库头两按钮 + 场景组双击转子流程（逐字对齐 `_buildContent:177-178` / `_bindEvents:1770-1776`）
            leftPanel.addEventListener('click', function (e) {
                var btn = e.target.closest ? e.target.closest('[data-action]') : null;
                if (!btn) return;
                var action = btn.getAttribute('data-action');
                if (action === 'newSceneGroup' || action === 'refreshScenes') {
                    if (typeof bv._onToolbarAction === 'function') bv._onToolbarAction(action);
                }
            });
            /**
             * ★ M-9 修正（不照抄旧页死代码）：原判定只认 `.rad-bpmview-business-sg`，而渲染端
             *   `BPMView._buildSceneGroupElementHtml` **从不产出该 class**（只产出 `.rad-bpmview-el-scene-group`）
             *   ⇒ 场景组双击"转子流程"永久失效（文档 §3.4.7.10-D 已列为"死代码：class 无产出点"）。
             *   现按真实产出的类名判定，只读的系统场景组给出提示并跳过。
             */
            leftPanel.addEventListener('dblclick', function (e) {
                var sgItem = e.target.closest ? e.target.closest('.rad-bpmview-business-sg, .rad-bpmview-el-scene-group') : null;
                if (!sgItem) return;
                var sgId = sgItem.getAttribute('data-activitys-set-scene-group-id');
                if (!sgId || typeof bv._convertSceneGroupToSubProcess !== 'function') return;
                if (sgItem.getAttribute('data-readonly') === 'true') {
                    self.notify('系统场景组（只读），不可转换为子流程', 'warn');
                    return;
                }
                bv._convertSceneGroupToSubProcess(sgItem, sgId);
                /**
                 * ★ M-9：该链路是把转换结果**灌进当前画布 store**（不新开 Tab，见 `BPMView:1669-1723`），
                 * 因此页面态（顶栏 pid/名称/活动数）不会自动跟随 → 延时回一次宿主同步（不静默、不猜）。
                 */
                setTimeout(function () {
                    if (self.ctx && typeof self.ctx.syncPageState === 'function') self.ctx.syncPageState();
                }, 1500);
            });
        }
        return this;
    };

    /** 切面板（宿主可覆盖以插入页面级逻辑，如"我的流程"用 BPMProcessTree 渲染） */
    BpmLeftPanel.prototype.onSwitchTab = function (tabId) {
        if (this.ctx && typeof this.ctx.onSwitchTab === 'function') { this.ctx.onSwitchTab(tabId); return; }
        if (this.bv && typeof this.bv._switchLeftTab === 'function') this.bv._switchLeftTab(tabId);
    };

    /** 简易通知出口（未注入 notify 时回落 console，绝不静默） */
    BpmLeftPanel.prototype.notify = function (msg, level) {
        if (this.ctx && typeof this.ctx.notify === 'function') { this.ctx.notify(msg, level); return; }
        (level === 'error' ? console.error : console.log)('[BpmLeftPanel] ' + msg);
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.BpmLeftPanel = BpmLeftPanel;
})(window);
