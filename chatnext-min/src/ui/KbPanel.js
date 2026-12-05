/**
 * chatnext/ui/KbPanel.js — KB 管理抽屉（T8-1 增量 UI）
 *
 * 定位：由 Agent Profile 的 `kbEntry` 开关控制（见 App.js 装配），
 *      `dev-agent` / `finance-agent` 入口页顶栏触发按钮打开同一浮层。
 * 数据面（均为既存 REST，未改后端；②③ 为 T8-1，④ 为 T8-2）：
 *   GET  /api/v1/knowledge/bases[?keyword&category&tierKey&ownerId]
 *   GET  /api/v1/knowledge/bases/{kbId}/documents
 *   POST /api/v1/knowledge/search  { query, kbIds?, conversationId?, sceneId?, topK?, threshold?, searchType? }
 *   ---- T8-2 候选池审核闸门 ----
 *   GET  /api/v1/knowledge/candidates[?state&kbId]   （state 缺省=PENDING；PENDING/APPROVED/REJECTED/PUBLISHED/EXPIRED）
 *   POST /api/v1/knowledge/candidates/{candidateId}/review   { action:'approve'|'reject', comment?, kbId?, modifiedFields? }
 *        · modifiedFields 服务端仅应用 title/content/summary/tags，其余忽略
 *   POST /api/v1/knowledge/candidates/{candidateId}/publish  { reviewer? }  → { document:{docId,...}, candidate }
 * 视图（同一面板内 Tab 切换，避免多浮层互相遮挡）：
 *   ① 知识库   —— 左：KB 卡片（名称/分类/文档数/索引状态/更新时间）；右：该 KB 的文档列表（质量分/引用次数）
 *   ② 文档详情 —— 选中文档的元信息 + 血缘 lineage（结构化原文可见）+ contentPreview
 *   ③ 检索     —— 关键词 → /search；结果可点击展开完整片段
 *   ④ 审核     —— 候选队列（默认 PENDING）：状态过滤 + dedupInfo 去重提示 + 采纳/修订/拒绝（一律卡片内联二段确认）；
 *                APPROVED 候选可「发布」为文档，发布后可一键跳「检索」页用候选标题验证可见性
 * 约束：ES5 / 无框架 / 自建 DOM；禁止原生弹窗（alert/confirm）；所有 catch 均 console.error 且界面留可见错误行。
 * 说明：本地嵌入为测试替身 → score 绝对值极低（≈0.02），故检索固定 threshold=0.0。
 *
 * @since T8-1 (2026-09-15) 三页签：知识库 / 文档详情 / 检索
 * @since T8-2 (2026-09-15) 第四页签：审核（候选队列 → 采纳/修订/拒绝 → 发布 → 检索验证）
 */
(function (global) {
    'use strict';

    var API = '/api/v1/knowledge';
    var DEFAULT_TOPK = 5;

    /** ★ T8-2：候选状态机取值（与后端 KnowledgeCandidate.STATE_* 一致） */
    var CAND_STATES = ['PENDING', 'APPROVED', 'REJECTED', 'PUBLISHED', 'EXPIRED'];

    var TABS = [
        { id: 'bases',  label: '知识库' },
        { id: 'detail', label: '文档详情' },
        { id: 'search', label: '检索' },
        { id: 'review', label: '审核' }
    ];

    function KbPanel(container, options) {
        this.el = container;
        this.options = options || {};
        this._visible = false;
        this._tab = 'bases';
        this._bases = null;          // 知识库清单（null = 未加载）
        this._curKbId = '';          // 当前选中的知识库
        this._docs = null;           // 当前知识库的文档清单
        this._doc = null;            // 当前文档（详情视图）
        this._q = '';                // 检索关键词
        this._topK = DEFAULT_TOPK;
        // ★ T8-1(2026-09-15)：相似度阈值可调。默认 0（不过滤，按相似度排序取 topK）——
        //   本地嵌入为测试替身、score 绝对值极低（≈0.02），沿用产品默认 0.7 会恒空；
        //   调高阈值即可复现「未检索到相关知识」空态（生产接真实 embedding 后建议 0.3~0.7）。
        this._threshold = (options && typeof options.threshold === 'number') ? options.threshold : 0;
        this._hits = null;           // 检索结果
        this._hitMeta = null;        // { topSimilarity, note, kbAvail }
        this._expanded = -1;         // 展开的检索结果下标
        this._busy = '';             // 'bases' | 'docs' | 'search' | 'cands' | 'review' | 'publish'
        this._err = '';              // 界面可见错误行
        // ★ T8-2：审核页签状态
        this._candState = 'PENDING'; // 候选状态过滤（'' = 全部；空串后端会回落 PENDING，故「全部」用多状态并集实现）
        this._cands = null;          // 候选清单（null = 未加载）
        this._candConfirm = null;    // 二段确认态 {act:'approve'|'reject'|'publish', id, title}
        this._candEdit = '';         // 正在修订的 candidateId（'' = 无）
        this._candNotice = '';       // 操作成功提示（界面可见）
        this._lastPub = null;        // 最近一次发布 {docId, title, candidateId} → 供「到检索页验证」
        if (!this.el || typeof this.el.appendChild !== 'function') {
            // 容器缺失/不可用 → 显式报错（不静默）：面板不可用，后续调用为无副作用空操作
            console.error('[ChatNext.KbPanel] 构造失败：container 为空或不是 DOM 节点，KB 管理面板不可用');
            this._broken = true;
            return;
        }
        this._init();
    }

    KbPanel.prototype._init = function () {
        if (this.el.getAttribute('data-init') === '1') return;
        this.el.setAttribute('data-init', '1');
        this.el.innerHTML =
            '<div class="cn-kb-head"><i class="ri-book-2-line"></i> 知识库管理' +
              '<span class="cn-kb-stat"></span>' +
              '<span class="cn-kb-close" title="关闭">×</span></div>' +
            '<div class="cn-kb-tabs"></div>' +
            '<div class="cn-kb-body"></div>';
        this._tabBox = this.el.querySelector('.cn-kb-tabs');
        this._body = this.el.querySelector('.cn-kb-body');
        this._stat = this.el.querySelector('.cn-kb-stat');
        var self = this;
        this.el.addEventListener('click', function (e) { self._onClick(e); });
        this.el.addEventListener('input', function (e) {
            if (e.target && e.target.id === 'cn-kb-q') self._q = String(e.target.value || '');
            if (e.target && e.target.id === 'cn-kb-th') {
                var v = parseFloat(String(e.target.value || ''));
                if (!isNaN(v) && v >= 0) self._threshold = v;
            }
        });
        this.el.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && e.target && e.target.id === 'cn-kb-q') {
                e.preventDefault();
                self._search();
            }
        });
        this._render();
    };

    /* ==================== 开关 / 刷新 ==================== */

    KbPanel.prototype.isOpen = function () { return !!this._visible; };

    KbPanel.prototype.open = function () {
        if (this._broken) return this;
        this._visible = true;
        if (this.el) this.el.style.display = 'block';
        if (!this._bases && this._busy !== 'bases') this._loadBases();   // 首次打开才拉数据
        return this;
    };

    KbPanel.prototype.close = function () {
        this._visible = false;
        if (this.el) this.el.style.display = 'none';
        if (this.options.onClose) {
            try { this.options.onClose(); } catch (e) { console.error('[ChatNext.KbPanel] onClose 回调异常', e); }
        }
        return this;
    };

    KbPanel.prototype.toggle = function () {
        return this._visible ? this.close() : this.open();
    };

    /**
     * ★ T11(2026-09-16)：按指定页签打开（供入口页快捷卡的**本地动作**调用）。
     *
     * 使用场景：dev-agent 页「知识库检索」卡 → `search` 页签、「知识库维护」卡 → `review` 页签。
     * 与 `toggle()` 的差异：先定位页签再打开，并懒加载该页签数据（口径与 `_onClick` 的
     * `data-kb-act="tab"` 分支一致，不新增数据路径）。
     *
     * 未登记的页签**显式告警**并保持当前页签（不静默丢弃，便于 profile 拼写错误时定位）。
     *
     * @param {string} tabId bases | detail | search | review
     */
    KbPanel.prototype.openTab = function (tabId) {
        var valid = false;
        for (var i = 0; i < TABS.length; i++) { if (TABS[i].id === tabId) { valid = true; break; } }
        if (!valid) {
            console.warn('[ChatNext.KbPanel] openTab 收到未知页签：' + tabId +
                '（可选：' + TABS.map(function (t) { return t.id; }).join('/') + '）');
        } else {
            this._tab = tabId;
            this._err = '';
        }
        this.open();                                  // 内含 display 切换与 bases 懒加载
        if (this._broken) return this;
        if (this._tab === 'review' && !this._cands) this._loadCandidates();
        this._render();
        return this;
    };

    /** 刷新当前页签数据（错误行同时清空） */
    KbPanel.prototype.refresh = function () {
        if (this._broken) return this;
        this._err = '';
        this._candNotice = '';
        if (this._tab === 'search' && this._q) this._search();
        else if (this._tab === 'review') this._loadCandidates();
        else if (this._tab === 'detail' && this._curKbId) this._loadDocs();
        else this._loadBases();
        return this;
    };

    /* ==================== 数据 ==================== */

    KbPanel.prototype._api = function (method, url, body) {
        var opt = { method: method, credentials: 'same-origin' };
        if (body !== undefined) {
            opt.headers = { 'Content-Type': 'application/json' };
            opt.body = JSON.stringify(body);
        }
        return fetch(API + url, opt).then(function (r) {
            return r.json().then(function (j) {
                // 实测：后端成功体为 {success:true,...}；同时兼容 {status:"ok"} 形态
                var failed = j && (j.success === false || j.status === 'error');
                if (!r.ok || failed) {
                    var msg = (j && (j.error || j.message || j.note)) || '服务端未返回说明';
                    throw new Error('HTTP ' + r.status + (failed ? ' success=false' : '') + '（' + msg + '）');
                }
                return j;
            });
        });
    };

    KbPanel.prototype._loadBases = function () {
        var self = this;
        this._busy = 'bases';
        this._err = '';
        this._render();
        return this._api('GET', '/bases').then(function (res) {
            self._busy = '';
            self._bases = (res && res.items) || [];
            self._render();
        }).catch(function (e) {
            self._busy = '';
            self._err = '知识库列表加载失败：' + (e && e.message ? e.message : String(e));
            console.error('[ChatNext.KbPanel] GET /bases 失败', e);
            self._render();
        });
    };

    KbPanel.prototype._openKb = function (kbId) {
        if (!kbId) { console.error('[ChatNext.KbPanel] 打开知识库失败：kbId 为空'); return this; }
        this._curKbId = kbId;
        this._docs = null;
        this._doc = null;
        return this._loadDocs();
    };

    KbPanel.prototype._loadDocs = function () {
        var self = this;
        if (!this._curKbId) return this;
        this._busy = 'docs';
        this._err = '';
        this._render();
        return this._api('GET', '/bases/' + encodeURIComponent(this._curKbId) + '/documents').then(function (res) {
            self._busy = '';
            self._docs = (res && res.items) || [];
            self._render();
        }).catch(function (e) {
            self._busy = '';
            self._err = '文档列表加载失败（' + self._curKbId + '）：' + (e && e.message ? e.message : String(e));
            console.error('[ChatNext.KbPanel] GET /bases/{kbId}/documents 失败', e);
            self._render();
        });
    };

    KbPanel.prototype._search = function () {
        var self = this;
        var q = String(this._q || '').trim();
        if (!q) {
            this._err = '请输入检索关键词';
            this._render();
            return this;
        }
        this._busy = 'search';
        this._err = '';
        this._expanded = -1;
        this._render();
        // 本地嵌入为测试替身：score 绝对值极低，默认 threshold=0（不过滤）；阈值可在界面调整
        return this._api('POST', '/search', { query: q, topK: this._topK || DEFAULT_TOPK, threshold: this._threshold })
            .then(function (res) {
                self._busy = '';
                self._hits = (res && res.items) || [];
                self._hitMeta = {
                    total: (res && res.total) || self._hits.length,
                    topSimilarity: res ? res.topSimilarity : null,
                    note: (res && res.note) || '',
                    kbAvail: res ? res.knowledgeServiceAvailable : undefined
                };
                self._render();
            }).catch(function (e) {
                self._busy = '';
                self._hits = null;
                self._err = '检索请求失败：' + (e && e.message ? e.message : String(e));
                console.error('[ChatNext.KbPanel] POST /search 失败', e);
                self._render();
            });
    };

    /* ---------- ★ T8-2 候选池（审核队列） ---------- */

    /**
     * 拉取候选队列。
     *
     * <p>后端口径：`state` 缺省（含空串）= PENDING，**没有"全部"语义**，
     * 因此「全部」筛选由前端并发取 5 个状态后按 candidateId 去重、按 createdAt 倒序合并。</p>
     */
    KbPanel.prototype._loadCandidates = function () {
        var self = this;
        var state = this._candState;
        this._busy = 'cands';
        this._err = '';
        this._candConfirm = null;
        this._candEdit = '';
        this._render();

        var reqs;
        if (state) {
            reqs = [this._api('GET', '/candidates?state=' + encodeURIComponent(state))];
        } else {
            reqs = [];
            for (var i = 0; i < CAND_STATES.length; i++) {
                reqs.push(this._api('GET', '/candidates?state=' + encodeURIComponent(CAND_STATES[i])));
            }
        }

        return Promise.all(reqs).then(function (resList) {
            self._busy = '';
            var items = [];
            var seen = {};
            for (var i = 0; i < resList.length; i++) {
                var arr = (resList[i] && resList[i].items) || [];
                for (var j = 0; j < arr.length; j++) {
                    var c = arr[j];
                    var key = String(c.candidateId);
                    if (seen[key]) continue;      // 「全部」下 5 次请求的去重
                    seen[key] = true;
                    items.push(c);
                }
            }
            if (!state) {
                items.sort(function (a, b) { return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0); });
            }
            self._cands = items;
            self._render();
        }).catch(function (e) {
            self._busy = '';
            self._cands = null;
            self._err = '候选列表加载失败（state=' + (state || '全部') + '）：' + (e && e.message ? e.message : String(e));
            console.error('[ChatNext.KbPanel] GET /candidates 失败', e);
            self._render();
        });
    };

    /**
     * 提交审核（采纳 / 拒绝，可带修订）。
     *
     * @param {string} candidateId
     * @param {string} action         'approve' | 'reject'
     * @param {string} comment        审核意见（拒绝时填写）
     * @param {object} [modifiedFields] 修订内容，仅 title/content/summary/tags
     * @param {string} [kbId]         approve 时指定目标知识库（不传则用候选自带 kbId）
     */
    KbPanel.prototype._review = function (candidateId, action, comment, modifiedFields, kbId) {
        var self = this;
        if (!candidateId) {
            this._err = '审核失败：candidateId 为空';
            this._render();
            return this;
        }
        var body = { action: action };
        if (comment) body.comment = comment;
        if (kbId) body.kbId = kbId;
        if (modifiedFields) body.modifiedFields = modifiedFields;

        this._busy = 'review';
        this._err = '';
        this._candNotice = '';
        var title = this._candTitle(candidateId);
        this._render();

        return this._api('POST', '/candidates/' + encodeURIComponent(candidateId) + '/review', body)
            .then(function (res) {
                self._busy = '';
                self._candConfirm = null;
                self._candEdit = '';
                var c = (res && res.candidate) || {};
                var newTitle = c.title || title;
                self._candNotice = (action === 'approve')
                    ? ('已' + (modifiedFields ? '修订并采纳' : '采纳') + '：' + newTitle + '（状态 ' + (c.state || 'APPROVED') + '）')
                    : ('已拒绝：' + newTitle + '（状态 ' + (c.state || 'REJECTED') + '）');
                console.info('[ChatNext.KbPanel] 候选审核完成: id=' + candidateId + ', action=' + action);
                return self._loadCandidates();      // 操作后自动刷新当前列表
            }).catch(function (e) {
                self._busy = '';
                self._err = '审核失败（' + action + ' ' + candidateId + '）：' + (e && e.message ? e.message : String(e));
                console.error('[ChatNext.KbPanel] POST /candidates/{id}/review 失败', e);
                self._render();
            });
    };

    /** 发布已 APPROVED 的候选为正式文档（前置：APPROVED 且已有 kbId） */
    KbPanel.prototype._publish = function (candidateId) {
        var self = this;
        if (!candidateId) {
            this._err = '发布失败：candidateId 为空';
            this._render();
            return this;
        }
        this._busy = 'publish';
        this._err = '';
        this._candNotice = '';
        var title = this._candTitle(candidateId);
        this._render();

        return this._api('POST', '/candidates/' + encodeURIComponent(candidateId) + '/publish', {})
            .then(function (res) {
                self._busy = '';
                self._candConfirm = null;
                var doc = (res && res.document) || {};
                var docId = doc.docId || '（服务端未返回 docId）';
                self._lastPub = { docId: doc.docId || '', title: doc.title || title, candidateId: candidateId };
                self._candNotice = '已发布为文档：docId=' + docId;
                console.info('[ChatNext.KbPanel] 候选已发布: candidateId=' + candidateId + ', docId=' + docId);
                return self._loadCandidates();
            }).catch(function (e) {
                self._busy = '';
                self._err = '发布失败（' + candidateId + '）：' + (e && e.message ? e.message : String(e));
                console.error('[ChatNext.KbPanel] POST /candidates/{id}/publish 失败', e);
                self._render();
            });
    };

    /**
     * 发布后验证：切到「检索」页签，用候选标题预填关键词并立即检索（复用 _search）。
     * 说明：发布落库为 Document，检索走 /search → 命中即证明"发布后检索可见"。
     */
    KbPanel.prototype._verifyInSearch = function (title) {
        this._tab = 'search';
        this._q = String(title || '');
        this._err = '';
        this._candNotice = '';
        this._expanded = -1;
        this._hits = null;
        console.info('[ChatNext.KbPanel] 跳检索页验证发布结果，关键词=' + this._q);
        this._render();
        return this._search();
    };

    /* ==================== 交互（事件委托） ==================== */

    KbPanel.prototype._onClick = function (e) {
        var tg = e.target;
        if (!tg || !tg.closest) return;
        if (tg.closest('.cn-kb-close')) { this.close(); return; }
        var node = tg.closest('[data-kb-act]');
        if (!node) return;
        var act = node.getAttribute('data-kb-act');
        var id = node.getAttribute('data-kb-id') || '';
        try {
            if (act === 'tab') {
                var t = node.getAttribute('data-kb-tab');
                if (t && t !== this._tab) {
                    this._tab = t;
                    this._err = '';
                    this._render();
                    if (t === 'bases' && !this._bases) this._loadBases();   // 切回列表时兜底加载
                    if (t === 'review' && !this._cands) this._loadCandidates();
                }
            } else if (act === 'pickKb') {
                this._openKb(id);
            } else if (act === 'openDoc') {
                this._openDoc(id);
            } else if (act === 'back') {
                this._tab = 'bases';
                this._render();
            } else if (act === 'toggleHit') {
                var idx = parseInt(node.getAttribute('data-kb-idx'), 10);
                this._expanded = (this._expanded === idx) ? -1 : idx;
                this._render();
            } else if (act === 'search') {
                this._search();
            } else if (act === 'reloadDocs') {
                if (this._curKbId) this._loadDocs();
                else this._loadBases();
            } else if (act === 'refresh') {
                this.refresh();
            } else if (act === 'candState') {
                // ★ T8-2：状态过滤切换（'' = 全部）
                var st = node.getAttribute('data-kb-state') || '';
                if (st !== this._candState) {
                    this._candState = st;
                    this._candNotice = '';
                    this._loadCandidates();
                }
            } else if (act === 'candReload') {
                this._loadCandidates();
            } else if (act === 'candApprove') {
                this._candEdit = '';
                this._candConfirm = { act: 'approve', id: id, title: this._candTitle(id) };
                this._render();
            } else if (act === 'candApproveConfirm') {
                this._review(id, 'approve', '');
            } else if (act === 'candReject') {
                this._candEdit = '';
                this._candConfirm = { act: 'reject', id: id, title: this._candTitle(id) };
                this._render();
            } else if (act === 'candRejectConfirm') {
                var cmtEl = this._field(node, 'comment');
                this._review(id, 'reject', cmtEl ? String(cmtEl.value || '') : '');
            } else if (act === 'candEdit') {
                this._candConfirm = null;
                this._candEdit = (this._candEdit === id) ? '' : id;   // 再点一次收起
                this._render();
            } else if (act === 'candSaveEdit') {
                this._review(id, 'approve', '', this._readEditFields(node));
            } else if (act === 'candCancel') {
                this._candConfirm = null;
                this._candEdit = '';
                this._render();
            } else if (act === 'candPublish') {
                this._candConfirm = { act: 'publish', id: id, title: this._candTitle(id) };
                this._render();
            } else if (act === 'candPublishConfirm') {
                this._publish(id);
            } else if (act === 'verifySearch') {
                var vt = node.getAttribute('data-kb-title') || (this._lastPub ? this._lastPub.title : '');
                this._verifyInSearch(vt);
            }
        } catch (err) {
            this._err = '操作异常：' + (err && err.message ? err.message : String(err));
            console.error('[ChatNext.KbPanel] 交互处理异常', err);
            this._render();
        }
    };

    KbPanel.prototype._openDoc = function (docId) {
        var list = this._docs || [];
        for (var i = 0; i < list.length; i++) {
            if (String(list[i].docId) === String(docId)) {
                this._doc = list[i];
                this._tab = 'detail';
                this._err = '';
                this._render();
                return this;
            }
        }
        this._err = '未找到文档：' + docId;
        console.error('[ChatNext.KbPanel] 未在文档列表中找到 docId=' + docId);
        this._render();
        return this;
    };

    /* ==================== 渲染 ==================== */

    KbPanel.prototype._render = function () {
        if (this._broken || !this._body) return this;
        var tabs = '';
        for (var i = 0; i < TABS.length; i++) {
            tabs += '<button class="cn-kb-tab' + (this._tab === TABS[i].id ? ' active' : '') +
                '" data-kb-act="tab" data-kb-tab="' + TABS[i].id + '">' + this._esc(TABS[i].label) + '</button>';
        }
        this._tabBox.innerHTML = tabs;
        if (this._stat) this._stat.textContent = this._statText();
        var html = this._err ? '<div class="cn-kb-error">' + this._esc(this._err) + '</div>' : '';
        html += this['_view_' + this._tab] ? this['_view_' + this._tab]() : '';
        this._body.innerHTML = html;
        return this;
    };

    KbPanel.prototype._statText = function () {
        var s = [];
        if (this._bases) s.push('知识库 ' + this._bases.length);
        if (this._curKbId && this._docs) s.push('文档 ' + this._docs.length);
        if (this._hits) s.push('命中 ' + this._hits.length);
        if (this._cands) s.push('候选 ' + this._cands.length);
        return s.join(' · ');
    };

    /** ① 知识库：左 KB 卡片 / 右 文档列表 */
    KbPanel.prototype._view_bases = function () {
        var html = '<div class="cn-kb-cols">';
        html += '<div><div class="cn-kb-col-title">知识库' +
            (this._bases ? '（' + this._bases.length + '）' : '') + '</div>';
        html += '<div class="cn-kb-list">';
        if (this._busy === 'bases') html += '<div class="cn-kb-empty">正在加载知识库…</div>';
        else if (this._bases && !this._bases.length) html += '<div class="cn-kb-empty">暂无知识库（当前账号下未创建任何知识库）</div>';
        else if (this._bases) {
            for (var i = 0; i < this._bases.length; i++) html += this._kbCard(this._bases[i]);
        } else html += '<div class="cn-kb-empty">未加载（点击右侧「刷新」或关闭后重新打开面板）</div>';
        html += '</div></div>';

        html += '<div><div class="cn-kb-col-title">文档' +
            (this._docs ? '（' + this._docs.length + '）' : '') +
            '<button class="cn-kb-btn" style="margin-left:6px;" data-kb-act="reloadDocs">刷新</button></div>';
        html += '<div class="cn-kb-list">';
        if (!this._curKbId) html += '<div class="cn-kb-empty">请选择左侧知识库以查看文档</div>';
        else if (this._busy === 'docs') html += '<div class="cn-kb-empty">正在加载文档…</div>';
        else if (this._docs && !this._docs.length) html += '<div class="cn-kb-empty">该知识库暂无文档</div>';
        else if (this._docs) {
            for (var j = 0; j < this._docs.length; j++) html += this._docRow(this._docs[j]);
        }
        html += '</div></div></div>';
        return html;
    };

    KbPanel.prototype._kbCard = function (b) {
        var kbId = b.kbId || b.id || '';
        var meta = [
            b.category ? ('分类 ' + b.category) : '',
            b.tierKey ? ('层级 ' + b.tierKey) : '',
            '文档 ' + this._num(b.documentCount, 0),
            '索引 ' + (b.indexStatus || '—')
        ].filter(Boolean).join(' · ');
        return '<div class="cn-kb-card' + (String(kbId) === String(this._curKbId) ? ' active' : '') +
            '" data-kb-act="pickKb" data-kb-id="' + this._attr(kbId) + '" title="' + this._attr(b.description || b.name || kbId) + '">' +
            '<div class="cn-kb-card-name">' + this._esc(b.name || kbId) + '</div>' +
            '<div class="cn-kb-card-meta">' + this._esc(meta) + '</div>' +
            '<div class="cn-kb-card-time">更新 ' + this._esc(this._ts(b.updatedAt)) + '</div>' +
            '</div>';
    };

    KbPanel.prototype._docRow = function (d) {
        var meta = [
            d.type ? String(d.type) : '',
            '索引 ' + (d.indexStatus || '—'),
            '分块 ' + this._num(d.chunkCount, 0),
            '质量分 ' + this._quality(d.qualityScore),
            '引用 ' + this._num(d.usageCount, 0)
        ].filter(Boolean).join(' · ');
        return '<div class="cn-kb-doc" data-kb-act="openDoc" data-kb-id="' + this._attr(d.docId) + '">' +
            '<div class="cn-kb-doc-title">' + this._esc(d.title || d.docId) + '</div>' +
            '<div class="cn-kb-doc-meta">' + this._esc(meta) + '</div>' +
            '</div>';
    };

    /** ② 文档详情（元信息 + 血缘 + 预览） */
    KbPanel.prototype._view_detail = function () {
        var d = this._doc;
        if (!d) return '<div class="cn-kb-empty">请先在「知识库」页签选择一篇文档</div>';
        var rows = [
            ['文档 ID', d.docId],
            ['所属知识库', d.kbId],
            ['标题', d.title],
            ['来源', d.source],
            ['分类', d.category],
            ['类型', d.type],
            ['标签', (d.tags && d.tags.length) ? d.tags.join('、') : ''],
            ['版本', d.version],
            ['索引状态', d.indexStatus],
            ['分块数', this._num(d.chunkCount, 0)],
            ['质量分', this._quality(d.qualityScore)],
            ['使用次数', this._num(d.usageCount, 0)],
            ['采纳次数', this._num(d.adoptCount, 0)],
            ['更新时间', this._ts(d.updatedAt)]
        ];
        var html = '<div class="cn-kb-form"><button class="cn-kb-btn" data-kb-act="back">← 返回列表</button>' +
            '<span class="cn-kb-detail-title">' + this._esc(d.title || d.docId) + '</span></div>';
        html += '<table class="cn-kb-table"><tbody>';
        for (var i = 0; i < rows.length; i++) {
            html += '<tr><th>' + this._esc(rows[i][0]) + '</th><td>' + this._esc(this._val(rows[i][1])) + '</td></tr>';
        }
        html += '</tbody></table>';
        html += '<div class="cn-kb-sec-title">血缘 lineage</div>' + this._lineage(d.lineage);
        html += '<div class="cn-kb-sec-title">内容预览 contentPreview</div>' +
            (d.contentPreview
                ? '<pre class="cn-kb-preview">' + this._esc(d.contentPreview) + '</pre>'
                : '<div class="cn-kb-empty">（该文档未返回预览内容，可能仍在索引处理中）</div>');
        return html;
    };

    KbPanel.prototype._lineage = function (lin) {
        if (lin == null) return '<div class="cn-kb-empty">（该文档无血缘数据，lineage 为空）</div>';
        if (typeof lin === 'string') {
            return lin ? '<pre class="cn-kb-lineage">' + this._esc(lin) + '</pre>'
                       : '<div class="cn-kb-empty">（该文档无血缘数据，lineage 为空）</div>';
        }
        if (typeof lin === 'object') {
            var keys = Object.keys(lin);
            if (!keys.length) return '<div class="cn-kb-empty">（该文档无血缘数据，lineage 为空）</div>';
            var text;
            try { text = JSON.stringify(lin, null, 2); }
            catch (e) {
                console.error('[ChatNext.KbPanel] lineage 序列化失败', e);
                text = String(lin);
            }
            return '<pre class="cn-kb-lineage">' + this._esc(text) + '</pre>';
        }
        return '<pre class="cn-kb-lineage">' + this._esc(String(lin)) + '</pre>';
    };

    /** ③ 检索 */
    KbPanel.prototype._view_search = function () {
        var html = '<div class="cn-kb-form">' +
            '<input class="cn-kb-input" id="cn-kb-q" type="text" placeholder="输入关键词（如：数据库设计）" value="' +
            this._attr(this._q) + '"/>' +
            '<span class="cn-kb-th-wrap" title="相似度阈值：0=不过滤（按相似度排序取 topK）">阈值 ' +
              '<input class="cn-kb-input cn-kb-th" id="cn-kb-th" type="number" min="0" max="1" step="0.05" value="' +
              this._attr(String(this._threshold)) + '"/>' +
            '</span>' +
            '<button class="cn-kb-btn primary" data-kb-act="search">检索</button>' +
            '<button class="cn-kb-btn" data-kb-act="refresh" title="按当前关键词重新检索">刷新</button>' +
            '</div>' +
            '<div class="cn-kb-hint">检索范围：全部知识库；topK=' + this._esc(String(this._topK || DEFAULT_TOPK)) +
            '，threshold=' + this._esc(String(this._threshold)) +
            (this._threshold === 0 ? '（0=不过滤；本地嵌入为测试替身，相似度绝对值偏低属正常，调高阈值可只看高相关结果）' : '') +
            '。</div>';
        if (this._busy === 'search') return html + '<div class="cn-kb-empty">检索中…</div>';
        if (!this._hits) return html + '<div class="cn-kb-empty">输入关键词后点击「检索」</div>';
        if (!this._hits.length) {
            return html + '<div class="cn-kb-empty">未检索到相关知识（当前阈值 threshold=' +
                this._esc(String(this._threshold)) + '；可更换关键词、调低阈值，或确认目标知识库已完成索引）</div>';
        }
        var m = this._hitMeta || {};
        var extra = [];
        if (m.topSimilarity != null) extra.push('最高相似度 ' + this._score(m.topSimilarity));
        if (m.kbAvail === false) extra.push('知识库服务不可用，结果可能不完整');
        if (m.note) extra.push(String(m.note));
        if (extra.length) html += '<div class="cn-kb-hint">' + this._esc(extra.join(' · ')) + '</div>';
        for (var i = 0; i < this._hits.length; i++) {
            var h = this._hits[i] || {};
            var open = (i === this._expanded);
            var text = h.content ? String(h.content) : '';
            html += '<div class="cn-kb-hit">' +
                '<div class="cn-kb-hit-head" data-kb-act="toggleHit" data-kb-idx="' + i + '" title="点击展开/收起完整内容">' +
                  '<span class="cn-kb-hit-title">' + this._esc(h.title || h.docId) + '</span>' +
                  '<span class="cn-kb-hit-score">相似度 ' + this._esc(this._score(h.score)) + (open ? ' ▾' : ' ▸') + '</span>' +
                '</div>' +
                '<div class="cn-kb-hit-meta">kbId ' + this._esc(h.kbId) + ' · chunk ' + this._esc(h.chunkId) + '</div>' +
                '<div class="cn-kb-hit-snippet">' +
                    this._esc(text ? text.slice(0, 160) : '（该结果未返回片段内容，可展开查看或改用其它关键词）') +
                '</div>' +
                (open
                    ? (text ? '<pre class="cn-kb-hit-full">' + this._esc(text) + '</pre>'
                            : '<div class="cn-kb-empty">（服务端未返回 content，无完整内容可展开）</div>')
                    : '') +
                '</div>';
        }
        return html;
    };

    /* ---------- ★ T8-2 审核：候选队列 ---------- */

    /** ④ 审核：状态过滤 + 候选卡（采纳/修订/拒绝，全部内联二段确认） */
    KbPanel.prototype._view_review = function () {
        var cur = this._candState;
        var html = '<div class="cn-kb-form cn-kb-filter">';
        // 后端 state 缺省=PENDING，没有「全部」语义 → 「全部」按钮用 state='' 走前端多状态并集
        var opts = [
            { v: 'PENDING',   label: '待审核 PENDING' },
            { v: 'APPROVED',  label: '已采纳 APPROVED' },
            { v: 'REJECTED',  label: '已拒绝 REJECTED' },
            { v: 'PUBLISHED', label: '已发布 PUBLISHED' },
            { v: 'EXPIRED',   label: '已过期 EXPIRED' },
            { v: '',          label: '全部' }
        ];
        for (var i = 0; i < opts.length; i++) {
            html += '<button class="cn-kb-btn' + (cur === opts[i].v ? ' active' : '') +
                '" data-kb-act="candState" data-kb-state="' + this._attr(opts[i].v) + '">' +
                this._esc(opts[i].label) + '</button>';
        }
        html += '<button class="cn-kb-btn" data-kb-act="candReload" title="按当前状态重新拉取">刷新</button>';
        html += '</div>';

        // 统计行：当前 state + 数量
        var n = this._cands ? this._cands.length : 0;
        html += '<div class="cn-kb-hint">候选 ' + (this._cands ? n : '—') +
            '（' + this._esc(cur || '全部') + '）' +
            (cur === '' ? '　注：「全部」为前端并集（后端 state 缺省=PENDING，无「全部」语义）' : '') +
            '</div>';

        if (this._candNotice) {
            html += '<div class="cn-kb-notice">' + this._esc(this._candNotice);
            if (this._lastPub && this._lastPub.docId) {
                html += ' <button class="cn-kb-btn" data-kb-act="verifySearch" data-kb-title="' +
                    this._attr(this._lastPub.title) + '" title="切到「检索」页签，用该候选标题执行检索以确认已可见">' +
                    '到检索页验证</button>';
            }
            html += '</div>';
        }

        if (this._busy === 'cands') return html + '<div class="cn-kb-empty">正在加载候选…</div>';
        if (this._busy === 'review') return html + '<div class="cn-kb-empty">提交中…（正在提交审核结果）</div>' + this._reviewListHtml();
        if (this._busy === 'publish') return html + '<div class="cn-kb-empty">发布中…（正在发布为文档）</div>' + this._reviewListHtml();

        if (!this._cands) return html + '<div class="cn-kb-empty">未加载（点击「刷新」或重新进入「审核」页签）</div>';
        if (!this._cands.length) {
            return html + '<div class="cn-kb-empty">' + (cur === 'PENDING'
                ? '当前没有待审核候选（state=PENDING）'
                : '当前没有候选（state=' + this._esc(cur || '全部') + '）') + '</div>';
        }
        return html + this._reviewListHtml();
    };

    KbPanel.prototype._reviewListHtml = function () {
        var list = this._cands || [];
        var html = '';
        for (var i = 0; i < list.length; i++) html += this._candCard(list[i]);
        return html;
    };

    /** 候选卡：元信息 + 状态徽标 + 标签 + 摘要（截断）+ dedupInfo + 操作区 */
    KbPanel.prototype._candCard = function (c) {
        var id = c.candidateId || '';
        var state = c.state || '—';
        var editing = (this._candEdit === id && this._candEdit !== '');
        var cfAct = (this._candConfirm && String(this._candConfirm.id) === String(id)) ? this._candConfirm.act : '';

        var html = '<div class="cn-kb-cand">';
        html += '<div class="cn-kb-cand-head">' +
            '<span class="cn-kb-cand-title">' + this._esc(c.title || id) + '</span>' +
            '<span class="cn-kb-badge ' + this._badgeCls(state) + '">' + this._esc(state) + '</span>' +
            '</div>';

        var meta = [
            'kbId ' + this._val(c.kbId),
            '来源 ' + this._val(c.sourceType) + (c.sourceRef ? ('（' + String(c.sourceRef) + '）') : ''),
            'QA ' + this._num(c.qaPairCount, 0) + ' 对',
            '创建 ' + this._ts(c.createdAt),
            '更新 ' + this._ts(c.updatedAt)
        ];
        html += '<div class="cn-kb-cand-meta">' + this._esc(meta.join(' · ')) + '</div>';
        html += '<div class="cn-kb-cand-meta">标签：' +
            this._esc((c.tags && c.tags.length) ? c.tags.join('、') : '—') + '</div>';

        if (editing) {
            // ---- 修订编辑区（内联，无弹窗）----
            html += '<div class="cn-kb-edit">' +
                '<label class="cn-kb-edit-label">标题 title</label>' +
                '<input class="cn-kb-input" type="text" data-kb-field="title" value="' + this._attr(c.title) + '"/>' +
                '<label class="cn-kb-edit-label">摘要 summary</label>' +
                '<input class="cn-kb-input" type="text" data-kb-field="summary" value="' + this._attr(c.summary) + '"/>' +
                '<label class="cn-kb-edit-label">标签 tags（英文逗号分隔）</label>' +
                '<input class="cn-kb-input" type="text" data-kb-field="tags" value="' +
                    this._attr((c.tags && c.tags.length) ? c.tags.join(',') : '') + '"/>' +
                '<label class="cn-kb-edit-label">正文 content</label>' +
                '<textarea class="cn-kb-input cn-kb-textarea" rows="5" data-kb-field="content" ' +
                    'placeholder="留空或保持原样 = 不修改正文">' + this._esc(c.contentPreview || '') + '</textarea>' +
                '<div class="cn-kb-hint">正文框预填的是服务端 contentPreview（最多 200 字符）：' +
                    '<b>保持原样即不提交 content</b>（避免用截断文本覆盖全文）；如需改写请整段替换。' +
                    '保存等价于 action=approve + modifiedFields（服务端仅应用 title/content/summary/tags）。</div>' +
                '<div class="cn-kb-ops">' +
                    '<button class="cn-kb-btn primary" data-kb-act="candSaveEdit" data-kb-id="' + this._attr(id) + '">保存并采纳</button>' +
                    '<button class="cn-kb-btn" data-kb-act="candCancel">取消</button>' +
                '</div>' +
                '</div>';
            return html + '</div>';
        }

        html += '<div class="cn-kb-cand-summary">' + this._esc(this._clip(c.summary, 160)) + '</div>';
        // ★ 去重提示：显式可见（无论有无命中都要有明确文案，绝不出现 [object Object]）
        html += '<div class="cn-kb-dedup">' + this._esc(this._dedupText(c.dedupInfo)) + '</div>';
        if (c.reviewInfo) {
            html += '<div class="cn-kb-cand-meta">审核信息：' + this._esc(this._reviewText(c.reviewInfo)) + '</div>';
        }

        // ---- 操作区（内联二段确认，禁止原生 alert/confirm）----
        if (cfAct === 'approve') {
            html += '<div class="cn-kb-ops cn-kb-confirm">确认采纳「' + this._esc(c.title || id) + '」？' +
                '<button class="cn-kb-btn primary" data-kb-act="candApproveConfirm" data-kb-id="' + this._attr(id) + '">确认采纳</button>' +
                '<button class="cn-kb-btn" data-kb-act="candCancel">取消</button></div>';
        } else if (cfAct === 'reject') {
            html += '<div class="cn-kb-ops cn-kb-confirm">拒绝理由 comment：' +
                '<input class="cn-kb-input" type="text" data-kb-field="comment" placeholder="可留空（写入 reviewInfo.comment）"/>' +
                '<button class="cn-kb-btn primary" data-kb-act="candRejectConfirm" data-kb-id="' + this._attr(id) + '">确认拒绝</button>' +
                '<button class="cn-kb-btn" data-kb-act="candCancel">取消</button></div>';
        } else if (cfAct === 'publish') {
            html += '<div class="cn-kb-ops cn-kb-confirm">确认发布为文档？' +
                '<button class="cn-kb-btn primary" data-kb-act="candPublishConfirm" data-kb-id="' + this._attr(id) + '">确认发布</button>' +
                '<button class="cn-kb-btn" data-kb-act="candCancel">取消</button></div>';
        } else {
            html += '<div class="cn-kb-ops">';
            if (state === 'PENDING') {
                html += '<button class="cn-kb-btn primary" data-kb-act="candApprove" data-kb-id="' + this._attr(id) + '">采纳</button>' +
                    '<button class="cn-kb-btn" data-kb-act="candEdit" data-kb-id="' + this._attr(id) + '">修订</button>' +
                    '<button class="cn-kb-btn" data-kb-act="candReject" data-kb-id="' + this._attr(id) + '">拒绝</button>';
            } else if (state === 'APPROVED') {
                html += '<button class="cn-kb-btn primary" data-kb-act="candPublish" data-kb-id="' + this._attr(id) + '">发布</button>';
                if (!c.kbId) html += '<span class="cn-kb-cand-warn">未指定 kbId，发布会被服务端拒绝</span>';
            } else {
                html += '<span class="cn-kb-cand-note">该状态（' + this._esc(state) + '）不可再审核/发布</span>';
            }
            html += '</div>';
        }
        return html + '</div>';
    };

    /** 状态徽标样式类（未知状态回落中性色） */
    KbPanel.prototype._badgeCls = function (state) {
        var s = String(state || '').toUpperCase();
        if (s === 'PENDING' || s === 'APPROVED' || s === 'REJECTED' || s === 'PUBLISHED' || s === 'EXPIRED') {
            return 'is-' + s.toLowerCase();
        }
        return 'is-unknown';
    };

    /**
     * dedupInfo 渲染规则（服务端实际形态见 candidates.json）：
     *   {checked:false, reason, action:'unknown', threshold}   → 「未执行去重（<reason>），阈值 0.92」
     *   {checked:true, action:'new', duplicates:[]}            → 「无去重命中（已检查），处置 new，阈值 0.92」
     *   {duplicates:[{docId,similarity}...]}                   → 「命中 N 条（docId 相似度 0.93；…）」
     *   字段全部缺失/为空                                      → 明确文案（不打印 [object Object]）
     *   未知形状（无已知字段）                                  → JSON.stringify 原样展示
     */
    KbPanel.prototype._dedupText = function (d) {
        var P = '去重提示：';
        if (d == null || d === '') return P + '未返回 dedupInfo（未记录去重结果）';
        if (typeof d === 'string') return P + (d ? d : '未返回 dedupInfo（未记录去重结果）');
        if (typeof d !== 'object') return P + String(d);

        var known = ('duplicates' in d) || ('checked' in d) || ('action' in d) ||
            ('threshold' in d) || ('reason' in d);
        if (!known) {
            var raw;
            try { raw = JSON.stringify(d); }
            catch (e) {
                console.error('[ChatNext.KbPanel] dedupInfo 序列化失败', e);
                raw = String(d);
            }
            return P + raw;
        }

        var dups = (d.duplicates && d.duplicates.length) ? d.duplicates : [];
        var head;
        if (dups.length) {
            var segs = [];
            for (var i = 0; i < dups.length && i < 3; i++) {
                var x = dups[i] || {};
                segs.push((x.docId ? String(x.docId) : '（无 docId）') + ' 相似度 ' + this._quality(x.similarity));
            }
            head = '命中 ' + dups.length + ' 条（' + segs.join('；') + (dups.length > 3 ? ' 等' : '') + '）';
        } else if (d.checked === false) {
            head = '未执行去重' + (d.reason ? ('（' + String(d.reason) + '）') : '');
        } else if (d.checked === true) {
            head = '无去重命中（已检查）';
        } else {
            head = '无去重命中';
        }
        var extra = [];
        if (d.action && d.action !== 'unknown') extra.push('处置 ' + String(d.action));
        if (d.threshold != null && d.threshold !== '') extra.push('阈值 ' + this._quality(d.threshold));
        return P + head + (extra.length ? ('，' + extra.join('，')) : '');
    };

    /** reviewInfo：{reviewer, reviewedAt, comment, modifiedFields} */
    KbPanel.prototype._reviewText = function (ri) {
        if (ri == null) return '—';
        if (typeof ri !== 'object') return String(ri);
        var out = String(ri.reviewer || '（未记录审核人）') + ' 于 ' + this._ts(ri.reviewedAt);
        if (ri.comment) out += '；意见：' + String(ri.comment);
        if (ri.modifiedFields && typeof ri.modifiedFields === 'object') {
            var ks = Object.keys(ri.modifiedFields);
            out += '；修订字段：' + (ks.length ? ks.join('/') : '无');
        }
        return out;
    };

    /** 从候选卡内读取指定字段控件（避免用 candidateId 拼 id 选择器：uuid 以数字开头不合法） */
    KbPanel.prototype._field = function (node, name) {
        var card = node && node.closest ? node.closest('.cn-kb-cand') : null;
        if (!card) return null;
        return card.querySelector('[data-kb-field="' + name + '"]');
    };

    KbPanel.prototype._findCand = function (id) {
        var list = this._cands || [];
        for (var i = 0; i < list.length; i++) {
            if (String(list[i].candidateId) === String(id)) return list[i];
        }
        return null;
    };

    KbPanel.prototype._candTitle = function (id) {
        var c = this._findCand(id);
        return (c && c.title) ? c.title : String(id || '');
    };

    /** 标签输入解析：逗号切分 → 去空白 → 去空项 */
    KbPanel.prototype._parseTags = function (s) {
        return String(s == null ? '' : s).split(',')
            .map(function (t) { return t.trim(); })
            .filter(function (t) { return t.length > 0; });
    };

    /**
     * 读取修订表单 → modifiedFields。
     * · title/summary/tags 恒提交（值与原文相同时服务端幂等覆盖，无副作用）
     * · content 仅在「与预填的 contentPreview 不一致且非空」时提交 ——
     *   界面拿不到候选全文（接口只给 contentPreview，≤200 字符），
     *   保持原样还提交会把全文截断成 200 字符，故显式跳过。
     */
    KbPanel.prototype._readEditFields = function (node) {
        var id = node.getAttribute('data-kb-id') || '';
        var c = this._findCand(id);
        var f = {};
        var t = this._field(node, 'title');
        var s = this._field(node, 'summary');
        var ct = this._field(node, 'content');
        var tg = this._field(node, 'tags');
        if (t) f.title = String(t.value || '');
        if (s) f.summary = String(s.value || '');
        if (tg) f.tags = this._parseTags(tg.value);
        if (ct) {
            var v = String(ct.value || '');
            var orig = c ? String(c.contentPreview || '') : '';
            if (v.trim() !== '' && v.trim() !== orig.trim()) f.content = v;
        }
        return f;
    };

    KbPanel.prototype._clip = function (s, len) {
        if (s == null || s === '') return '（无摘要）';
        var t = String(s);
        return t.length > len ? (t.slice(0, len) + '…') : t;
    };

    /* ==================== 小工具 ==================== */

    /** 质量分（0~1）：缺失回显 — */
    KbPanel.prototype._quality = function (v) {
        if (v == null || v === '') return '—';
        var n = Number(v);
        return isNaN(n) ? String(v) : n.toFixed(2);
    };

    KbPanel.prototype._score = function (v) {
        if (v == null || v === '') return '—';
        var n = Number(v);
        return isNaN(n) ? String(v) : n.toFixed(4);
    };

    KbPanel.prototype._num = function (v, digits) {
        if (v == null || v === '') return '—';
        var n = Number(v);
        return isNaN(n) ? String(v) : n.toFixed(digits || 0);
    };

    KbPanel.prototype._val = function (v) {
        if (v == null || v === '') return '—';
        return String(v);
    };

    /** 时间戳：毫秒数字 / ISO 串 → yyyy-MM-dd HH:mm；无法识别则原样返回 */
    KbPanel.prototype._ts = function (v) {
        if (v == null || v === '') return '—';
        var d = null;
        if (typeof v === 'number' || /^\d+$/.test(String(v))) d = new Date(Number(v));
        else d = new Date(String(v));
        if (!d || isNaN(d.getTime())) return String(v);
        var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
        return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) +
            ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
    };

    KbPanel.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    KbPanel.prototype._attr = function (s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.KbPanel = KbPanel;
})(window);
