/**
 * chatnext/plugins/finance/CompanyPicker.js — 公司主体（P0：上 * ★ 2026-10-09（剥离业务污染 R-2/R-5）：**本文件是财务业务插件**，已从通用底座 ui/ 移到 plugins/finance/。
 *   装配口径：profile.companyPicker === true 才挂载（原为 default-on ⇒ 未声明即挂载，已改 opt-in）；
 *   兜底公司清单由 profile.companies 提供（底座不再内置任何公司名，见 profileDict 说明）。
下文回显 + 手动覆盖）
 *
 * 现状：公司主体由服务端按数据隐式判定（银行流水文件头「账户名称」→ LLM accountName 兜底），
 *       命中 BankStatementConvertService.DAILY_REPORT_TEMPLATE_REGISTRY（11 键 / 10 模板）。
 * 本组件：① 从消息文本自动识别公司并回显（长词优先，与注册表键一致）；② 支持手动选择/重置自动识别；
 *       选择持久化到 localStorage `cn.company`，随会话上下文生效。
 * ★ P1（2026-09-13 已落地）：选定值经 App.send/startSceneFlow 作为 `accountName` 下发
 *       场景启动/发送链（服务端路由/流程 ctx 兜底，见 StudioChatRouter/SceneFlowStartController）。
 * ★ T10-6 B7a(2026-09-16)（内核污染 R2/R5/R7）：三处与内核的耦合改为**组件自述**：
 *       ① 挂载点 `CompanyPicker.mountSpec`（装配器按此建容器/定位，内核不写死 DOM 位置）；
 *       ② 收尾识别 `registerAssistantHook(app)`（注册到内核的通用回调集合）；
 *       ③ 取值 `CompanyPicker.current()`（供 profile.extraParams 提供发送/上传参数，单一真源）。
 * 约束：自建 DOM，禁止原生弹窗；外部点击 / Esc 收起（composedPath 判定来源）。
 */
(function (global) {
    'use strict';

    var COMPANY_KEY = 'cn.company';
    // 兜底清单（★ 2026-09-22 归一：统一使用工商全称，与 bs_company 归一后清单一致）：配置管理接线后优先
    // 从 /api/finance/config/companies 拉取 bs_company 实际登记清单（mount 时 reload），失败回落本表。
    //
    // ★ 2026-10-09（剥离业务污染 R-5）：**底座不再内置公司名**。
    //   原实现在通用内核里硬编码 10 家工商全称（"河北丰通…"）⇒ 业务数据住在内核、且组件被任何入口
    //   装配时都会暴露这份名单。现兜底清单由入口 profile 提供（`CHATNEXT_PROFILE.companies`，
    //   见 profiles/finance-agent.js）；未提供且接口不可用 ⇒ 下拉为空（不猜业务，不泄漏名单）。
    function fallbackCompanies() {
        var p = global.CHATNEXT_PROFILE;
        return (p && p.companies && p.companies.length) ? p.companies : [];
    }

    function read() { try { return global.localStorage.getItem(COMPANY_KEY) || ''; } catch (e) { return ''; } }

    function CompanyPicker() {
        this._open = false;
        this._bound = false;
        this._el = null;
        this._panel = null;
        this._companies = null;   // ★ 动态清单（API 拉取）；null = 尚未拉到，用兜底
        this.onChange = null;
    }

    /** 当前生效公司清单（动态优先，兜底次之） */
    CompanyPicker.prototype.companies = function () { return this._companies || fallbackCompanies(); };  // ★ R-5

    /** ★ 2026-09-22：值是否仍在当前清单内（空值=自动识别，恒视为有效） */
    CompanyPicker.prototype.isValid = function (v) {
        if (!v) return true;
        var list = this.companies();
        for (var i = 0; i < list.length; i++) { if (list[i] === v) return true; }
        return false;
    };

    /**
     * ★ 2026-09-22 修复：**持久值校验**——localStorage 里存的是「公司名字符串」，
     * 公司改名/删除后该值已不在候选清单里，但按钮仍会原样显示它并作为 accountName 下发给
     * 上传/场景链（业务数据日报模板按此匹配）→ 静默错配。此处回落"自动识别"（清空）并告警。
     * @return {Boolean} true=仍有效；false=已回落
     */
    CompanyPicker.prototype.validateStored = function () {
        var cur = read();
        if (cur && !this.isValid(cur)) {
            console.warn('[ChatNext.CompanyPicker] 已选公司「' + cur + '」不在当前公司清单（可能已改名/删除）→ 回落「自动识别」');
            this._set('');
            if (this.onStale) { try { this.onStale(cur); } catch (e) { /* 忽略回调异常 */ } }
            return false;
        }
        return true;
    };

    /**
     * ★ 2026-09-14 配置管理接线：从后端拉取公司清单（bs_company，配置管理→公司维护 维护）。
     * 拉取失败静默保持兜底清单（公司选择器不因配置服务不可用而瘫痪）。
     */
    CompanyPicker.prototype.reload = function () {
        var self = this;
        fetch('/api/finance/config/companies', { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (res) {
                var names = [];
                if (res && res.success && res.companies) {
                    res.companies.forEach(function (c) { if (c && c.name) names.push(String(c.name)); });
                }
                if (names.length) {
                    self._companies = names;
                    self.validateStored();   // ★ 2026-09-22：清单就绪后校验持久值（改名/删除后回落自动识别）
                    self._canonicalize();    // ★ 2026-09-22 归一：旧简称/账户名对齐到全称（防绕过归一再次注册公司行）
                    self._render();
                }
            })
            .catch(function () { /* 保持兜底清单 */ });
        return this;
    };

    /**
     * ★ 2026-09-22 归一：把 localStorage 里残留的旧简称/账户名（如「丰通」「博睿」）对齐到全称。
     * 该值会作为 `accountName` 下发给服务端；若仍是旧简称，会绕过归一在 bs_company 里登记出新的冗余行。
     */
    CompanyPicker.prototype._canonicalize = function () {
        var cur = read();
        if (!cur) return;
        var names = this.companies();
        if (names.indexOf(cur) >= 0) return;
        var hit = '';
        for (var i = 0; i < names.length; i++) {
            var n = names[i];
            if (n.indexOf(cur) >= 0 || cur.indexOf(n) >= 0) {
                if (!hit || n.length < hit.length) hit = n;   // 多命中取最短（主体公司优先于分公司）
            }
        }
        if (hit) { try { global.localStorage.setItem(COMPANY_KEY, hit); } catch (e) { /* 隐私模式 */ } }
    };

    /**
     * ★ T10-6 B7a(2026-09-16)：挂载点**自述**（由 core/PluginResolver 解析，内核不写死 DOM 位置）。
     *   slot      = 页面骨架声明的通用槽位（ui/Shell.js#slot）
     *   position  = 相对锚点的插入位置
     *   container = 需要新建的容器（组件挂到该容器上）
     */
    CompanyPicker.mountSpec = {
        slot: 'sidebar-lead',
        position: 'before',
        container: { className: 'cn-company-bar' }
    };

    /** ★ T10-6 B7a(2026-09-16)：当前主体值的**静态读取**（与实例 get() 同源同键，组件是该值的唯一真源） */
    CompanyPicker.current = function () { return read(); };

    CompanyPicker.prototype.mount = function (anchorEl) {
        var self = this;
        if (!anchorEl) return this;
        this._el = anchorEl;
        // ★★ UI/UE 审计第二波 U19(2026-09-28)：公司主体切换条是 <div> + cursor:pointer ⇒ 键盘不可达。
        //   补 role/tabindex/aria-expanded + Enter/Space 键处理（下拉触发器按 WAI-ARIA 惯例）。
        anchorEl.setAttribute('role', 'button');
        anchorEl.setAttribute('tabindex', '0');
        anchorEl.setAttribute('aria-haspopup', 'listbox');
        anchorEl.setAttribute('aria-expanded', 'false');
        anchorEl.addEventListener('click', function (e) { e.stopPropagation(); self._toggle(); });
        anchorEl.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
            e.preventDefault(); e.stopPropagation();
            self._toggle();
        });

        var p = document.createElement('div');
        p.className = 'cn-company-panel';
        p.setAttribute('data-open', '0');
        p.addEventListener('click', function (e) {
            var tg = e.target;
            if (!tg || !tg.closest) return;
            // ★ 2026-10-08 修复：选中公司后必须**自动收起**下拉面板。
            //   原实现只调 `_set(...)`（写 localStorage + 重渲染 + onChange），从不 `_close()`，
            //   面板会一直悬浮在侧栏上，必须再点空白处才消失（用户实测反馈）。
            if (tg.closest('[data-cmp="auto"]')) { self._set(''); self._close(); return; }
            var b = tg.closest('[data-cmp]');
            if (b) { self._set(b.getAttribute('data-cmp')); self._close(); return; }
        });
        document.body.appendChild(p);
        this._panel = p;

        if (!this._bound) {
            this._bound = true;
            var fromSelf = function (ev) {
                var path = ev.composedPath ? ev.composedPath() : null;
                if (path) {
                    if (path.indexOf(anchorEl) !== -1) return true;
                    if (path.indexOf(self._panel) !== -1) return true;
                }
                return !!(anchorEl.contains(ev.target) || self._panel.contains(ev.target));
            };
            document.addEventListener('click', function (ev) { if (self._open && !fromSelf(ev)) self._close(); });
            document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && self._open) self._close(); });
        }
        this._render();
        this.reload();   // ★ 2026-09-14：挂载即拉取配置管理登记的公司清单
        return this;
    };

    CompanyPicker.prototype.get = function () { return read(); };

    CompanyPicker.prototype._set = function (v) {
        // ★ 2026-09-22：只接受当前清单内的公司（防止脏值/改名后的旧值被写入并下发）
        if (v && !this.isValid(v)) {
            console.warn('[ChatNext.CompanyPicker] 忽略非清单公司，未写入: ' + v);
            return this;
        }
        try {
            if (v) global.localStorage.setItem(COMPANY_KEY, v);
            else global.localStorage.removeItem(COMPANY_KEY);
        } catch (e) { /* 隐私模式 */ }
        this._render();
        if (this.onChange) this.onChange(this.get());
        return this;
    };

    /**
     * ★ T10-6 B7a(2026-09-16)（内核污染 R2）：把"AI 回复收尾 → 主体识别"注册进内核的**通用回调集合**。
     *
     * 内核（App）只提供 `registerAssistantFinished(fn)` 与调用时机，不认识"识别公司主体"这件事；
     * 本组件在装配后自述该动作（装配链见 App.start() 的 companyPicker 装配点）。
     *
     * @param {Object} app 需实现 `registerAssistantFinished(fn)`；不满足 → 告警（不静默）并返回
     */
    CompanyPicker.prototype.registerAssistantHook = function (app) {
        var self = this;
        if (!app || typeof app.registerAssistantFinished !== 'function') {
            console.warn('[ChatNext.CompanyPicker] 收尾钩子未注册：宿主未提供 registerAssistantFinished');
            return this;
        }
        this._unhook = app.registerAssistantFinished(function (text) { self.detect(text); });
        return this;
    };

    /** 自动识别：从消息文本中按公司清单（动态优先，长词优先）识别公司；已手动指定时不覆盖 */
    CompanyPicker.prototype.detect = function (text) {
        if (!text || read()) return this.get();
        var list = this.companies();
        for (var i = 0; i < list.length; i++) {
            if (text.indexOf(list[i]) !== -1) {
                try { global.localStorage.setItem(COMPANY_KEY, list[i]); } catch (e) { /* 隐私模式 */ }
                this._render();
                return list[i];
            }
        }
        return this.get();
    };

    CompanyPicker.prototype._render = function () {
        if (!this._el || !this._panel) return this;
        var cur = this.get();
        this._el.innerHTML = '<i class="ri-building-line"></i>' +
            '<span class="cn-company-name">' + (cur ? this._esc(cur) : '公司主体') + '</span>' +
            '<i class="ri-arrow-down-s-line"></i>';
        var html = '<div class="cn-company-head"><span class="cn-company-title">公司主体</span>' +
            '<button class="cn-company-auto' + (cur ? '' : ' active') + '" data-cmp="auto">自动识别</button></div>';
        var self = this;
        this.companies().forEach(function (c) {
            html += '<button class="cn-company-item' + (cur === c ? ' active' : '') + '" data-cmp="' +
                self._esc(c) + '">' + self._esc(c) + '</button>';
        });
        html += '<div class="cn-company-foot">自动识别失败时可手动指定（业务数据日报模板按此匹配）</div>';
        this._panel.innerHTML = html;
        return this;
    };

    CompanyPicker.prototype._toggle = function () { this._open ? this._close() : this._openPanel(); return this; };

    CompanyPicker.prototype._openPanel = function () {
        this._open = true;
        this._render();
        this._panel.setAttribute('data-open', '1');
        this._el.classList.add('active');
    };

    CompanyPicker.prototype._close = function () {
        this._open = false;
        if (this._panel) this._panel.setAttribute('data-open', '0');
        if (this._el) this._el.classList.remove('active');
        return this;
    };

    CompanyPicker.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.CompanyPicker = CompanyPicker;
})(window);
