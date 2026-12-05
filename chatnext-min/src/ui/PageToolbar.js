/**
 * chatnext/ui/PageToolbar.js —— 页面设计工作台主面板工具栏（★ P2，2026-09-17）
 *
 * 定位：与 `ui/BpmToolbar.js`（流程工作台）同构 —— 只做**全局/Tab 管理级**动作，
 *   不重复 Designer 自带的 `radToolbar`（`OODDesigner.js:528-561` 内的
 *   savePage / undoBtn / redoBtn / previewBtn / reloadBtn 已在 Tab 内可用）。
 *
 * 本件额外提供的两件事（Designer 自身没有）：
 *   ① **保存全部**（`OODDesigner.saveAll`，`:829-835`）
 *   ② **属性面板开关**（§3.3 选项 A：属性列常驻**可折叠**，切换 Designer
 *      `layoutBase` 的 `after` 项 —— `Designer.js:9607-9645` 中 `after` size=280）
 *
 * 复用的既有能力（只转发，不重写）：
 *   · 保存当前   `OODDesigner._manualSave`（`:841-866`）
 *   · 撤销/重做  `RAD.Designer.undo/redo`（`Designer.js:4915-5038`；OODDesigner `_radToolbar_onclick:1715-1721` 同款调用）
 *   · 预览/刷新  `OODDesigner._previewPage`（`:1730`）/ `reloadPage`（`:283`）
 */
(function (global) {
    'use strict';

    var TOOLBAR_HTML =
        '<div class="pw-toolbar">' +
            '<button class="pw-toolbar-btn" data-action="pageSave" title="保存当前页面 (Ctrl+S)"><i class="ri-save-line"></i></button>' +
            '<button class="pw-toolbar-btn" data-action="pageSaveAll" title="保存全部"><i class="ri-save-3-line"></i></button>' +
            '<span class="pw-toolbar-sep"></span>' +
            '<button class="pw-toolbar-btn" data-action="pageUndo" title="撤销 (Ctrl+Z)"><i class="ri-arrow-go-back-line"></i></button>' +
            '<button class="pw-toolbar-btn" data-action="pageRedo" title="重做 (Ctrl+Y)"><i class="ri-arrow-go-forward-line"></i></button>' +
            '<span class="pw-toolbar-sep"></span>' +
            '<button class="pw-toolbar-btn" data-action="pageReload" title="刷新页面"><i class="ri-refresh-line"></i></button>' +
            '<button class="pw-toolbar-btn" data-action="pagePreview" title="预览页面"><i class="ri-eye-line"></i></button>' +
            '<span class="pw-toolbar-sep"></span>' +
            '<button class="pw-toolbar-btn pw-toolbar-status" data-action="pageToggleProps" title="属性面板"><i class="ri-layout-right-line"></i></button>' +
            '<button class="pw-toolbar-btn pw-toolbar-status" data-action="pageToggleLeft" title="工具箱 / 工程列表"><i class="ri-layout-left-line"></i></button>' +
            '<span class="pw-toolbar-spacer"></span>' +
            '<span class="pw-toolbar-state" id="pw-tb-state"></span>' +
        '</div>';

    function PageToolbar() {
        this.root = null;
        this.handlers = null;
        this._propsOn = true;
    }

    /**
     * @param {HTMLElement} rootEl 工具栏宿主（Shell 的 `el.toolbar`）
     * @param {{onAction:function(string)}} handlers
     */
    PageToolbar.prototype.mount = function (rootEl, handlers) {
        if (!rootEl) return this;
        this.handlers = handlers || {};
        rootEl.innerHTML = TOOLBAR_HTML;
        this.root = rootEl;
        var self = this;
        rootEl.addEventListener('click', function (e) {
            var btn = (e.target && e.target.closest) ? e.target.closest('.pw-toolbar-btn') : null;
            if (!btn) return;
            var action = btn.getAttribute('data-action');
            if (action && typeof self.handlers.onAction === 'function') self.handlers.onAction(action);
        });
        return this;
    };

    /** 保存按钮脏态：`opacity` 1 / 0.5（逐字对齐 `BpmToolbar.setDirty`） */
    PageToolbar.prototype.setDirty = function (dirty) {
        if (!this.root) return this;
        var btn = this.root.querySelector('[data-action="pageSave"]');
        if (btn) btn.style.opacity = dirty ? '1' : '0.5';
        return this;
    };

    /** 属性面板开关态（on → 高亮） */
    PageToolbar.prototype.setPropsOn = function (on) {
        if (!this.root) return this;
        this._propsOn = !!on;
        var btn = this.root.querySelector('[data-action="pageToggleProps"]');
        if (btn) btn.classList.toggle('active', !!on);
        return this;
    };

    /** 左栏（工具箱 / 工程列表）开关态 */
    PageToolbar.prototype.setLeftOn = function (on) {
        if (!this.root) return this;
        var btn = this.root.querySelector('[data-action="pageToggleLeft"]');
        if (btn) btn.classList.toggle('active', !!on);
        return this;
    };

    /** 右侧状态文本（脏 / 组件数 / 选中） */
    PageToolbar.prototype.setState = function (text) {
        var el = this.root && this.root.querySelector('#pw-tb-state');
        if (el) el.textContent = text || '';
        return this;
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.PageToolbar = PageToolbar;
})(window);
