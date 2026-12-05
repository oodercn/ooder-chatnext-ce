/**
 * chatnext/ui/BpmToolbar.js — 工作台工具栏 + 场景按钮组 + 全局快捷键（★ M-4，2026-09-16）
 *
 * 定位：工作台（`layout:'workbench'`）里 **BPMView 的视图角色由页面承担**（M-1 决策：不迁 BPMView），
 *   但"工具栏 / 场景按钮组 / 全局快捷键 / 保存按钮脏态"这一族是**可独立验证的 UI**，单独成件；
 *   页面只做注入（与 `RAD.BPMProcessTree` 的 `setXxx` 注入同口径），不在页面里堆 DOM 字符串。
 *
 * 逐字对齐来源（`RAD/BPMView.js`）：
 *   · 工具栏 DOM         `_buildToolbarHtml:291-319`
 *   · 场景按钮组显隐/禁用 `_canvasEvents.onNodeSelect:444-478`、`onCanvasClick:482-488`
 *   · 全局快捷键 8 组     `_bindGlobalShortcuts:2728-2745`
 *   · 保存按钮脏态        `_updateDirtyState:2794-2800`
 *
 * ⚠ **数字复核修正**：设计文档 G1 记的"21 个按钮"实际为 **16 个按钮 + 6 条分隔 + 1 个场景按钮组容器**
 *   （按 `_buildToolbarHtml` 逐项点数），本件按源码实现，文档数字同批修正（见 §3.4.7.12）。
 *
 * 约束：`TOOLBAR_HTML` 内 class / title / data-action **不得改名**（CSS 取自 `RAD/css/BPMView.css`，
 *   `.rad-bpmview-toolbar*` 已在工作台页加载；`data-action` 是分发键）。
 */
(function (global) {
    'use strict';

    /** 场景按钮组隐藏类（与 BPMView.css 的 `.rad-bpmview-toolbar-scene-hidden` 对应） */
    var SCENE_HIDDEN = 'rad-bpmview-toolbar-scene-hidden';

    /** 场景按钮组三个按钮的启用态 title（逐字，`_canvasEvents.onNodeSelect:473-475`） */
    var SCENE_TITLES = {
        bpmSceneConfig: '场景配置',
        bpmSceneData: '场景数据',
        bpmSceneGroup: '场景组信息'
    };

    /**
     * 工具栏 DOM —— **逐字对齐 `BPMView._buildToolbarHtml`**
     * 分组：新建/打开/保存/导入场景 ‖ 撤销/重做 ‖ 放大/缩小/适应画布/按阶段重排坐标 ‖ 删除选中
     *       ‖ 右侧面板 ‖ SkillFlow 编排视图 ‖ 场景配置·场景数据·场景组信息（默认隐藏）
     */
    var TOOLBAR_HTML =
        '<div class="rad-bpmview-toolbar">' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmNew" title="新建流程"><i class="ri-add-line"></i></button>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmOpen" title="打开流程"><i class="ri-folder-open-line"></i></button>' +
            /* ★ 2026-11-05（D06 口径 B）：草稿箱入口 —— 草稿不进流程树/registry，只能从这里打开继续编辑 */
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmDrafts" title="草稿箱（最近保存的草稿）"><i class="ri-draft-line"></i></button>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmSave" title="保存"><i class="ri-save-line"></i></button>' +
            /* ★ P1-8(2026-11-02)：深链一键复制 —— 统一 processDefId/processInstId/artifactPath 三个规范参数 */
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmCopyLink" title="复制流程链接"><i class="ri-link"></i></button>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmImport" title="导入场景"><i class="ri-upload-2-line"></i></button>' +
            /* ★ R6（2026-11-26）：流程 JSON 文件导入 —— 替代 BPMN 网关图元补齐（对齐采购条款"支持流程文件导入"） */
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmImportJson" title="导入流程 JSON"><i class="ri-file-code-line"></i></button>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmExportJson" title="导出流程 JSON（含版本）"><i class="ri-file-download-line"></i></button>' +
            '<div class="rad-bpmview-toolbar-sep" data-group="edit-sep1"></div>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmUndo" title="撤销"><i class="ri-arrow-go-back-line"></i></button>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmRedo" title="重做"><i class="ri-arrow-go-forward-line"></i></button>' +
            '<div class="rad-bpmview-toolbar-sep" data-group="edit-sep2"></div>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmZoomIn" title="放大"><i class="ri-zoom-in-line"></i></button>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmZoomOut" title="缩小"><i class="ri-zoom-out-line"></i></button>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmZoomFit" title="适应画布"><i class="ri-fullscreen-line"></i></button>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmRelayoutPhase" title="按阶段重排坐标"><i class="ri-grid-line"></i></button>' +
            '<div class="rad-bpmview-toolbar-sep"></div>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmDelete" title="删除选中"><i class="ri-delete-bin-line"></i></button>' +
            '<div class="rad-bpmview-toolbar-sep"></div>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmTogglePanel" title="右侧面板"><i class="ri-layout-right-line"></i></button>' +
            '<div class="rad-bpmview-toolbar-sep"></div>' +
            '<button class="rad-bpmview-toolbar-btn" data-action="bpmOrchestrationView" title="SkillFlow 编排视图"><i class="ri-organization-chart"></i></button>' +
            /* ★ T2: 场景配置按钮组（选中 SUBPROCESS/AGENT_EVENT 时动态显示） */
            '<div class="rad-bpmview-toolbar-sep"></div>' +
            '<div class="rad-bpmview-toolbar-scene-group rad-bpmview-toolbar-scene-hidden" data-toolbar-group="scene">' +
                '<button class="rad-bpmview-toolbar-btn" data-action="bpmSceneConfig" title="场景配置"><i class="ri-layout-grid-line"></i></button>' +
                '<button class="rad-bpmview-toolbar-btn" data-action="bpmSceneData" title="场景数据"><i class="ri-database-2-line"></i></button>' +
                '<button class="rad-bpmview-toolbar-btn" data-action="bpmSceneGroup" title="场景组信息"><i class="ri-stack-line"></i></button>' +
            '</div>' +
        '</div>';

    function BpmToolbar() {
        this.root = null;
        this.handlers = null;
        this._shortcutBound = false;
    }

    /**
     * 建工具栏并绑定点击分发。
     * @param {HTMLElement} rootEl 工具栏宿主（Shell 的 `el.toolbar`）
     * @param {{onAction:function(string)}} handlers
     */
    BpmToolbar.prototype.mount = function (rootEl, handlers) {
        if (!rootEl) return this;
        this.handlers = handlers || {};
        rootEl.innerHTML = TOOLBAR_HTML;
        /**
         * ★ 2026-11-21（普通版 mode=lite）：复用同一工具栏，仅保留
         *   新建 / 打开 / 保存 / 适应画布 / 删除选中；其余高级入口隐藏（含分隔符与场景组）。
         */
        if (global.__BPM_LITE_MODE__) {
            ['bpmDrafts', 'bpmCopyLink', 'bpmImport', 'bpmImportJson', 'bpmExportJson', 'bpmUndo', 'bpmRedo',
             'bpmZoomIn', 'bpmZoomOut', 'bpmRelayoutPhase', 'bpmTogglePanel', 'bpmOrchestrationView']
                .forEach(function (action) {
                    var btn = rootEl.querySelector('[data-action="' + action + '"]');
                    if (!btn) return;
                    btn.style.display = 'none';
                    var next = btn.nextElementSibling;
                    if (next && next.classList && next.classList.contains('rad-bpmview-toolbar-sep')) {
                        next.style.display = 'none';
                    }
                });
            var scene = rootEl.querySelector('[data-toolbar-group="scene"]');
            if (scene) {
                scene.style.display = 'none';
                var prev = scene.previousElementSibling;
                if (prev && prev.classList && prev.classList.contains('rad-bpmview-toolbar-sep')) {
                    prev.style.display = 'none';
                }
            }
        }
        this.root = rootEl;
        var self = this;
        rootEl.addEventListener('click', function (e) {
            var btn = (e.target && e.target.closest) ? e.target.closest('.rad-bpmview-toolbar-btn') : null;
            if (!btn) return;
            if (btn.hasAttribute('disabled') || btn.classList.contains('disabled')) return;
            var action = btn.getAttribute('data-action');
            if (action && typeof self.handlers.onAction === 'function') self.handlers.onAction(action);
        });
        return this;
    };

    /** 保存按钮脏态：`opacity` 1 / 0.5（逐字对齐 `_updateDirtyState:2794-2800`） */
    BpmToolbar.prototype.setDirty = function (dirty) {
        if (!this.root) return this;
        var btn = this.root.querySelector('[data-action="bpmSave"]');
        if (btn) btn.style.opacity = dirty ? '1' : '0.5';
        return this;
    };

    /**
     * 场景按钮组可见性（逐字对齐 `onNodeSelect:444-478` / `onCanvasClick:482-488`）：
     * ① 仅 `SUBPROCESS` / `AGENT_EVENT` 显示（其余 `display:none` + 隐藏类）；
     * ② 场景相关但**无** `activitysSetSceneGroupId`/`sceneGroupId` → 三按钮 `disabled` 且 title 改 `仅场景子流程可用`；
     * ③ 恢复时 title 按 data-action 还原为 `场景配置`/`场景数据`/`场景组信息`。
     * @param {object|null} selAct 传 `null` 等价"画布空白单击" → 隐藏
     */
    BpmToolbar.prototype.setSceneGroup = function (selAct) {
        if (!this.root) return this;
        var group = this.root.querySelector('.rad-bpmview-toolbar-scene-group[data-toolbar-group="scene"]');
        if (!group) return this;
        var t = selAct ? String(selAct.activityType || selAct.type || '').toUpperCase() : '';
        var isSceneRelated = t === 'SUBPROCESS' || t === 'AGENT_EVENT';
        group.style.display = isSceneRelated ? 'flex' : 'none';
        group.classList.toggle(SCENE_HIDDEN, !isSceneRelated);

        var hasSceneGroupId = !!(selAct && (selAct.activitysSetSceneGroupId || selAct.sceneGroupId));
        var shouldDisable = isSceneRelated && !hasSceneGroupId;
        var btns = group.querySelectorAll('.rad-bpmview-toolbar-btn');
        for (var i = 0; i < btns.length; i++) {
            var b = btns[i];
            if (shouldDisable) {
                b.setAttribute('disabled', '');
                b.setAttribute('title', '仅场景子流程可用');
            } else {
                b.removeAttribute('disabled');
                b.setAttribute('title', SCENE_TITLES[b.getAttribute('data-action')] || '');
            }
        }
        return this;
    };

    /**
     * 全局快捷键（对齐 `_bindGlobalShortcuts:2728-2745` 的 8 组，按**执行方**拆开）：
     *
     * | 组 | 键 | 执行方 |
     * |---|---|---|
     * | 保存 | `Ctrl+S` | **本件**（引擎无此绑定） |
     * | 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Shift+Z`·`Ctrl+Y` | **本件**（引擎无此绑定） |
     * | 全选 | `Ctrl+A` | **本件**（引擎无此绑定） |
     * | 取消选择 | `Esc` | **本件**（引擎无此绑定） |
     * | 复制 / 粘贴 | `Ctrl+C` / `Ctrl+V` | **引擎 `BPMCanvas` 自己绑**（`:441-450`）—— 且更强：多选 + 内部路由重映射 |
     * | 删除 | `Delete`·`Backspace` | **引擎 `BPMCanvas` 自己绑**（`:420-439`）—— 且更强：整选中集删除 |
     *
     * ⚠ **为什么后三组本件不绑**：旧页 `BPMView._bindGlobalShortcuts` 与引擎**同时**绑了它们 ⇒
     *   `Ctrl+C` 既填引擎剪贴板又"立即生成副本"（`_copyActivity`）、`Delete` 先删整选集再删 `currentActivity`
     *   （**双重执行**）。工作台只保留引擎版（更强的一方），因此本件**不重复绑定**，避免同一按键跑两遍。
     *   节点右键的 `复制节点`（`_copyActivity` 语义）与空白右键的 `粘贴` 仍在菜单里，能力不减。
     *
     * 另：焦点在 `INPUT`/`TEXTAREA`/`SELECT` 内不接管；旧页 `if (!host._bpmCanvas) return;` 等价为 `ops.hasCanvas()`。
     * @param {{hasCanvas:function():boolean, save:function, undo:function, redo:function,
     *          selectAll:function, deselectAll:function}} ops
     */
    BpmToolbar.prototype.bindShortcuts = function (ops) {
        if (this._shortcutBound) return this;
        this._shortcutBound = true;
        var h = ops || this.handlers || {};
        var run = function (name, e) {
            e.preventDefault();
            if (typeof h[name] === 'function') h[name]();
        };
        document.addEventListener('keydown', function (e) {
            var tag = String((e.target && e.target.tagName) || '').toUpperCase();
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            if (typeof h.hasCanvas === 'function' && !h.hasCanvas()) return;
            if (e.ctrlKey && e.key === 's') run('save', e);
            else if (e.ctrlKey && e.key === 'z' && !e.shiftKey) run('undo', e);
            else if ((e.ctrlKey && e.shiftKey && e.key === 'Z') || (e.ctrlKey && e.key === 'y')) run('redo', e);
            else if (e.ctrlKey && e.key === 'a') run('selectAll', e);
            else if (e.key === 'Escape') { if (typeof h.deselectAll === 'function') h.deselectAll(); }
        });
        return this;
    };

    /** 供自检/验证：工具栏按钮清单（`data-action` 顺序与原页 DOM 顺序一致） */
    BpmToolbar.prototype.actions = function () {
        if (!this.root) return [];
        return Array.prototype.map.call(this.root.querySelectorAll('.rad-bpmview-toolbar-btn'), function (b) {
            return b.getAttribute('data-action');
        });
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.BpmToolbar = BpmToolbar;
})(window);
