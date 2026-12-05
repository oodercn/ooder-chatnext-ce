/**
 * chatnext/ui/WorkspacePanel.js — 右侧「按需内容抽屉」
 *
 * ★ 2026-11-08（右侧内容区改造）：**取消页面自带的常驻页签与折叠导轨**，改为单一按需抽屉。
 *   · 默认闭合；不读 `cn-ws-open`，不由 profile / SSE / 会话切换驱动展开；
 *   · 页签只在用户显式动作（点对话内链接、点入口）后生成，`tabs=[]` 时页签条整条不存在；
 *   · 每个页签可关闭；关闭最后一个 → 回到折叠态、焦点回顶栏开关（§9.11）；
 *   · 上限 6 个是「防误开的保护」，不是淘汰策略：第 7 个被拒绝并提示，**绝不自动关闭任何已开内容**。
 *
 * 视图：doc / artifacts / config / runtime（监控+数据合并）/ apps / console。
 * 数据面（保持原有接口与口径，未改后端）：
 *   · 身份：GET /api/v1/auth/session
 *   · 应用：GET /api/sc/install?tenant= 与 GET /api/sc/menus?tenant=&subject=
 *   · 产出物：GET /api/studio/chat/artifacts?conversationId=
 *   · 运行数据：App.state / 连接统计（前端内存，刷新清零）
 *
 * 设计约束：
 *   · 纯 DOM、不引框架、颜色走 CSS 变量；
 *   · 只读接口失败显示可读空态，不白屏；
 *   · 用户/技能字段一律 textContent，避免 XSS。
 */
(function (global) {
    'use strict';

    var CN = global.ChatNext = global.ChatNext || {};
    var WIDTH_KEY = 'cn-ws-width';
    var VIEW_KEY = 'cn-ws-view';
    var LEGACY_OPEN_KEY = 'cn-ws-open';
    var MAX_TABS = 6;
    var FIXED_SELECTORS = ['.cn-theme-trigger', '.cn-wb-trigger', '.cn-settings-trigger',
        '.cn-notify-trigger', '.cn-user-trigger'];
    var VIEW_LABEL = {
        doc: '文档', artifacts: '产出物', config: '配置',
        runtime: '运行数据', apps: '应用', console: '控制台'
    };
    var VIEW_ALIAS = {
        docview: 'doc', doc: 'doc',
        artifacts: 'artifacts',
        config: 'config',
        monitor: 'runtime', data: 'runtime', runtime: 'runtime',
        appCenter: 'apps', apps: 'apps',
        console: 'console', tools: 'tools'
    };

    function WorkspacePanel(options) {
        this.o = options || {};
        this.el = this.o.el || null;
        this.open = false;
        this.tabs = [];             // 用户显式打开后才产生的页签
        this.activeId = '';
        this.closedKeys = [];       // 本次会话已关闭的 key（拦截非用户动作重建）
        this._tabSeq = 0;
        this._view = 'artifacts';   // 最近视图（仅作顶栏入口落点）
        this.identity = null;
        this._identityAt = 0;
        this._appsLoaded = false;
        this._artifactsLoaded = false;
        this._artifacts = [];
        this._liveTimer = null;
        this._console = null;
        this._doc = null;
        this.htmlTimer = null;
        this._alertActions = null;
        this._ro = null;
    }

    /* ==================== 挂载 ==================== */

    WorkspacePanel.prototype.mount = function () {
        var self = this;
        var o = this.o;
        if (!this.el) {
            console.warn('[CN.Workspace] 缺少挂载点 #cn-ws');
            return this;
        }
        this.trigger = o.trigger || document.getElementById('cn-ws-trigger');
        this.resizer = o.resizer || document.getElementById('cn-ws-resizer');
        this.tabstrip = this.el.querySelector('#cn-ws-tabstrip');
        this.closeBtn = o.closeBtn || this.el.querySelector('#cn-ws-close');
        this.recentBtn = this.el.querySelector('#cn-ws-recent');
        this.consoleBtn = this.el.querySelector('#cn-ws-console-btn');
        this.alertEl = this.el.querySelector('#cn-ws-alert');
        this.alertText = this.el.querySelector('#cn-ws-alert-text');
        this.alertOpenBtn = this.el.querySelector('#cn-ws-alert-open');
        this.alertDlBtn = this.el.querySelector('#cn-ws-alert-dl');
        this.docEl = this.el.querySelector('#cn-ws-doc');
        this.docFrame = this.el.querySelector('#cn-ws-doc-frame');
        this.docImg = this.el.querySelector('#cn-ws-doc-img');
        this.docPdf = this.el.querySelector('#cn-ws-doc-pdf');
        this.docFallback = this.el.querySelector('#cn-ws-doc-fallback');
        this.artifactsEl = this.el.querySelector('#cn-ws-artifacts');
        this.runtimeEl = this.el.querySelector('#cn-ws-runtime') || this.el.querySelector('#cn-ws-monitor');
        this.detailEl = this.el.querySelector('#cn-ws-runtime') || this.el.querySelector('#cn-ws-detail');
        this.appList = this.el.querySelector('#cn-ws-app-list') || this.el.querySelector('#cn-ws-apps');
        this.appFrame = this.el.querySelector('#cn-ws-app-frame') || this.el.querySelector('#cn-ws-app');
        this.consoleEl = this.el.querySelector('#cn-ws-console');

        if (this.trigger) this.trigger.addEventListener('click', function () { self.toggle(); });
        if (this.closeBtn) this.closeBtn.addEventListener('click', function () { self.close(true); });
        if (this.recentBtn) this.recentBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            self._toggleRecent();
        });
        if (this.consoleBtn) this.consoleBtn.addEventListener('click', function () { self.openConsole(); });
        if (this.alertOpenBtn) this.alertOpenBtn.addEventListener('click', function () {
            var a = self._alertActions || {};
            if (typeof a.retry === 'function') { a.retry(); return; }
            if (a.open) self.openExternal(a.open);
        });
        if (this.alertDlBtn) this.alertDlBtn.addEventListener('click', function () {
            var a = self._alertActions || {};
            if (a.download) self.openExternal(a.download);
        });
        this._bindTabs();
        this._bindResizer();
        this._bindEsc();

        var saved = parseInt(localStorage.getItem(WIDTH_KEY) || '', 10);
        if (saved >= 320 && saved <= 760) this.el.style.width = saved + 'px';
        var lastView = '';
        try { lastView = localStorage.getItem(VIEW_KEY) || ''; } catch (e) { lastView = ''; }
        this._view = VIEW_ALIAS[lastView] || 'artifacts';
        // ★ 旧版本残留：启动时忽略并清理一次，避免「上次打开→本次自动打开」
        try { localStorage.removeItem(LEGACY_OPEN_KEY); } catch (e) { /* 忽略 */ }

        global.addEventListener('cn:doc_open', function (e) {
            var d = e.detail || {};
            self.openDoc(d, d.title, { explicit: d.source !== 'sse' });
        });
        global.addEventListener('cn:app_launch', function (e) {
            var d = e.detail || {};
            self.openApps(d.route || d.skillId, d.title || d.skillId);
        });
        global.addEventListener('cn:browser_open', function (e) {
            var d = e.detail || {};
            var u = String(d.url || '');
            if (!u) return;
            // ★ 2026-11-08：同源页面优先在抽屉内以 html 视图打开（保留「在右侧打开完整界面」的语义），
            //   跨域才退化为新窗口 —— 外站多带 X-Frame-Options，内嵌必然白屏。
            if (sameOrigin(u)) {
                self.openDoc({ url: u, title: d.title || '页面预览', kind: 'html', source: 'chat' },
                    null, { explicit: true });
            } else {
                self.openExternal(u);
            }
        });
        global.addEventListener('cn:skill_install', function () { self.loadApps(true); });

        this._setOpen(false);
        this._watchGeometry();
        this._debugOpen();
        CN.workspace = this;
        return this;
    };

    /** `?ws=<view>` 调试入口：直接打开对应视图，不写任何存储 */
    WorkspacePanel.prototype._debugOpen = function () {
        var m = /[?&]ws=([^&#]*)/.exec(global.location.search);
        if (!m) return;
        var v = decodeURIComponent(m[1] || '');
        var view = VIEW_ALIAS[v] || (v ? null : 'artifacts');
        if (!view || view === 'tools') return;
        this.showView(view, { title: VIEW_LABEL[view] }, { noSave: true });
    };

    /* ==================== 开合 ==================== */

    WorkspacePanel.prototype.isOpen = function () {
        return this.open;
    };

    WorkspacePanel.prototype._setOpen = function (on) {
        this.open = !!on;
        if (this.el) {
            if (on) {
                this.el.hidden = false;
                this.el.style.display = 'flex';
                this.el.setAttribute('aria-hidden', 'false');
            } else {
                this.el.hidden = true;
                this.el.style.display = 'none';
                this.el.setAttribute('aria-hidden', 'true');
                this._stopLive();
                if (this.htmlTimer) { clearTimeout(this.htmlTimer); this.htmlTimer = null; }
            }
            this.el.setAttribute('aria-expanded', on ? 'true' : 'false');
        }
        if (this.resizer) {
            this.resizer.hidden = !on;
            this.resizer.style.display = on ? '' : 'none';
        }
        if (this.trigger) {
            this.trigger.classList.toggle('active', this.open);
            this.trigger.setAttribute('aria-expanded', this.open ? 'true' : 'false');
            this.trigger.setAttribute('aria-label', this.open ? '收起内容区' : '展开内容区');
            this.trigger.title = this.open ? '收起内容区' : '展开内容区';
        }
        this._emit(this.open ? 'cn:ws_open' : 'cn:ws_close', { view: this.getView() });
        this._emit('cn:ws_state', { open: this.open, view: this.getView() });
        if (on) this._measure();
        return this;
    };

    /** 整体闭合（入口 2 / Esc）：保留内存页签，不清 tabs */
    WorkspacePanel.prototype.close = function (focusTrigger) {
        if (!this.open) return this;
        this._setOpen(false);
        if (focusTrigger) this._focusTrigger();
        return this;
    };

    WorkspacePanel.prototype.hide = function () {
        return this.close(true);
    };

    WorkspacePanel.prototype.toggle = function () {
        if (this.open) this.close(true);
        else this.openLast();
        return this;
    };

    WorkspacePanel.prototype._focusTrigger = function () {
        if (this.trigger && typeof this.trigger.focus === 'function') this.trigger.focus();
    };

    WorkspacePanel.prototype.getView = function () {
        var t = this._activeTab();
        return t ? t.view : this._view;
    };

    WorkspacePanel.prototype.openLast = function () {
        var v = this._view || 'artifacts';
        if (v === 'doc' && !this._lastDocPayload) v = 'artifacts';
        if (v === 'console' || v === 'runtime') v = 'artifacts';
        return this.showView(v, null, { focusTab: true });
    };

    WorkspacePanel.prototype._emit = function (name, detail) {
        try { global.dispatchEvent(new global.CustomEvent(name, { detail: detail || {} })); }
        catch (e) { /* 忽略 */ }
    };

    /* ==================== 页签 ==================== */

    WorkspacePanel.prototype.show = function (view, payload) {
        return this.showView(view, payload);
    };

    WorkspacePanel.prototype.setTab = function (view) {
        return this.showView(view, null);
    };

    /**
     * 统一入口：生成或激活一个页签。
     * @param {string} view  doc|artifacts|config|runtime|apps|console
     * @param {Object} payload `{path,url,title,kind,source,route,appId,pane}`
     * @param {Object} opts  `{explicit,auto,focusTab,noSave}`
     */
    WorkspacePanel.prototype.showView = function (view, payload, opts) {
        var o = opts || {};
        var v = VIEW_ALIAS[view] || view;
        if (!v || !VIEW_LABEL[v]) return null;
        if (v === 'tools') { this.openExternal(payload && payload.url); return null; }
        if (v === 'config' && !this.el.querySelector('#cn-ws-config')) {
            // 配置面板尚未装配：明确提示，不显示空白页
            this._limitAlert('配置面板未装配（profile.configPanel 未开启或脚本未加载）');
            return null;
        }

        var tab = this._tabFor(v, payload);
        if (tab) { this.activateTab(tab.id, o.focusTab); return tab; }

        var key = this._keyOf(v, payload);
        if (o.auto && this.closedKeys.indexOf(key) !== -1) return null;
        if (this.tabs.length >= MAX_TABS) {
            this._limitAlert('最多同时打开 ' + MAX_TABS + ' 个，请先关闭一个');
            return null;
        }

        tab = {
            id: 'tab-' + (++this._tabSeq),
            view: v,
            key: key,
            title: this._titleOf(v, payload),
            kind: (payload && payload.kind) || '',
            source: (payload && payload.source) || '',
            payload: payload || {}
        };
        this.tabs.push(tab);
        this._renderTabs();
        this.activateTab(tab.id, o.focusTab);
        this._view = v;
        if (v === 'doc') this._lastDocPayload = payload || {};
        if (!o.noSave) {
            try { localStorage.setItem(VIEW_KEY, v); } catch (e) { /* 忽略 */ }
        }
        return tab;
    };

    WorkspacePanel.prototype._activeTab = function () {
        for (var i = 0; i < this.tabs.length; i++) {
            if (this.tabs[i].id === this.activeId) return this.tabs[i];
        }
        return null;
    };

    WorkspacePanel.prototype._tabFor = function (view, payload) {
        var key = this._keyOf(view, payload);
        for (var i = 0; i < this.tabs.length; i++) {
            if (this.tabs[i].key === key) return this.tabs[i];
        }
        return null;
    };

    /** 同一内容重复打开 → 激活已有页签，不新建 */
    WorkspacePanel.prototype._keyOf = function (view, payload) {
        if (view !== 'doc' && view !== 'apps') return view;
        var p = payload || {};
        return view + '|' + (p.path || p.url || p.route || p.appId || p.id || '');
    };

    WorkspacePanel.prototype._titleOf = function (view, payload) {
        var p = payload || {};
        if (p.title) return String(p.title);
        var base = p.path || p.url || '';
        base = String(base).split(/[?#]/)[0].split('/').pop();
        return base || VIEW_LABEL[view] || '内容';
    };

    WorkspacePanel.prototype.activateTab = function (id, focusTab) {
        var tab = null;
        for (var i = 0; i < this.tabs.length; i++) {
            if (this.tabs[i].id === id) { tab = this.tabs[i]; break; }
        }
        if (!tab) return this;
        this.activeId = tab.id;
        this._view = tab.view;
        this._clearAlert();
        this._renderTabs();
        this._showViewSection(tab.view);
        this._setOpen(true);
        this._renderTab(tab);
        if (focusTab) this._focusTab(tab.id);
        return this;
    };

    WorkspacePanel.prototype.closeTab = function (id) {
        var idx = -1;
        for (var i = 0; i < this.tabs.length; i++) {
            if (this.tabs[i].id === id) { idx = i; break; }
        }
        if (idx < 0) return this;
        var closed = this.tabs[idx];
        if (this.closedKeys.indexOf(closed.key) === -1) this.closedKeys.push(closed.key);
        this.tabs.splice(idx, 1);
        this._clearAlert();
        if (!this.tabs.length) {
            this.activeId = '';
            this._renderTabs();
            this._showViewSection('');
            this._setOpen(false);
            this._focusTrigger();
            return this;
        }
        if (this.activeId === id) {
            var next = this.tabs[Math.min(idx, this.tabs.length - 1)];
            this.activateTab(next.id, true);
        } else {
            this._renderTabs();
        }
        return this;
    };

    WorkspacePanel.prototype._bindTabs = function () {
        var self = this;
        if (!this.el) return;
        this.el.addEventListener('click', function (e) {
            var closeEl = e.target.closest ? e.target.closest('[data-tab-close]') : null;
            if (closeEl) {
                e.preventDefault();
                self.closeTab(closeEl.getAttribute('data-tab-close'));
                return;
            }
            var tabEl = e.target.closest ? e.target.closest('.cn-ws-tab') : null;
            if (tabEl) self.activateTab(tabEl.getAttribute('data-tab-id'));
        });
        this.el.addEventListener('keydown', function (e) {
            var tabEl = e.target.closest ? e.target.closest('.cn-ws-tab') : null;
            if (!tabEl) return;
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                self.activateTab(tabEl.getAttribute('data-tab-id'), true);
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                self._moveTab(tabEl.getAttribute('data-tab-id'), e.key === 'ArrowLeft' ? -1 : 1);
            }
        });
    };

    WorkspacePanel.prototype._moveTab = function (id, dir) {
        var idx = -1;
        for (var i = 0; i < this.tabs.length; i++) {
            if (this.tabs[i].id === id) { idx = i; break; }
        }
        if (idx < 0) return this;
        var next = this.tabs[(idx + dir + this.tabs.length) % this.tabs.length];
        if (next) this.activateTab(next.id, true);
        return this;
    };

    WorkspacePanel.prototype._ensureTabstrip = function () {
        if (this.tabstrip && this.tabstrip.isConnected) return this.tabstrip;
        var head = this.el && this.el.querySelector('.cn-ws-head');
        if (!head) return null;
        var el = document.createElement('div');
        el.className = 'cn-ws-tabstrip';
        el.id = 'cn-ws-tabstrip';
        el.setAttribute('role', 'tablist');
        el.setAttribute('aria-label', '已打开的内容');
        if (!el._cnWheelBound) {
            el._cnWheelBound = true;
            // 页签条隐藏了横向滚动条：把竖向滚轮转成横向滚动，避免"看不见也滚不动"
            el.addEventListener('wheel', function (ev) {
                if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
                ev.preventDefault();
                el.scrollLeft += ev.deltaY;
            }, { passive: false });
        }
        head.insertBefore(el, head.firstChild);
        this.tabstrip = el;
        return el;
    };

    WorkspacePanel.prototype._renderTabs = function () {
        if (!this.tabs.length) {
            if (this.tabstrip && this.tabstrip.parentNode) this.tabstrip.parentNode.removeChild(this.tabstrip);
            this.tabstrip = null;
            return this;
        }
        var host = this._ensureTabstrip();
        if (!host) return this;
        host.innerHTML = '';
        host.hidden = false;
        var self = this;
        this.tabs.forEach(function (t) {
            var el = document.createElement('div');
            el.className = 'cn-ws-tab' + (t.id === self.activeId ? ' active' : '');
            el.id = 'cn-ws-' + t.id;
            el.setAttribute('role', 'tab');
            el.setAttribute('data-tab-id', t.id);
            el.setAttribute('aria-selected', t.id === self.activeId ? 'true' : 'false');
            el.setAttribute('aria-controls', 'cn-ws-body');
            el.setAttribute('tabindex', t.id === self.activeId ? '0' : '-1');
            el.title = t.source ? ('来源：' + sourceLabel(t.source)) : VIEW_LABEL[t.view];

            var title = document.createElement('span');
            title.className = 'cn-ws-tab-title';
            title.textContent = t.title || VIEW_LABEL[t.view];
            el.appendChild(title);

            var close = document.createElement('button');
            close.type = 'button';
            close.className = 'cn-ws-tab-close';
            close.setAttribute('data-tab-close', t.id);
            close.setAttribute('aria-label', '关闭 ' + (t.title || VIEW_LABEL[t.view]));
            close.innerHTML = '<i class="ri-close-line"></i>';
            el.appendChild(close);
            host.appendChild(el);
        });
        // 新增/切换页签后保证 active 可见（页签条无滚动条，靠这里自动跟随）
        var activeEl = host.querySelector('.cn-ws-tab.active');
        if (activeEl) {
            var left = activeEl.offsetLeft;
            var right = left + activeEl.offsetWidth;
            if (left < host.scrollLeft) host.scrollLeft = Math.max(0, left - 4);
            else if (right > host.scrollLeft + host.clientWidth) host.scrollLeft = right - host.clientWidth + 4;
        }
        return this;
    };

    WorkspacePanel.prototype._focusTab = function (id) {
        var el = this.el && this.el.querySelector('#cn-ws-' + id);
        if (el && typeof el.focus === 'function') el.focus();
    };

    /** 上限提示：拒绝新开，绝不淘汰（§9.11-5） */
    WorkspacePanel.prototype._limitAlert = function (msg) {
        if (this.tabstrip) this.tabstrip.classList.add('is-limit');
        this._showAlert(msg, { role: 'status' });
        return this;
    };

    WorkspacePanel.prototype._showAlert = function (msg, opts) {
        var o = opts || {};
        if (!this.alertEl) return this;
        if (this.alertText) this.alertText.textContent = msg || '';
        this.alertEl.setAttribute('role', o.role || 'alert');
        this.alertEl.hidden = false;
        this.alertEl.style.display = '';
        this._alertActions = o;
        var a = this._alertActions || {};
        if (this.alertOpenBtn) {
            var main = typeof a.retry === 'function' ? '重试' : (a.open ? '新窗口打开' : '');
            this.alertOpenBtn.textContent = main;
            this.alertOpenBtn.hidden = !main;
            this.alertOpenBtn.style.display = main ? '' : 'none';
        }
        if (this.alertDlBtn) {
            var dl = !!a.download;
            this.alertDlBtn.hidden = !dl;
            this.alertDlBtn.style.display = dl ? '' : 'none';
        }
        return this;
    };

    WorkspacePanel.prototype._clearAlert = function () {
        if (this.tabstrip) this.tabstrip.classList.remove('is-limit');
        if (!this.alertEl) return this;
        this.alertEl.hidden = true;
        this.alertEl.style.display = 'none';
        if (this.alertText) this.alertText.textContent = '';
        this._alertActions = null;
        return this;
    };

    WorkspacePanel.prototype._showViewSection = function (view) {
        if (!this.el) return;
        Array.prototype.forEach.call(this.el.querySelectorAll('.cn-ws-view'), function (sec) {
            if (sec.getAttribute('data-view') === view) sec.removeAttribute('hidden');
            else sec.setAttribute('hidden', '');
        });
    };

    WorkspacePanel.prototype._renderTab = function (tab) {
        if (tab.view === 'doc') this._renderDoc(tab);
        else if (tab.view === 'artifacts') this.loadArtifacts();
        else if (tab.view === 'runtime') { this.refreshLive(); this._startLiveTimer(); }
        else if (tab.view === 'apps') {
            if (tab.payload && tab.payload.route) this._showAppFrame(tab.payload.route);
            else this.loadApps(false);
        } else if (tab.view === 'console') {
            this._mountConsole(tab.payload && tab.payload.pane);
        }
        return this;
    };

    /* ==================== 文档视图 ==================== */

    WorkspacePanel.prototype.openDoc = function (payloadOrUrl, title, opts) {
        var d = (payloadOrUrl && typeof payloadOrUrl === 'object')
            ? shallow(payloadOrUrl) : { url: payloadOrUrl };
        if (title && !d.title) d.title = title;

        var u = String(d.url || '');
        if (/^doc:/i.test(u)) {
            // `doc:` 协议：后面是文档标识/路径，不是可访问 URL
            d.path = u.replace(/^doc:/i, '');
            d.url = '';
        } else {
            var mf = /[?&]file=([^&#]+)/.exec(u);
            if (mf && !d.path) d.path = safeDecode(mf[1]);
            var mu = /[?&]url=([^&#]+)/.exec(u);
            if (mu) { d.url = safeDecode(mu[1]); }
        }

        if (!d.path && !d.url && d.downloadUrl) d.path = vfsPathOf(d.downloadUrl);
        if (!d.path && !d.url) return null;
        if (!d.kind) d.kind = inferKind(d.path || d.url);
        if (!d.source) d.source = 'chat';
        return this.showView('doc', d, opts || { explicit: true });
    };

    WorkspacePanel.prototype._renderDoc = function (tab) {
        var self = this;
        var p = tab.payload || {};
        var kind = tab.kind || inferKind(p.path || p.url);
        var url = p.url || '';
        var path = p.path || '';
        this._hideDocHosts();
        this._clearAlert();

        if (kind === 'image') {
            if (this.docImg) {
                this.docImg.hidden = false;
                this.docImg.style.display = '';
                this.docImg.alt = tab.title || '图片预览';
                this.docImg.src = url || path;
                this.docImg.onerror = function () { self._docFallback(tab, '图片加载失败'); };
            }
            return;
        }
        if (kind === 'pdf') {
            if (this.docPdf) {
                this.docPdf.hidden = false;
                this.docPdf.style.display = '';
                this.docPdf.src = url || path;
            }
            return;
        }
        if (kind === 'html') {
            if (!url) { this._docFallback(tab, '缺少可打开的地址'); return; }
            if (this.docFrame) {
                this.docFrame.hidden = false;
                this.docFrame.style.display = '';
                this.docFrame.src = url;
                this.docFrame.onload = function () {
                    if (self.htmlTimer) { clearTimeout(self.htmlTimer); self.htmlTimer = null; }
                };
                if (this.htmlTimer) clearTimeout(this.htmlTimer);
                this.htmlTimer = setTimeout(function () {
                    self.htmlTimer = null;
                    self._showAlert('页面 8 秒内未加载完成，可能被站点禁止内嵌', { open: url, download: p.downloadUrl || '' });
                }, 8000);
            }
            return;
        }
        // 跨域 http(s) 文本类：无法经 DocPanel 取文，不谎报成功，给文件卡片出口
        if (!path && /^https?:\/\//i.test(url) && !sameOrigin(url)) {
            this._docFallback(tab, '外部链接无法内嵌预览');
            return;
        }
        if (kind === 'file') {
            this._docFallback(tab, '该类型暂不支持预览，可下载查看');
            return;
        }
        var panel = this._docPanel();
        if (!panel) {
            this._docFallback(tab, '文档视图未加载');
            return;
        }
        var docPath = path || pathOfUrl(url);
        if (!docPath) {
            this._docFallback(tab, '缺少可预览的路径');
            return;
        }
        var self2 = this;
        panel.preview({ path: docPath, title: tab.title }, {
            onLoad: function (rec) {
                // 失败已由 onError 呈现，避免再叠一条「内容为空」
                if (rec && rec.error) return;
                if (!rec || !rec.text) {
                    self2._showAlert('文档内容为空或获取失败', {
                        retry: function () { panel.preview(rec.path, { force: true }); },
                        download: p.downloadUrl || ''
                    });
                    return;
                }
                self2._clearAlert();
                self2._focusDocBlock(rec.path);
            },
            onError: function (rec, info) {
                self2._showAlert('文档获取失败' + fmtErr(info), {
                    retry: function () { panel.preview(rec && rec.path, { force: true }); },
                    open: url || '',
                    download: p.downloadUrl || ''
                });
            }
        });
    };

    WorkspacePanel.prototype._docFallback = function (tab, msg) {
        var p = tab.payload || {};
        var host = this.docFallback;
        if (!host) return;
        host.hidden = false;
        host.style.display = '';
        host.innerHTML = '';
        var icon = document.createElement('i');
        icon.className = 'ri-file-unknow-line';
        var name = document.createElement('div');
        name.className = 'cn-ws-file-name';
        name.textContent = tab.title || '文件';
        var hint = document.createElement('div');
        hint.className = 'cn-ws-file-hint';
        hint.textContent = msg || '';
        host.appendChild(icon);
        host.appendChild(name);
        host.appendChild(hint);

        var bar = document.createElement('div');
        bar.className = 'cn-ws-file-actions';
        if (p.downloadUrl) bar.appendChild(this._linkBtn('下载', p.downloadUrl));
        if (p.url) bar.appendChild(this._linkBtn('新窗口打开', p.url));
        if (bar.children.length) host.appendChild(bar);
        this._showAlert(msg, { open: p.url || '', download: p.downloadUrl || '' });
    };

    WorkspacePanel.prototype._linkBtn = function (text, href) {
        var a = document.createElement('a');
        a.className = 'cn-ws-mini-btn';
        a.textContent = text;
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener';
        if (text === '下载') a.setAttribute('download', '');
        return a;
    };

    WorkspacePanel.prototype._hideDocHosts = function () {
        [this.docFrame, this.docImg, this.docPdf, this.docFallback].forEach(function (el) {
            if (el) { el.hidden = true; el.style.display = 'none'; }
        });
        if (this.docFrame) this.docFrame.removeAttribute('src');
        if (this.htmlTimer) { clearTimeout(this.htmlTimer); this.htmlTimer = null; }
        if (this.docEl) {
            Array.prototype.forEach.call(this.docEl.children, function (ch) { ch.style.display = 'none'; });
        }
    };

    WorkspacePanel.prototype._docPanel = function () {
        if (this._doc) return this._doc;
        if (!global.ChatNext || !global.ChatNext.DocPanel || !this.docEl) return null;
        var self = this;
        this._doc = new global.ChatNext.DocPanel(this.docEl, {
            conversationId: function () { return self._conv(); },
            onError: function (rec, info) {
                self._showAlert('文档获取失败' + fmtErr(info), {
                    retry: function () { self._doc.preview(rec && rec.path, { force: true }); },
                    download: ''
                });
            }
        });
        return this._doc;
    };

    WorkspacePanel.prototype._focusDocBlock = function (path) {
        if (!this.docEl) return;
        var key = String(path == null ? '' : path).replace(/\\/g, '/');
        Array.prototype.forEach.call(this.docEl.children, function (ch) {
            ch.style.display = (ch.getAttribute('data-doc-path') === key) ? '' : 'none';
        });
    };

    /* ==================== 产出物 ==================== */

    WorkspacePanel.prototype.openArtifacts = function () {
        return this.showView('artifacts', { title: '产出物' });
    };

    WorkspacePanel.prototype.loadArtifacts = function (force) {
        var self = this;
        var host = this.artifactsEl;
        if (!host) return this;
        var conv = this._conv();
        if (!conv) { this._renderArtifacts([], 'no-conv'); return this; }
        if (this._artifactsLoaded && !force) { this._renderArtifacts(this._artifacts, this._artifacts.length ? 'ok' : 'empty'); return this; }
        host.innerHTML = '<div class="cn-ws-empty">加载中…</div>';
        fetch('/api/studio/chat/artifacts?limit=50&conversationId=' + encodeURIComponent(conv), { credentials: 'include' })
            .then(readJson)
            .then(function (r) {
                if (!r) { self._renderArtifacts([], 'error'); return; }
                var items = r.items || [];
                self._artifacts = items;
                self._artifactsLoaded = true;
                self._renderArtifacts(items, items.length ? 'ok' : 'empty');
            })
            .catch(function () { self._renderArtifacts([], 'error'); });
        return this;
    };

    WorkspacePanel.prototype._artifactPreview = function (it) {
        return it.previewUrl || it.url || it.dailyUrl || '';
    };

    WorkspacePanel.prototype._artifactDownload = function (it) {
        if (it.downloadUrl) return it.downloadUrl;
        var p = it.path || it.vfsPath || it.localPath || '';
        if (!p) return '';
        if (/^https?:\/\//i.test(p)) return p;
        return '/api/studio/chat/artifacts/vfs/download?path=' + encodeURIComponent(p);
    };

    WorkspacePanel.prototype._renderArtifacts = function (items, state) {
        var self = this;
        var host = this.artifactsEl;
        if (!host) return;
        host.innerHTML = '';

        var head = document.createElement('div');
        head.className = 'cn-ws-list-head';
        var t = document.createElement('span');
        t.textContent = '产出物';
        var refresh = document.createElement('button');
        refresh.type = 'button';
        refresh.className = 'cn-ws-mini-btn';
        refresh.textContent = '刷新';
        refresh.addEventListener('click', function () { self.loadArtifacts(true); });
        head.appendChild(t);
        head.appendChild(refresh);
        host.appendChild(head);

        var EMPTY = {
            'no-conv': '未选择会话，暂无可查看的产出物',
            'error': '产出物加载失败，可点「刷新」重试',
            'empty': '当前会话暂无产出物'
        };
        if (state && EMPTY[state]) {
            var empty = document.createElement('div');
            empty.className = 'cn-ws-empty';
            empty.textContent = EMPTY[state];
            host.appendChild(empty);
            return;
        }
        (items || []).forEach(function (it) {
            var name = it.name || it.title || it.downloadFileName || it.dailyFileName ||
                it.fileName || it.path || it.url || '未命名产出物';
            var preview = self._artifactPreview(it);
            var dl = self._artifactDownload(it);
            var path = it.path || it.vfsPath || '';

            var card = document.createElement('div');
            card.className = 'cn-ws-card';
            var main = document.createElement('div');
            main.className = 'cn-ws-card-main';
            var nameEl = document.createElement('span');
            nameEl.className = 'cn-ws-card-name';
            nameEl.textContent = name;
            var metaEl = document.createElement('span');
            metaEl.className = 'cn-ws-card-meta';
            metaEl.textContent = (it.type || it.artifactType || 'artifact') +
                (it.at || it.createTime ? ' · ' + (it.at || it.createTime) : '');
            main.appendChild(nameEl);
            main.appendChild(metaEl);

            var actions = document.createElement('div');
            actions.className = 'cn-ws-card-actions';
            if (preview || path || dl) {
                var pv = document.createElement('button');
                pv.type = 'button';
                pv.className = 'cn-ws-mini-btn';
                pv.textContent = '预览';
                pv.addEventListener('click', function () {
                    self.openDoc({
                        path: path, url: preview, downloadUrl: dl,
                        title: name, source: 'artifact'
                    }, null, { explicit: true });
                });
                actions.appendChild(pv);
            }
            if (dl) actions.appendChild(self._linkBtn('下载', dl));
            if (!actions.children.length) {
                var na = document.createElement('span');
                na.className = 'cn-ws-card-meta';
                na.textContent = '无可用地址';
                actions.appendChild(na);
            }
            card.appendChild(main);
            card.appendChild(actions);
            host.appendChild(card);
        });
    };

    /* ==================== 配置 ==================== */

    WorkspacePanel.prototype.openConfig = function () {
        return this.showView('config', { title: '配置' });
    };

    /* ==================== 运行数据（监控 + 数据合并） ==================== */

    WorkspacePanel.prototype.openRuntime = function () {
        return this.showView('runtime', { title: '运行数据' });
    };

    WorkspacePanel.prototype._live = function () {
        var st = typeof this.o.state === 'function' ? (this.o.state() || {}) : (this.o.state || {});
        var conn = typeof this.o.connStat === 'function' ? (this.o.connStat() || {}) : {};
        var busy = typeof this.o.isBusy === 'function' ? !!this.o.isBusy() : false;
        var tools = 0;
        var evt = 0;
        var k;
        for (k in (st.tool && st.tool.count) || {}) tools += Number(st.tool.count[k] || 0);
        for (k in (st.stream && st.stream.count) || {}) evt += Number(st.stream.count[k] || 0);
        return {
            conv: this._conv(),
            busy: busy,
            conn: conn || {},
            st: st || {},
            events: evt,
            tools: tools,
            chars: (st.stream && st.stream.chars) || 0,
            phase: (st.phase && st.phase.current) || (st.stream && st.stream.phase) || '',
            phaseTrace: (st.phase && st.phase.trace) || [],
            steps: (st.flow && st.flow.steps) || [],
            artifacts: (st.flow && st.flow.artifacts) || [],
            usage: (st.stats && st.stats.usage) || null
        };
    };

    WorkspacePanel.prototype._metric = function (label, value) {
        var box = document.createElement('div');
        box.className = 'cn-ws-metric';
        var l = document.createElement('span');
        l.className = 'cn-ws-metric-label';
        l.textContent = label;
        var v = document.createElement('span');
        v.className = 'cn-ws-metric-value';
        v.title = String(value == null ? '' : value);
        v.textContent = value == null || value === '' ? '—' : String(value);
        box.appendChild(l);
        box.appendChild(v);
        return box;
    };

    WorkspacePanel.prototype._section = function (title) {
        var h = document.createElement('div');
        h.className = 'cn-ws-section-title';
        h.textContent = title;
        return h;
    };

    WorkspacePanel.prototype.refreshLive = function () {
        this._renderRuntime();
        return this;
    };

    WorkspacePanel.prototype._renderRuntime = function () {
        var host = this.runtimeEl;
        if (!host) return;
        var L = this._live();
        var u = L.usage || {};
        var stepsDone = 0;
        L.steps.forEach(function (s) { if (s && (s.done || s.status === 'completed')) stepsDone++; });
        host.innerHTML = '';

        // ★ 数据口径提示：前端内存计数，刷新清零（不把临时读数当权威数据）
        var notice = document.createElement('div');
        notice.className = 'cn-ws-notice';
        notice.textContent = '仅本次页面会话 · 刷新后清零；此处为调试读数，非业务数据';
        host.appendChild(notice);

        var grid = document.createElement('div');
        grid.className = 'cn-ws-metrics';
        grid.appendChild(this._metric('运行状态', L.busy ? '生成中' : '空闲'));
        grid.appendChild(this._metric('连接', L.conn.connected ? '已连接' : (L.conn.mode || '未连接')));
        grid.appendChild(this._metric('事件数', L.events));
        grid.appendChild(this._metric('工具调用', L.tools));
        grid.appendChild(this._metric('流式字符', L.chars));
        grid.appendChild(this._metric('当前阶段', L.phase || '—'));
        grid.appendChild(this._metric('任务步骤', L.steps.length ? (stepsDone + '/' + L.steps.length) : '—'));
        grid.appendChild(this._metric('产出物', L.artifacts.length));
        host.appendChild(grid);

        host.appendChild(this._section('最近一轮用量'));
        var kv = document.createElement('dl');
        kv.className = 'cn-ws-kv';
        this._kv(kv, '总 tokens', u.total != null ? Number(u.total).toLocaleString() : '—');
        this._kv(kv, '输入 / 输出', (u.prompt != null || u.completion != null)
            ? (Number(u.prompt || 0).toLocaleString() + ' / ' + Number(u.completion || 0).toLocaleString()) : '—');
        this._kv(kv, 'LLM 调用', u.llmCalls != null ? u.llmCalls + ' 次' : '—');
        this._kv(kv, '上下文占用', u.contextPercent != null ? (Number(u.contextPercent).toFixed(1) + '%') : '—');
        host.appendChild(kv);

        host.appendChild(this._section('阶段轨迹（最近 10 条）'));
        var ul = document.createElement('ul');
        ul.className = 'cn-ws-steps';
        var trace = (L.phaseTrace || []).slice(-10);
        if (!trace.length) {
            var li0 = document.createElement('li');
            li0.textContent = '暂无阶段记录';
            ul.appendChild(li0);
        } else {
            trace.forEach(function (t, i) {
                var li = document.createElement('li');
                var idx = document.createElement('span');
                idx.className = 'cn-ws-step-idx';
                idx.textContent = String(i + 1);
                var txt = document.createElement('span');
                txt.className = 'cn-ws-step-text';
                txt.textContent = typeof t === 'string' ? t : (t && (t.phase || t.name || t.label)) || String(t);
                li.appendChild(idx);
                li.appendChild(txt);
                ul.appendChild(li);
            });
        }
        host.appendChild(ul);

        host.appendChild(this._section('会话与连接'));
        var kv2 = document.createElement('dl');
        kv2.className = 'cn-ws-kv';
        this._kv(kv2, '会话', L.conv || '—');
        this._kv(kv2, '连接会话', (L.st.conn && L.st.conn.sessionId) || '—');
        this._kv(kv2, '本轮已完成', L.st.conn && L.st.conn.completed ? '是' : '否');
        this._kv(kv2, '错误数', L.st.conn && L.st.conn.errors ? L.st.conn.errors.length : 0);
        this._kv(kv2, '最近事件', L.conn.lastEventAt ? new Date(L.conn.lastEventAt).toLocaleTimeString() : '—');
        this._kv(kv2, '事件类型', this._countMap(L.st.stream && L.st.stream.count));
        this._kv(kv2, '工具类型', this._countMap(L.st.tool && L.st.tool.count));
        this._kv(kv2, '文档渲染', (L.st.docs && L.st.docs.renders) || 0);
        this._kv(kv2, '附件', (L.st.docs && L.st.docs.attachments) ? L.st.docs.attachments.length : 0);
        host.appendChild(kv2);

        host.appendChild(this._section('任务步骤'));
        var ul2 = document.createElement('ul');
        ul2.className = 'cn-ws-steps';
        if (!L.steps.length) {
            var li1 = document.createElement('li');
            li1.textContent = '暂无步骤';
            ul2.appendChild(li1);
        } else {
            L.steps.forEach(function (s, i) {
                var li = document.createElement('li');
                var idx = document.createElement('span');
                idx.className = 'cn-ws-step-idx';
                idx.textContent = String(i + 1);
                var txt = document.createElement('span');
                txt.className = 'cn-ws-step-text';
                txt.textContent = (s && (s.text || s.title || s.label || s.name)) || String(s);
                var stt = document.createElement('span');
                stt.className = 'cn-ws-card-meta';
                stt.textContent = (s && (s.done || s.status === 'completed')) ? '完成' : (s && s.status) || '';
                li.appendChild(idx);
                li.appendChild(txt);
                li.appendChild(stt);
                ul2.appendChild(li);
            });
        }
        host.appendChild(ul2);
    };

    WorkspacePanel.prototype._kv = function (dl, key, value) {
        var dt = document.createElement('dt');
        dt.textContent = key;
        var dd = document.createElement('dd');
        dd.textContent = value == null || value === '' ? '—' : String(value);
        dl.appendChild(dt);
        dl.appendChild(dd);
    };

    WorkspacePanel.prototype._countMap = function (map) {
        var parts = [];
        var k;
        for (k in (map || {})) {
            if (Number(map[k] || 0) > 0) parts.push(k + '=' + map[k]);
        }
        return parts.length ? parts.join(' · ') : '—';
    };

    WorkspacePanel.prototype._startLiveTimer = function () {
        var self = this;
        if (this._liveTimer) { clearInterval(this._liveTimer); this._liveTimer = null; }
        var t = this._activeTab();
        if (!this.open || !t || t.view !== 'runtime') return;
        this._liveTimer = setInterval(function () { self._renderRuntime(); }, 1500);
    };

    WorkspacePanel.prototype._stopLive = function () {
        if (this._liveTimer) { clearInterval(this._liveTimer); this._liveTimer = null; }
        if (this._console && typeof this._console.setActive === 'function') {
            try { this._console.setActive(false); } catch (e) { /* 忽略 */ }
        }
        return this;
    };

    /* ==================== 应用（技能） ==================== */

    WorkspacePanel.prototype.openApps = function (routeOrId, title) {
        var route = String(routeOrId || '');
        var payload = { title: title || route || '应用' };
        if (route && (/^https?:\/\//i.test(route) || route.charAt(0) === '/')) payload.route = route;
        else if (route) payload.appId = route;
        return this.showView('apps', payload);
    };

    WorkspacePanel.prototype.loadApps = function (force) {
        var self = this;
        if (this._appsLoaded && !force) return this;
        this._appsLoaded = true;
        if (this.appList) this.appList.innerHTML = '<div class="cn-ws-empty">加载中…</div>';
        this._identity().then(function (id) {
            self.identity = id;
            if (!id.tenantId || !id.personId) {
                self._renderAppMessage('未登录或未分配租户，无法加载技能');
                return;
            }
            var t = encodeURIComponent(id.tenantId);
            var s = encodeURIComponent(id.personId);
            var a = id.account && id.account !== id.personId ? encodeURIComponent(id.account) : '';
            var reqs = [
                fetch('/api/sc/install?tenant=' + t, { credentials: 'include' }).then(readJson),
                fetch('/api/sc/menus?tenant=' + t + '&subject=' + s, { credentials: 'include' }).then(readJson)
            ];
            if (a) {
                reqs.push(fetch('/api/sc/menus?tenant=' + t + '&subject=' + a, { credentials: 'include' }).then(readJson));
            }
            Promise.all(reqs).then(function (res) {
                if (!res[0] && !res[1]) {
                    self._renderAppMessage('技能服务暂不可用，请稍后重试');
                    return;
                }
                self._renderApps(res[0], mergeMenus(res[1], res[2]), id);
            }).catch(function (e) {
                console.warn('[CN.Workspace] appCenter 加载失败', e);
                self._renderAppMessage('技能服务暂不可用，请稍后重试');
            });
        });
    };

    WorkspacePanel.prototype._identity = function () {
        var self = this;
        if (this.identity && Date.now() - this._identityAt < 60000) {
            return Promise.resolve(this.identity);
        }
        return fetch('/api/v1/auth/session', { credentials: 'include' })
            .then(readJson)
            .then(function (r) {
                var d = (r && r.data) || {};
                var id = {
                    tenantId: pick(d, ['tenantId', 'TENANT_ID']) || fallbackTenant(),
                    personId: pick(d, ['personId', 'PERSON_ID']),
                    account: pick(d, ['account', 'PERSON_ACCOUNT']),
                    name: pick(d, ['name', 'PERSON_NAME'])
                };
                self._identityAt = Date.now();
                return id;
            })
            .catch(function () {
                return { tenantId: '', personId: '', name: '' };
            });
    };

    WorkspacePanel.prototype._renderApps = function (installs, menuResp, id) {
        var self = this;
        var list = Array.isArray(installs) ? installs : (installs && installs.data) || [];
        var tree = (menuResp && menuResp.menus) || [];
        var skills = (menuResp && menuResp.skills) || [];
        if (this.appList) this.appList.innerHTML = '';

        var header = document.createElement('div');
        header.className = 'cn-ws-apps-head';
        var title = document.createElement('div');
        title.className = 'cn-ws-apps-title';
        title.textContent = '已安装技能';
        var meta = document.createElement('div');
        meta.className = 'cn-ws-apps-meta';
        meta.textContent = '租户 ' + (id.tenantId || '-') + ' · ' + list.length + ' 个';
        var refresh = document.createElement('button');
        refresh.type = 'button';
        refresh.className = 'cn-ws-mini-btn';
        refresh.textContent = '刷新';
        refresh.addEventListener('click', function () { self.loadApps(true); });
        header.appendChild(title);
        header.appendChild(meta);
        header.appendChild(refresh);
        if (this.appList) this.appList.appendChild(header);

        if (!tree.length && !list.length) {
            this._renderAppMessage('暂无已安装技能');
            return;
        }
        if (tree.length) {
            tree.forEach(function (root) { self._renderMenuNode(root, 0); });
            return;
        }
        list.forEach(function (item) { self._renderSkillCard(item); });
    };

    WorkspacePanel.prototype._renderMenuNode = function (node, depth) {
        var self = this;
        var row = document.createElement('div');
        row.className = 'cn-ws-app-item' + (depth > 0 ? ' child' : '');
        row.style.paddingLeft = (10 + depth * 14) + 'px';

        var icon = document.createElement('i');
        icon.className = node.icon || (depth === 0 ? 'ri-folder-3-line' : 'ri-apps-2-line');
        var name = document.createElement('span');
        name.className = 'cn-ws-app-name';
        name.textContent = node.name || node.code;
        var badge = document.createElement('span');
        badge.className = 'cn-ws-app-badge';
        badge.textContent = node.skillId || '';

        row.appendChild(icon);
        row.appendChild(name);
        row.appendChild(badge);
        row.addEventListener('click', function () {
            if (node.route) {
                self.openApps(node.route, node.name || node.code);
            } else {
                // ★ 不清空列表：在节点后追加一条可读提示（原实现会整表替换 → 用户丢失上下文）
                var hint = row.querySelector('.cn-ws-app-hint');
                if (!hint) {
                    hint = document.createElement('span');
                    hint.className = 'cn-ws-app-hint';
                    row.appendChild(hint);
                }
                hint.textContent = '未声明可打开页面';
            }
        });
        if (this.appList) this.appList.appendChild(row);

        (node.children || []).forEach(function (child) { self._renderMenuNode(child, depth + 1); });
    };

    WorkspacePanel.prototype._renderSkillCard = function (item) {
        var self = this;
        var card = document.createElement('div');
        card.className = 'cn-ws-skill-card';
        var name = document.createElement('div');
        name.className = 'cn-ws-skill-name';
        name.textContent = item.skillId || '-';
        var meta = document.createElement('div');
        meta.className = 'cn-ws-skill-meta';
        meta.textContent = (item.version || '') + ' · ' + (item.status || '');
        card.appendChild(name);
        card.appendChild(meta);
        card.addEventListener('click', function () {
            var hint = card.querySelector('.cn-ws-app-hint');
            if (!hint) {
                hint = document.createElement('div');
                hint.className = 'cn-ws-app-hint';
                card.appendChild(hint);
            }
            hint.textContent = '该技能尚未声明菜单/路由';
        });
        if (this.appList) this.appList.appendChild(card);
    };

    WorkspacePanel.prototype._renderAppMessage = function (text) {
        if (!this.appList) return;
        this.appList.innerHTML = '';
        var empty = document.createElement('div');
        empty.className = 'cn-ws-empty';
        empty.textContent = text || '';
        this.appList.appendChild(empty);
    };

    WorkspacePanel.prototype._showAppFrame = function (route) {
        if (!route) return this;
        if (!(/^https?:\/\//i.test(route) || route.charAt(0) === '/')) {
            this._showAlert('不支持的应用地址：' + route);
            return this;
        }
        if (this.appFrame) {
            this.appFrame.hidden = false;
            this.appFrame.style.display = '';
            this.appFrame.src = route;
        }
        return this;
    };

    /* ==================== 控制台（内嵌） ==================== */

    WorkspacePanel.prototype.openConsole = function (pane) {
        return this.showView('console', { title: '控制台', pane: pane || 'log' });
    };

    WorkspacePanel.prototype._mountConsole = function (pane) {
        var host = this.consoleEl;
        if (!host) { this._showAlert('控制台承载位缺失'); return this; }
        if (!this._console) {
            var P = global.ChatNext && global.ChatNext.Plugins && global.ChatNext.Plugins.ConsolePlugin;
            if (!P || typeof P.create !== 'function') {
                this._showAlert('控制台插件未加载');
                return this;
            }
            this._console = P.create({ embedded: true });
            if (this._console && typeof this._console.mount === 'function') this._console.mount(host);
        }
        if (this._console && typeof this._console.setActive === 'function') {
            try { this._console.setActive(true); } catch (e) { /* 忽略 */ }
        }
        if (pane && this._console && typeof this._console.openPane === 'function') {
            try { this._console.openPane(pane); } catch (e) { /* 忽略 */ }
        }
        return this;
    };

    /* ==================== 最近内容 ==================== */

    WorkspacePanel.prototype._toggleRecent = function () {
        var head = this.el && this.el.querySelector('.cn-ws-head');
        if (!head) return;
        var menu = head.querySelector('.cn-ws-menu');
        if (menu) { menu.parentNode.removeChild(menu); return; }
        var self = this;
        menu = document.createElement('div');
        menu.className = 'cn-ws-menu';
        menu.setAttribute('role', 'menu');
        ['doc', 'artifacts', 'config', 'runtime', 'apps'].forEach(function (v) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'cn-ws-menu-item';
            b.setAttribute('role', 'menuitem');
            b.textContent = VIEW_LABEL[v];
            b.addEventListener('click', function () {
                menu.parentNode.removeChild(menu);
                self.showView(v, { title: VIEW_LABEL[v] });
            });
            menu.appendChild(b);
        });
        head.appendChild(menu);
        var onDoc = function (ev) {
            if (menu.parentNode && !menu.contains(ev.target) && ev.target !== self.recentBtn) {
                menu.parentNode.removeChild(menu);
                document.removeEventListener('click', onDoc);
            }
        };
        setTimeout(function () { document.addEventListener('click', onDoc); }, 0);
        return this;
    };

    /* ==================== 外部打开 ==================== */

    WorkspacePanel.prototype.openExternal = function (url) {
        var u = String(url || '').trim();
        if (!u) return this;
        if (u.charAt(0) === '/') u = global.location.origin + u;
        else if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
        if (!/^https?:\/\//i.test(u)) return this;
        global.open(u, '_blank', 'noopener');
        return this;
    };

    /* ==================== 几何 ==================== */

    WorkspacePanel.prototype._measure = function () {
        this._measureTop();
        this._measureBottom();
        return this;
    };

    WorkspacePanel.prototype._measureTop = function () {
        var tb = document.getElementById('cn-main-tb');
        var bottoms = FIXED_SELECTORS.map(function (s) { return document.querySelector(s); })
            .filter(Boolean)
            .map(function (el) { return el.getBoundingClientRect().bottom; });
        var vals = bottoms.concat([tb ? tb.getBoundingClientRect().bottom : 0, 0]);
        var top = Math.max.apply(null, vals) + 2;
        document.documentElement.style.setProperty('--cn-ws-top', top + 'px');
        return top;
    };

    WorkspacePanel.prototype._measureBottom = function () {
        var comp = document.querySelector('.rad-chat-input-block');
        var b = comp ? Math.max(0, global.innerHeight - comp.getBoundingClientRect().top) : 0;
        document.documentElement.style.setProperty('--cn-ws-bottom', b + 'px');
        return b;
    };

    WorkspacePanel.prototype._watchGeometry = function () {
        var self = this;
        var onResize = function () { if (self.open) self._measure(); };
        global.addEventListener('resize', onResize);
        if (!global.ResizeObserver) return;
        try {
            this._ro = new global.ResizeObserver(onResize);
            var tb = document.getElementById('cn-main-tb');
            var comp = document.querySelector('.rad-chat-input-block');
            if (tb) this._ro.observe(tb);
            if (comp) this._ro.observe(comp);
        } catch (e) { /* 忽略 */ }
    };

    WorkspacePanel.prototype._bindResizer = function () {
        var self = this;
        if (!this.resizer) return;
        var dragging = false;
        var startX = 0;
        var startW = 0;
        this.resizer.addEventListener('mousedown', function (e) {
            dragging = true;
            startX = e.clientX;
            startW = self.el.getBoundingClientRect().width;
            document.body.style.cursor = 'col-resize';
            e.preventDefault();
        });
        document.addEventListener('mousemove', function (e) {
            if (!dragging) return;
            var w = Math.max(320, Math.min(760, startW - (e.clientX - startX)));
            self.el.style.width = w + 'px';
        });
        document.addEventListener('mouseup', function () {
            if (!dragging) return;
            dragging = false;
            document.body.style.cursor = '';
            self.setWidth(Math.round(self.el.getBoundingClientRect().width));
        });
    };

    WorkspacePanel.prototype.setWidth = function (px) {
        var w = Math.max(320, Math.min(760, Number(px) || 0));
        if (!w) return this;
        this.el.style.width = w + 'px';
        try { localStorage.setItem(WIDTH_KEY, String(w)); } catch (e) { /* 忽略 */ }
        return this;
    };

    WorkspacePanel.prototype._bindEsc = function () {
        var self = this;
        // ★ 2026-11-08（§9.11-8）：Esc 只关抽屉。绑在 document 上，避免「焦点还在消息区时按 Esc 无反应」；
        //   若事件发生在独立对话框内（role=dialog），交还给对话框自己处理。
        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape' || e.defaultPrevented || !self.open) return;
            if (e.target && e.target.closest && e.target.closest('[role="dialog"]')) return;
            self.close(true);
        });
    };

    /* ==================== 工具函数 ==================== */

    WorkspacePanel.prototype._conv = function () {
        var c = this.o.conversationId;
        return typeof c === 'function' ? (c() || '') : (c || '');
    };

    function shallow(obj) {
        var out = {};
        for (var k in obj) {
            if (Object.prototype.hasOwnProperty.call(obj, k)) out[k] = obj[k];
        }
        return out;
    }

    function safeDecode(s) {
        try { return decodeURIComponent(s); } catch (e) { return s; }
    }

    function pathOfUrl(url) {
        var m = /[?&]file=([^&#]+)/.exec(String(url || ''));
        return m ? safeDecode(m[1]) : '';
    }

    function vfsPathOf(url) {
        var m = /[?&]path=([^&#]+)/.exec(String(url || ''));
        return m ? safeDecode(m[1]) : '';
    }

    function inferKind(p) {
        var s = String(p || '').split(/[?#]/)[0].toLowerCase();
        var ext = (s.match(/\.([a-z0-9]+)$/) || [])[1] || '';
        if (/^(png|jpg|jpeg|gif|webp|svg)$/.test(ext)) return 'image';
        if (ext === 'pdf') return 'pdf';
        if (/^(html|htm)$/.test(ext)) return 'html';
        if (/^(xlsx|xls|csv|docx|doc|pptx|ppt)$/.test(ext)) return 'office';
        if (/^(md|markdown|txt|json|cls|log)$/.test(ext)) return 'text';
        if (/\/preview(\?|$)/i.test(s)) return 'html';
        return 'file';
    }

    function sameOrigin(url) {
        try { return new global.URL(url, global.location.href).origin === global.location.origin; }
        catch (e) { return false; }
    }

    function fmtErr(info) {
        var i = info || {};
        if (i.status) return '（HTTP ' + i.status + '）';
        if (i.reason === 'network') return '（网络错误）';
        if (i.reason === 'parse') return '（解析失败）';
        return '';
    }

    function sourceLabel(s) {
        return ({ chat: '对话', artifact: '产出物', attachment: '附件', confirm: '确认' })[s] || s;
    }

    function readJson(resp) {
        if (!resp || !resp.ok) return Promise.resolve(null);
        return resp.json().catch(function () { return null; });
    }

    function pick(obj, keys) {
        for (var i = 0; i < keys.length; i++) {
            var v = obj ? obj[keys[i]] : null;
            if (v !== null && v !== undefined && String(v).trim() !== '') return String(v);
        }
        return '';
    }

    /**
     * 合并 personId 与 account 两次菜单查询。
     * 过渡期授权可能落在账号或 personId 上（P0-6 统一为 personId），因此两者都查、取并集。
     */
    function mergeMenus(a, b) {
        var x = a || {};
        var y = b || {};
        var skills = [];
        var seen = {};
        (x.skills || []).concat(y.skills || []).forEach(function (s) {
            if (s && !seen[s]) { seen[s] = true; skills.push(s); }
        });
        var mx = x.menus || [];
        var my = y.menus || [];
        return { skills: skills, menus: mx.length >= my.length ? mx : my };
    }

    /**
     * 租户回退：P0-1 之前旧 Studio 的 session 可能不含 tenantId（ct_ 长期令牌路径）。
     * 兼容顺序：URL ?tenant= → localStorage cn.tenant。
     * P0-1 全量上线后 session.tenantId 恒有值，本函数自然失效。
     */
    function fallbackTenant() {
        try {
            var m = /[?&]tenant=([^&#]+)/.exec(global.location.search);
            if (m && m[1]) return decodeURIComponent(m[1]);
            return global.localStorage ? (global.localStorage.getItem('cn.tenant') || '') : '';
        } catch (e) {
            return '';
        }
    }

    CN.WorkspacePanel = WorkspacePanel;
})(window);
