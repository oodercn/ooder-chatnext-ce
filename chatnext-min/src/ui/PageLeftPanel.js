/**
 * chatnext/ui/PageLeftPanel.js —— 页面工作台左栏装配器（★ P1，2026-09-17）
 *
 * 定位：与 `ui/BpmLeftPanel.js`（流程工作台左栏）对等，但**更少**——
 *   流程工作台必须手写左栏 HTML 与拖拽契约，因为它复用的是"方法提供者"；
 *   而本页左栏是**服务端注解模块 `RAD.ToolBox`**（自带 6 个 Tab 与拖拽载荷），
 *   拖拽契约由 ToolBox → Designer 画布自带（`Designer.js:241` 画布 `dropKeys('___iDesign2')`，
 *   落点判定见 `Designer.js:3231-3245`），**不需要桥接**。
 *
 * 因此本件只做三件"容器级"的事（否则会与 ToolBox 自身逻辑重复触发）：
 *   ① **宽度可调**：右边缘拖拽手柄（240~560px），宽度持久化到 localStorage
 *   ② **折叠/展开**：一键收起左栏，给画板腾宽度（配合工具栏的属性面板开关）
 *   ③ **装载守卫**：ToolBox 挂载失败时不静默 —— 左栏内显式错误条 + 重试入口
 */
(function (global) {
    'use strict';

    var LS_KEY = 'ooder.pageWorkbench.leftWidth';
    var MIN = 240, MAX = 560, DEFAULT = 300;

    function PageLeftPanel() {
        this.left = null;
        this.host = null;
        this.handle = null;
        this.collapsed = false;
        this._lastWidth = DEFAULT;
    }

    /**
     * @param {{leftEl:HTMLElement, hostEl:HTMLElement, onRetry:function}} ctx
     */
    PageLeftPanel.prototype.mount = function (ctx) {
        var self = this;
        this.left = ctx && ctx.leftEl;
        this.host = ctx && ctx.hostEl;
        this.retry = ctx && ctx.onRetry;
        if (!this.left) return this;

        var w = parseInt(this._read(LS_KEY), 10);
        if (!isNaN(w) && w >= MIN && w <= MAX) this._lastWidth = w;
        this.left.style.width = this._lastWidth + 'px';

        // 拖拽手柄（插在左栏右边缘）
        var handle = document.createElement('div');
        handle.className = 'pw-left-resizer';
        handle.title = '拖拽调整宽度（双击复位）';
        this.left.appendChild(handle);
        this.handle = handle;

        /* ★ 2026-11-03（P2）：切换工具箱页签时左栏会空白 5–8s。这里在"内容确实为空"时
           显示一个骨架提示，内容一出现立即隐藏；只做视觉占位，pointer-events:none 不影响操作。 */
        this._installEmptySkeleton();

        handle.addEventListener('mousedown', function (e) {
            e.preventDefault();
            var startX = e.clientX, startW = self.left.clientWidth, moved = false;
            var onMove = function (ev) {
                var nw = Math.min(MAX, Math.max(MIN, startW + (ev.clientX - startX)));
                self.left.style.width = nw + 'px';
                self._lastWidth = nw;
                moved = true;
            };
            var onUp = function () {
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
                document.body.classList.remove('pw-resizing');
                if (moved) self._save(LS_KEY, self._lastWidth);
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
            document.body.classList.add('pw-resizing');
        });
        handle.addEventListener('dblclick', function () {
            self._lastWidth = DEFAULT;
            self.left.style.width = DEFAULT + 'px';
            self._save(LS_KEY, DEFAULT);
        });
        return this;
    };

    /** 折叠 / 展开（返回当前是否折叠） */
    PageLeftPanel.prototype.toggle = function () {
        if (!this.left) return this.collapsed;
        this.collapsed = !this.collapsed;
        if (this.collapsed) {
            this.left.dataset.pwWidth = this.left.style.width;
            /* ★ 2026-11-30：样式表里的 min-width:240px 会阻止折叠到 0 —— 折叠期间显式放开 */
            this.left.style.minWidth = '0';
            this.left.style.width = '0px';
            this.left.style.overflow = 'hidden';
        } else {
            this.left.style.minWidth = '';
            this.left.style.width = this.left.dataset.pwWidth || (this._lastWidth + 'px');
            this.left.style.overflow = '';
        }
        if (this.handle) this.handle.style.display = this.collapsed ? 'none' : '';
        return this.collapsed;
    };

    /** ★ 装载守卫：ToolBox 挂载失败时显式错误条 + 重试（绝不静默） */
    PageLeftPanel.prototype.showLoadError = function (msg, retryLabel) {
        if (!this.host) return;
        var box = document.getElementById('pw-left-error');
        if (!box) {
            box = document.createElement('div');
            box.id = 'pw-left-error';
            box.className = 'pw-left-error';
            this.host.parentNode.insertBefore(box, this.host.nextSibling);
        }
        box.innerHTML = '';
        var txt = document.createElement('div');
        txt.textContent = '工具箱加载失败：' + msg;
        box.appendChild(txt);
        if (typeof this.retry === 'function') {
            var btn = document.createElement('button');
            btn.className = 'pw-left-retry';
            btn.textContent = retryLabel || '重试';
            var self = this;
            btn.addEventListener('click', function () {
                box.style.display = 'none';
                self.retry();
            });
            box.appendChild(btn);
        }
        box.style.display = '';
    };

    /** ★ 2026-11-03（FD-02）：装载成功后清除错误条，避免"已恢复但仍显示失败" */
    PageLeftPanel.prototype.clearLoadError = function () {
        var box = document.getElementById('pw-left-error');
        if (box) {
            box.style.display = 'none';
            box.innerHTML = '';
        }
        return this;
    };

    /** ★ 2026-11-03（P2）：左栏空窗骨架（切页签/模块重渲染时的 5–8s 空白） */
    PageLeftPanel.prototype._installEmptySkeleton = function () {
        var self = this, host = this.host || this.left;
        if (!host || !host.appendChild) return;

        if (!document.getElementById('pw-left-skeleton-css')) {
            var st = document.createElement('style');
            st.id = 'pw-left-skeleton-css';
            st.textContent = '@keyframes pw-left-spin{to{transform:rotate(360deg)}}' +
                '.pw-left-skeleton{position:absolute;left:0;top:0;right:0;bottom:0;display:none;' +
                'flex-direction:column;align-items:center;justify-content:center;gap:8px;z-index:6;' +
                'pointer-events:none;color:#9ca3af;font-size:12px;background:rgba(15,17,21,.25)}' +
                '.pw-left-skeleton i{width:18px;height:18px;border-radius:50%;border:2px solid rgba(148,163,184,.35);' +
                'border-top-color:#60a5fa;animation:pw-left-spin .8s linear infinite}';
            document.head.appendChild(st);
        }
        try {
            if (getComputedStyle(this.left).position === 'static') this.left.style.position = 'relative';
        } catch (e) { }

        var box = document.createElement('div');
        box.className = 'pw-left-skeleton';
        box.innerHTML = '<i></i><span>组件库加载中…</span>';
        this.left.appendChild(box);
        this._skeleton = box;

        var timer = null;
        var check = function () {
            if (!self._skeleton) return;
            var hasContent = !!(host.innerText || '').trim();
            if (hasContent) {
                box.style.display = 'none';
                if (timer) { clearTimeout(timer); timer = null; }
                /* ★ 2026-12-02（用户标注：页面内 gallery 数据偶尔会出现加载显示）：
                   图库 setItems / 高度重排的瞬间 innerText 会短暂为空，原实现 500ms 后
                   又把「组件库加载中…」盖回去，造成偶发的加载态闪烁。
                   首次出现内容后即永久摘除骨架（并释放 observer/轮询），不再回弹。 */
                try { if (self._skeletonObserver) self._skeletonObserver.disconnect(); } catch (e1) { }
                if (self._skeletonTimer) { clearInterval(self._skeletonTimer); self._skeletonTimer = null; }
                try { if (box.parentNode) box.parentNode.removeChild(box); } catch (e2) { }
                self._skeleton = null;
                self._skeletonObserver = null;
                return;
            }
            if (!timer) {
                timer = setTimeout(function () {
                    timer = null;
                    if (!(host.innerText || '').trim()) box.style.display = 'flex';
                }, 500);
            }
        };

        try {
            var mo = new MutationObserver(function () { check(); });
            mo.observe(host, { childList: true, subtree: true, characterData: true });
            this._skeletonObserver = mo;
        } catch (e) { }
        this._skeletonTimer = setInterval(check, 1200);   // 兜底：模块重渲染不一定触发 innerText 变化
        check();
    };

    PageLeftPanel.prototype._read = function (k) {
        try { return global.localStorage.getItem(k); } catch (e) { return null; }
    };
    PageLeftPanel.prototype._save = function (k, v) {
        try { global.localStorage.setItem(k, String(v)); } catch (e) { /* 隐私模式 */ }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.PageLeftPanel = PageLeftPanel;
})(window);
