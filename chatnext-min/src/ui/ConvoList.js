/**
 * chatnext/ui/ConvoList.js — 工作项/会话列表（G3-1 升级为 worklist 视图）
 *
 * 能力：**视图分桶**（全部/待办/进行中/草稿/历史 + 计数）· 键控渲染 · 选择（自动标记已读）
 *      · 新建 · 重命名 / 导出 / 删除 / **分享 / 委托 / 退出协作**（按服务端 availableOperations/canDelete 授权）
 *      · 未读徽标 · 参与者 · 最近事件摘要 · 局部 patch
 * 防闪屏：按 conversationId 键控复用行；patch() 只改文本/状态类，**不重建列表、不重排**。
 * 约束：**禁止原生弹窗**（项目硬约束）——菜单/重命名/删除/退出确认全部自建 DOM。
 *
 * 后端契约（StudioChatConversationController）：
 *   GET    /conversations/worklist?view=ALL|TODO|ACTIVE|DRAFT|HISTORY&limit&page&time&initiator&collab&workMode
 *          → {success, view, total, buckets:{todo,active,draft,history}, conversations:[ConversationListItemDTO]}
 *   POST   /conversations/{id}/read          标记已读（阅读游标抬升）
 *   POST   /chat/createConversation
 *   PUT    /conversations/{id}/rename        body {title}
 *   DELETE /conversations/{id}
 *   GET    /conversations/{id}/export
 *   POST   /conversations/{id}/participants  body {userIds[], role:member|reader}  ← R2-1（IM 未启用降级 local-registry）
 *   POST   /conversations/{id}/leave         body {}                                ← R2-3（owner 不可离席）
 *   POST   /chat/human-op                    operation=DELEGATE_H2H …（由 App 统一提交，R2-2）
 */
(function (global) {
    'use strict';

    var BASE = '/api/studio/chat';

    /**
     * 视图分桶（与后端 includeWorklistView 对齐；ACTIVE 别名 MY、HISTORY 别名 DONE）
     *
     * ★ 2026-09-12 分类操作方案 A：一级**只保留主分类 5 项**。
     *   原第 6 项「协作」与二级筛选项「协作（我参与/已共享）」**语义撞车**（同词两个入口），
     *   且后端 buckets 契约仅 `{todo,active,draft,history}`、从不返回 collab 计数 ⇒ 该页签无名有实、
     *   却永久占据一级位置。⇒ 移入二级筛选维度，一级不再出现。
     */
    var VIEWS = [
        { id: 'ALL', label: '全部' },
        { id: 'TODO', label: '待办' },
        { id: 'ACTIVE', label: '进行中' },
        { id: 'DRAFT', label: '草稿' },
        { id: 'HISTORY', label: '历史' }
    ];
    /** 视图 → buckets 计数键 */
    var VIEW_BUCKET = { TODO: 'todo', ACTIVE: 'active', DRAFT: 'draft', HISTORY: 'history' };

    /**
     * ★ 2026-09-23（财务屏蔽无关选项卡）：按 `h.tabIds` 白名单裁剪一级视图页签。
     *   注入（如 finance-agent 仅保留 全部/待办/进行中）→ 只渲染名单内页签；
     *   未注入 → 返回全量 VIEWS（历史行为不变）。当前 `_view` 若被裁掉则回退「全部」。
     */
    ConvoList.prototype._views = function () {
        var ids = this.h && this.h.tabIds;
        if (!ids || !ids.length) return VIEWS;
        var allow = {};
        ids.forEach(function (id) { allow[id] = true; });
        var out = VIEWS.filter(function (v) { return !!allow[v.id]; });
        if (!out.length) out = VIEWS;
        if (out.indexOf(this._getViewItem()) < 0) this._view = 'ALL';   // 当前页签被裁掉 → 回退全部
        return out;
    };
    ConvoList.prototype._getViewItem = function () {
        for (var i = 0; i < VIEWS.length; i++) if (VIEWS[i].id === this._view) return VIEWS[i];
        return null;
    };

    /**
     * ★ R2-9 三维过滤（值域与后端 `normFilterVal` 严格对齐）
     * 后端：time ∈ {all,today,7d} · initiator ∈ {all,mine} · collab ∈ {all,mine,shared}
     */
    var FILTERS = [
        { key: 'time', label: '时间', opts: [{ v: 'all', t: '全部' }, { v: 'today', t: '今天' }, { v: '7d', t: '近7天' }] },
        { key: 'initiator', label: '发起', opts: [{ v: 'all', t: '全部' }, { v: 'mine', t: '我发起' }] },
        { key: 'collab', label: '协作', opts: [{ v: 'all', t: '全部' }, { v: 'mine', t: '我参与' }, { v: 'shared', t: '已共享' }] }
    ];

    /**
     * ★ T10-6 B1(2026-09-15)：会话流程状态 → 中文文案（**纯函数**，无副作用、无 DOM 依赖）。
     *
     * 口径来源（旧链，取值逐项对齐）：
     *   · `NlpChatInline.js#L2210-2231 _getBpmStateLabel` —— notRunning=草稿 / running=运行中 /
     *     suspended=已暂停 / completed=已完成 / closed=已归档 / notStarted=未启动 /
     *     aborted=已中止 / terminated=已终止 / open=已打开；
     *   · `NlpChatInline.js#L2235-2248 _getActivityStateLabel` —— 活动态派生（aborted/terminated/running/
     *     suspended/completed）；该派生依赖 `convo.activityStatuses`，非单状态映射，故本函数只做
     *     **最终 state 的映射**（派生结果由调用方/上游先行算出后传入）。
     *
     * 与旧链的**唯一差异**（有意）：未知/空 state 返回 `''`。旧链 L2230 回退为 `labels[state] || state || '未知'`，
     *   会把英文枚举原文（如 `pending`）直接当中文标签展示 —— 本批次要求"未知不编造文案"，
     *   故未知值不给标签（调用侧据此不渲染徽标，见 `_patchRow`）。
     */
    function stateLabel(state) {
        if (!state) return '';
        var labels = {
            'notRunning': '草稿',
            'notStarted': '未启动',
            'running': '运行中',
            'suspended': '已暂停',
            'completed': '已完成',
            'closed': '已归档',
            'aborted': '已中止',
            'terminated': '已终止',
            'open': '已打开'
        };
        return labels[state] || '';
    }

    function ConvoList(container, handlers) {
        this.el = container;
        this.h = handlers || {};
        this._rows = {};      // convoId -> {el, data}
        this._order = [];
        this._current = '';
        this._view = 'ALL';
        this._menu = null;
        this._headEl = null;
        this._tabsEl = null;
        this._filtersEl = null;
        this._filtersOpen = false;   // ★ 方案 A：筛选浮层默认收起
        this._docBound = false;
        this._buckets = {};
        this._total = 0;
        this._seq = 0;        // 请求序号（丢弃过期响应）
        // ★ 2026-09-12 闭环加载：服务端 limit=50 偏移分页 + 累积数据 + 加载遮罩
        this._page = 0;       // 已加载到第几页（page 偏移量）
        this._data = [];      // 已加载数据累积列表（render 只渲染这里）
        this._hasMore = false;
        this._loading = false;
        this._lastErr = '';
        this._maskEl = null;
        this._footEl = null;
        this._tipEl = null;   // ★ T10-6 B6(2026-09-15)：删除拦截提示（全列表仅保留最新一条）
        // ★ R2-9：三维过滤状态（初始继承外部注入，便于宿主预置）
        var f0 = this.h.filters || {};
        this._filters = { time: f0.time || 'all', initiator: f0.initiator || 'all', collab: f0.collab || 'all' };
    }

    /** 单页条数（与后端 worklist 的 limit/page 偏移语义一致） */
    var PAGE_SIZE = 50;

    /* ---------------- 基础请求 ---------------- */
    ConvoList.prototype._get = function (url, cb) {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var j = null;
            try { j = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
            cb(xhr.status === 200 ? j : null, xhr.status);
        };
        xhr.send();
    };

    ConvoList.prototype._json = function (method, url, body, cb) {
        var xhr = new XMLHttpRequest();
        xhr.open(method, url, true);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var j = null;
            try { j = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
            cb(xhr.status === 200 ? j : null, xhr.status);
        };
        xhr.send(body ? JSON.stringify(body) : null);
    };

    /* ---------------- 加载 ----------------
     * ★ 2026-09-12 闭环动态加载（修复"计数撒谎 / 条目不可达"）：
     *   原实现恒定 `limit=50&page=0` 且无分页入口 ⇒ 页签显示"全部 111"但列表只有 50 条，
     *   其余 61 条**永远无法触达**（且筛选在此 50 条内生效，与计数口径脱节）。
     *   现改为：**累积分页**（page 偏移 + "加载更多"）+ **请求在途遮罩**（可见反馈）。
     *   · 切视图 / 改筛选 → 重置到第 0 页，limit=PAGE_SIZE；
     *   · 无参刷新（SSE/操作后）→ 保持已加载深度（limit=(page+1)*PAGE_SIZE 一次取回）；
     *   · opts.append → 追加下一页（不重建已有行，不跳滚动位置）。
     */
    ConvoList.prototype.load = function (view, opts) {
        opts = opts || {};
        var self = this;
        if (view) this._view = view;
        var append = !!opts.append;
        if (append) {
            this._page = this._page + 1;
        } else if (view || opts.reset) {
            this._page = 0;                   // 视图/筛选变化：窗口重置
        }
        // page=0 的"重置/刷新"用 limit 覆盖已加载窗口；append 用精确的单页偏移
        var limit = (append || this._page === 0) ? PAGE_SIZE : (this._page + 1) * PAGE_SIZE;
        var page = append ? this._page : 0;
        var seq = ++this._seq;                 // ★ 请求序号：丢弃过期响应，防"切了视图又跳回"
        var f = this._filters;                 // ★ R2-9：三维过滤（UI 可改）
        var qs = '?view=' + encodeURIComponent(this._view) +
            '&limit=' + limit + '&page=' + page +
            '&time=' + encodeURIComponent(f.time || 'all') +
            '&initiator=' + encodeURIComponent(f.initiator || 'all') +
            '&collab=' + encodeURIComponent(f.collab || 'all') +
            '&workMode=' + encodeURIComponent(this.h.workMode || 'business') +
            // ★ T16(2026-09-16)：入口 profile（权威粘性键）—— 会话列表按入口隔离
            '&entryProfile=' + encodeURIComponent(this.h.entryProfile || '') +
            // ★ 2026-10-02：来源过滤（business=业务 / dev=开发联调；空=不限）
            '&source=' + encodeURIComponent(this._source || '');
        this._setLoading(true, append);
        this._get(BASE + '/conversations/worklist' + qs, function (r, status) {
            if (seq !== self._seq) return;      // 过期响应：不改状态（遮罩归属最新请求）
            if (r && !r.error && r.success !== false) {
                self._lastErr = '';
                if (append) { self._applyAppend(r); } else { self._apply(r); }
                self._setLoading(false, append);
                return;
            }
            // ★ 2026-09-12：移除"部分环境仅支持 POST"的死回退 —— 后端全仓只有
            //   @GetMapping("/conversations/worklist")，回退必然 405，只会把真实错误
            //   淹没成二次网络噪声。改为直接上报服务端 error（失败可见，不静默）。
            var msg = 'HTTP=' + status + ' ' + ((r && (r.error || r.message)) || '无响应体');
            console.warn('[ChatNext.ConvoList] worklist 失败 ' + msg);
            self._lastErr = msg;                // ★ 失败可见：footer 呈现 + 提供重试
            if (append) self._page = Math.max(0, self._page - 1);
            self._setLoading(false, append);
            self._renderFooter();
        });
        return this;
    };

    /** 应用 worklist 响应（重置态）：分桶计数 → 视图页签 → 键控渲染行 */
    ConvoList.prototype._apply = function (r) {
        this._buckets = r.buckets || {};
        this._sources = r.sources || {};          // ★ 2026-10-02：来源计数（business=业务 / dev=开发联调）
        if (typeof r.total === 'number') this._total = r.total;
        // ★ 2026-10-09：「全部」计数**独立缓存** —— 仅当以 ALL 视图加载时登记，
        //   绝不随「待办/进行中」等视图的 `total` 变动（防服务端未回 buckets 时回落串档）。
        if (this._view === 'ALL' && typeof r.total === 'number') this._allTotal = r.total;
        this._data = r.conversations || [];
        this._hasMore = this._data.length < (this._total || 0);
        // ★ 以"本次请求的视图"为准（不回写 r.view，避免服务端回显旧视图时覆盖用户选择）
        this._ensureTabs();
        this._ensureFilters();
        this._renderTabs();
        this._renderFilters();
        this.render(this._data);
        this._renderFooter();
        return this;
    };

    /** 应用 worklist 响应（追加态）：按 conversationId 去重后并入累积列表 */
    ConvoList.prototype._applyAppend = function (r) {
        var have = {};
        this._data.forEach(function (c) { have[c.conversationId] = true; });
        var added = 0;
        (r.conversations || []).forEach(function (c) {
            if (!c || !c.conversationId || have[c.conversationId]) return;
            have[c.conversationId] = true;
            this._data.push(c);
            added++;
        }, this);
        if (typeof r.total === 'number') this._total = r.total;
        if (r.buckets) this._buckets = r.buckets;
        this._hasMore = added > 0 && this._data.length < (this._total || 0);
        this._renderTabs();
        this.render(this._data);
        this._renderFooter();
        return this;
    };

    /* ---------------- 加载遮罩 + 分页页脚 ----------------
     * ★ 2026-09-12：原实现**无任何加载反馈** —— 请求在途时列表静默保持旧内容，
     *   用户点"筛选/切视图"后无从判断是否在加载（真机自查确认 chatnext 全仓 0 处 loading 标记）。
     *   遮罩只覆盖**列表区域**（不遮挡工具条，切错条件可立即改），并置 `aria-busy`。
     */
    ConvoList.prototype._setLoading = function (on, append) {
        if (!this.el || !this.el.parentNode) return this;
        this._loading = !!on;
        var p = this.el.parentNode;
        if (on) {
            if (window.getComputedStyle && window.getComputedStyle(p).position === 'static') {
                p.style.position = 'relative';       // 宿主未定位时补遮罩锚点
            }
            var m = this._maskEl;
            if (!m) {
                m = document.createElement('div');
                m.className = 'cn-convo-loading';
                m.innerHTML = '<span class="cn-convo-spinner"></span><span class="cn-convo-loading-t"></span>';
                p.appendChild(m);
                this._maskEl = m;
            }
            var t = m.querySelector('.cn-convo-loading-t');
            if (t) t.textContent = append ? '加载更多…' : (this.filtersActive() ? '正在筛选…' : '加载中…');
            m.style.top = this.el.offsetTop + 'px';
            m.style.height = this.el.offsetHeight + 'px';
            m.setAttribute('data-open', '1');
        } else if (this._maskEl) {
            this._maskEl.setAttribute('data-open', '0');
        }
        if (this.el.setAttribute) this.el.setAttribute('aria-busy', on ? 'true' : 'false');
        return this;
    };

    ConvoList.prototype._ensureFooter = function () {
        if (this._footEl || !this.el || !this.el.parentNode) return this._footEl;
        var self = this;
        var f = document.createElement('div');
        f.className = 'cn-convo-foot';
        f.setAttribute('data-open', '0');
        f.addEventListener('click', function (e) {
            var t = e.target;
            if (!t || !t.closest) return;
            if (t.closest('[data-loadmore]')) { self.load(null, { append: true }); return; }
            if (t.closest('[data-retry]')) { self._lastErr = ''; self._renderFooter(); self.load(); }
        });
        this.el.parentNode.appendChild(f);
        this._footEl = f;
        return f;
    };

    ConvoList.prototype._renderFooter = function () {
        var f = this._ensureFooter();
        if (!f) return this;
        var n = this._data.length, tot = this._total || 0;
        var html = '';
        if (this._lastErr) {
            html = '<div class="cn-convo-err"><i class="ri-error-warning-line"></i>加载失败：'
                + this._esc(this._lastErr) + '<button class="cn-convo-retry" data-retry="1">重试</button></div>';
        } else if (this._hasMore) {
            html = '<button class="cn-convo-loadmore" data-loadmore="1">加载更多（' + n + ' / ' + tot + '）</button>';
        }
        if (f.innerHTML !== html) f.innerHTML = html;
        f.setAttribute('data-open', html ? '1' : '0');
        return this;
    };

    /* ------------- 顶部工具条：一级视图 segmented + 二级筛选浮层（恒定 1 行） -------------
     *
     * ★ 2026-09-12 分类操作方案 A（根治"分类平铺"视觉污染）：
     *   原实现两层都常驻平铺：一级 6 个页签 + 二级 3 组 9 个胶囊（每组还各平铺一个默认值"全部"，
     *   同屏 3 个"全部"），且两层都 flex-wrap ⇒ 窄侧栏下各自换行，最多 4 行控件压掉列表高度，
     *   且激活条件只在末尾一个"清除筛选"里隐含，看不出当前过滤了什么。
     *   现改为：**一级=主分类（5 项，一行）**；**二级=正交过滤**（默认收起，只渲染非默认项，
     *   选完即收起，已选条件以 chip 回显并可单项移除）。
     *   约束：自建 DOM，禁止原生控件/原生弹窗。
     */
    ConvoList.prototype._ensureHead = function () {
        if (this._headEl || !this.el || !this.el.parentNode) return this._headEl;
        var h = document.createElement('div');
        h.className = 'cn-convo-head';
        this.el.parentNode.insertBefore(h, this.el);
        this._headEl = h;
        return h;
    };

    /* ---------------- 视图页签（自建 DOM，禁止原生控件） ---------------- */
    ConvoList.prototype._ensureTabs = function () {
        var head = this._ensureHead();
        if (this._tabsEl || !head) return this._tabsEl;
        var self = this;
        var t = document.createElement('div');
        t.className = 'cn-convo-tabs';
        t.addEventListener('click', function (e) {
            var b = e.target.closest && e.target.closest('[data-view]');
            if (b) { self.load(b.getAttribute('data-view')); return; }
            // ★ 2026-10-02：来源分段（business=业务 / dev=开发联调）
            var s = e.target.closest && e.target.closest('[data-source]');
            if (s) self.setSource(s.getAttribute('data-source'));
        });
        head.appendChild(t);
        this._tabsEl = t;
        return t;
    };

    /**
     * ★ 2026-09-17 用户口径（历史对话统计口径修正）：页签计数的**取值源**。
     *
     * 真机实测根因：`setProcessFilter(pid)`（★ M-10，工作台按当前流程过滤）只在 `render()` 里过滤
     *   **渲染列表**，而页签计数仍取服务端全量 `total`/`buckets` ⇒ 出现
     *   「全部 34 / 待办 21 / 草稿 11，列表却是『当前流程暂无对话』」的口径劈叉（用户报"统计数据不对"）。
     * 口径：`_processFilter` 生效时，计数改由**已加载数据** `_data` 按同一过滤条件现算 —— 与列表逐条对齐
     *   （`_data` 即服务端 buckets 的同一份来源，故未过滤分支维持原语义不变，其它入口页零影响）。
     */
    ConvoList.prototype._counts = function () {
        if (!this._processFilter) return { total: this._total || 0, buckets: this._buckets || {} };
        var pf = this._processFilter;
        var buckets = { todo: 0, active: 0, draft: 0, history: 0 };
        var total = 0;
        (this._data || []).forEach(function (c) {
            if (!c || !c.conversationId || (c.processDefId || '') !== pf) return;
            total++;
            var b = c.bucket;
            if (b && Object.prototype.hasOwnProperty.call(buckets, b)) buckets[b]++;
        });
        return { total: total, buckets: buckets };
    };

    /** ★ 2026-10-02：切换会话来源（business / dev / 空=不限）并重载列表。 */
    ConvoList.prototype.setSource = function (source) {
        var s = source || '';
        if (this._source === s) return this;
        this._source = s;
        this.load(this._view);
        return this;
    };

    ConvoList.prototype._renderTabs = function () {
        if (!this._tabsEl) return this;
        var self = this;
        var cnt = this._counts();
        var html = '';
        this._views().forEach(function (v) {
            // ★ 2026-10-08 修复：「全部」计数**不得**取服务端 `total`。
            //   根因：`total` 是**本次请求视图**的行数 —— 切到「待办」后响应里 total=TODO 行数，
            //   而「全部」页签仍读它 ⇒ 「全部」被刷成「待办」的数字（用户实测反馈）。
            //   改为：全部 = 四个分桶之和（与 VIEW_BUCKET 同源），桶缺失时退回服务端 total。
            var n;
            if (v.id === 'ALL') {
                n = 0;
                ['todo', 'active', 'draft', 'history'].forEach(function (k) {
                    n += ((cnt.buckets && cnt.buckets[k]) || 0);
                });
                // ★ 2026-10-09：回落值改用「以 ALL 视图加载」时缓存的 `_allTotal`，
                //   **不得**再回落当前视图（待办/进行中）的 `cnt.total` —— 否则「全部」被刷成当前页签数字。
                if (!n) n = self._allTotal || 0;
            } else {
                n = (cnt.buckets && cnt.buckets[VIEW_BUCKET[v.id]]) || 0;
            }
            html += '<button class="cn-convo-tab' + (v.id === self._view ? ' active' : '') +
                '" data-view="' + v.id + '" title="' + self._esc(v.label) + '">' +
                self._esc(v.label) + (n ? '<span class="cn-convo-tab-n">' + n + '</span>' : '') + '</button>';
        });
        // ★ 2026-10-02：来源分段 —— 区分「业务会话」与「开发联调会话」（计数取服务端 sources，与列表同口径）
        // ★ 2026-10-19（业务 agent 隐藏来源选项卡）：来源筛选只在**两类会话并存**时有意义。
        //   业务入口（finance / patent / kb / chat …）按 entryProfile 隔离后只剩 business 一类（dev=0），
        //   分段恒为无效开关，且「来源不限/业务/开发联调」三个页签会挤占会话列表宽度 ⇒ 此时不渲染。
        var cur = this._source || '';
        var src = this._sources || {};
        var showSource = (src.business || 0) > 0 && (src.dev || 0) > 0;
        if (!showSource) {
            // 无区分必要 → 复位来源过滤，避免隐藏后仍带隐式过滤（列表被漏斗却无 UI 可清）
            this._source = '';
            cur = '';
        }
        function sbtn(v, label, n) {
            return '<button class="cn-convo-tab cn-convo-src-tab' + (cur === v ? ' active' : '') +
                '" data-source="' + v + '" title="' + label + '">' + label +
                (n ? '<span class="cn-convo-tab-n">' + n + '</span>' : '') + '</button>';
        }
        if (showSource) {
            html += '<span class="cn-convo-src-sep"></span>'
                + sbtn('', '来源不限')
                + sbtn('business', '业务', src.business || 0)
                + sbtn('dev', '开发联调', src.dev || 0);
        }
        // 幂等：内容未变不重写（render() 每次都会调本函数，避免无谓的 innerHTML 重建）
        if (this._tabsEl.innerHTML !== html) this._tabsEl.innerHTML = html;
        // ★★ UI/UE 审计 U13(2026-09-28)：**激活页签滚入视口**。
        //   实测 768px 下 `.cn-convo-tabs` 横向溢出 101px ⇒ 激活中的「全部」被滚出视野，
        //   用户看不到自己当前在哪一档（也不易发现还有别的档）。
        // ★ 2026-10-18 修复：原用 `scrollIntoView({block:'nearest'})` —— 页签条随列表滚动移出视口时，
        //   它会把**外层滚动容器**（会话列表）一并拉回顶部，用户正在浏览的位置/焦点被切走。
        //   现只调整页签条自身的 `scrollLeft`（纯横向），绝不触达外层纵向滚动。
        try {
            var act = this._tabsEl.querySelector('.cn-convo-tab.active');
            if (act && act.getBoundingClientRect) {
                var box = this._tabsEl;
                var br = box.getBoundingClientRect();
                var ar = act.getBoundingClientRect();
                if (ar.left < br.left) box.scrollLeft -= (br.left - ar.left) + 4;
                else if (ar.right > br.right) box.scrollLeft += (ar.right - br.right) + 4;
            }
        } catch (e) { /* 非致命 */ }
        return this;
    };

    /* ---------------- 二级筛选（入口 + chip 回显 + 浮层面板） ---------------- */
    ConvoList.prototype._ensureFilters = function () {
        var head = this._ensureHead();
        if (this._filtersEl || !head) return this._filtersEl;
        var self = this;
        var f = document.createElement('div');
        f.className = 'cn-convo-filters';
        f.addEventListener('click', function (e) {
            var tg = e.target;
            if (!tg || !tg.closest) return;
            var one = tg.closest('[data-fclearone]');
            if (one) { self.resetFilter(one.getAttribute('data-fclearone')); return; }
            if (tg.closest('[data-ftoggle]')) { self._setFiltersOpen(!self._filtersOpen); }
        });
        head.appendChild(f);
        this._filtersEl = f;

        // ★ 浮层 Portal 化：append 到 body + position:fixed（与 .rad-chat-convo-dropdown-portal 同范式）
        //   原因：锚点位于 .rad-chat-conversations(overflow-y:auto) 内，DOM 内 absolute 会被滚动容器裁剪。
        var p = document.createElement('div');
        p.className = 'cn-convo-filter-panel';
        p.setAttribute('data-open', '0');
        p.addEventListener('click', function (e) {
            var tg = e.target;
            if (!tg || !tg.closest) return;
            var opt = tg.closest('[data-fkey]');
            if (opt) {                                  // 选项：应用 → 收起
                self.setFilter(opt.getAttribute('data-fkey'), opt.getAttribute('data-fval'));
                self._setFiltersOpen(false);
                return;
            }
            if (tg.closest('[data-fclear]')) { self.clearFilters(); self._setFiltersOpen(false); }
        });
        document.body.appendChild(p);
        this._panelEl = p;

        // 点击外部 / Esc 收起（bar 与 portal 都算"内部"）
        if (!this._docBound) {
            this._docBound = true;
            // ★ 2026-09-12：入口/选项点击都会走 _renderFilters() 重建内部 DOM（innerHTML），
            //   被点的节点随即从原父节点脱离 ⇒ contains(ev.target) 判 false ⇒ 冒泡到 document 的
            //   本监听器会把"刚打开的浮层"立刻关掉（真机实测：data-open 恒为 0）。
            //   改用 composedPath()（事件 dispatch 时即固定，不受后续 DOM 变更影响）判定来源。
            var fromSelf = function (ev) {
                var p = ev.composedPath ? ev.composedPath() : null;
                if (p) {
                    if (p.indexOf(self._filtersEl) !== -1) return true;
                    if (self._panelEl && p.indexOf(self._panelEl) !== -1) return true;
                }
                if (self._filtersEl && self._filtersEl.contains(ev.target)) return true;
                return !!(self._panelEl && self._panelEl.contains(ev.target));
            };
            document.addEventListener('click', function (ev) {
                if (!self._filtersOpen) return;
                if (fromSelf(ev)) return;
                self._setFiltersOpen(false);
            });
            document.addEventListener('keydown', function (ev) {
                if (ev.key === 'Escape' && self._filtersOpen) self._setFiltersOpen(false);
            });
            var reposition = function () {
                if (self._filtersOpen) self._positionFilterPanel();
            };
            window.addEventListener('resize', reposition);
            window.addEventListener('scroll', reposition, true);
        }
        return f;
    };

    /** 浮层定位：锚定"筛选"入口按钮右下（fixed 坐标系） */
    ConvoList.prototype._positionFilterPanel = function () {
        if (!this._panelEl || !this._filtersEl) return this;
        var btn = this._filtersEl.querySelector('[data-ftoggle]');
        if (!btn) return this;
        var r = btn.getBoundingClientRect();
        var top = r.bottom + 6;
        var right = Math.max(8, window.innerWidth - r.right);
        // 视口下方空间不足时上翻，避免浮层超出可视区
        var h = this._panelEl.offsetHeight || 150;
        if (top + h > window.innerHeight - 8) {
            top = Math.max(8, r.top - 6 - h);
        }
        this._panelEl.style.top = top + 'px';
        this._panelEl.style.right = right + 'px';
        return this;
    };

    ConvoList.prototype._setFiltersOpen = function (open) {
        this._filtersOpen = !!open;
        if (this._panelEl) {
            this._panelEl.setAttribute('data-open', this._filtersOpen ? '1' : '0');
        }
        if (this._filtersEl) this._renderFilters();      // 同步入口激活态 + aria-expanded + 浮层内容
        if (this._filtersOpen) this._positionFilterPanel();   // 内容就绪后再定位（用真实高度判断是否上翻）
        return this;
    };

    ConvoList.prototype._renderFilters = function () {
        if (!this._filtersEl) return this;
        var self = this;
        var activeN = this.filtersActiveCount();

        // 1) 入口（图标 + 激活计数点，激活时高亮）
        var html = '<button class="cn-convo-filter-entry' + (activeN ? ' active' : '') + '" data-ftoggle="1" title="筛选"'
            + ' aria-expanded="' + (this._filtersOpen ? 'true' : 'false') + '">'
            + '<i class="ri-filter-3-line"></i>筛选'
            + (activeN ? '<span class="cn-convo-filter-n">' + activeN + '</span>' : '')
            + '</button>';

        // 2) 已选条件 chip（逐个可移除）—— 原实现无此回显，过滤了什么不可见
        FILTERS.forEach(function (g) {
            var v = self._filters[g.key];
            if (!v || v === 'all') return;               // ★ 默认值不再渲染（去掉 3 个重复的"全部"）
            var label = v;
            g.opts.forEach(function (o) { if (o.v === v) label = o.t; });
            html += '<button class="cn-convo-chip" data-fclearone="' + g.key + '" title="移除该条件">'
                + self._esc(label) + '<i class="ri-close-line"></i></button>';
        });
        this._filtersEl.innerHTML = html;

        // 3) 浮层面板：每组只列**非默认项**（默认=不过滤，无需按钮）
        if (!this._panelEl) return this;
        var ph = '';
        FILTERS.forEach(function (g) {
            var opts = g.opts.filter(function (o) { return o.v !== 'all'; });
            if (!opts.length) return;
            ph += '<div class="cn-convo-filter-row"><span class="cn-convo-filter-group">' + self._esc(g.label) + '</span>';
            opts.forEach(function (o) {
                ph += '<button class="cn-convo-filter' + (self._filters[g.key] === o.v ? ' active' : '') +
                    '" data-fkey="' + g.key + '" data-fval="' + o.v + '">' + self._esc(o.t) + '</button>';
            });
            ph += '</div>';
        });
        ph += '<div class="cn-convo-filter-foot"><button class="cn-convo-filter-clear" data-fclear="1">'
            + '<i class="ri-close-circle-line"></i> 重置筛选</button></div>';
        this._panelEl.innerHTML = ph;
        this._panelEl.setAttribute('data-open', this._filtersOpen ? '1' : '0');
        return this;
    };

    /** 激活条件数（入口计数点用） */
    ConvoList.prototype.filtersActiveCount = function () {
        var n = 0;
        for (var i = 0; i < FILTERS.length; i++) {
            if (this._filters[FILTERS[i].key] !== 'all') n++;
        }
        return n;
    };

    /** 是否处于筛选态（任一非 all） */
    ConvoList.prototype.filtersActive = function () {
        return this.filtersActiveCount() > 0;
    };

    ConvoList.prototype.setFilter = function (key, val) {
        if (!key || val == null || this._filters[key] === val) return this;
        this._filters[key] = val;
        this._renderFilters();
        this.load(null, { reset: true });     // 条件变化 → 窗口重置到第 0 页
        return this;
    };

    /** ★ 方案 A：移除单个筛选条件（chip 上的 ✕） */
    ConvoList.prototype.resetFilter = function (key) {
        if (!key || this._filters[key] === 'all') return this;
        this._filters[key] = 'all';
        this._renderFilters();
        this.load(null, { reset: true });
        return this;
    };

    ConvoList.prototype.clearFilters = function () {
        this._filters = { time: 'all', initiator: 'all', collab: 'all' };
        this._renderFilters();
        this.load(null, { reset: true });
        return this;
    };

    /** ★ R2-9：当前选中会话的角色（owner/member/reader）→ App 据此切换只读态 */
    ConvoList.prototype.currentRole = function () {
        var row = this._rows[this._current];
        return (row && row.data && row.data.mineRole) || '';
    };

    /**
     * ★ M-10：按**流程定义ID**过滤会话列表（`''`/缺省 = 不过滤）。
     * 工作台用法：点开某个流程 → `setProcessFilter(processDefId)` → 侧栏只展开该流程的对话。
     */
    ConvoList.prototype.setProcessFilter = function (pid) {
        this._processFilter = pid || '';
        this.render(this._data || []);
        return this;
    };
    ConvoList.prototype.getProcessFilter = function () { return this._processFilter || ''; };

    /* ---------------- 渲染（键控） ---------------- */
    ConvoList.prototype.render = function (list) {
        if (!this.el) return this;
        /**
         * ★ M-10（流程分组口径）：按**流程定义ID**过滤（`setProcessFilter(pid)`）。
         * 仅渲染层过滤，`this._data` 仍保留全量（分页/计数不受影响）；未设置过滤器时行为与旧版一致
         * ⇒ 其它入口页（不注入 processDefId 的）零影响。
         */
        if (this._processFilter) {
            var pf = this._processFilter;
            list = (list || []).filter(function (c) { return (c.processDefId || '') === pf; });
        }
        var seen = {};
        // ★ 列表非空时必须先移除空占位（否则它占据 el.children[0]，插入位置索引整体错位）
        var emptyEl = this.el.querySelector('.cn-convo-empty');
        if (list.length && emptyEl) emptyEl.remove();
        list.forEach(function (c, idx) {
            var id = c.conversationId;
            if (!id || seen[id]) return;
            seen[id] = true;
            var row = this._rows[id] || (row = this._create(c));
            this._patchRow(row, c);
            var target = this.el.children[idx];
            if (target !== row.el) this.el.insertBefore(row.el, target || null);
        }, this);
        this._order.slice().forEach(function (id) { if (!seen[id]) this._remove(id); }, this);
        this._order = list.map(function (c) { return c.conversationId; }).filter(Boolean);
        if (!this._order.length) {
            var EMPTY = { TODO: '暂无待办', ACTIVE: '暂无进行中', DRAFT: '暂无草稿', HISTORY: '暂无历史' };
            // ★ 筛选态下的空结果必须说明原因（否则用户误以为"没有数据"）
            // ★ M-10：流程过滤下要说明"该流程暂无对话"，并提示发送会自动新建
            var msg = this._processFilter ? '当前流程暂无对话（发送消息将自动新建）'
                : (this.filtersActive() ? '当前筛选条件下未检索到会话' : (EMPTY[this._view] || '暂无会话'));
            this.el.innerHTML = '<div class="cn-convo-empty">' + msg + '</div>';
        }
        // ★ 2026-09-17：过滤生效后页签计数须同步（见 `_counts`）—— 幂等，内容未变不重建
        this._renderTabs();
        return this;
    };

    ConvoList.prototype._create = function (c) {
        var self = this;
        var empty = this.el.querySelector('.cn-convo-empty');
        if (empty) empty.remove();
        var el = document.createElement('div');
        el.className = 'rad-chat-convo-item';
        el.setAttribute('data-convo-id', c.conversationId);
        // ★★★ UI/UE 审计第二波 U15(2026-09-28)：**工作项行此前是"鼠标专属"**。
        //   实测它是 `<div>` + `cursor:pointer` 且无 tabindex/role ⇒ 键盘用户**无法切换会话**
        //   （核心导航不可达）。现补 role=button + tabindex=0 + Enter/Space 键处理（WAI-ARIA 惯例）。
        el.setAttribute('role', 'button');
        el.setAttribute('tabindex', '0');
        el.innerHTML = '<div class="rad-chat-convo-icon"><i class="ri-chat-3-line"></i></div>' +
                       '<div class="rad-chat-convo-content">' +
                         '<div class="rad-chat-convo-title"></div>' +
                         '<div class="rad-chat-convo-meta"><span class="rad-chat-convo-time"></span>' +
                           '<span class="cn-convo-parts"></span></div>' +
                         '<div class="cn-convo-summary"></div>' +
                       '</div>' +
                       '<span class="cn-convo-unread" style="display:none;"></span>' +
                       // ★ U19：更多菜单由 <div> 改 <button>（可聚焦、可回车、可读屏）
                       '<button type="button" class="cn-convo-more" title="更多" aria-label="更多操作"><i class="ri-more-2-fill"></i></button>';
        el.addEventListener('click', function (e) {
            if (e.target.closest && e.target.closest('.cn-convo-more')) { self._toggleMenu(c.conversationId); return; }
            if (e.target.closest && e.target.closest('.cn-convo-menu')) return;
            self._closeMenu();
            self.select(c.conversationId);
        });
        // ★ U15：键盘等价操作（Enter/Space 选中；行内"更多"按钮自行处理 click）
        el.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
            if (e.target !== el) return;          // 焦点在内部按钮时交由其自身处理
            e.preventDefault();
            self._closeMenu();
            self.select(c.conversationId);
        });
        var row = { el: el, data: c };
        this._rows[c.conversationId] = row;
        this.el.appendChild(el);
        return row;
    };

    /**
     * ★★★ 2026-09-28（财务 Agent 展示审计 P2-7）：会话列表**用户面净化**。
     *
     * <p>真机审计实测两类泄漏（8017 财务智能体页左侧列表）：</p>
     * <ol>
     *   <li>标题 = 被截断的原始 JSON：`"processInstId":"4a0d0…`（首条消息是结构化载荷时被当作标题）；</li>
     *   <li>预览 = 裸流程 ID：`启动流程 · tax-burden-scene`（应为中文流程名「税务雷达」）。</li>
     * </ol>
     * <p>净化口径：JSON 形态 → 不展示（回落中文流程名或通用名）；`*-scene` 裸 ID → 中文名。</p>
     */
    ConvoList.prototype._sanitize = function (raw, fallback) {
        var s = String(raw == null ? '' : raw).trim();
        var CP = global.ChatNext && global.ChatNext.Copy;
        if (!s) return '';
        // ★ 2026-10-01：条件升级为 JSON 或结构体（后者覆盖 Java `Map.toString` 的 `{k=v}`）
        if (CP && ((CP.looksLikeJson && CP.looksLikeJson(s))
            || (CP.looksLikeStructural && CP.looksLikeStructural(s)))) return '';   // 裸 JSON/结构体一律不展示
        // 去掉 JSON 残片形态（如 `"processInstId":"4a0d0…` 被截断后不再是合法 JSON）
        if (/^["']?\s*(processInstId|conversationId|messageId|requestId|events|payload)["']?\s*[:=]/.test(s)) return '';
        if (CP && CP.sceneName) {
            // 裸流程 ID → 中文名（含 "启动流程 · xxx-scene" 这类拼接形态）
            s = s.replace(/\b[a-z0-9]+(?:-[a-z0-9]+)*-scene\b/g, function (id) {
                var zh = CP.sceneName('', id);
                return (zh && zh.indexOf('流程 #') !== 0) ? zh : '';
            }).replace(/启动流程\s*[·:：]\s*/g, '流程：')
              .replace(/\s{2,}/g, ' ').replace(/[·:：]\s*$/, '').trim();
        }
        return s || (fallback || '');
    };

    ConvoList.prototype._patchRow = function (row, c) {
        var t = row.el.querySelector('.rad-chat-convo-title');
        var rawTitle = c.title || c.name || c.summary
            || (global.ChatNext && global.ChatNext.Copy && global.ChatNext.Copy.sceneName
                ? global.ChatNext.Copy.sceneName('', c.processDefId || '') : '');
        var title = this._sanitize(rawTitle, '') || ('对话 ' + String(c.conversationId || '').slice(0, 6));
        if (t && t.textContent !== title) t.textContent = title;
        // ★★ UI/UE 审计 U4(2026-09-28)：**截断必须可回读**。
        //   实测 11 处 `.rad-chat-convo-title` 单行省略号裁掉 155~171px 且**无 title 属性**
        //   ⇒ 用户看不到完整标题，也无法通过悬停得知（信息不可达，非纯样式问题）。
        //   口径：始终把完整标题写入 title（短标题无副作用，长标题获得悬停回读）。
        if (t && t.getAttribute('title') !== title) t.setAttribute('title', title);

        var time = row.el.querySelector('.rad-chat-convo-time');
        if (time) {
            var ts = this._fmtTime(c.lastMessageAt || c.updatedAt || c.createdAt || c.startTime);
            if (time.textContent !== ts) time.textContent = ts;
        }

        // 桶/状态：驱动样式与图标（只改属性/类名，不改结构）
        var state = c.state || c.taskStatus || c.bucket || '';
        if (row.el.getAttribute('data-state') !== state) row.el.setAttribute('data-state', state);
        var bucket = c.bucket || '';
        if (row.el.getAttribute('data-bucket') !== bucket) row.el.setAttribute('data-bucket', bucket);
        var icon = row.el.querySelector('.rad-chat-convo-icon i');
        if (icon) {
            var ic = this._iconOf(c);
            if (icon.className !== ic) icon.className = ic;
        }

        // ★ T10-6 B1(2026-09-15)：状态**中文标签**（职责 6 补齐）——
        //   原实现只把 state/bucket 写进 data-state（仅样式/图标消费），流程状态对用户不可见。
        //   现补可见徽标：文案口径见 `stateLabel`（对齐旧链 `_getBpmStateLabel`）。
        //   样式复用既有 `.rad-chat-convo-status(-<state>)` 族（NlpChatInline.css，三入口页均已加载）
        //   → 不新增 CSS、不改样式文件版本；颜色与图标口径一致（草稿灰/运行蓝/暂停橙/完成绿/中止红）。
        //   空/未知状态**不建元素**（`:empty` 兜底亦可，但仍直接移除，避免出现空白徽标空壳）。
        var stEl = row.el.querySelector('.rad-chat-convo-status');
        var stTxt = stateLabel(state);
        if (stTxt) {
            if (!stEl) {
                stEl = document.createElement('span');
                var metaEl = row.el.querySelector('.rad-chat-convo-meta');
                if (metaEl) metaEl.appendChild(stEl);
            }
            var stCls = 'rad-chat-convo-status rad-chat-convo-status-' + state;
            if (stEl.className !== stCls) stEl.className = stCls;
            if (stEl.textContent !== stTxt) stEl.textContent = stTxt;
        } else if (stEl) {
            stEl.remove();
        }

        // 未读徽标（unreadMessages + unreadEvents，服务端权威）
        var unreadEl = row.el.querySelector('.cn-convo-unread');
        if (unreadEl) {
            var u = (c.unreadMessages || 0) + (c.unreadEvents || 0);
            var utxt = u ? (u > 99 ? '99+' : String(u)) : '';
            if (unreadEl.textContent !== utxt) unreadEl.textContent = utxt;
            var udisp = u ? '' : 'none';
            if (unreadEl.style.display !== udisp) unreadEl.style.display = udisp;
        }

        // 参与者 + ★ Q9（批次 C）：归属/角色徽标（`mineRole` → 可编辑/只读）与 👥N tooltip
        var partsEl = row.el.querySelector('.cn-convo-parts');
        if (partsEl) {
            var nameList = c.participantNames || [];
            var count = nameList.length || (c.participants || []).length;
            var role = c.mineRole || '';
            var roleLabel = role === 'reader' ? '只读' : (role ? '可编辑' : '');
            var txt9 = (count ? ('👥' + count) : '') + (count && roleLabel ? ' · ' : '') + roleLabel;
            if (partsEl.textContent !== txt9) partsEl.textContent = txt9;
            // 仅有 id 名单时不伪造"姓名" tooltip（无 `participantNames` 即只显示计数）
            var tip9 = nameList.length
                ? ('参与者：' + nameList.join('、') + (roleLabel ? ('（我：' + roleLabel + '）') : ''))
                : '';
            if (partsEl.getAttribute('title') !== tip9) partsEl.setAttribute('title', tip9);
            if (partsEl.classList.contains('is-reader') !== (role === 'reader')) {
                partsEl.classList.toggle('is-reader', role === 'reader');
            }
        }

        // 最近事件摘要（★ P2-7：同净化 —— 禁裸 flowId / 裸 JSON）
        var sumEl = row.el.querySelector('.cn-convo-summary');
        if (sumEl) {
            var s = this._sanitize(c.lastEventSummary || c.taskSummary || '', '');
            if (sumEl.textContent !== s) sumEl.textContent = s;
            var sdisp = s ? '' : 'none';
            if (sumEl.style.display !== sdisp) sumEl.style.display = sdisp;
        }

        // ★ 2026-10-18 当前会话选中态回填：list 重载 / 切视图后行会被复用或重建，
        //   原实现只在 `select()/highlight()` 时加一次 `active` ⇒ 刷新即丢，用户无法分辨当前会话。
        //   这里按 `_current` 幂等回填（同时补 `aria-current`，读屏可感知）。
        var isCur = (this._current === c.conversationId);
        if (row.el.classList.contains('active') !== isCur) row.el.classList.toggle('active', isCur);
        if (isCur) row.el.setAttribute('aria-current', 'true');
        else row.el.removeAttribute('aria-current');

        row.data = c;
        return row;
    };

    /** 桶 → 图标（视觉区分工作项类型） */
    ConvoList.prototype._iconOf = function (c) {
        var b = c.bucket || '';
        if (b === 'todo') return 'ri-task-line';
        if (b === 'active') return 'ri-play-circle-line';
        if (b === 'draft') return 'ri-draft-line';
        if (b === 'history') return 'ri-archive-line';
        return 'ri-chat-3-line';
    };

    /** 时间显示：今天 HH:MM，本年内 MM-DD，更早 YYYY-MM-DD */
    ConvoList.prototype._fmtTime = function (ts) {
        var n = parseInt(ts, 10);
        if (!n || isNaN(n)) return '';
        var d = new Date(n);
        if (isNaN(d.getTime())) return String(ts);
        var now = new Date();
        var p2 = function (x) { return (x < 10 ? '0' : '') + x; };
        if (d.toDateString() === now.toDateString()) return p2(d.getHours()) + ':' + p2(d.getMinutes());
        if (d.getFullYear() === now.getFullYear()) return p2(d.getMonth() + 1) + '-' + p2(d.getDate());
        return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    };

    ConvoList.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    ConvoList.prototype._remove = function (id) {
        this._closeMenu();
        var row = this._rows[id];
        if (!row) return;
        row.el.remove();
        delete this._rows[id];
        if (this._current === id) this._current = '';
    };

    /* ---------------- 局部更新（im_shell_update 等） ---------------- */
    ConvoList.prototype.patch = function (convoId, fields) {
        var row = this._rows[convoId];
        if (!row) return this;
        var merged = {};
        for (var k in row.data) if (Object.prototype.hasOwnProperty.call(row.data, k)) merged[k] = row.data[k];
        for (var k2 in fields) if (Object.prototype.hasOwnProperty.call(fields, k2) && fields[k2] !== undefined) merged[k2] = fields[k2];
        this._patchRow(row, merged);
        return this;
    };

    /**
     * ★ 2026-09-23 深链定位：仅同步「选中态」（不触发 onSelect → 不重复拉历史、不重复订阅）。
     * 场景：从钉钉消息深链打开 `?conversationId=` 时，App.selectConversation 已完成内容切换，
     * 但侧栏行由列表异步渲染，需要本方法补高亮（渲染期也会按 `_current` 回填，见 `_patchRow`）。
     */
    ConvoList.prototype.highlight = function (id) {
        if (!id) return this;
        var prev = this._rows[this._current];
        if (prev) { prev.el.classList.remove('active'); prev.el.removeAttribute('aria-current'); }
        this._current = id;
        var cur = this._rows[id];
        if (cur) { cur.el.classList.add('active'); cur.el.setAttribute('aria-current', 'true'); }
        return this;
    };

    ConvoList.prototype.select = function (id) {
        if (!id) return this;
        var prev = this._rows[this._current];
        if (prev) { prev.el.classList.remove('active'); prev.el.removeAttribute('aria-current'); }
        this._current = id;
        var cur = this._rows[id];
        if (cur) { cur.el.classList.add('active'); cur.el.setAttribute('aria-current', 'true'); }
        this.markRead(id);                       // ★ G3-1：进入会话即标记已读（阅读游标抬升）
        this.h.onSelect && this.h.onSelect(id);
        return this;
    };

    /** 标记已读：POST /conversations/{id}/read → 成功后本地清零未读徽标（不重排） */
    ConvoList.prototype.markRead = function (id) {
        var self = this;
        var row = this._rows[id];
        var unread = row && row.data ? ((row.data.unreadMessages || 0) + (row.data.unreadEvents || 0)) : 0;
        if (!unread) return this;               // 无未读不打扰后端
        this._json('POST', BASE + '/conversations/' + encodeURIComponent(id) + '/read', {}, function (r, st) {
            if (st === 200) self.patch(id, { unreadMessages: 0, unreadEvents: 0 });
        });
        return this;
    };

    ConvoList.prototype.current = function () { return this._current; };

    /* ---------------- 新建 ---------------- */
    ConvoList.prototype.newConversation = function () {
        var self = this;
        // ★ T16(2026-09-16)：随创建请求下发入口 profile（权威粘性键）→ 新会话出生即绑定能力域
        /**
         * ★ M-10：新建会话时把**当前打开的流程定义ID**一并落库（`h.processDefId` 由页面注入；
         * 后端 `CreateConversationRequestDTO.processDefId` 已支持）⇒ 会话与流程一一对应，
         * worklist 回读 `processDefId` 即可按流程展开会话列表。未注入 provider 时不带该字段（行为不变）。
         */
        var body = { workMode: this.h.workMode || 'business', entryProfile: this.h.entryProfile || '' };
        if (typeof this.h.processDefId === 'function') {
            try { var _pid = this.h.processDefId(); if (_pid) body.processDefId = _pid; } catch (e) { /* provider 异常不阻断新建 */ }
        }
        this._json('POST', BASE + '/createConversation', body, function (r, st) {
            if (r && r.success && r.conversation) {
                var c = r.conversation;
                if (!c.processDefId && body.processDefId) c.processDefId = body.processDefId;   // 后端回包缺该字段时以请求为准
                if (!self._rows[c.conversationId]) {
                    var row = self._create(c);
                    self._patchRow(row, c);
                    self.el.insertBefore(row.el, self.el.firstChild);   // ★ 新建置顶
                    self._order.unshift(c.conversationId);
                }
                self.select(c.conversationId);
                self.h.onNew && self.h.onNew(c);
                return;
            }
            // 服务端不可用 → 本地草稿会话（与旧行为一致）
            var localId = 'local_' + Date.now();
            var local = { conversationId: localId, title: '新对话', createdAt: Date.now(), processDefId: body.processDefId || '' };
            var rowL = self._create(local);
            self._patchRow(rowL, local);
            self.el.insertBefore(rowL.el, self.el.firstChild);       // ★ 新建置顶
            self._order.unshift(localId);
            self.select(localId);
            self.h.onNew && self.h.onNew(local);
        });
        return this;
    };

    /* ---------------- ⋯ 菜单（自建，无原生弹窗） ---------------- */
    ConvoList.prototype._closeMenu = function () {
        if (this._menu) { this._menu.remove(); this._menu = null; }
    };

    ConvoList.prototype._toggleMenu = function (id) {
        if (this._menu && this._menu.getAttribute('data-for') === id) { this._closeMenu(); return; }
        this._closeMenu();
        var row = this._rows[id];
        if (!row) return;
        var self = this;
        var menu = document.createElement('div');
        menu.className = 'cn-convo-menu';
        menu.setAttribute('data-for', id);
        // ★ G3-1：按服务端授权渲染操作（availableOperations / canDelete 为权威）
        var ops = (row.data && row.data.availableOperations) || null;
        var allow = function (name) { return !ops || ops.indexOf(name) >= 0; };
        var canDelete = row.data ? (row.data.canDelete !== false) : true;
        var items = '';
        if (allow('rename')) items += '<div class="cn-convo-menu-item" data-act="rename"><i class="ri-edit-line"></i> 重命名</div>';
        if (allow('export')) items += '<div class="cn-convo-menu-item" data-act="export"><i class="ri-download-2-line"></i> 导出</div>';
        // ★ R2-1/R2-2/R2-3：协作发起侧（委托/分享/退出）—— 显隐由服务端 availableOperations 授权位决定
        if (allow('delegate')) items += '<div class="cn-convo-menu-item" data-act="delegate"><i class="ri-user-shared-line"></i> 委托办理</div>';
        if (allow('share')) items += '<div class="cn-convo-menu-item" data-act="share"><i class="ri-share-forward-line"></i> 分享会话</div>';
        if (allow('leave')) items += '<div class="cn-convo-menu-item" data-act="leave"><i class="ri-logout-box-r-line"></i> 退出协作</div>';
        if (allow('delete') && canDelete) items += '<div class="cn-convo-menu-item danger" data-act="delete"><i class="ri-delete-bin-6-line"></i> 删除</div>';
        menu.innerHTML = items || '<div class="cn-convo-menu-item" style="cursor:default;color:#6b7280">无可用操作</div>';
        menu.addEventListener('click', function (e) {
            var it = e.target.closest && e.target.closest('[data-act]');
            if (!it) return;
            e.stopPropagation();
            var act = it.getAttribute('data-act');
            self._closeMenu();
            if (act === 'rename') self._startRename(id);
            else if (act === 'export') self._export(id);
            else if (act === 'share') self._share(id);
            else if (act === 'delegate') self._delegate(id);
            else if (act === 'leave') self._confirmLeave(id);
            else if (act === 'delete') self._confirmDelete(id);
        });
        row.el.appendChild(menu);
        this._menu = menu;
    };

    /* ---------------- 重命名（行内输入） ---------------- */
    ConvoList.prototype._startRename = function (id) {
        var row = this._rows[id];
        if (!row) return;
        var holder = row.el.querySelector('.rad-chat-convo-title');
        if (!holder || holder.querySelector('input')) return;
        var old = holder.textContent || '';
        holder.innerHTML = '<input class="cn-convo-rename" type="text">';
        var input = holder.querySelector('input');
        input.value = old;
        input.focus();
        input.select();
        var self = this;
        var done = false;
        var commit = function () {
            if (done) return; done = true;
            var v = (input.value || '').trim();
            holder.textContent = old;
            if (!v || v === old) return;
            self.rename(id, v);
        };
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            else if (e.key === 'Escape') { done = true; holder.textContent = old; }
        });
        input.addEventListener('blur', commit);
    };

    ConvoList.prototype.rename = function (id, title) {
        var self = this;
        var row = this._rows[id];
        var pid = row && row.data ? row.data.processInstId : '';
        // ★ 2026-09-22：登记**人工重命名** —— 自动命名（applyTitle）不得覆盖人工意图
        (this._manualRenames = this._manualRenames || {})[id] = title;
        this._json('PUT', BASE + '/conversations/' + encodeURIComponent(id) + '/rename',
            { title: title, processInstId: pid }, function (r, st) {
                if (r && r.success !== false) {
                    self.patch(id, { title: title });
                    self._toast(id, '已重命名');
                } else {
                    self._toast(id, '重命名失败(' + st + ')');
                }
            });
        return this;
    };

    /** ★ 2026-09-22：该会话是否被**人工**重命名过（自动命名据此让位） */
    ConvoList.prototype.isManuallyRenamed = function (id) {
        return !!(this._manualRenames && this._manualRenames[id]);
    };

    /**
     * ★ 2026-09-22：**自动命名**（非人工操作）——静默落地 + 刷新列表行标题。
     *
     * 与 `rename()` 的差别（后者服务人工重命名交互）：
     *   ① 不弹 toast（自动命名不是用户动作，弹提示反而打扰）；
     *   ② 行不存在（会话尚未入壳，如 local_ 前缀会话）也照常请求——
     *      服务端落库后由 worklist 刷新回读，不因"当前视图没有该行"而放弃命名；
     *   ③ 失败仅 console.warn，不改变列表任何既有状态。
     */
    ConvoList.prototype.applyTitle = function (id, title) {
        var self = this;
        if (!id || !title) return this;
        var row = this._rows[id];
        var pid = row && row.data ? row.data.processInstId : '';
        this._json('PUT', BASE + '/conversations/' + encodeURIComponent(id) + '/rename',
            { title: title, processInstId: pid }, function (r, st) {
                if (r && r.success !== false) {
                    self.patch(id, { title: title });      // 行不存在时 patch 静默返回（不重建/不重排）
                    console.info('[ChatNext.Convo] 会话标题已自动命名: ' + id + ' → ' + title);
                } else {
                    console.warn('[ChatNext.Convo] 自动命名失败(' + st + '): ' + id);
                }
            });
        return this;
    };

    /* ---------------- 删除（内联二次确认 + ★ T10-6 B6 拦截提示） ---------------- */

    /**
     * ★ T10-6 B6(2026-09-15)：删除**本地前置判定**（命中即不发请求）。
     *
     * 旧链口径对照：
     *   · `NlpChatInline.js#L544-549`（列表点击分支）与 `#L906-912`（溢出菜单分支）——
     *     菜单项 `data-can-delete === 'false'` → 直接 `_showDeleteBlockedTip`，**不发请求**；
     *   · `NlpChatInlineNetwork.js#L1134-1137` —— `state` 非空且 ∉ {notRunning, notStarted} → 提示，**不发请求**。
     * 后端同规则（`StudioChatConversationController#deleteConversationWithUser` L1711-1741：仅
     * `notRunning`/`notStarted` 放行；`processInstId` 存在但状态不可确认 → 保守拒绝）。
     *
     * 判定依据（与服务端授权位/后端校验逐条对齐）：
     *   ① `canDelete === false`（服务端 `enrichConversationBucket` 派生：active/todo 桶）→ 拦；
     *   ② `state` ∈ {notRunning, notStarted} 或为空 → 放行；
     *   ③ 其余已知 `state`（running/suspended/completed/closed/aborted/terminated/…）→ 拦；
     *   ④ `state` 未知但带 `processInstId` → 拦（与后端保守拒绝同口径，避免必然失败的往返）。
     *
     * @param {Object} d 行数据（worklist ConversationListItemDTO）
     * @returns {{blocked:boolean, reason:string}} reason=可直接展示的中文提示（非命中时为空串）
     */
    ConvoList.prototype._deleteGuard = function (d) {
        d = d || {};
        var st = d.state || d.taskStatus || '';
        var pid = d.processInstId || '';
        var label = stateLabel(st);
        var msgInFlow = '已进入流程流转，需先结束或归档后才能删除；仅草稿会话可删除。';
        if (d.canDelete === false) {
            return { blocked: true, reason: label ? ('该会话正处于「' + label + '」状态，' + msgInFlow) : msgInFlow };
        }
        if (st && st !== 'notRunning' && st !== 'notStarted') {
            return {
                blocked: true,
                reason: label ? ('该会话正处于「' + label + '」状态，' + msgInFlow)
                    : ('该会话当前状态「' + st + '」不可删除，' + msgInFlow)
            };
        }
        if (!st && pid) {
            return { blocked: true, reason: '该会话已关联流程实例（processInstId），需先结束或归档后才能删除。' };
        }
        return { blocked: false, reason: '' };
    };

    /**
     * ★ T10-6 B6(2026-09-15)：删除拦截提示（替代旧链 `_showDeleteBlockedTip` 的
     *   `toast → _appendMessage → alert` 降级链；本项目**禁止原生弹窗**，故止于"行内提示 + console.warn"）。
     * 呈现：行存在 → **行内**（`cn-convo-del-tip`，随行定位）；行不存在/已移除 → 退化为**列表顶部**条
     *   （`cn-convo-del-tip-global`，sticky）。
     * 消失：4s 自动移除；并提供 ✕ 手动关闭。
     * 去刷屏：`_tipEl` 单例 —— 新提示先移除上一条，任何时刻全列表只有一条。
     * 异常不静默：调用方（`remove`）同步 `console.warn`。
     */
    ConvoList.prototype._tip = function (id, msg) {
        if (!this.el) return this;
        var self0 = this;
        var row = this._rows[id];
        if (this._tipEl && this._tipEl.parentElement) this._tipEl.remove();
        var t = document.createElement('div');
        t.className = 'cn-convo-del-tip' + (row ? '' : ' cn-convo-del-tip-global');
        var ic = document.createElement('i');
        ic.className = 'ri-error-warning-line';
        var tx = document.createElement('span');
        tx.className = 'cn-convo-del-tip-t';
        tx.textContent = msg;                       // ★ 不用 innerHTML：文案可能来自服务端
        var x = document.createElement('span');
        x.className = 'cn-convo-del-tip-x';
        x.setAttribute('role', 'button');
        x.setAttribute('title', '关闭');
        x.textContent = '✕';
        t.appendChild(ic);
        t.appendChild(tx);
        t.appendChild(x);
        t.addEventListener('click', function (e) {
            e.stopPropagation();                    // 不触发行选中
            if (e.target === x) { t.remove(); if (self0._tipEl === t) self0._tipEl = null; }
        });
        if (row) row.el.appendChild(t);
        else this.el.insertBefore(t, this.el.firstChild);
        this._tipEl = t;
        setTimeout(function () { if (t.parentElement) t.remove(); if (self0._tipEl === t) self0._tipEl = null; }, 4000);
        return this;
    };

    /**
     * ★ T10-6 B6(2026-09-15)：DELETE 专用请求 —— 与 `_json` 的**唯一差异**：非 200 也解析响应体，
     *   以便把服务端拒绝原因（`{success:false,error,state}`，见 DeleteConversationResponseDTO）如实呈现。
     *   不改 `_json`（rename/share/leave 依赖其"非 200 → null"语义）。
     */
    ConvoList.prototype._del = function (url, cb) {
        var xhr = new XMLHttpRequest();
        xhr.open('DELETE', url, true);
        xhr.setRequestHeader('Content-Type', 'application/json');   // 与原 `_json` 请求头保持一致
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var j = null;
            try { j = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON → 无原因可呈现 */ }
            cb(j, xhr.status);
        };
        xhr.send();
    };

    ConvoList.prototype._confirmDelete = function (id) {
        var row = this._rows[id];
        if (!row) return;
        if (row.el.querySelector('.cn-convo-menu-confirm')) return;
        var self = this;
        var box = document.createElement('div');
        box.className = 'cn-convo-menu cn-convo-menu-confirm';
        box.style.top = 'auto'; box.style.bottom = '8px';
        box.innerHTML = '<div class="cn-convo-menu-item" style="cursor:default;color:#6b7280">确认删除该对话？</div>' +
                        '<div class="cn-convo-menu-item danger" data-act="ok"><i class="ri-delete-bin-6-line"></i> 删除</div>' +
                        '<div class="cn-convo-menu-item" data-act="cancel">取消</div>';
        box.addEventListener('click', function (e) {
            var it = e.target.closest && e.target.closest('[data-act]');
            if (!it) return;
            e.stopPropagation();
            var act = it.getAttribute('data-act');
            box.remove();
            if (act === 'ok') self.remove(id);
        });
        row.el.appendChild(box);
    };

    ConvoList.prototype.remove = function (id) {
        var self = this;
        var row = this._rows[id];
        var d = (row && row.data) || {};
        // ★ T10-6 B6(2026-09-15)：(a) 本地前置拦截 —— 命中则**不发请求**，就地提示 + console.warn
        var guard = this._deleteGuard(d);
        if (guard.blocked) {
            console.warn('[ChatNext.ConvoList] 删除被拦截（本地前置）：' + guard.reason + '；convoId=' + id);
            this._tip(id, guard.reason);
            return this;
        }
        var pid = d.processInstId;
        var url = BASE + '/conversations/' + encodeURIComponent(id) + (pid ? ('?processInstId=' + encodeURIComponent(pid)) : '');
        this._del(url, function (r, st) {
            // (c) 成功：按现状移除该行（无额外特效）
            if ((st === 200 || st === 204) && r && r.success !== false) {
                self._remove(id);
                if (self.h.onDeleted) self.h.onDeleted(id);
                return;
            }
            // ★ T10-6 B6(2026-09-15)：(b) 服务端拒绝 —— **行保留** + 可见提示（含服务端原因，取不到则通用文案）+ console.warn
            var reason = (r && (r.error || r.message)) || '';
            var label = stateLabel((r && r.state) || d.state || '');
            var msg = reason || (label
                ? ('该会话正处于「' + label + '」状态，已进入流程流转，不允许删除；仅草稿会话可删除。')
                : ('删除失败（HTTP ' + st + '），服务端未返回原因，请稍后重试。'));
            console.warn('[ChatNext.ConvoList] 删除被服务端拒绝：HTTP=' + st + ' ' + msg + '；convoId=' + id);
            self._tip(id, msg);
        });
        return this;
    };

    /* ---------------- 导出 ---------------- */
    ConvoList.prototype._export = function (id) {
        var url = BASE + '/conversations/' + encodeURIComponent(id) + '/export';
        var self = this;
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.responseType = 'blob';
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            if (xhr.status === 200) {
                try {
                    var blob = xhr.blob;
                    var a = document.createElement('a');
                    a.href = URL.createObjectURL(blob);
                    a.download = 'conversation-' + String(id).slice(0, 12) + '.json';
                    document.body.appendChild(a);
                    a.click();
                    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
                    self._toast(id, '已导出');
                } catch (e) { self._toast(id, '导出失败'); }
            } else {
                self._toast(id, '导出失败(' + xhr.status + ')');
            }
        };
        xhr.send();
        return this;
    };

    /* ---------------- ★ R2-1 分享会话（选人 → POST participants） ---------------- */
    ConvoList.prototype._share = function (id) {
        var row = this._rows[id];
        if (!row) return this;
        var d = row.data || {};
        var self = this;
        this._closeMenu();
        if (!(global.ChatNext && global.ChatNext.MemberPicker)) { this._toast(id, '人员选择器未加载'); return this; }
        global.ChatNext.MemberPicker.open({
            mode: 'multi', icon: 'ri-share-forward-line',
            title: '分享会话「' + (d.title || id) + '」',
            sceneGroupId: d.sceneGroupId || '',
            joined: d.participants || [],
            sendLabel: '分享',
            onConfirm: function (users, role) {
                var ids = users.map(function (u) { return u.id; });
                self._json('POST', BASE + '/conversations/' + encodeURIComponent(id) + '/participants',
                    { userIds: ids, role: role }, function (r, st) {
                        if (r && r.success !== false) {
                            // ★ 兼容 IM 未启用时的降级响应（degraded/mode=local-registry）
                            var msg = r.degraded
                                ? ('已写入本地参与者（' + (r.message || 'IM 未启用') + '）')
                                : ('已分享给 ' + ((r.shared || ids).length) + ' 人');
                            if (r.failed && r.failed.length) msg += '，失败 ' + r.failed.length + ' 人';
                            self._toast(id, msg);
                            self.load();                    // 参与者/未读变化 → 刷新（键控复用，不闪屏）
                        } else {
                            self._toast(id, '分享失败：' + ((r && (r.error || r.message)) || ('HTTP ' + st)));
                        }
                    });
            }
        });
        return this;
    };

    /* ---------------- ★ R2-2 委托办理（单选 → App 统一走 /human-op） ---------------- */
    ConvoList.prototype._delegate = function (id) {
        var row = this._rows[id];
        if (!row) return this;
        var d = row.data || {};
        var self = this;
        this._closeMenu();
        // 前置校验（对齐旧 _delegateConversation#L1237-L1244）
        if (!d.processInstId) { this._toast(id, '该会话无进行中的流程活动，不可委托'); return this; }
        if (!d.activityDefId && !d.activityId) { this._toast(id, '缺少当前活动信息，请打开会话后在流程面板内委托'); return this; }
        if (!(global.ChatNext && global.ChatNext.MemberPicker)) { this._toast(id, '人员选择器未加载'); return this; }
        global.ChatNext.MemberPicker.open({
            mode: 'single', icon: 'ri-user-shared-line',
            title: '委托办理「' + (d.title || id) + '」',
            sceneGroupId: d.sceneGroupId || '',
            hint: '选择一位受托人，转办后其 worklist 出现待办',
            sendLabel: '委托',
            onConfirm: function (users) {
                if (self.h.onDelegate) self.h.onDelegate(id, d, users[0].id);
                else self._toast(id, '流程模块未接入，无法委托');
            }
        });
        return this;
    };

    /* ---------------- ★ R2-3 退出协作（内联确认 → POST leave） ---------------- */
    ConvoList.prototype._confirmLeave = function (id) {
        var row = this._rows[id];
        if (!row || row.el.querySelector('.cn-convo-menu-confirm')) return this;
        var self = this;
        var box = document.createElement('div');
        box.className = 'cn-convo-menu cn-convo-menu-confirm';
        box.style.top = 'auto'; box.style.bottom = '8px';
        box.innerHTML = '<div class="cn-convo-menu-item" style="cursor:default;color:#6b7280">退出后将不再收到该会话消息</div>' +
                        '<div class="cn-convo-menu-item danger" data-act="ok"><i class="ri-logout-box-r-line"></i> 退出协作</div>' +
                        '<div class="cn-convo-menu-item" data-act="cancel">取消</div>';
        box.addEventListener('click', function (e) {
            var it = e.target.closest && e.target.closest('[data-act]');
            if (!it) return;
            e.stopPropagation();
            var act = it.getAttribute('data-act');
            box.remove();
            if (act === 'ok') self.leave(id);
        });
        row.el.appendChild(box);
        return this;
    };

    /** 退出协作：POST /conversations/{id}/leave（owner 不可离席；IM 未启用时后端返回 error） */
    ConvoList.prototype.leave = function (id) {
        var self = this;
        this._json('POST', BASE + '/conversations/' + encodeURIComponent(id) + '/leave', {}, function (r, st) {
            if (r && r.success) {
                self._remove(id);                  // 先移行（提示自动退化为列表顶部全局位，避免随行一起被删）
                self._toast(id, '已退出协作');
                if (self.h.onLeft) self.h.onLeft(id);
                else if (self.h.onDeleted) self.h.onDeleted(id);
            } else {
                self._toast(id, '退出失败：' + ((r && r.error) || ('HTTP ' + st)));
            }
        });
        return this;
    };

    /* ---------------- 行内提示（替代原生 alert） ---------------- */
    ConvoList.prototype.toast = function (id, msg) { return this._toast(id, msg); };

    ConvoList.prototype._toast = function (id, msg) {
        var row = this._rows[id];
        // ★ R2：行不存在（如被邀请会话尚未入列表 / 退出后已移除）→ 退化为列表顶部全局提示，保证反馈可见
        var host = row ? row.el : this.el;
        if (!host) return;
        var old = host.querySelector('.cn-convo-toast');
        if (old) old.remove();
        var t = document.createElement('div');
        t.className = 'cn-convo-toast' + (row ? '' : ' cn-convo-toast-global');
        t.textContent = msg;
        if (row) host.appendChild(t);
        else host.insertBefore(t, host.firstChild);
        setTimeout(function () { if (t.parentElement) t.remove(); }, row ? 2200 : 4000);
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.ConvoList = ConvoList;
    // ★ T10-6 B1(2026-09-15)：纯函数导出（便于断言/复用；不改 ConvoList 实例行为）
    ConvoList.stateLabel = stateLabel;
})(window);
