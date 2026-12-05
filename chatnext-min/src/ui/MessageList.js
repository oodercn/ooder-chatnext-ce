/**
 * chatnext/ui/MessageList.js — 消息列表（气泡渲染 + ★R2-5 消息级操作条）
 *
 * 防闪屏要点：
 *   - 流式期间只对**追加文本**做 `textContent +=`（不重建 DOM、不动兄弟节点）；
 *   - 结束时**一次性**做 markdown 渲染（避免流式期间高频整块 innerHTML）；
 *   - 贴底才自动滚动，用户上翻时不打断。
 *
 * ★ R2-5 消息级操作（对齐旧 `NlpChatInline._bindMessageActions` L5861-L5978）：
 *   - 仅 **assistant** 消息带操作条（旧 CSS `.rad-chat-msg-user .rad-chat-msg-actions{opacity:0}` 同义）
 *   - 复制（clipboard → execCommand 回落 · 1.5s `copied` 态）、重新生成、点赞/点踩（互斥 active）
 *   - **流式期间**操作条置 `rad-chat-actions-hidden`（复用既有 CSS），避免对半成品重新生成
 *   - 复用样式 `.rad-chat-msg-actions` / `.rad-chat-action-btn`（NlpChatInline.css，零新增 CSS）
 *
 * 回调（由 App 注入）：`onRegenerate(msgEl)`、`onFeedback('POSITIVE'|'NEGATIVE', msgEl)`
 * 会话归属：`options.convoId()` → 写入气泡 `data-convo-id`（反馈提交需要）
 *
 * ★ R3-2（2026-09-11）思考过程独立折叠块：
 *   原实现把 `thinking` 与 `token` 都写入同一 `_streamText` → 思考污染正文、无法折叠、文本翻倍。
 *   现改为：思考进入**独立 `.cn-think`（details）折叠块**（位于正文之前），
 *   流式期间展开且只渲染**尾部窗口**（`THINK_TAIL_CHARS`），收尾自动折叠；正文 markdown 不受思考影响。
 */
(function (global) {
    'use strict';

    /** ★ 2026-11-07（SA 交互契约 v1）：信任徽章文案统一走 Copy，避免三处硬编码漂移 */
    function trustText(trust) {
        var CP = global.ChatNext && global.ChatNext.Copy;
        if (CP && CP.trustLabel) return CP.trustLabel(trust);
        return trust === 'claimed' ? '未验证' : '';
    }

    function trustTip(trust) {
        var CP = global.ChatNext && global.ChatNext.Copy;
        if (CP && CP.trustTitle) return CP.trustTitle(trust);
        return '该智能体经跨节点中继转发，身份为声称级（未验签）';
    }

    /**
     * ★★★ 2026-09-23（用户要求）：**产出物下载 = 内嵌 iframe，不弹窗/不跳新标签页**。
     *
     * <p>根因：markdown 渲染器（`RadMarkdownRenderer`）给所有链接统一加 `target="_blank"`，
     * 于是"下载支付模板"会开一个新标签页（浏览器还可能拦截成弹窗），业务人员要的是**直接落文件**。</p>
     *
     * <p>口径对齐旧版 `NlpChatInline._downloadViaIframe`：同源绝对 URL 降级为相对路径（自动继承协议），
     * 跨域 http 链接在 https 页面上升级为 https，然后以隐藏 iframe 触发下载（不占视口、不弹窗）。</p>
     */
    var Download = {
        /** 是否"下载类"链接（仅命中明确的 download 语义，避免误伤普通文档链接） */
        isDownloadUrl: function (url) {
            var u = String(url || '').trim();
            if (!u || u.charAt(0) === '#') return false;
            if (/^javascript:/i.test(u)) return false;
            return /\/download(\?|$|\/)/i.test(u) || /[?&](download|attachment|filename)=/i.test(u);
        },
        /** 以隐藏 iframe 触发下载（失败回落新窗口） */
        download: function (url, name) {
            var u = String(url || '').trim();
            if (!u) return;
            try {
                if (/^https?:\/\//i.test(u)) {
                    var a = document.createElement('a');
                    a.href = u;
                    if (a.host === location.host) {
                        u = a.pathname + a.search + a.hash;                  // 同源 → 相对路径
                    } else if (location.protocol === 'https:' && a.protocol === 'http:') {
                        a.protocol = 'https:';                              // 混链修复
                        u = a.href;
                    }
                }
                var iframe = document.createElement('iframe');
                iframe.style.display = 'none';
                iframe.style.width = '0';
                iframe.style.height = '0';
                iframe.src = u;
                document.body.appendChild(iframe);
                console.info('[ChatNext.Download] 内嵌 iframe 下载: ' + (name || u));
                setTimeout(function () {
                    try { document.body.removeChild(iframe); } catch (e) { /* 已移除 */ }
                }, 60000);
            } catch (e) {
                console.error('[ChatNext.Download] iframe 下载失败，回落新窗口', e);
                try { global.open(url, '_blank'); } catch (e2) { /* 忽略 */ }
            }
        }
    };
    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Download = Download;

    /**
     * ★★★ 2026-09-23（历史完整性审计 P1）：把历史消息的**审计字段**拼成 markdown 摘要。
     *
     * <p>背景（实测）：后端 `MessageDTO` 早有 `toolCalls/artifacts/reasoning`，但前端 `loadHistory`
     * 只渲染 `content` ⇒ 重进会话后「这条会话调了什么外部接口」「产出物下载在哪」「模型的思考过程」
     * 全部不可见（审计取证断链）。此处在气泡正文后追加可读摘要，**不动存储、不改渲染管线**。</p>
     *
     * @param {Object} m 历史消息（MessageDTO）
     * @returns {String} 追加的 markdown（无审计字段时返回 ''）
     */
    /** ★ 2026-10-18（SSE 语义审计）：历史工具链的中文名兜底（未登记时保留原值） */
    var HISTORY_TOOL_CN = {
        vfs_file_write: '写入文件', vfs_file_read: '读取文件',
        bank_statement_query: '查询银行流水', bank_statement_parse: '银行流水解析',
        bank_statement_convert: '银行流水转换',
        domain_query: '数据域查询',
        platform_api_get: '平台数据查询', platform_api_post: '平台数据写入',
        scene_map: '场景路由', search_knowledge: '知识库检索', kb_search: '知识检索',
        code_search: '代码搜索', human_confirm: '人工确认',
        tools_load: '工具装载', tools_find: '工具查找', tools_index: '工具索引'
    };

    function historyAuditMd(m, skipTools) {
        if (!m) return '';
        var out = '';
        // ① 工具链（★ 2026-10-18：历史已重建工具卡时跳过，避免与卡片重复）
        var tc = m.toolCalls;
        if (tc && !skipTools) {
            var list = null;
            try { list = typeof tc === 'string' ? JSON.parse(tc) : tc; } catch (e) { list = null; }
            if (list && list.length) {
                var parts = [];
                for (var i = 0; i < list.length && i < 12; i++) {
                    var t = list[i] || {};
                    // ★ 2026-11-05：授权门拦截不是"失败"，标待授权，避免与授权卡并存时误导
                    var pendingAuthz = t.needAuthorization === true
                        || (t.output && t.output.needAuthorization === true);
                    var mark = pendingAuthz ? '⏳'
                        : ((t.status === 'failed' || t.success === false) ? '❌'
                        : ((t.status === 'completed' || t.status === 'done' || t.success === true) ? '✅' : '⌛'));
                    var d = (typeof t.durationMs === 'number' && t.durationMs > 0)
                        ? ('（' + t.durationMs + 'ms）') : '';
                    var label = t.displayName || HISTORY_TOOL_CN[t.toolName] || t.toolName || 'tool';
                    var sm = t.summary ? (' — ' + String(t.summary).slice(0, 60)) : '';
                    parts.push(label + sm + ' ' + mark + d);
                }
                if (list.length > 12) parts.push('…共 ' + list.length + ' 项');
                out += '\n\n🔧 **工具链**：' + parts.join(' · ');
            }
        }
        // ② 产出物（下载地址 → 可点链接，点击走内嵌 iframe 下载）
        var art = m.artifacts;
        if (art) {
            var s = String(art).trim();
            if (/^\{/.test(s)) {
                try {
                    var o = JSON.parse(s);
                    s = o.url || o.vfsPath || o.name || s;
                } catch (e) { /* 保留原文 */ }
            }
            if (/^(https?:\/\/|\/)/.test(s)) {
                out += '\n\n📥 **产出物**：[下载](' + s + ')';
            } else {
                out += '\n\n📥 **产出物**：' + s;
            }
        }
        // ③ 思考过程（仅摘要，避免历史气泡爆长）
        var r = m.reasoning;
        if (r) {
            var rs = String(r);
            out += '\n\n🧠 **思考过程**（' + rs.length + ' 字）：' +
                rs.slice(0, 240).replace(/\n/g, ' ') + (rs.length > 240 ? '…' : '');
        }
        return out;
    }

    /**
     * 思考块**流式期间**的尾部窗口字符数。
     * ★ 2026-09-15 修复（业务友好）：该窗口**仅用于流式渲染性能**（避免每 chunk 全量重排）；
     *   **收尾后渲染并保留全文**（不再截断丢弃），折叠状态下点开即可查看完整思考过程。
     */
    var THINK_TAIL_CHARS = 4000;
    /** ★ 2026-09-15：思考块流式 MD 渲染节流（ms）——及时转 Markdown，又避免高频重排 */
    var THINK_RENDER_THROTTLE = 250;
    /** ★ 2026-09-15：正文流式 MD 渲染节流（ms）——及时转 Markdown；原实现仅收尾才转，未收尾的中间态长期暴露裸语法 */
    var STREAM_RENDER_THROTTLE = 300;

    function MessageList(container, options) {
        this.el = container;
        this.options = options || {};
        this._streamEl = null;
        this._streamRaw = null;
        this._streamText = '';
        this._seq = 0;              // 本地消息序号（生成 data-msg-id）
        this._userTexts = [];       // 用户消息文本栈（重新生成取最后一条）
        this._thinkTimer = null;    // ★ 2026-09-15：思考块 MD 渲染节流句柄
        this._streamTimer = null;   // ★ 2026-09-15：正文流式 MD 渲染节流句柄
        this._bindActions();
        this._observeDocLinks();   // ★ 2026-11-08：预览标签链接自动标注（右栏 docView 入口）
    }

    /* ---------------- ★ R2-5 操作条（容器级事件委托，仅绑定一次） ---------------- */
    MessageList.prototype._bindActions = function () {
        var self = this;
        if (!this.el) return;
        this.el.addEventListener('click', function (e) {
            /**
             * ★★★ 2026-09-23（用户要求）：**产出物下载链接"点一下就落文件"**。
             *   渲染器给所有链接加了 `target="_blank"`（新标签页/弹窗）；此处按下载语义**统一拦截**，
             *   改走隐藏 iframe（`ChatNext.Download`，见本文件顶部），与旧版 `NlpChatInline` 同口径。
             */
            var a = e.target.closest ? e.target.closest('a[href],a[data-doc-path],a.rad-chat-link-knowledge-doc') : null;
            // ★ 2026-11-08（改造）：预览型标签链接 → 右侧内容抽屉，不再新开标签页
            if (a && self._isDocLink(a)) {
                e.preventDefault();
                e.stopPropagation();
                self._openDocLink(a);
                return;
            }
            var dl = e.target.closest ? e.target.closest('a[href]') : null;
            if (dl && global.ChatNext && global.ChatNext.Download
                    && global.ChatNext.Download.isDownloadUrl(dl.getAttribute('href'))) {
                e.preventDefault();
                e.stopPropagation();
                global.ChatNext.Download.download(dl.getAttribute('href'), (dl.textContent || '').trim());
                return;
            }
            var btn = e.target.closest && e.target.closest('.rad-chat-action-btn');
            if (!btn) return;
            e.stopPropagation();
            var act = btn.getAttribute('data-action');
            var msgEl = btn.closest('.rad-chat-msg');
            if (act === 'copy') { self._copy(btn, msgEl); return; }
            if (act === 'refresh') {
                if (self._streaming()) { console.warn('[ChatNext.MessageList] 流式进行中，忽略「重新生成」'); return; }
                if (self.options.onRegenerate) self.options.onRegenerate(msgEl);
                else console.warn('[ChatNext.MessageList] 未接入 onRegenerate');
                return;
            }
            if (act === 'like' || act === 'dislike') {
                var on = btn.classList.toggle('active');
                var other = btn.parentNode ?
                    btn.parentNode.querySelector('.rad-chat-action-' + (act === 'like' ? 'dislike' : 'like')) : null;
                if (other) other.classList.remove('active');
                if (on && self.options.onFeedback) {
                    self.options.onFeedback(act === 'like' ? 'POSITIVE' : 'NEGATIVE', msgEl);
                }
                return;
            }
        });
    };

    /**
     * ★ 2026-11-08（右侧内容区改造 §9.8）：预览型链接判定 ——**判不准不接管**。
     *
     * <p>接管范围（同源才接管，跨域一律交还浏览器）：</p>
     * <ul>
     *   <li>`doc:` 协议、`data-doc-path`（知识库 ooder:knowledgeDoc 渲染产物）</li>
     *   <li>`/doc-view.html`、`/api/**` 的 preview/view/render、附件 docview</li>
     *   <li>`*.md` / `*.markdown` / `*.html`（相对路径或同源绝对路径）</li>
     *   <li>VFS 下载链接里 **可预览类型**（md/txt/json/csv/html/pdf/office/图片）</li>
     *   <li>同源图片 / PDF 直链</li>
     * </ul>
     *
     * @param {Element|string} x 链接元素或 href
     */
    MessageList.prototype._isDocLink = function (x) {
        var href = (x && x.getAttribute) ? (x.getAttribute('href') || '') : (x || '');
        if (x && x.getAttribute) {
            if ((x.getAttribute('data-doc-path') || '').trim()) return true;
            /**
             * ★ 2026-11-08（死链处置）：**知识库文档链接**（`ooder:knowledgeDoc/…` 渲染产物）
             *   一律由 chatnext 接管。该类链接历史上是 `href="javascript:void(0)"`，
             *   若只按 href 判定会被下面那行 `javascript:` 守卫拦掉 → 点击无任何反应。
             */
            if (x.classList && x.classList.contains('rad-chat-link-knowledge-doc')) return true;
        }
        if (!href || /^(javascript:|mailto:|tel:|#)/i.test(href)) return false;
        if (/^doc:/i.test(href)) return true;
        var abs;
        try { abs = new URL(href, global.location.href); } catch (e) { return false; }
        if (abs.origin !== global.location.origin) return false;
        var h = abs.pathname + abs.search;
        if (/^\/doc-view\.html/i.test(h)) return true;
        if (/^\/api\/.*\/(preview|view|render)(\?|$)/i.test(h)) return true;
        if (/^\/api\/studio\/chat\/(artifacts|docview)\//i.test(h) && !/\/download(\?|$)/i.test(h)) return true;
        if (/^\/api\/attachment\//i.test(h) && !/\/download(\?|$)/i.test(h)) return true;
        var vfs = /\/vfs\/download\?path=([^&]+)/.exec(h);
        if (vfs) {
            var vp = '';
            try { vp = decodeURIComponent(vfs[1]); } catch (e2) { vp = vfs[1]; }
            return /\.(md|markdown|txt|json|csv|html?|pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|webp|svg|cls|log)$/i.test(vp);
        }
        if (/\.(md|markdown|html?)$/i.test(abs.pathname)) return true;
        if (/\.(png|jpe?g|gif|webp|svg|pdf)$/i.test(abs.pathname)) return true;
        return false;
    };

    /** 从链接元素生成 `cn:doc_open` 载荷（路径 / 地址 / 下载地址 / 标题） */
    MessageList.prototype._docTargetOf = function (a) {
        var href = a.getAttribute('href') || '';
        var title = (a.textContent || '').trim() || '文档预览';
        var dp = (a.getAttribute('data-doc-path') || '').trim();
        if (dp) {
            return {
                path: dp,
                url: /^https?:\/\//i.test(dp) ? dp : ('/doc-view.html?file=' + encodeURIComponent(dp)),
                title: title, source: 'chat'
            };
        }
        var raw = href.replace(/^doc:/i, '');
        // ★ 2026-11-08（死链处置）：`javascript:void(0)` 不是可访问地址 —— 归为"无目标"，
        //   由 `_openDocLink` 给出可见提示（旧实现会把它当成相对路径从而静默失败）。
        if (/^javascript:/i.test(raw)) return { path: '', url: '', title: title, source: 'chat' };
        var abs;
        try { abs = new URL(raw, global.location.href); } catch (e) { return { url: raw, title: title, source: 'chat' }; }
        var vfs = /\/vfs\/download\?path=([^&]+)/.exec(abs.pathname + abs.search);
        if (vfs) {
            var p = vfs[1];
            try { p = decodeURIComponent(p); } catch (e2) { /* 保持原样 */ }
            return { path: p, url: href, downloadUrl: href, title: title, source: 'chat' };
        }
        var textish = /\.(md|markdown|txt|json|cls|log)$/i.test(abs.pathname);
        return {
            url: abs.pathname + abs.search,
            path: textish ? abs.pathname.replace(/^\//, '') : '',
            title: title, source: 'chat'
        };
    };

    /**
     * ★★★ 2026-11-08（死链处置）：**聊天内文档链接的唯一点击出口** —— 保证至少一个明确结果。
     *
     * <p>缺陷 D4（通道 ft 实测，证据见
     *   docs\edu-uiue-20261107\右侧内容区改造审计与方案-20261108.md §11.4）：
     *   `rad-chat-link-knowledge-doc`（`ooder:knowledgeDoc/…` 渲染产物）
     *   `href="javascript:void(0)"`，点击**无任何反应、无报错**。</p>
     *
     * <p>处置链（确定性，逐级兜底）：</p>
     * <ol>
     *   <li>有右栏（`ChatNext.workspace`）→ `openDoc()` 抽屉预览（路径缺失时由抽屉给出可见错误）；</li>
     *   <li>无右栏 → 同源 `doc-view.html?file=` / 原 URL 新窗口打开；</li>
     *   <li>新窗口被拦截 / 无任何可用地址 → 在消息内插入可见提示「该文档不可用」。</li>
     * </ol>
     * 任何情况下都不再停留在 `void(0)`。
     */
    MessageList.prototype._openDocLink = function (a) {
        var d = this._docTargetOf(a);
        if (!d || (!d.path && !d.url)) {
            this._docLinkNotice(a, '该文档不可用（链接缺少文档路径）');
            return this;
        }
        var ws = (global.ChatNext && global.ChatNext.workspace) || null;
        if (ws && typeof ws.openDoc === 'function') {
            try {
                if (ws.openDoc(d, d.title, { explicit: true })) return this;
            } catch (e) {
                console.warn('[ChatNext.MessageList] 抽屉打开失败，转新窗口', e);
            }
        }
        // 兼容：其它监听者（插件）仍可通过事件接管
        try { global.dispatchEvent(new CustomEvent('cn:doc_open', { detail: d })); }
        catch (e2) { /* 忽略 */ }
        return this._docLinkFallback(a, d);
    };

    /** 无右栏时的明确兜底：新窗口打开 / 可见提示（不静默） */
    MessageList.prototype._docLinkFallback = function (a, d) {
        var url = d.url || (d.path ? ('/doc-view.html?file=' + encodeURIComponent(d.path)) : '');
        if (!url) { this._docLinkNotice(a, '该文档不可用（缺少文档路径）'); return this; }
        var w = null;
        try { w = global.open(url, '_blank'); } catch (e) { w = null; }
        if (!w) this._docLinkNotice(a, '该文档无法在右侧预览，且新窗口被浏览器拦截：', url);
        return this;
    };

    /** 在消息正文下方给出可见提示（8s 自动收起；替代"点了没反应"） */
    MessageList.prototype._docLinkNotice = function (a, msg, url) {
        var host = a && a.closest ? a.closest('.rad-chat-msg-content') : null;
        if (!host) return this;
        var old = host.querySelector('.cn-doc-link-note');
        if (old && old.parentNode) old.parentNode.removeChild(old);
        var note = document.createElement('div');
        note.className = 'cn-doc-link-note';
        note.setAttribute('role', 'alert');
        note.style.cssText = 'margin-top:6px;padding:6px 10px;border-radius:6px;'
            + 'background:#fef2f2;color:#b91c1c;font-size:12px;line-height:1.5;';
        note.textContent = msg;
        if (url) {
            var link = document.createElement('a');
            link.href = url;
            link.target = '_blank';
            link.rel = 'noopener';
            link.textContent = '点此打开';
            link.style.cssText = 'color:#2563eb;margin-left:4px;';
            note.appendChild(link);
        }
        host.appendChild(note);
        setTimeout(function () {
            try { if (note.parentNode) note.parentNode.removeChild(note); } catch (e) { /* 已移除 */ }
        }, 8000);
        return this;
    };

    /** 给预览型链接加统一标签样式（渲染后自动标注，不改变 markdown 原文） */
    MessageList.prototype._decorateDocLinks = function (root) {
        var self = this;
        if (!root || !root.querySelectorAll) return;
        this._linkifyBare(root);
        var list = [];
        if (root.matches && root.matches('a[href]')) list.push(root);
        list = list.concat(Array.prototype.slice.call(root.querySelectorAll('a[href]')));
        list.forEach(function (a) {
            if (!self._isDocLink(a)) return;
            a.classList.add('cn-tag-link');
            a.setAttribute('title', '在右侧内容区预览');
            a.setAttribute('data-cn-doc', '1');
        });
    };

    /**
     * ★ 2026-11-08（§9.8）：把消息正文里的**裸 URL**变成链接。
     *
     * <p>渲染器只处理 `[文字](url)`；裸 `https://…` 在对话里原本不可点。
     * 只处理消息正文（`.rad-chat-msg-content`），跳过 `a/code/pre` 内部；
     * 不改写 markdown 原文，只在 DOM 层补 `<a>`，避免影响流式重渲染与复制。</p>
     */
    MessageList.prototype._linkifyBare = function (root) {
        var scope = (root.classList && root.classList.contains('rad-chat-msg-content'))
            ? root : (root.querySelector ? root.querySelector('.rad-chat-msg-content') : null);
        if (!scope && root.closest) scope = root.closest('.rad-chat-msg-content');
        if (!scope || !global.document || !global.NodeFilter) return;
        // 流式追加时同一批会多次触发 observer：80ms 内对同一正文只扫一遍，避免 O(n²)
        if (scope._cnBareAt && (Date.now() - scope._cnBareAt) < 80) return;
        scope._cnBareAt = Date.now();
        var walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
            acceptNode: function (n) {
                if (!n.nodeValue || !/https?:\/\//i.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
                var p = n.parentNode;
                while (p && p !== scope) {
                    if (/^(A|CODE|PRE|SCRIPT|STYLE|TEXTAREA)$/.test(p.nodeName)) return NodeFilter.FILTER_REJECT;
                    p = p.parentNode;
                }
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        var nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        nodes.forEach(function (n) {
            var text = n.nodeValue;
            var re = /https?:\/\/[^\s<>"'）)】]+/gi;
            var last = 0;
            var m;
            var frag = document.createDocumentFragment();
            while ((m = re.exec(text)) !== null) {
                if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
                var a = document.createElement('a');
                a.href = m[0];
                a.textContent = m[0];
                a.target = '_blank';
                a.rel = 'noopener';
                frag.appendChild(a);
                last = m.index + m[0].length;
            }
            if (!last) return;
            if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
            n.parentNode.replaceChild(frag, n);
        });
    };

    MessageList.prototype._observeDocLinks = function () {
        var self = this;
        if (!this.el || !global.MutationObserver) return;
        new MutationObserver(function (muts) {
            muts.forEach(function (m) {
                Array.prototype.forEach.call(m.addedNodes || [], function (n) {
                    if (n && n.nodeType === 1) self._decorateDocLinks(n);
                });
            });
        }).observe(this.el, { childList: true, subtree: true });
    };

    MessageList.prototype._actionsHtml = function (hidden) {
        return '<div class="rad-chat-msg-actions' + (hidden ? ' rad-chat-actions-hidden' : '') + '">' +
            '<button class="rad-chat-action-btn rad-chat-action-copy" data-action="copy" title="复制"><i class="ri-file-copy-line"></i></button>' +
            '<button class="rad-chat-action-btn rad-chat-action-refresh" data-action="refresh" title="重新生成"><i class="ri-refresh-line"></i></button>' +
            '<button class="rad-chat-action-btn rad-chat-action-like" data-action="like" title="有帮助"><i class="ri-thumb-up-line"></i></button>' +
            '<button class="rad-chat-action-btn rad-chat-action-dislike" data-action="dislike" title="没帮助"><i class="ri-thumb-down-line"></i></button>' +
            '</div>';
    };

    /** 复制消息正文（clipboard → execCommand 回落，对齐旧实现） */
    MessageList.prototype._copy = function (btn, msgEl) {
        var contentEl = msgEl ? msgEl.querySelector('.rad-chat-msg-content') : null;
        var text = contentEl ? (contentEl.innerText || contentEl.textContent || '') : '';
        if (!text) { console.warn('[ChatNext.MessageList] 复制：内容为空'); return; }
        var self = this;
        var done = function () {
            btn.classList.add('copied');
            btn.innerHTML = '<i class="ri-check-line"></i>';
            setTimeout(function () {
                btn.classList.remove('copied');
                btn.innerHTML = '<i class="ri-file-copy-line"></i>';
            }, 1500);
        };
        var fallback = function () {
            try {
                var ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed'; ta.style.left = '-9999px';
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                ta.remove();
                done();
            } catch (ex) { console.warn('[ChatNext.MessageList] 复制失败: ' + ex.message); }
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, function (err) {
                console.warn('[ChatNext.MessageList] clipboard 失败，回落 execCommand: ' + (err && err.message));
                fallback();
            });
        } else { fallback(); }
        return self;
    };

    /** 最后一条用户消息文本（重新生成用） */
    MessageList.prototype.lastUserText = function () {
        return this._userTexts.length ? this._userTexts[this._userTexts.length - 1] : '';
    };

    /** 首条用户消息文本（★ 2026-09-22：会话标题兜底命名用，见 App#_applyConvoTitle） */
    MessageList.prototype.firstUserText = function () {
        return this._userTexts.length ? this._userTexts[0] : '';
    };

    /** ★ 2026-11-08（A2）：选项/正文归一化 —— 去 emoji、序号、空白与标点，便于比较 */
    function _normDupText(s) {
        return String(s == null ? '' : s)
            .replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '')
            .replace(/[\s\u3000·•—\-_|:：,，。.;；!！?？'"“”‘’()（）\[\]【】<>《》/\\]+/g, '')
            .toLowerCase();
    }

    /**
     * ★ 2026-11-08（A2）：**人工门出现时折叠正文里重复的选项列表**。
     *
     * <p>背景（2026-11-08 真机）：助手先回复「请选择要执行的操作：📤…☁️…🔍…✍️…」，
     * 随后同一组选项又出现在人工门卡片里 —— 同一屏两处展开，且把输入区顶出视口。</p>
     *
     * <p>口径：**只折叠高置信度的重复**，不删历史、不改数据：</p>
     * <ul>
     *   <li>正文 ≤ 1200 字；</li>
     *   <li>门选项归一化后（去 emoji/标点）在正文中命中 ≥ 2 条，且命中率 ≥ 50%
     *       （只有 1 个选项时命中 1 条即可）；</li>
     *   <li>折叠为 46px（首行可见）+「展开原文」按钮，用户随时可恢复；</li>
     *   <li>门关闭后**保持折叠**（用户手动展开才恢复）。</li>
     * </ul>
     *
     * @param node HumanStore 节点（含 options）
     * @returns {boolean} 是否实际执行了折叠
     */
    MessageList.prototype.collapseDuplicatePrompt = function (node) {
        if (!this.el || !node) return false;
        var opts = Array.isArray(node.options) ? node.options : [];
        if (!opts.length) return false;
        var labels = opts.map(function (o) {
            return _normDupText(typeof o === 'string' ? o : (o && (o.label || o.text || o.value)) || '');
        }).filter(function (x) { return x.length >= 2; });
        if (!labels.length) return false;
        var msgs = this.el.querySelectorAll('.rad-chat-msg-assistant');
        var el = msgs.length ? msgs[msgs.length - 1] : null;
        if (!el) return false;
        var content = el.querySelector('.rad-chat-msg-content');
        if (!content) return false;
        var text = content.textContent || '';
        if (text.length > 1200) return false;
        var norm = _normDupText(text);
        var hit = 0;
        for (var i = 0; i < labels.length; i++) {
            if (norm.indexOf(labels[i]) >= 0) hit++;
        }
        var need = Math.min(2, labels.length);
        if (hit < need || (hit / labels.length) < 0.5) return false;
        el.classList.add('cn-dup-prompt');
        el.setAttribute('data-dup-gate', String(node.confirmId || ''));
        if (!el.querySelector('.cn-dup-toggle')) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'cn-dup-toggle';
            btn.textContent = '展开原文';
            btn.setAttribute('aria-expanded', 'false');
            btn.addEventListener('click', function () {
                var open = el.classList.toggle('is-open');
                btn.textContent = open ? '收起原文' : '展开原文';
                btn.setAttribute('aria-expanded', open ? 'true' : 'false');
            });
            content.parentNode.insertBefore(btn, content.nextSibling);
        }
        return true;
    };

    /**
     * ★ 2026-10-18（非财务域下载对齐）：把文件路径统一归一为**财务 Agent 同款下载链接**。
     *
     * <p>背景：决策等非财务域会出现
     * {@code 下载文件路径：-------reports/cashflow/x.csv（已写入文件库，8,236 字节，状态 verified）-------}
     * 这类**纯文本路径** —— 用户看得到文件却点不动；财务 Agent 的产出物是
     * {@code flow_artifact{downloadUrl}} 渲染的下载卡。此处做文本归一并统一指向 VFS 下载端点
     * （{@code /artifacts/vfs/download}），与产出物横幅同一可下载口径。</p>
     *
     * <p>只改写文本、不伪造文件；端点不存在该文件时返回 404（如实暴露，不静默）。</p>
     */
    var VFS_DOWNLOAD_BASE = '/api/studio/chat/artifacts/vfs/download?path=';
    function _vfsDownloadUrl(p) { return VFS_DOWNLOAD_BASE + encodeURIComponent(String(p || '').trim()); }
    function _fileNameOf(p) {
        var s = String(p || '');
        var i = s.lastIndexOf('/');
        return i >= 0 ? s.substring(i + 1) : s;
    }
    function _linkifyDownloadPaths(text) {
        if (!text) return text;
        // ① 明确语义块：下载文件路径 + 已写入文件库/字节/状态
        text = text.replace(
            /下载文件路径[：:]\s*-*\s*([^\s（()]+?\.(?:csv|xlsx?|md|pdf|json|txt))\s*[（(]\s*已写入文件库[，,]\s*([\d,]+)\s*字节[，,]\s*状态\s*([A-Za-z]+)\s*[）)]\s*-*/g,
            function (m, p, size, status) {
                return '📥 **下载文件**：[' + _fileNameOf(p) + '](' + _vfsDownloadUrl(p) +
                    ')（' + size + ' 字节 · ' + status + '）';
            });
        // ② 反引号路径：仅常见 VFS 前缀，且跳过 ``` 代码块，避免误伤普通代码片段
        var parts = text.split(/```/);
        for (var i = 0; i < parts.length; i++) {
            if (i % 2 === 1) continue;
            parts[i] = parts[i].replace(
                /`((?:output|reports|process-inst|artifacts|data|tmp)\/[^`\n]+?\.(?:csv|xlsx?|md|pdf|json|txt))`/g,
                function (m, p) { return '[' + _fileNameOf(p) + '](' + _vfsDownloadUrl(p) + ')'; });
        }
        return parts.join('```');
    }

    MessageList.prototype._md = function (text, streaming) {
        text = _linkifyDownloadPaths(text);
        try {
            if (global.RAD && RAD.RadMarkdownRenderer && typeof RAD.RadMarkdownRenderer.render === 'function') {
                return RAD.RadMarkdownRenderer.render(text || '', { streaming: !!streaming });
            }
        } catch (e) { /* 降级为纯文本 */ }
        var div = document.createElement('div');
        div.textContent = text || '';
        return div.innerHTML.replace(/\n/g, '<br>');
    };

    /**
     * ★ 2026-09-12 对齐旧版 nlp-chat 头像设计（`NlpChatInlineUtils._roleAvatar`）：
     *   原实现只返回图标名、头像容器无样式类 ⇒ 界面上「只显示一个裸图标」（旧版是带底色/描边的圆形徽标）。
     *   现返回 {icon, cls}，cls 复用旧 CSS（`rad-chat-avatar-*`），零新增样式。
     */
    MessageList.prototype._avatarRole = function (role) {
        if (role === 'user') return { icon: 'ri-user-3-line', cls: 'rad-chat-avatar-user' };
        if (role === 'error') return { icon: 'ri-error-warning-line', cls: 'rad-chat-avatar-error' };
        // system/info 为 chatnext 新增角色（旧架构无对应类）→ 复用 AI 徽标样式，避免裸图标
        if (role === 'system') return { icon: 'ri-shield-check-line', cls: 'rad-chat-avatar-ai' };
        if (role === 'info') return { icon: 'ri-information-line', cls: 'rad-chat-avatar-ai' };
        return { icon: 'ri-sparkling-2-line', cls: 'rad-chat-avatar-ai' };
    };

    /** ★ 2026-09-15：AI 发言人名称（override/远端 agent 登记名优先；options.agentName 次之；缺省「财务智能体」） */
    MessageList.prototype._agentName = function (override) {
        var n = override || (this.options && this.options.agentName) || '';
        return String(n || '财务智能体');
    };

    /**
     * ★ 2026-09-27（多 agent 并发 P1）：远端 agent 显示名登记表。
     *   StreamDomain 收到带 agentId/agentName 的事件时登记；per-agent 气泡的发言人行据此渲染。
     * ★ 2026-09-27（P2-③ 信任徽章）：trust='verified'（本机代理/已验签）| 'claimed'
     *   （远端中继、身份声称级）——claimed 在发言人行追加"未验证"徽章。
     */
    MessageList.prototype.registerAgentName = function (agentId, agentName, trust) {
        if (!agentId) return this;
        if (!this._agentNameRegistry) this._agentNameRegistry = {};
        var prev = this._agentNameRegistry[String(agentId)] || {};
        this._agentNameRegistry[String(agentId)] = {
            name: String(agentName || agentId),
            trust: trust || prev.trust || 'claimed'
        };
        return this;
    };

    /** 当前登录用户（口径与 App/旧架构一致：localStorage ooder.userId；宿主可注入 userId()） */
    MessageList.prototype._currentUser = function () {
        try {
            if (this.options.userId) return String(this.options.userId() || '');
            return String(global.localStorage.getItem('ooder.userId') || '');
        } catch (e) { return ''; }
    };

    /** userId → 稳定色环索引（0~7）——算法与旧 `NlpChatInlineUtils._senderColorIdx` 完全一致（同人同色） */
    MessageList.prototype._senderColorIdx = function (userId) {
        if (!userId) return 0;
        var h = 0;
        for (var i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
        return h % 8;
    };

    /** ★ 2026-09-28（审计 P1-5）：能力段 key（与 Copy.agentKey 同口径，Copy 未加载时本地兜底） */
    function agentKeyOf(agentId) {
        var CP = global.ChatNext && global.ChatNext.Copy;
        if (CP && CP.agentKey) return CP.agentKey(agentId);
        var s = String(agentId == null ? '' : agentId);
        return s ? s.split('.').pop() : '';
    }

    /** ★ 2026-09-28（审计 Y3）：业务 Agent 头像图标（能力段 → Remix Icon，未知落机器人） */
    var AGENT_ICON = {
        'bank-statement': 'ri-bank-line', 'tax': 'ri-percent-line', 'tax-burden': 'ri-percent-line',
        'reimburse': 'ri-wallet-3-line', 'invoice-recon': 'ri-file-list-3-line',
        'invoice-receipt': 'ri-file-list-3-line',
        'ledger': 'ri-book-2-line', 'voucher': 'ri-file-paper-2-line',
        'p2a-route': 'ri-route-line'
    };
    function agentIconOf(agentId) {
        var k = agentKeyOf(agentId);
        var ic = AGENT_ICON[k] || 'ri-robot-2-line';
        return '<i class="' + ic + '"></i>';
    }
    function currentKindIsAgent(kind) { return kind === 'agent'; }

    /**
     * ★ 对齐旧版 `NlpChatInline._msgSenderProps`（M1 多用户协同 2026-09-08）：
     *   他人 user 消息 → 左对齐(`rad-chat-msg-other`) + **首字头像** + **名字** + 稳定色环；
     *   我的受托发言 → 仅「代{owner}」角标（气泡保持右侧）；
     *   我/匿名/存量（无 senderUserId）→ 全空 props，走 role 默认渲染（零回归）。
     *   无数据不伪造发言人。
     */
    MessageList.prototype._senderProps = function (meta) {
        var empty = { otherClass: '', senderHeader: '', avatarInner: '', avatarClass: '' };
        if (!meta || meta.role !== 'user' || !meta.senderUserId) return empty;
        var cur = this._currentUser();
        var mine = !!cur && meta.senderUserId === cur;
        var owner = meta.delegateOf ? (meta.delegateName || meta.delegateOf) : '';
        var badge = owner
            ? '<span class="cn-msg-delegate" title="受托办理（委托人：' +
              this._escape(owner).replace(/"/g, '&quot;') + '）">代' + this._escape(owner) + '</span>'
            : '';
        if (mine) {
            return { otherClass: '', senderHeader: badge
                ? '<div class="rad-chat-msg-name rad-chat-msg-name-mine-delegate">' + badge + '</div>' : '',
                avatarInner: '', avatarClass: '' };
        }
        var name = meta.senderName || meta.senderUserId;
        // ★★★ 2026-09-28（审计 P1-5）：色环按**能力段**取（去掉 fin./llm. 命名空间前缀）——
        //   同一能力的 fin.tax 与 llm.tax 显示名相同，若按全串 hash 会得到两种颜色
        //   （实测 c0 蓝 vs c2 橙），用户看到"同名不同色"。
        var kind = meta.speakerKind || '';
        var isAgent = currentKindIsAgent(kind);
        // ★★★ 2026-09-28（审计 Y4 补漏）：**任何 A2A 气泡都走协作外观**，包括由内部管道
        //   （p2a-route 等，归「系统」人格）发起的"已委托给 X"记录 —— 否则它们会退回
        //   role=user 的"我发的消息"渐变底色（实测复测残留：委托气泡 bgImage 仍为蓝紫渐变）。
        var isA2a = isAgent || !!meta.a2a;
        var reg = (this._agentNameRegistry && this._agentNameRegistry[String(meta.senderUserId)]) || {};
        var colorKey = isAgent ? agentKeyOf(meta.senderUserId) : meta.senderUserId;
        var colorCls = 'rad-msg-sender-c' + this._senderColorIdx(colorKey);
        // ★★★ 2026-09-28（审计 P1-4）：trust 徽章此前只在 assistant 行渲染，A2A 气泡走本分支
        //   ⇒ 远端中继（claimed）来源在协作气泡上完全不可见。现补齐（口径与 assistant 行一致）。
        var trust = meta.agentTrust || reg.trust || '';
        var tl0 = (trust === 'claimed') ? trustText(trust) : '';
        var trustBadge = (isAgent && tl0)
            ? '<span class="cn-a2a-trust" title="' + this._escape(trustTip(trust)) + '">' + tl0 + '</span>'
            : '';
        var label;
        if (isAgent) {
            label = '<i class="ri-sparkling-2-line"></i>' + this._escape(name) + '：' + trustBadge;
        } else if (kind === 'system') {
            label = this._escape(name) + '：';
        } else {
            label = this._escape(name);
        }
        return {
            // ★ 审计 P0-2：A2A 协作气泡挂专用类，与"我发的消息"彻底解耦（底色/尾巴/失败态）
            // ★ 审计 Y4：内部管道（系统人格）走 `is-sys` 变体，强调边用 muted 色而非紫
            otherClass: ' rad-chat-msg-other' + (isA2a ? ' rad-chat-msg-a2a' : '')
                + (isA2a && !isAgent ? ' is-sys' : ''),
            senderHeader: '<div class="rad-chat-msg-name ' + colorCls + '">' + label + badge + '</div>',
            // ★ 审计 Y3：Agent 头像用**能力图标**替代无意义的中文首字（「税」「系」）；
            //   内部管道用「委托路由」图标（不再是无意义的首字头像）
            avatarInner: isAgent ? agentIconOf(meta.senderUserId)
                : (isA2a ? '<i class="ri-share-forward-line"></i>'
                         : this._escape(String(name).charAt(0).toUpperCase())),
            avatarClass: 'rad-chat-avatar-peer ' + colorCls
        };
    };

    MessageList.prototype._nearBottom = function () {
        if (!this.el) return true;
        return this.el.scrollTop + this.el.clientHeight >= this.el.scrollHeight - 40;
    };

    MessageList.prototype._autoScroll = function (force) {
        if (!this.el) return;
        if (force || this._nearBottom()) this.el.scrollTop = this.el.scrollHeight;
    };

    /**
     * 生成气泡 DOM（含 data-msg-id / data-convo-id / assistant 操作条）
     * 结构对齐旧架构：`.rad-chat-msg(flex)` > `avatar` + `.rad-chat-msg-body`(flex:1) > content + actions
     * （必须用 `.rad-chat-msg-body` 包裹，否则操作条会作为第三个 flex item 横排错位）
     */
    MessageList.prototype._makeEl = function (role, msgId, actionsHidden, sp0) {
        var el = document.createElement('div');
        el.setAttribute('data-msg-id', msgId || ('m_' + (++this._seq) + '_' + Date.now()));
        var cid = this.options.convoId ? this.options.convoId() : '';
        if (cid) el.setAttribute('data-convo-id', cid);
        // ★ 2026-09-12 对齐旧版模板（NlpChatInlineUI.message）：
        //   avatar 带样式类（徽标底色/描边）+ 他人消息 {otherClass} 左对齐 + {senderHeader} 发言人行
        var av = this._avatarRole(role);
        var sp = sp0 || {};
        // ★ 2026-09-15 修复（可辨识性）：AI 回复行原本**没有发言人**（senderHeader 恒空），
        //   业务人员看不出这条是谁在回答（与左侧"他人消息"有名字的呈现不一致）。
        //   现为 assistant 补发言人名称（profile.agentName 可配，缺省「财务智能体」）；
        //   info/system（后端留痕/通知）标注为「系统」，便于与 AI 回答区分。
        var header = sp.senderHeader || '';
        if (!header && role === 'assistant') {
            // ★ 2026-09-27（P2-③ 信任徽章）：claimed 级远端 agent 在名称后追加"未验证"标记
            var tl = (sp.agentTrust === 'claimed') ? trustText(sp.agentTrust) : '';
            var trustBadge = tl
                ? '<span style="font-size:11px;opacity:.6;margin-left:4px;border:1px solid currentColor;' +
                  'border-radius:3px;padding:0 3px" title="' + this._escape(trustTip(sp.agentTrust)) + '">' + tl + '</span>' : '';
            header = '<div class="rad-chat-msg-name rad-chat-msg-name-agent">' +
                        '<i class="ri-sparkling-2-line"></i>' + this._escape(this._agentName(sp.agentDisplayName)) +
                        trustBadge + '</div>';
        } else if (!header && (role === 'system' || role === 'info')) {
            header = '<div class="rad-chat-msg-name rad-chat-msg-name-sys">' +
                        '<i class="ri-shield-check-line"></i>系统</div>';
        }
        el.className = 'rad-chat-msg rad-chat-msg-' + role + (sp.otherClass || '') + (sp.a2aFail ? ' is-fail' : '');
        // ★ 2026-09-22（张海艳审计反馈）：assistant 行原本渲染「28px 空头像 + 下方发言人行」两个元素，
        //   头像里只有与发言人行**同一个** ✨ 图标、没有任何文字 → 观感是"一个空聊天人 + 重复的财务智能体"
        //   （且 .rad-chat-msg-assistant 为纵向布局，两者各占一行）。assistant 行移除独立头像，
        //   身份统一由下方 `rad-chat-msg-name-agent`（✨ + 智能体名）承载；其它角色（user/info/system）不受影响。
        var avatarHtml = (role === 'assistant') ? '' :
            '<div class="rad-chat-msg-avatar ' + (sp.avatarClass || av.cls) + '">' +
                (sp.avatarInner || ('<i class="' + av.icon + '"></i>')) + '</div>';
        el.innerHTML = avatarHtml +
                       '<div class="rad-chat-msg-body">' + header +
                           '<div class="rad-chat-msg-content"></div>' +
                           (role === 'assistant' ? this._actionsHtml(actionsHidden) : '') + '</div>';
        return el;
    };

    /**
     * ★★★ 2026-09-28（展示审计 P1-4 收口）：**后知身份** —— 原位补/撤信任徽章。
     *
     * <p>回读链路中气泡可能先由"会话侧引用投影"创建（该投影不含 `targetNodeId`，属协议侧字段），
     * 此时无法判定是否跨节点 ⇒ 无徽章；随后 `_applyA2aLedger` 从协议台账拿到 `target_node_id`
     * 才知道这是远端执行体。若只在建泡时判定一次，就会出现"实时有徽章、刷新后消失"。</p>
     *
     * @param trust 'claimed' 显示「未验证」；空/其他 撤销徽章
     */
    MessageList.prototype.markTrust = function (msgId, trust) {
        if (!this.el || !msgId) return false;
        var el = this.el.querySelector('[data-msg-id="' + String(msgId).replace(/"/g, '\\"') + '"]');
        if (!el) return false;
        var head = el.querySelector('.rad-chat-msg-name');
        if (!head) return false;
        var badge = head.querySelector('.cn-a2a-trust');
        var want = (trust === 'claimed');
        if (want && !badge) {
            badge = document.createElement('span');
            badge.className = 'cn-a2a-trust';
            badge.setAttribute('title', trustTip(trust));
            badge.textContent = trustText(trust);
            head.appendChild(badge);
            return true;
        }
        if (!want && badge) { badge.remove(); return true; }
        return false;
    };

    /**
     * ★ 2026-09-28（审计 Y6）：把已出泡的 A2A 气泡切换到失败态（红色左强调边）。
     * 状态推进（SENT→PUBLISHED→UNDELIVERABLE）与原文到达共用同一气泡，
     * 故失败态必须在**原位**更新，而不是另出一泡。
     */
    MessageList.prototype.markFail = function (msgId, fail) {
        if (!this.el || !msgId) return false;
        var sel = '[data-msg-id="' + String(msgId).replace(/"/g, '\\"') + '"]';
        var el = this.el.querySelector(sel);
        if (!el) return false;
        var want = !!fail;
        if (el.classList.contains('is-fail') === want) return false;
        el.classList.toggle('is-fail', want);
        return true;
    };

    MessageList.prototype.clear = function () {
        if (this.el) this.el.innerHTML = '';
        this._streamEl = null; this._streamRaw = null; this._streamText = '';
        this._thinkText = '';
        this._userTexts = [];
        return this;
    };

    MessageList.prototype.removeWelcome = function () {
        var w = this.el && (this.el.querySelector('.cn-welcome') || this.el.querySelector('.rad-chat-welcome'));
        if (w) w.remove();
    };

    /**
     * 追加一条消息（role: user|assistant|info|error|system）
     * meta: ★Q9 {senderUserId, senderName, delegateOf, delegateName} → 发言人行由 `_senderProps` 生成
     */
    MessageList.prototype.append = function (role, content, msgId, meta) {
        if (!this.el) return null;
        // ★ 2026-09-12：空内容不建气泡（与历史装载 `if (!content) return;` 同口径）——
        //   占位请走 `startAssistant()`，避免再产生"只有头像的空层"
        if (content == null || String(content).trim() === '') return null;
        this.removeWelcome();
        if (role === 'user') this._userTexts.push(String(content == null ? '' : content));
        // ★★★ 2026-09-28（审计 P1-4/P0-2 复测残留）：本方法会**重建** meta 对象，
        //   只透传 5 个字段 ⇒ 新增的 `a2a`（协作外观）/`agentTrust`（信任徽章）/`a2aFail`（失败态）
        //   在 append 路径被静默丢弃（实测：气泡未挂 `.rad-chat-msg-a2a`、无徽章、无失败红边）。
        //   现按需透传，保持 `_senderProps` 与调用方口径一致。
        var sp = this._senderProps({
            role: role,
            senderUserId: meta && meta.senderUserId,
            senderName: meta && meta.senderName,
            delegateOf: meta && meta.delegateOf,
            delegateName: meta && meta.delegateName,
            speakerKind: meta && meta.speakerKind,
            a2a: !!(meta && meta.a2a),
            agentTrust: meta && meta.agentTrust,
            a2aFail: !!(meta && meta.a2aFail)
        });
        var el = this._makeEl(role, msgId, false, sp);
        // ★ Q5（批次 A）：决策留痕（system）按纯文本渲染 —— 文本由后端 buildDecisionText 组装，
        //   走 markdown 反而会让「**」等符号被误解析，且审计文本应保持原样
        // ★ 2026-10-01（工具结果 TEXT 泄漏）：用户面正文闸门 —— 结构化数据不上屏
        //   （user 角色除外：那是用户自己输入的原文，不做改写）
        var safeContent = (role === 'user') ? content : sanitizeUserText(content);
        // ★ 2026-11-08（空助手气泡）：user 原文之外，**闸门后**仍为空的内容一律不建气泡。
        //   证据：后端/工具链会把内部标记（_HUMAN_、结构化 JSON 等）当 assistant 正文下发，
        //   sanitizeUserText 清空后 `_md('')` 仍会 append 一条只有头像的空层。
        if (role !== 'user' && String(safeContent == null ? '' : safeContent).trim() === '') {
            return null;
        }
        /**
         * ★ 2026-11-28（TODO-13）：**相邻同文助手气泡去重**。
         *
         * 实证：暂停/续跑链上同一段澄清消息在正文出现两遍（流式帧一份 + 收尾/replay 帧一份），
         * 其中一份因 `BusinessTermMapper` 把 `key=value` 整段删除而只剩「、、、、、」。
         * 判定口径（保守）：仅当**紧邻上一条 DOM 就是助手气泡**（中间没有用户消息）
         * 且规范化文本（去标题标记/空白）完全相同时跳过；其余情况一律照常追加。
         */
        if (role === 'assistant' && this._isSameAsLastAssistant(safeContent)) return null;
        el.querySelector('.rad-chat-msg-content').innerHTML =
            (role === 'info' || role === 'error' || role === 'system')
                ? this._escape(safeContent) : this._md(safeContent, false);
        // ★ 2026-11-28（TODO-13）：记录原始文本，供"相邻同文"判定（DOM innerText 会被 Markdown 改写）
        el._cnRawText = String(safeContent == null ? '' : safeContent);
        // ★ 2026-10-18（工具卡历史回放）：assistant 消息按持久化 toolCalls 重建工具卡
        if (role === 'assistant' && meta && meta.toolCalls) {
            this._renderHistoryToolCards(el, meta.toolCalls);
        }
        this.el.appendChild(el);
        // ★ 2026-10-18（Token 计量闭环）：历史消息的用量明细随气泡渲染（无则不出）
        if (role === 'assistant') {
            this._lastAssistantEl = el;
            if (meta && (meta.usage || meta.tokenCount)) {
                this._renderUsageChip(el, meta.usage, meta.tokenCount);
            }
        }
        this._autoScroll(true);
        return el;
    };

    /** ★ 2026-11-28（TODO-13）：去标题标记/空白后的规范化文本（用于"相邻同文"判定） */
    function normalizeForDedup(s) {
        return String(s == null ? '' : s)
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/\s+/g, '')
            .trim();
    }

    /**
     * ★ 2026-11-28（TODO-13）：上一条 DOM 是否为**同文**助手气泡。
     *
     * <p>只在"紧邻"时成立（`lastElementChild` 即助手行）—— 中间夹了用户消息就一定是新一轮，
     * 重复提问得到同样回答属正常，不在此处拦截。</p>
     */
    MessageList.prototype._isSameAsLastAssistant = function (text) {
        if (!this.el) return false;
        var last = this.el.lastElementChild;
        if (!last || !last.classList || !last.classList.contains('rad-chat-msg-assistant')) return false;
        var prev = last._cnRawText;
        if (prev == null) {
            var c = last.querySelector('.rad-chat-msg-content');
            prev = c ? (c.innerText || c.textContent || '') : '';
        }
        var a = normalizeForDedup(prev);
        var b = normalizeForDedup(text);
        // 阈值：短句（寒暄/回执）重复可能是两个执行体各自应答，不做拦截；只处理整段正文重复
        if (!a || !b || b.length < 40 || a !== b) return false;
        console.info('[ChatNext] 相邻同文助手气泡已去重（' + b.length + ' 字）');
        return true;
    };

    /** 历史工具链解析：字符串 JSON / 数组 / null。 */
    function parseToolCalls(tc) {
        if (!tc) return [];
        if (Object.prototype.toString.call(tc) === '[object Array]') return tc;
        try {
            var v = (typeof tc === 'string') ? JSON.parse(tc) : tc;
            return Object.prototype.toString.call(v) === '[object Array]' ? v : [];
        } catch (e) {
            return [];
        }
    }

    /** ★ 2026-10-18：结构/协议类工具与实时 SSE 同口径不上用户面（避免“工具装载/工具查找”噪声卡） */
    var HISTORY_STRUCTURAL_TOOLS = { tools_load: 1, tools_find: 1, tools_index: 1 };

    function visibleToolCalls(tc) {
        return parseToolCalls(tc).filter(function (t) {
            return t && !HISTORY_STRUCTURAL_TOOLS[t.toolName];
        });
    }

    /** 历史工具状态：优先 status，其次 success（兼容旧数据） */
    function historyToolStatus(t) {
        // ★ 2026-11-05：授权门拦截（success=false + needAuthorization）→ 待授权，不显示"失败"
        if (t && (t.needAuthorization === true || (t.output && t.output.needAuthorization === true))) {
            return { cls: 'running', text: '待授权' };
        }
        if (t && (t.status === 'failed' || t.success === false)) return { cls: 'failed', text: '失败' };
        if (t && (t.status === 'completed' || t.status === 'done' || t.success === true)) return { cls: 'completed', text: '已完成' };
        return { cls: 'running', text: '执行中' };
    }

    function historyJsonText(v) {
        if (v === null || v === undefined || v === '') return '';
        var s;
        try { s = (typeof v === 'string') ? v : JSON.stringify(v, null, 2); }
        catch (e) { s = String(v); }
        s = String(s);
        return s.length > 4000 ? (s.slice(0, 4000) + '\n…（已截断）') : s;
    }

    /**
     * ★ 2026-10-18（工具卡历史回放）：把持久化 toolCalls 重建为与实时一致的卡片。
     *
     * <p>修复点：① 刷新/切会话后 `.cn-tool-card` 全部消失；② 旧实现只渲染一行 Markdown，
     * 导致状态恒 ⌛、无业务摘要。卡片默认折叠，卡头常显 `displayName + summary + 状态`。</p>
     */
    MessageList.prototype._renderHistoryToolCards = function (el, tc) {
        var list = visibleToolCalls(tc);
        if (!list.length) return false;
        var body = el.querySelector('.rad-chat-msg-body');
        if (!body) return false;
        var wrap = document.createElement('div');
        wrap.className = 'cn-tool-cards cn-tool-cards-history';
        for (var i = 0; i < list.length; i++) {
            var t = list[i] || {};
            var st = historyToolStatus(t);
            var card = document.createElement('div');
            card.className = 'cn-tool-card is-collapsed';
            card.setAttribute('data-status', st.cls);
            card.innerHTML = '<div class="cn-tool-head"><i class="ri-tools-line"></i>' +
                '<span class="cn-tool-name"></span><span class="cn-tool-summary"></span>' +
                '<span class="cn-tool-status"></span>' +
                '<i class="cn-tool-caret ri-arrow-down-s-line"></i></div>' +
                '<div class="cn-tool-body"><div class="cn-tool-subtitle"></div><div class="cn-tool-out"></div></div>';
            var head = card.querySelector('.cn-tool-head');
            head.addEventListener('click', (function (c) {
                return function () { c.classList.toggle('is-collapsed'); };
            })(card));
            card.querySelector('.cn-tool-name').textContent =
                t.displayName || HISTORY_TOOL_CN[t.toolName] || t.toolName || 'tool';
            card.querySelector('.cn-tool-status').textContent = st.text;
            var summary = t.summary ? String(t.summary) : '';
            if (summary) {
                var sumEl = card.querySelector('.cn-tool-summary');
                sumEl.textContent = summary.length > 80 ? (summary.slice(0, 80) + '…') : summary;
                sumEl.setAttribute('title', summary);
                var sub = card.querySelector('.cn-tool-subtitle');
                sub.innerHTML = '<details class="cn-tool-sub"><summary>摘要</summary>' +
                    '<div class="cn-tool-sub-body"></div></details>';
                sub.querySelector('.cn-tool-sub-body').textContent = summary;
            }
            var args = historyJsonText(t.arguments);
            var result = historyJsonText(t.result);
            if (args || result) {
                var out = card.querySelector('.cn-tool-out');
                var html = '<details class="cn-tool-sub"><summary>参数 / 结果</summary>';
                if (args) html += '<div class="cn-tool-sub-body">参数：\n' + this._escape(args) + '</div>';
                if (result) html += '<div class="cn-tool-sub-body">结果：\n' + this._escape(result) + '</div>';
                html += '</details>';
                out.innerHTML = html;
            }
            wrap.appendChild(card);
        }
        var actions = body.querySelector('.rad-chat-msg-actions');
        if (actions) body.insertBefore(wrap, actions);
        else body.appendChild(wrap);
        return true;
    };

    MessageList.prototype._escape = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    /**
     * ★ 2026-09-28（远端返回原文）：**原地更新**已存在气泡的正文（按 `data-msg-id` 定位）。
     *
     * <p>动机：A2A 的 SSE 事件只带信封（messageId/direction/status/…），**不含返回内容**；
     * 同一 messageId 还会顺序推进 `SENT→PUBLISHED→RECV`。旧实现按 messageId 首次即幂等丢弃，
     * 导致 ① 气泡永远停在首帧文案 ② 远端 `success:false` 也显示"已完成任务处理并返回结果"（假成功）。
     * 现由 `App._syncA2aLedger` 从会话账本（`/api/studio/a2a/messages` 的 `payload_json`）取回原文后调用本方法刷新。</p>
     *
     * @return 是否命中并更新
     */
    MessageList.prototype.updateContent = function (msgId, content) {
        if (!this.el || !msgId) return false;
        if (content == null || String(content).trim() === '') return false;
        var sel = '[data-msg-id="' + String(msgId).replace(/["\\]/g, '') + '"]';
        var el = this.el.querySelector(sel);
        if (!el) return false;
        var box = el.querySelector('.rad-chat-msg-content');
        if (!box) return false;
        box.innerHTML = this._md(sanitizeUserText(content), false);
        return true;
    };

    /**
     * 开始一条流式 assistant 气泡（操作条先隐藏，避免对半成品重新生成）。
     * ★ 2026-09-27（多 agent 并发 P1）：agentKey/agentName —— 远端 agent 事件到达且与当前
     *   流式气泡归属不同时，App.sink 会先收尾当前气泡再以新归属开新气泡（顺序双气泡，不交叠）。
     */
    MessageList.prototype.startAssistant = function (agentKey, agentName) {
        if (!this.el) return null;
        this.removeWelcome();
        this._streamAgentKey = agentKey || 'local';
        var regEntry = (this._agentNameRegistry && this._agentNameRegistry[this._streamAgentKey]) || {};
        var display = agentName || regEntry.name || null;
        this._streamAgentName = display;
        var el = this._makeEl('assistant', null, true,
            (display || regEntry.trust) ? { agentDisplayName: display, agentTrust: regEntry.trust } : null);
        el.classList.add('is-streaming');
        // ★ 2026-09-15：流式正文容器改为块级 div（Markdown 会产出 <h3>/<p>/<ul> 等块元素）
        el.querySelector('.rad-chat-msg-content').innerHTML = '<div class="cn-stream-raw"></div>';
        this.el.appendChild(el);
        this._streamEl = el;
        this._lastAssistantEl = el;
        this._streamRaw = el.querySelector('.cn-stream-raw');
        this._streamText = '';
        if (this._streamTimer) { clearTimeout(this._streamTimer); this._streamTimer = null; }   // ★ 2026-09-15
        if (this._thinkTimer) { clearTimeout(this._thinkTimer); this._thinkTimer = null; }   // ★ 2026-09-15
        this._thinkText = '';                    // ★ R3-2：思考文本独立累积
        this._autoScroll(true);
        return el;
    };

    /**
     * 流式追加（chunk 已由 StreamChannel 批量）
     * ★ 2026-09-15 修复（业务友好）：**流式期间即做 Markdown 渲染**（限频 STREAM_RENDER_THROTTLE）。
     *   原实现流式期只 `textContent = 原文`、仅收尾才转 MD ⇒ 凡**不收尾**的中间态
     *   （等待人工确认 / 长任务 / 超时 / 中断）会把 `### 标题`、`_HUMAN_`、`**加粗**` 等
     *   Markdown 语法符号长期暴露给业务人员（真机证据：`### ⚙️ 意图歧义消解 _HUMAN_ 等待用户确认选择...`）。
     */
    MessageList.prototype.streamAssistant = function (text, agentKey, agentName) {
        if (text == null) return this;
        // ★ 2026-09-27（多 agent 并发 P1）：跨 agent 到达 → 先收尾当前气泡再开新气泡（防交叠污染）
        var ak = agentKey || 'local';
        if (!this._streamEl || this._streamAgentKey !== ak) {
            if (this._streamEl) this.finishAssistant();
            this.startAssistant(ak, agentName);
        }
        this._streamText += String(text);
        var self = this;
        if (!this._streamTimer) {
            this._streamTimer = setTimeout(function () {
                self._streamTimer = null;
                self._renderStreamBody();
            }, STREAM_RENDER_THROTTLE);
        }
        this._autoScroll(false);
        return this;
    };

    /** ★ 2026-09-15：正文流式 Markdown 渲染（节流调用；渲染异常时降级为裸文本，保底可读） */
    MessageList.prototype._renderStreamBody = function () {
        var raw = this._streamRaw;
        if (!raw) return this;
        // ★ 2026-10-01（工具结果 TEXT 泄漏）：流式正文闸门（`token.text`/`flow_step.streamText`/
        //   `flow_paused_summary` 均经 `streamAssistant` 汇入 `_streamText`）—— 结构化数据不上屏
        var streamSafe = sanitizeUserText(this._streamText);
        try {
            raw.innerHTML = this._md(streamSafe, true);
            raw.classList.add('is-md');
            raw.style.whiteSpace = 'normal';
        } catch (e) {
            raw.classList.remove('is-md');
            raw.textContent = streamSafe;
            raw.style.whiteSpace = 'pre-wrap';
        }
        this._autoScroll(false);
        return this;
    };

    /* ---------------- ★ R3-2 思考过程（独立折叠块） ---------------- */

    /** 取/建当前流式气泡内的思考折叠块（位于正文之前，幂等） */
    MessageList.prototype._thinkEl = function () {
        var host = this._streamEl;
        if (!host) return null;
        var el = host.querySelector('.cn-think');
        if (el) return el;
        var bodyEl = host.querySelector('.rad-chat-msg-body') || host;
        var content = host.querySelector('.rad-chat-msg-content');
        el = document.createElement('details');
        el.className = 'cn-think';
        el.setAttribute('open', '');             // 流式期间展开（可见尾部）
        el.innerHTML = '<summary class="cn-think-head"><i class="ri-brain-line"></i> 思考过程' +
            '<span class="cn-think-meta"></span></summary><div class="cn-think-body"></div>';
        if (content && bodyEl.contains(content)) bodyEl.insertBefore(el, content);
        else bodyEl.appendChild(el);
        return el;
    };

    /**
     * ★ 2026-09-15 修复：思考正文渲染（Markdown + 节流）
     *   - 原实现 `bodyEl.textContent = tail`：**裸文本** → `### 标题`、`**加粗**`、`_HUMAN_` 等
     *     语法符号直接暴露给业务人员（真机截图可见 `### ⚙️ 意图歧义消解 _HUMAN_`）；
     *   - 现与正文同一渲染器 `_md()`（含 streaming 模式），**限频**（THINK_RENDER_THROTTLE）避免高频重排；
     *   - `force=true`（收尾）→ 渲染**全文**（不再截断）。
     */
    MessageList.prototype._renderThink = function (force) {
        var host = this._streamEl;
        if (!host) return this;
        var el = host.querySelector('.cn-think');
        if (!el) return this;
        var bodyEl = el.querySelector('.cn-think-body');
        var meta = el.querySelector('.cn-think-meta');
        var all = this._thinkText || '';
        var cut = all.length > THINK_TAIL_CHARS;
        var shown = (cut && !force) ? all.slice(all.length - THINK_TAIL_CHARS) : all;
        if (meta) meta.textContent = ' · ' + all.length + ' 字' + (force ? '（点击展开查看全文）' : '');
        if (!bodyEl) return this;
        if (!all) { bodyEl.innerHTML = ''; return this; }
        try {
            bodyEl.classList.add('is-md');                 // 切到 Markdown 版式（不再 pre-wrap 裸文本）
            bodyEl.innerHTML = (cut && !force
                ? '<div class="cn-think-cut">…（流式输出中，仅显示最近 ' + THINK_TAIL_CHARS + ' 字；完成后可展开查看全文）</div>'
                : '') + this._md(shown, !force);
        } catch (e) {
            bodyEl.classList.remove('is-md');
            bodyEl.textContent = shown;
        }
        return this;
    };

    /**
     * 追加思考文本 → 独立折叠块。
     * ★ 2026-09-15：流式期间按 THINK_TAIL_CHARS 窗口 + 节流做 **Markdown** 渲染（原文全量留在 `_thinkText`）；
     *   收尾由 `finishAssistant` 调用 `_renderThink(true)` 渲染全文。与正文（`streamAssistant`）互不干扰。
     */
    MessageList.prototype.streamThinking = function (text, agentKey, agentName) {
        if (text == null) return this;
        var s = String(text);
        /**
         * ★ M-11(2026-09-16)：**过滤"进度占位语"，别把它当思考过程**。
         * 实测（探针）：一轮对话的流计数为 `{progress:11, step:11, thinking:1, token:3}`、**`flow_thinking:0`**
         * —— 后端只推了 1 条 `thinking`，其内容是 `正在分析需求...` 这类**进度语**（`StreamDomain` 取 `d.detail || d.text`），
         * 于是折叠块"思考过程 · 9 字"展开后只有这一句、看起来像**空的**。
         * 这类进度语应留在进度条（`progress` 通道），故在此静默丢弃；真实推理分片（`flow_thinking.chunk`）照常累积。
         * 判定：整条只有"正在…/已…"一句短状态（≤40 字、无句号/换行）且以省略号结尾。
         */
        if (s.trim().length > 0 && s.length <= 40 && !/[\n。]/.test(s) && /^(正在|已)/.test(s.trim())) return this;
        // ★ 2026-09-27（多 agent 并发 P1）：跨 agent 到达 → 先收尾当前气泡再开新气泡
        {
            var tak = agentKey || 'local';
            if (!this._streamEl || this._streamAgentKey !== tak) {
                if (this._streamEl) this.finishAssistant();
                this.startAssistant(tak, agentName);
            }
        }
        this._thinkText = (this._thinkText || '') + s;
        var el = this._thinkEl();
        if (!el) return this;
        var self = this;
        if (!this._thinkTimer) {
            this._thinkTimer = setTimeout(function () {
                self._thinkTimer = null;
                self._renderThink(false);
            }, THINK_RENDER_THROTTLE);
        }
        var meta = el.querySelector('.cn-think-meta');
        if (meta) meta.textContent = ' · ' + this._thinkText.length + ' 字';   // 字数实时反馈（不等节流）
        this._autoScroll(false);
        return this;
    };

    MessageList.prototype._streaming = function () { return !!this._streamEl; };
    /** ★ 2026-11-09：公开流式态 —— App 在历史重载前据此避让（防空历史冲掉正在输出的正文） */
    MessageList.prototype.isStreaming = function () { return !!this._streamEl; };

    /** 当前流式正文累积长度（供 complete 校正诊断，R3-4） */
    MessageList.prototype.streamLength = function () { return (this._streamText || '').length; };

    /** ★ 2026-11-08（P0-C）：当前流式正文原文（供收尾"空则补、非空则追加"判定） */
    MessageList.prototype.streamText = function () { return this._streamText || ''; };

    /** 结束流式；final 非空则覆盖累积文本（如 complete.summary） */
    MessageList.prototype.finishAssistant = function (finalText) {
        var text = (finalText != null && String(finalText).trim() !== '') ? String(finalText) : this._streamText;
        // ★ 2026-10-01（工具结果 TEXT 泄漏）：收尾正文闸门（`complete.content`/`complete.summary`）
        var textSafe = sanitizeUserText(text);
        // ★ P0（2026-09-13）：收尾钩子（公司主体识别等消费最终文本）
        if (this.options.onFinished) { try { this.options.onFinished(text); } catch (e) { /* 不阻断主链 */ } }
        if (!this._streamEl) {
            if (textSafe) this.append('assistant', textSafe);
            return this;
        }
        var content = this._streamEl.querySelector('.rad-chat-msg-content');
        if (content) content.innerHTML = textSafe ? this._md(textSafe, false) : '';
        // ★ 2026-11-28（TODO-13）：记录收尾原文，供后续"相邻同文"去重判定
        this._streamEl._cnRawText = textSafe || '';
        // ★ R3-2：收尾自动折叠思考块（过程性内容默认收起，避免文本爆炸）
        // ★ 2026-09-15 修复：折叠前渲染**全文 Markdown**（原实现只回填尾部窗口 → 前文永久丢失，
        //   业务人员无法回看完整思考过程；且裸文本不转 MD）。折叠态不占版面，展开即见全文。
        if (this._streamTimer) { clearTimeout(this._streamTimer); this._streamTimer = null; }   // ★ 2026-09-15：避免收尾后被迟到的流式渲染覆盖
        if (this._thinkTimer) { clearTimeout(this._thinkTimer); this._thinkTimer = null; }
        var think = this._streamEl.querySelector('.cn-think');
        if (think) {
            this._renderThink(true);
            think.removeAttribute('open');
        }
        // ★ 2026-09-12 空壳清理（真机缺陷）：流式气泡若**既无正文也无思考内容**
        //   （超时/中断/停止/complete 无摘要等收尾场景），原实现只把内容清空 ⇒
        //   留下一个「只有头像 + 操作条」的空气泡（用户可见的"空层"）。此处整条移除。
        // ★ 2026-11-08（空助手气泡复测）：判定改用 `textSafe`。原实现看 `text`（清洗前）——
        //   当流式内容只有空白/内部标记时，text 非空但 textSafe 为空 ⇒ 气泡保留且正文空白。
        if (!textSafe && !this._hasVisibleContent(this._streamEl)) {
            this._streamEl.remove();
            this._streamAgentKey = null;
            this._streamAgentName = null;
            this._streamEl = null; this._streamRaw = null; this._streamText = '';
            this._thinkText = '';
            this._lastAssistantEl = null;
            return this;
        }
        var acts = this._streamEl.querySelector('.rad-chat-msg-actions');
        if (acts) acts.classList.remove('rad-chat-actions-hidden');    // ★ R2-5：收尾后放出操作条
        this._streamEl.classList.remove('is-streaming');
        this._streamEl = null; this._streamRaw = null; this._streamText = '';
        this._thinkText = '';
        this._streamAgentKey = null;
        this._streamAgentName = null;
        this._autoScroll(false);
        return this;
    };

    /** ★ 2026-11-08（G1）：本轮收尾的 assistant 气泡 —— 供失败操作条（重试/换执行体）挂载 */
    MessageList.prototype.lastAssistantEl = function () {
        return this._lastAssistantEl || null;
    };

    /**
     * ★ 2026-10-18（Token 计量闭环）：把本轮真实用量挂到刚收尾的 assistant 气泡。
     *
     * @param {{prompt:number,completion:number,total:number,llmCalls:number}} usage
     */
    MessageList.prototype.setUsage = function (usage) {
        if (!this._lastAssistantEl || !usage) return this;
        this._renderUsageChip(this._lastAssistantEl, usage);
        return this;
    };

    /**
     * 用量徽标：`⚡ 9.4K tokens · 5 次`（hover 展示输入/输出拆分）。
     * 仅助手气泡、仅有正数时渲染；历史与实时同一样式。
     */
    MessageList.prototype._renderUsageChip = function (el, usage, tokenCount) {
        if (!el) return;
        var u = usage || {};
        var total = Number(u.total != null ? u.total : (u.totalTokens != null ? u.totalTokens : tokenCount)) || 0;
        var prompt = Number(u.prompt != null ? u.prompt : (u.promptTokens || 0)) || 0;
        var completion = Number(u.completion != null ? u.completion : (u.completionTokens || 0)) || 0;
        var calls = Number(u.llmCalls || 0) || 0;
        var ctxPercent = Number(u.contextPercent != null ? u.contextPercent
            : (u.contextUsagePercent != null ? u.contextUsagePercent : 0)) || 0;
        var ctxTokens = Number(u.contextTokens || 0) || 0;
        var ctxBudget = Number(u.contextBudget || 0) || 0;
        if (total <= 0 && ctxPercent <= 0) return;
        var body = el.querySelector('.rad-chat-msg-body');
        if (!body) return;
        var old = body.querySelector('.cn-usage-chip');
        if (old) old.parentNode.removeChild(old);
        var chip = document.createElement('div');
        chip.className = 'cn-usage-chip';
        var tips = [];
        if (prompt > 0) tips.push('输入 ' + prompt.toLocaleString());
        if (completion > 0) tips.push('输出 ' + completion.toLocaleString());
        if (calls > 0) tips.push(calls + ' 次模型调用');
        if (ctxPercent > 0) {
            tips.push('上下文占用（估算） ' + ctxPercent.toFixed(1) + '%'
                + (ctxTokens > 0 ? '（' + ctxTokens.toLocaleString()
                    + (ctxBudget > 0 ? ' / ' + ctxBudget.toLocaleString() : '') + ' tokens）' : ''));
        }
        chip.title = tips.length ? tips.join(' · ') : '本轮 Token 用量';
        var html = '';
        if (total > 0) {
            html += '<i class="ri-flashlight-line"></i>' + formatTokens(total) + ' tokens'
                + (calls > 0 ? '<span class="cn-usage-calls"> · ' + calls + ' 次</span>' : '');
        }
        if (ctxPercent > 0) {
            html += '<span class="cn-usage-ctx">' + (html ? ' · ' : '')
                + '上下文 ' + ctxPercent.toFixed(1) + '%</span>';
        }
        chip.innerHTML = html;
        var actions = body.querySelector('.rad-chat-msg-actions');
        if (actions) body.insertBefore(chip, actions); else body.appendChild(chip);
    };

    /** 1234 → 1.2K；1234567 → 1.23M（与用量徽标同口径） */
    function formatTokens(n) {
        n = Number(n) || 0;
        if (n >= 1000000) return (n / 1000000).toFixed(2) + 'M';
        if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
        return String(n);
    }

    /**
     * 气泡内是否有可展示内容（正文 / 思考块 / 流式正文以外插入的其它节点）
     * 用于判定"空壳"：正文与思考都为空时不留气泡。
     */
    MessageList.prototype._hasVisibleContent = function (el) {
        if (!el) return false;
        var c = el.querySelector('.rad-chat-msg-content');
        if (c && String(c.textContent || '').trim()) return true;
        var tb = el.querySelector('.cn-think-body');
        if (tb && String(tb.textContent || '').trim()) return true;
        var body = el.querySelector('.rad-chat-msg-body');
        if (!body) return false;
        var kids = body.children, extra = 0;
        for (var i = 0; i < kids.length; i++) {
            var n = kids[i];
            if (n.classList.contains('rad-chat-msg-content')) continue;
            if (n.classList.contains('rad-chat-msg-actions')) continue;
            if (n.classList.contains('cn-think')) continue;
            extra++;
        }
        return extra > 0;
    };

    MessageList.prototype.showError = function (message) {
        return this.append('error', '⚠️ ' + (message || '未知错误'));
    };

    MessageList.prototype.resultTable = function (d) {
        var rows = (d && (d.rows || d.data)) || [];
        if (!rows.length) return this;
        var html = '<div class="cn-result-table"><table><thead><tr>';
        var cols = d.columns || Object.keys(rows[0] || {});
        cols.forEach(function (c) { html += '<th>' + this._escape(c) + '</th>'; }, this);
        html += '</tr></thead><tbody>';
        rows.slice(0, 200).forEach(function (r) {
            html += '<tr>';
            cols.forEach(function (c) { html += '<td>' + this._escape(r[c]) + '</td>'; }, this);
            html += '</tr>';
        }, this);
        html += '</tbody></table></div>';
        // ★ R3-8：raw 直插 —— 原实现 `append('assistant', html)` 会把已生成的 <table> 再喂给
        //   markdown 渲染器（可能被转义/包 <p>，导致表格展示异常）
        if (!this.el) return this;
        this.removeWelcome();
        var el = this._makeEl('assistant', null, false);
        el.querySelector('.rad-chat-msg-content').innerHTML = html;
        this.el.appendChild(el);
        this._autoScroll(true);
        return this;
    };

    /**
     * 载入历史消息（一次渲染，不做逐条动画）
     * @param messages 消息数组（可含 `channel`）
     * @param hooks    ★ Q11（批次 D）：`{onA2A(record, raw)}` —— `channel=a2a_record` 的记录
     *                 **按原顺序**交给回调（由 App 用 CollabView 渲染聚合行），保持时间线顺序
     *
     * ★ 2026-09-13（方案 A 收敛 A2A 双持久化）：`channel=a2a_record` 行分两种格式——
     *   - 新格式（`a2aMessageId` 引用）：会话侧只存引用 → **先按引用立即渲染**（首屏不空白），
     *     再异步拉 `GET /api/studio/a2a/messages/{id}` 拿协议侧**权威** `status/error/targetNodeId`
     *     并**原位更新**（`data-msg-id` 幂等锚点不变）；协议侧无记录 → 降级为「状态未知」（不静默）。
     *   - 旧格式（历史数据：整条记录 JSON 全文、无 `a2aMessageId`）：**直接渲染**，兼容不空白。
     */
    MessageList.prototype.loadHistory = function (messages, hooks) {
        // ★ 2026-11-09（流式中不重载）：本轮正在输出时，历史重载会 clear+回填，
        //   「创建业务流程」等长耗时步骤期间服务端尚未落 assistant 行 ⇒ 对话区被清空。
        if (this._streamEl) {
            console.info('[ChatNext.MessageList] 流式进行中，跳过历史重载（防空消息冲掉）');
            return this;
        }
        /**
         * ★ 2026-11-09（空历史不冲掉正文）：历史接口只返回 user 行 / 空 assistant 行时，
         *   原先仍先 `clear()` 再逐条 `if (!content) return;` ⇒ 当前已展示内容被整块清空。
         *   现口径：新历史没有任何可渲染项（A2A 记录算可渲染）且当前对话已有消息 → 保留现状。
         *   覆盖场景：流式中 im_shell_update 触发的重载、刷新后服务端尚未落 assistant 行。
         */
        var incoming = messages || [];
        var renderable = incoming.filter(function (m) {
            if (!m) return false;
            if (m.channel === 'a2a_record') return true;
            return String(m.content || m.text || '').trim().length > 0;
        });
        var hasRenderableAssistant = incoming.some(function (m) {
            if (!m || m.channel === 'a2a_record') return false;
            return (m.role || 'assistant') === 'assistant'
                && String(m.content || m.text || '').trim().length > 0;
        });
        var currentHasAssistant = !!(this.el && this.el.querySelector('.rad-chat-msg-assistant'));
        if ((!renderable.length || (!hasRenderableAssistant && currentHasAssistant))
                && currentHasAssistant) {
            console.warn('[ChatNext.MessageList] 历史无可用 assistant 正文，保留当前内容（防空消息冲掉）');
            return this;
        }
        this.clear();
        var self = this;
        /**
         * ★★★ 2026-09-23（历史完整性审计 P2）：**"加载更早的消息"入口**。
         *   历史此前只取最近 N 条（后端 limit 默认 50），更早内容不可达；此处按需再加一页
         *   （`hooks.onMore` 由 App 实现：加大窗口后重新拉取，渲染逻辑无需分页拼接）。
         */
        if (hooks && hooks.hasMore && typeof hooks.onMore === 'function') {
            var more = document.createElement('div');
            more.className = 'cn-history-more';
            more.innerHTML = '<button class="cn-history-more-btn" type="button">' +
                '<i class="ri-history-line"></i> 加载更早的消息</button>';
            more.querySelector('.cn-history-more-btn').addEventListener('click', function () {
                this.disabled = true;
                this.textContent = '加载中…';
                hooks.onMore();
            });
            this.el.appendChild(more);
        }
        (messages || []).forEach(function (m) {
            // ★ Q11：A2A 记录分流（不渲染为普通气泡；解析失败退化为文本记录，不静默丢弃）
            if (m && m.channel === 'a2a_record') {
                if (!hooks || !hooks.onA2A) return;   // 无 A2A 渲染器 → 跳过（不落成裸 JSON 气泡）
                var rec = null;
                try { rec = JSON.parse(m.content); } catch (e) { rec = null; }
                if (!rec || typeof rec !== 'object') {
                    rec = { messageId: String(m.id || '').replace(/^a2a_/, ''), fromAgentId: 'a2a',
                            messageType: 'RECORD', content: String(m.content || '') };
                    hooks.onA2A(rec, m);
                    return;
                }
                if (!rec.messageId && !rec.a2aMessageId) rec.messageId = String(m.id || '').replace(/^a2a_/, '');
                var refId = rec.a2aMessageId ? String(rec.a2aMessageId) : '';
                if (!refId) {
                    // 旧格式（历史数据）：整条记录 JSON 全文 → 直接渲染（新格式不导致旧会话空白）
                    hooks.onA2A(rec, m);
                    return;
                }
                // 新格式：先按引用渲染（首屏立即可见），再异步补全协议侧权威态
                rec.messageId = rec.messageId || refId;
                hooks.onA2A(rec, m);
                fetchA2AAuthoritative(refId, function (auth) {
                    var merged = mergeA2AAuthoritative(rec, auth);
                    hooks.onA2A(merged, m);
                    if (auth && auth.found) {
                        console.info('[ChatNext] A2A 回读补全(权威): mid=' + refId +
                            ', status=' + (merged.status || '') + ', direction=' + (merged.direction || ''));
                    } else {
                        console.warn('[ChatNext] A2A 回读降级(协议侧无记录→状态未知): mid=' + refId);
                    }
                });
                return;
            }
            var role = m.role || (m.type === 'user' ? 'user' : 'assistant');
            var content = m.content || m.text || '';
            if (!content) return;
            // ★★★ 2026-09-28（财务 Agent 展示审计 P1-3）：**存量脏数据兜底** ——
            //   历史里存在把执行体返回结构体整体序列化后落库的 `chat` 消息
            //   （实测 `{"processInstId":"9431d25f-…","status":"PAUSED",…}` 被当成 assistant 正文上屏，
            //    浏览器审计 copy-scan 命中"裸字段名 + UUID"）。新写入侧已修（P2aDispatchService
            //   只取 summary/statusLabel 人话字段），此处对**已落库的旧数据**做渲染层收敛：
            //   不展示裸 JSON，改为可读占位并保留原文供技术面检索（title / console）。
            var CPm = global.ChatNext && global.ChatNext.Copy;
            // ★ 2026-10-01：条件由 `looksLikeJson` 升级为 `looksLikeJson || looksLikeStructural`
            //   —— 后者覆盖 Java `Map.toString()` 的 `{k=v}` 形态（旧闸门恒 false，漏放主因）
            var structHit = CPm && ((CPm.looksLikeJson && CPm.looksLikeJson(content))
                || (CPm.looksLikeStructural && CPm.looksLikeStructural(content)));
            if (structHit) {
                var picked = '';
                try {
                    var parsed = JSON.parse(content);
                    picked = pickHumanText(parsed);
                } catch (e) { picked = ''; }
                console.info('[ChatNext] 历史正文疑似结构化 JSON，已收敛渲染（原文见接口/日志）: role=' + role
                    + ', pickLen=' + picked.length + ', rawLen=' + String(content).length);
                content = picked
                    ? picked
                    : '（该条历史为执行体返回的结构化数据，已折叠，不直接展示原文。）';
            }
            // ★★★ 2026-09-23（历史完整性审计 P1）：**审计字段随历史回显**
            //   工具链（toolCalls）/ 产出物（artifacts）/ 思考过程（reasoning）此前后端有字段、前端不消费
            //   ⇒ 重进会话后"调了什么外部接口、产出物在哪"全部不可见。此处以 markdown 摘要补进该气泡。
            // ★ 2026-10-18：工具链改为**重建工具卡**（见 _renderHistoryToolCards），Markdown 行仅作兜底。
            var hasToolCards = role === 'assistant' && visibleToolCalls(m.toolCalls).length > 0;
            var auditMd = historyAuditMd(m, hasToolCards);
            if (auditMd) content += auditMd;
            // ★ Q9：发言人 / 受托角标随历史一并渲染（字段由后端 DTO 提供）
            // ★ 2026-09-12：补传 senderUserId —— 缺它无法判定「我的/他人的」（旧版 `_senderVisual` 依赖此项）
            self.append(role, content, m.messageId || m.id,
                { senderUserId: m.senderUserId, senderName: m.senderName,
                  delegateOf: m.delegateOf, delegateName: m.delegateName,
                  toolCalls: hasToolCards ? m.toolCalls : null,
                  usage: m.usage, tokenCount: m.tokenCount });
        });
        this._autoScroll(true);
        return this;
    };

    /**
     * ★ 2026-09-13（方案 A）：按 `a2aMessageId` 拉协议侧**权威态**。
     * 成功回调 `{found:true, row}`；无记录（404 / `found:false`）/ 网络或解析异常一律
     * 回调 `{found:false}`（→ 前端降级「状态未知」，**绝不静默、绝不假装成功**）。
     */
    /**
     * ★ 2026-09-28（审计 P1-3）：从结构化对象里挑"人话"字段（与后端
     * {@code P2aDispatchService.pickHumanSummary} 同口径，前端只做存量数据兜底）。
     * 挑不到返回 ''，**绝不**回落 JSON 序列化。
     */
    function pickHumanText(o) {
        if (o == null) return '';
        if (typeof o === 'string') {
            var s = o.trim();
            return (s && s.charAt(0) !== '{' && s.charAt(0) !== '[') ? s : '';
        }
        if (typeof o !== 'object') return '';
        var keys = ['summary', 'statusLabel', 'message', 'text', 'content', 'answer', 'output'];
        for (var i = 0; i < keys.length; i++) {
            var v = o[keys[i]];
            if (typeof v === 'string' && v.trim()) return v.trim();
        }
        if (o.result && o.result !== o) return pickHumanText(o.result);
        return '';
    }

    /**
     * ★ 2026-10-01（工具结果 TEXT 泄漏审计）：用户面正文统一闸门 —— 结构化数据不上屏。
     * 实现下沉到 `ChatNext.Copy.sanitizeUserText`（含 Java `Map.toString` 形态识别）；
     * Copy 未加载时原样返回，不阻断渲染。
     */
    function sanitizeUserText(s) {
        var C = global.ChatNext && global.ChatNext.Copy;
        return (C && C.sanitizeUserText) ? C.sanitizeUserText(s) : s;
    }

    function fetchA2AAuthoritative(messageId, cb) {
        try {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', '/api/studio/a2a/messages/' + encodeURIComponent(messageId), true);
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                if (xhr.status !== 200) { cb({ found: false, httpStatus: xhr.status }); return; }
                var j = null;
                try { j = JSON.parse(xhr.responseText); } catch (e) { j = null; }
                var data = j && (j.data || j);
                if (data && data.found === true) cb({ found: true, row: data });
                else cb({ found: false, httpStatus: xhr.status });
            };
            xhr.onerror = function () { cb({ found: false, httpStatus: 0 }); };
            xhr.send();
        } catch (e) {
            cb({ found: false, httpStatus: -1 });
        }
    }

    /**
     * ★ 2026-09-13（方案 A）：把协议侧权威态合并进会话侧引用投影——
     * 权威字段取 `status/error/targetNodeId`（+ `direction` 供观测），其余保持会话侧不可变字段。
     * 权威缺失 → 标记 `statusUnknown`（渲染层显式「状态未知」）。
     *
     * ★ 2026-09-13 补「正文可见」：会话侧引用投影**无正文**（SSE 来路的状态派生 content 已被方案 A 丢弃）
     *   时，从协议侧权威 `payload_json` 提取可读摘要作为正文 —— 仅渲染层补齐，**不改存储**，
     *   聚合行不因"仅存引用"而正文空白（权威/降级两条路径都可见正文）。
     */
    function mergeA2AAuthoritative(rec, auth) {
        var out = {};
        for (var k in rec) { if (Object.prototype.hasOwnProperty.call(rec, k)) out[k] = rec[k]; }
        if (auth && auth.found && auth.row) {
            var r = auth.row;
            if (r.status) out.status = r.status;
            if (r.error) out.error = r.error;
            var node = r.targetNodeId != null ? r.targetNodeId : r.target_node_id;
            if (node) out.targetNodeId = node;
            if (r.direction) out.direction = r.direction;
            var body = extractA2ABody(r.payload_json != null ? r.payload_json : r.payloadJson);
            if (body && !out.content) out.content = body;
            out.authoritative = true;
        } else {
            out.authoritative = false;
            out.statusUnknown = true;
        }
        return out;
    }

    /**
     * ★ 2026-09-13 补「正文可见」：从协议侧权威 `payload_json` 提取可读正文摘要。
     * 兼容三种形态：JSON 对象（优先取 content/text/message/note 字段，否则键值对序列化）、
     * JSON 字符串、非 JSON 原文；提取失败/为空 → 返回空串（调用方保持现状，不引入伪造正文）。
     */
    function extractA2ABody(payloadJson) {
        if (payloadJson == null) return '';
        var raw = String(payloadJson);
        if (!raw) return '';
        var text = '';
        try {
            var p = JSON.parse(raw);
            if (p && typeof p === 'object') {
                if (typeof p.content === 'string') text = p.content;
                else if (typeof p.text === 'string') text = p.text;
                else if (typeof p.message === 'string') text = p.message;
                else if (typeof p.note === 'string') text = p.note;
                else {
                    var parts = [];
                    for (var k in p) {
                        if (!Object.prototype.hasOwnProperty.call(p, k)) continue;
                        var v = p[k];
                        if (typeof v === 'string') parts.push(k + '=' + v);
                        else if (v != null && typeof v === 'object') parts.push(k + '=…');
                        else if (v != null) parts.push(k + '=' + String(v));
                    }
                    text = parts.join(' ');
                }
            } else if (typeof p === 'string') {
                text = p;
            }
        } catch (e) {
            text = raw; // 非 JSON → 原文
        }
        return text;
    }

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.MessageList = MessageList;
})(window);
