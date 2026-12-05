/**
 * chatnext/ui/ArtifactBar.js — **产出物横幅**（P1-2/3/4，2026-09-26）
 *
 * 用户口径：
 *   ① 在**输入框上方**增加常驻横幅（2026-09-27 由"对话框顶部"下移）；运行完成后产物**追加到最底部**（右端），自动滚动到位；
 *   ② 底部工具条（与「事件时间轴」并列）增加「产出物」按钮，用于收起/展开；
 *   ③ 每个产物允许**下载**（iframe，复用 `ChatNext.Download`）与**编辑**（文本类产物）。
 *
 * 数据来源（**不是**只看本轮 SSE 事件）：`GET /api/studio/chat/artifacts`
 *   —— 服务端合并「flow_artifact 事件累积 + 产物目录磁盘扫描（审计报告）+ 流程上下文」，
 *   故刷新页面 / 换机 / 流程归档后仍可见（这是选择"接口拉取"而非"仅事件驱动"的原因）。
 * 即时性：`flow_artifact` 事件到达时先 `push(item)` 本地追加（不等接口往返），再节流 `load()` 对齐权威。
 *
 * 约束：禁止原生弹窗（项目硬约束）—— 编辑用自建弹层；下载走隐藏 iframe。
 */
(function (global) {
    'use strict';

    var BASE = '/api/studio/chat';

    /**
     * ★ 2026-11-19（实测：新会话产物空白）：上传回传时若页面还没有会话号，
     * 服务端把产物登记在 `default` 会话；横幅按空会话查询必然为空。
     * 这里空会话统一回落 `default`，保证“刚回传的清单/补充分录”立刻可见。
     */
    var FALLBACK_CONV = 'default';

    /**
     * ★ 2026-11-19（参数回传交互优化）：识别《待办决策清单》并解析所属批次 pid。
     *
     * <p>回传入口不再依赖"回复里写接口地址"：产出物横幅上直接给「回传」按钮。
     * pid 优先取产物 processInstId，其次从下载 URL
     * {@code /api/voucher-fill/result/{pid}/download} 反解。</p>
     */
    function decisionPidOf(it) {
        if (!it) return '';
        var t = String(it.type || it.artifactType || '').toLowerCase();
        var n = String(it.name || it.downloadFileName || it.fileName || '');
        var isDecision = t.indexOf('decision') >= 0 || t.indexOf('voucher_decision') >= 0
            || /待办决策清单/.test(n);
        if (!isDecision) return '';
        if (it.processInstId) return String(it.processInstId);
        var m = /\/api\/voucher-fill\/result\/([^\/?#]+)\/download/.exec(
            String(it.url || it.downloadUrl || ''));
        return m ? decodeURIComponent(m[1]) : '';
    }

    /**
     * ★ 2026-11-12（产物编辑/编译打通）：表单中心产物的 REST 基址。
     *   形如 {@code /api/form/artifact/{pid}/download?name=x} → {@code /api/form/artifact/{pid}}；
     *   非表单产物返回 null（继续走宿主 {@code /api/studio/chat/artifacts/content}）。
     */
    function formArtifactBase(it) {
        var u = it && it.url ? String(it.url) : '';
        var prefix = '/api/form/artifact/';
        var i = u.indexOf(prefix);
        if (i < 0) return null;
        var rest = u.substring(i + prefix.length);
        var j = rest.indexOf('/');
        if (j <= 0) return null;
        return u.substring(i, i + prefix.length + j);
    }

    /** .java / .cls 产物支持「编译」（= javac + buildView + 三地址发布）。 */
    function canCompile(it) {
        return !!formArtifactBase(it) && /\.(java|cls)$/i.test(String(it && it.name || ''));
    }

    /** `.cls` 可「发布为可用表单」（流程侧随后能在候选列表里选到）。 */
    function canPublish(it) {
        return !!formArtifactBase(it) && /\.cls$/i.test(String(it && it.name || '')) && !!projectOf(it);
    }

    /** `.cls` 文件名 → formRef（view.Employee）。 */
    function formRefOf(it) {
        var cls = String(it && it.name || '').replace(/\.cls$/i, '');
        return /^view[./]/.test(cls) ? cls.replace(/\//g, '.') : ('view.' + cls);
    }

    /** 从产物路径反推工程名（export / workspace 两种部署布局）。 */
    function projectOf(it) {
        var p = String(it && it.path || '').replace(/\\/g, '/');
        var i = p.indexOf('/form/export/');
        if (i >= 0) {
            var a = p.substring(i + '/form/export/'.length).split('/');
            return a[0] || null;
        }
        i = p.indexOf('/build/workspace/');
        if (i >= 0) {
            var b = p.substring(i + '/build/workspace/'.length).split('/');
            return b[0] || null;
        }
        i = p.indexOf('/workspace/');
        if (i >= 0) {
            var c = p.substring(i + '/workspace/'.length).split('/');
            return c[0] || null;
        }
        return null;
    }

    /**
     * ★ 2026-11-12（.cls 可视化打开）：`.cls` 产物直接深链到页面设计器。
     *   实测该深链（`page-workbench.html?project=test&cls=view.Employee`）能加载 6 字段表单，
     *   面板不再只有「下载」。
     */
    function previewUrlOf(it) {
        if (!/\.cls$/i.test(String(it && it.name || ''))) return null;
        var project = projectOf(it);
        if (!project) return null;
        var cls = String(it.name).replace(/\.cls$/i, '');
        var view = /^view[./]/.test(cls) ? cls.replace(/\//g, '.') : ('view.' + cls);
        return '/page-workbench.html?project=' + encodeURIComponent(project)
            + '&cls=' + encodeURIComponent(view);
    }

    /**
     * 是否可编辑：宿主台账把 editable 按「审计产物根」判定，表单产物会恒为 false；
     * 因此表单产物改为**按后缀**判定（真实读写由 /api/form/artifact/{key}/content 兜底）。
     */
    function isEditable(it) {
        if (!it) return false;
        if (it.editable) return true;
        if (!formArtifactBase(it)) return false;
        return /\.(md|markdown|txt|json|xml|csv|java|cls|ftl|html?|properties|ya?ml|sql|js|css)$/i
            .test(String(it.name || ''));
    }

    function ArtifactBar(options) {
        options = options || {};
        this.h = options.handlers || {};
        this.host = null;
        this.el = null;
        this.items = [];
        this.byKey = {};
        this.visible = false;
        this.conversationId = null;
        this._loadTimer = null;
        this._bus = null;
        this._editing = null;
    }

    /** 挂载到 Shell 的 `#cn-artifact-bar`（两布局同名锚点） */
    ArtifactBar.prototype.mount = function (hostEl) {
        if (!hostEl) return this;
        ArtifactBar.current = this;   // ★ 2026-11-19：供回传链路把新产物即时补进当前横幅
        this.host = hostEl;
        hostEl.innerHTML =
            '<div class="cn-art-head">' +
              '<i class="ri-archive-2-line"></i>' +
              '<span class="cn-art-title">产出物</span>' +
              '<span class="cn-art-count" id="cn-art-count">0</span>' +
              '<span class="cn-art-spacer"></span>' +
              '<button class="cn-art-btn" data-art="reload" title="刷新"><i class="ri-refresh-line"></i></button>' +
              '<button class="cn-art-btn" data-art="close" title="收起"><i class="ri-close-line"></i></button>' +
            '</div>' +
            '<div class="cn-art-body" id="cn-art-body"></div>';
        this.el = {
            root: hostEl,
            body: hostEl.querySelector('#cn-art-body'),
            count: hostEl.querySelector('#cn-art-count')
        };
        var self = this;
        hostEl.addEventListener('click', function (e) { self._onClick(e); });
        this._render();
        return this;
    };

    /** 切换显隐（返回切换后的可见状态） */
    ArtifactBar.prototype.toggle = function () {
        this.visible = !this.visible;
        if (this.host) this.host.style.display = this.visible ? 'block' : 'none';
        if (this.visible) this.load(this.conversationId);
        return this.visible;
    };

    ArtifactBar.prototype.hide = function () {
        this.visible = false;
        if (this.host) this.host.style.display = 'none';
    };

    ArtifactBar.prototype.show = function () {
        this.visible = true;
        if (this.host) this.host.style.display = 'block';
    };

    /** 切换会话：清空并按新会话拉取 */
    ArtifactBar.prototype.setConversation = function (conversationId) {
        if (this.conversationId === conversationId) return this;
        this.conversationId = conversationId;
        this.items = [];
        this.byKey = {};
        // ★ 2026-10-10（产出物自动刷新）：丢弃仍在防抖窗口内的刷新，避免用上一会话的事件打新会话
        if (this._loadTimer) { clearTimeout(this._loadTimer); this._loadTimer = null; }
        this._render();
        this.load(conversationId);
        return this;
    };

    /**
     * 事件即时追加（最底部）——`flow_artifact` 到达即显示，不等接口往返。
     */
    ArtifactBar.prototype.push = function (d) {
        if (!d) return this;
        var url = d.downloadUrl || d.url || d.dailyUrl || d.previewUrl || '';
        var path = d.path || d.localPath || d.filePath || '';
        if (!url && !path) return this;
        var name = d.name || d.title || d.downloadFileName || d.dailyFileName || d.fileName || url || path;
        var key = url ? ('u:' + url) : ('p:' + path);
        if (this.byKey[key]) return this;
        var it = {
            id: key, name: name, url: url, path: path,
            type: d.type || d.artifactType || d.kind || 'artifact',
            processInstId: d.processInstId || d.pid || null,
            // ★ 2026-12-03（一次性交付）：同一批 DDD 产物共享 deliveryId，横幅折叠成一张交付卡。
            deliveryId: d.deliveryId || (d.extra && d.extra.deliveryId) || null,
            at: Date.now(), editable: false
        };
        this.byKey[key] = it;
        this.items.push(it);
        if (this.items.length > 100) {
            var dropped = this.items.shift();
            if (dropped) delete this.byKey[dropped.id];
        }
        // 运行完成后自动展开并追加到最底部（用户口径①）
        this.show();
        this._render();
        return this;
    };

    /**
     * ★ 2026-11-14（消费归一）：消费 SuperAgent 唯一结果信封里的 {@code artifactRefs}。
     *
     * <p>此前 `metadata.artifact` 写了没人读，正文说“已生成”而横幅为空。
     * 现在由 complete 的 `metadata.saResult` 直接喂进来，按 id/url/path 去重。</p>
     *
     * @param sr SaResultEnvelope（前端归一后）
     */
    ArtifactBar.prototype.applySaResult = function (sr) {
        if (!sr || !sr.artifactRefs || !sr.artifactRefs.length) return this;
        var added = false;
        for (var i = 0; i < sr.artifactRefs.length; i++) {
            var r = sr.artifactRefs[i] || {};
            var url = r.url ? String(r.url) : '';
            var path = r.path ? String(r.path) : '';
            var key = r.id ? ('id:' + r.id) : (url ? ('u:' + url) : ('p:' + path));
            if (!key || this.byKey[key]) continue;
            var it = {
                id: key,
                name: r.name || r.id || '产出物',
                url: url,
                path: path,
                type: r.type || 'artifact',
                deliveryId: r.deliveryId || null,
                at: Date.now(),
                editable: !!(r.actions && r.actions.indexOf('edit') >= 0)
            };
            this.byKey[key] = it;
            this.items.push(it);
            added = true;
        }
        if (added) {
            while (this.items.length > 100) {
                var dropped = this.items.shift();
                if (dropped) delete this.byKey[dropped.id];
            }
            this.show();
            this._render();
        }
        return this;
    };

    /** 从服务端拉取权威清单（合并事件累积 + 磁盘产物） */
    ArtifactBar.prototype.load = function (conversationId) {
        if (conversationId) this.conversationId = conversationId;
        // 空会话（首页/新建对话）→ 回落 default，避免刚上传的产物“看不见”
        var conv = this.conversationId || FALLBACK_CONV;
        var self = this;
        this._get(BASE + '/artifacts?limit=50&conversationId=' + encodeURIComponent(conv), function (r) {
            if (!r || r.success === false || !r.items) return;
            self.items = r.items.slice();
            self.byKey = {};
            for (var i = 0; i < self.items.length; i++) {
                var it = self.items[i];
                it.id = it.id || ((it.url ? 'u:' + it.url : 'p:' + it.path));
                it.deliveryId = it.deliveryId || (it.extra && it.extra.deliveryId) || null;
                self.byKey[it.id] = it;
            }
            self._render();
        });
    };

    /** 节流刷新（`flow_artifact` 密集时避免打爆接口）；★ 2026-10-10 防抖窗口收窄至 400ms（300~500ms 口径） */
    ArtifactBar.prototype.scheduleLoad = function () {
        var self = this;
        if (this._loadTimer) return;
        this._loadTimer = setTimeout(function () {
            self._loadTimer = null;
            self.load();
        }, 400);
    };

    /**
     * ★ 2026-10-10（产出物自动刷新）：订阅 SSE 事件总线 —— `flow_artifact`（新产出物登记）
     *   与 `agent_message`（审计结论回显）都意味着**可能有新产出物** → 自动触发防抖刷新，
     *   免去用户手动点「刷新」。
     *
     * 订阅 API 用工程既有的 `bus.subscribe(type, id, fn)`（只读消费者；见 FlowSnapshot.js 同款用法）；
     * 回调签名 `(ctx, data, type)`，`data` 为已解析对象。
     *
     * 载荷处理：仅当含下载地址/本地路径时先**乐观追加**（零延迟可见，复用 `push`）；
     *   载荷不完整（如审计结论 `agent_message` 只有 content）**不** push（避免渲染坏数据），
     *   但一律 `scheduleLoad()` 拉取服务端权威清单（含磁盘扫描产物）。
     *
     * 幂等/解绑：同一总线不重复订阅；换总线先解绑旧的。
     */
    ArtifactBar.prototype.bindBus = function (bus) {
        if (!bus || typeof bus.subscribe !== 'function') return this;
        if (this._bus === bus) return this;        // 已绑定同一总线 → 不重复订阅
        if (this._bus) this.unbindBus();           // 换总线 → 先解绑旧的
        this._bus = bus;
        var self = this;
        var onNewArtifact = function (ctx, data) {
            var d = data || {};
            if (d.downloadUrl || d.url || d.dailyUrl || d.previewUrl || d.path || d.localPath) {
                try { self.push(d); } catch (e) { /* 乐观追加失败不影响后台刷新 */ }
            }
            self.scheduleLoad();
        };
        bus.subscribe('flow_artifact', 'artifactbar:flow', onNewArtifact);
        bus.subscribe('agent_message', 'artifactbar:agent', onNewArtifact);
        return this;
    };

    /** ★ 2026-10-10（产出物自动刷新）：解绑（组件卸载时调用，避免重复订阅/内存泄漏） */
    ArtifactBar.prototype.unbindBus = function () {
        if (this._bus && typeof this._bus.unsubscribe === 'function') {
            this._bus.unsubscribe('flow_artifact', 'artifactbar:flow');
            this._bus.unsubscribe('agent_message', 'artifactbar:agent');
        }
        this._bus = null;
        if (this._loadTimer) { clearTimeout(this._loadTimer); this._loadTimer = null; }
        return this;
    };

    /* ==================== 渲染 ==================== */

    ArtifactBar.prototype._render = function () {
        if (!this.el) return;
        if (this.el.count) this.el.count.textContent = String(this.items.length);
        if (this.h.artifactCount) {
            try { this.h.artifactCount(this.items.length); } catch (e) { /* 角标失败不影响横幅 */ }
        }
        if (!this.items.length) {
            this.el.body.innerHTML = '<div class="cn-art-empty">本次会话暂无产出物</div>';
            return;
        }
        var html = '';
        var seenDelivery = {};
        for (var i = 0; i < this.items.length; i++) {
            var it = this.items[i];
            var did = this._deliveryIdOf(it);
            if (did) {
                // ★ 2026-12-03（一次性交付）：同一批产物只出一个「DDD 交付包」卡片，不逐个刷 chip。
                if (seenDelivery[did]) continue;
                seenDelivery[did] = true;
                html += this._renderDeliveryChip(did, this._itemsOfDelivery(did));
                continue;
            }
            var icon = this._icon(it.type, it.name);
            var sub = this._time(it.at);
            html += '<div class="cn-art-chip" data-art="chip" data-key="' + this._attr(it.id) + '">' +
                        '<i class="' + icon + '"></i>' +
                        '<span class="cn-art-name" title="' + this._attr(it.name) + '">' + this._esc(it.name) + '</span>' +
                        '<span class="cn-art-sub">' + this._esc(sub) + '</span>' +
                        '<span class="cn-art-ops">' +
                          '<button class="cn-art-btn" data-art="download" data-key="' + this._attr(it.id) + '" title="下载"><i class="ri-download-2-line"></i></button>' +
                          // ★ 2026-11-19（回传入口）：决策清单直达「预检 → 应用」，不再让用户找上传口
                          (decisionPidOf(it)
                            ? '<button class="cn-art-btn" data-art="reupload" data-key="' + this._attr(it.id) + '" title="回传决策清单"><i class="ri-upload-2-line"></i></button>'
                            : '') +
                          (isEditable(it)
                            ? '<button class="cn-art-btn" data-art="edit" data-key="' + this._attr(it.id) + '" title="编辑"><i class="ri-edit-line"></i></button>'
                            : '') +
                          // ★ 2026-11-13：.cls 可「发布为表单」= 写发布台账，流程侧候选列表可见
                          (canPublish(it)
                            ? '<button class="cn-art-btn" data-art="publish" data-key="' + this._attr(it.id) + '" title="发布为可用表单"><i class="ri-upload-cloud-line"></i></button>'
                            : '') +
                          // ★ 2026-11-12：.cls 可「预览」= 深链打开页面设计器（画布）
                          (previewUrlOf(it)
                            ? '<button class="cn-art-btn" data-art="preview" data-key="' + this._attr(it.id) + '" title="预览页面"><i class="ri-eye-line"></i></button>'
                            : '') +
                          // ★ 2026-11-12：.java / .cls 可「编译」= javac + buildView + export/workspace/versionspace 发布
                          (canCompile(it)
                            ? '<button class="cn-art-btn" data-art="compile" data-key="' + this._attr(it.id) + '" title="编译并发布"><i class="ri-hammer-line"></i></button>'
                            : '') +
                        '</span>' +
                    '</div>';
        }
        this.el.body.innerHTML = html;
        // 追加到最底部 → 滚到右端（用户口径①）
        try { this.el.body.scrollLeft = this.el.body.scrollWidth; } catch (e) { /* 滚动失败非致命 */ }
    };

    /** 交付包标识（兼容顶层 deliveryId / extra.deliveryId）。 */
    ArtifactBar.prototype._deliveryIdOf = function (it) {
        if (!it) return null;
        return it.deliveryId || (it.extra && it.extra.deliveryId) || null;
    };

    /** 同一交付包内的全部产物。 */
    ArtifactBar.prototype._itemsOfDelivery = function (deliveryId) {
        var out = [];
        for (var i = 0; i < this.items.length; i++) {
            if (this._deliveryIdOf(this.items[i]) === deliveryId) out.push(this.items[i]);
        }
        return out;
    };

    /** 交付包展示名：优先从三份文档文件名反推实体名，其次 deliveryId 第二段。 */
    ArtifactBar.prototype._deliverySim = function (deliveryId, items) {
        for (var i = 0; items && i < items.length; i++) {
            var n = String(items[i].name || items[i].path || '');
            var m = /DDD(?:-UML类图|-架构图|-产物清单)-([^\/\\]+)\.(?:svg|md)$/i.exec(n);
            if (m) return m[1];
        }
        var parts = String(deliveryId || '').split(':');
        return parts.length > 1 ? parts[1] : 'DDD';
    };

    /** 一张交付包卡片（点击打开对话框，不展开 N 个文件）。 */
    ArtifactBar.prototype._renderDeliveryChip = function (deliveryId, items) {
        var javaCount = 0, docCount = 0;
        for (var i = 0; i < items.length; i++) {
            var n = String(items[i].name || items[i].path || '');
            if (/\.java$/i.test(n)) javaCount++;
            else if (/\.(svg|md)$/i.test(n)) docCount++;
        }
        var sim = this._deliverySim(deliveryId, items);
        var key = 'g:' + deliveryId;
        return '<div class="cn-art-chip cn-art-chip-delivery" data-art="delivery" data-key="' + this._attr(key) + '">' +
                    '<i class="ri-stack-line"></i>' +
                    '<span class="cn-art-name" title="' + this._attr('DDD 交付包 · ' + sim) + '">DDD 交付包 · ' + this._esc(sim) + '</span>' +
                    '<span class="cn-art-sub">' + javaCount + ' 源码 · ' + docCount + ' 文档</span>' +
                    '<span class="cn-art-ops">' +
                      '<button class="cn-art-btn" data-art="delivery" data-key="' + this._attr(key) + '" title="查看交付（架构图 / UML / 清单 / 源码）"><i class="ri-eye-line"></i></button>' +
                    '</span>' +
                '</div>';
    };

    /* ==================== DDD 一次性交付对话框 ==================== */

    /** 打开交付包：架构图 / UML 类图 / 文件清单 / 源码，全部在同窗浮层内查看。 */
    ArtifactBar.prototype._openDelivery = function (deliveryId) {
        var items = this._itemsOfDelivery(deliveryId);
        if (!items.length) {
            this._toast('交付包内容尚未就绪');
            return;
        }
        var arch = null, uml = null, manifest = null, sources = [];
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            var n = String(it.name || it.path || '');
            if (/\.java$/i.test(n)) {
                sources.push(it);
            } else if (/\.svg$/i.test(n) && /uml/i.test(n)) {
                uml = it;
            } else if (/\.svg$/i.test(n) && /(架构图|architecture)/i.test(n)) {
                arch = it;
            } else if (/\.(md|markdown)$/i.test(n)) {
                manifest = it;
            }
        }
        this._showDeliveryModal(deliveryId, items, { arch: arch, uml: uml, manifest: manifest, sources: sources });
    };

    /** 产物文本读取地址（表单产物走 /api/form/artifact，其余走宿主台账）。 */
    ArtifactBar.prototype._contentUrl = function (it) {
        if (!it) return null;
        var fb = formArtifactBase(it);
        if (fb) {
            return fb + '/content?name=' + encodeURIComponent(it.name || '')
                + (this.conversationId ? '&conversationId=' + encodeURIComponent(this.conversationId) : '');
        }
        if (it.path) {
            return BASE + '/artifacts/content?path=' + encodeURIComponent(it.path);
        }
        return null;
    };

    /** 读取并渲染一份文档（SVG → SvgViewer，Markdown → RadMarkdownRenderer，其余 → 源码）。 */
    ArtifactBar.prototype._loadDocInto = function (it, host, caption) {
        var self = this;
        if (!it) {
            host.innerHTML = '<div class="cn-dlv-empty">本次交付未包含该文档</div>';
            return;
        }
        var url = this._contentUrl(it);
        if (!url) {
            host.innerHTML = '<div class="cn-dlv-empty">该文档没有可读取的落盘路径</div>';
            return;
        }
        host.innerHTML = '<div class="cn-dlv-loading">正在读取 ' + this._esc(it.name || '') + '…</div>';
        this._get(url, function (r) {
            if (!r || r.success === false) {
                host.innerHTML = '<div class="cn-dlv-error">读取失败：' + self._esc((r && r.error) || it.name || '') + '</div>';
                return;
            }
            var text = r.content || '';
            var name = String(it.name || '');
            if (/\.svg$/i.test(name) && global.ChatNext && global.ChatNext.SvgViewer
                    && global.ChatNext.SvgViewer.render(host, text, caption || name)) {
                return;
            }
            if (/\.(md|markdown)$/i.test(name)) {
                var html = '';
                try {
                    if (global.RAD && global.RAD.RadMarkdownRenderer
                            && typeof global.RAD.RadMarkdownRenderer.render === 'function') {
                        html = global.RAD.RadMarkdownRenderer.render(text);
                    }
                } catch (e) { html = ''; }
                host.innerHTML = html || ('<pre class="cn-dlv-pre">' + self._esc(text) + '</pre>');
                return;
            }
            host.innerHTML = '<pre class="cn-dlv-pre">' + self._esc(text) + '</pre>';
        });
    };

    ArtifactBar.prototype._showDeliveryModal = function (deliveryId, items, parts) {
        var self = this;
        var sim = this._deliverySim(deliveryId, items);
        var javaCount = parts.sources.length;
        var docCount = (parts.arch ? 1 : 0) + (parts.uml ? 1 : 0) + (parts.manifest ? 1 : 0);
        var activeItem = null;

        var mask = document.createElement('div');
        mask.className = 'cn-dlv-mask';
        mask.innerHTML =
            '<style>' +
              '.cn-dlv-mask{position:fixed;inset:0;background:rgba(0,0,0,.58);z-index:100000;display:flex;align-items:center;justify-content:center;padding:22px;}' +
              '.cn-dlv{width:min(1200px,96vw);height:min(880px,92vh);display:flex;flex-direction:column;overflow:hidden;' +
                'background:var(--ood-bg-light,#161b22);color:var(--ood-text,#e6edf3);border:1px solid var(--ood-border,#30363d);' +
                'border-radius:12px;box-shadow:0 24px 64px rgba(0,0,0,.5);font:13px/1.6 system-ui,-apple-system,"Microsoft YaHei",sans-serif;}' +
              '.cn-dlv-head{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--ood-border,#30363d);background:var(--ood-bg-alt,#1c2128);}' +
              '.cn-dlv-title{font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}' +
              '.cn-dlv-meta{font-size:12px;color:var(--ood-text-muted,#8b949e);white-space:nowrap;}' +
              '.cn-dlv-spacer{flex:1;}' +
              '.cn-dlv-btn{border:1px solid transparent;background:transparent;color:var(--ood-text-muted,#8b949e);cursor:pointer;border-radius:6px;padding:3px 8px;font-size:13px;}' +
              '.cn-dlv-btn:hover{border-color:var(--ood-border,#30363d);color:var(--ood-text,#e6edf3);background:var(--ood-bg-hover,#21262d);}' +
              '.cn-dlv-tabs{flex:0 0 auto;display:flex;gap:4px;padding:8px 14px 0;border-bottom:1px solid var(--ood-border,#30363d);}' +
              '.cn-dlv-tab{border:1px solid transparent;border-bottom:0;background:transparent;color:var(--ood-text-muted,#8b949e);' +
                'padding:6px 14px;border-radius:8px 8px 0 0;cursor:pointer;font-size:13px;}' +
              '.cn-dlv-tab.on{color:var(--ood-text,#e6edf3);background:var(--ood-bg,#0d1117);border-color:var(--ood-border,#30363d);}' +
              '.cn-dlv-body{flex:1;min-height:0;position:relative;background:var(--ood-bg,#0d1117);}' +
              '.cn-dlv-pane{position:absolute;inset:0;display:none;overflow:auto;padding:14px;}' +
              '.cn-dlv-pane.on{display:block;}' +
              '.cn-dlv-doc{min-height:100%;}' +
              '.cn-dlv-empty,.cn-dlv-loading{color:var(--ood-text-muted,#8b949e);padding:24px;text-align:center;}' +
              '.cn-dlv-error{color:#f87171;padding:24px;text-align:center;}' +
              '.cn-dlv-pre{margin:0;white-space:pre-wrap;word-break:break-word;font:12px/1.6 ui-monospace,Consolas,monospace;' +
                'background:rgba(127,127,127,.10);padding:12px;border-radius:8px;}' +
              '.cn-dlv-src{display:flex;height:100%;gap:12px;}' +
              '.cn-dlv-tree{flex:0 0 300px;overflow:auto;border-right:1px solid var(--ood-border,#30363d);padding-right:10px;}' +
              '.cn-dlv-file{display:block;width:100%;text-align:left;border:0;background:transparent;color:var(--ood-text,#e6edf3);' +
                'padding:5px 8px;border-radius:6px;cursor:pointer;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
              '.cn-dlv-file:hover,.cn-dlv-file.on{background:var(--ood-bg-hover,#21262d);}' +
              '.cn-dlv-code-wrap{flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden;}' +
              '.cn-dlv-code-title{flex:0 0 auto;font-size:12px;color:var(--ood-text-muted,#8b949e);padding:0 0 8px;}' +
              '.cn-dlv-code{flex:1;min-height:0;margin:0;overflow:auto;white-space:pre;font:12px/1.55 ui-monospace,Consolas,monospace;' +
                'background:rgba(127,127,127,.08);padding:12px;border-radius:8px;}' +
              '.cn-dlv-foot{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:8px 14px;border-top:1px solid var(--ood-border,#30363d);background:var(--ood-bg-alt,#1c2128);}' +
              '.cn-dlv-path{font-size:11px;color:var(--ood-text-muted,#8b949e);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:65%;}' +
              '.cn-dlv-primary{border:1px solid var(--ood-primary,#2563eb);background:var(--ood-primary,#2563eb);color:#fff;border-radius:6px;padding:4px 12px;cursor:pointer;font-size:12px;}' +
            '</style>' +
            '<div class="cn-dlv" role="dialog" aria-modal="true">' +
              '<div class="cn-dlv-head">' +
                '<i class="ri-stack-line"></i>' +
                '<span class="cn-dlv-title">DDD 交付包 · ' + this._esc(sim) + '</span>' +
                '<span class="cn-dlv-meta">' + javaCount + ' 源码 · ' + docCount + ' 文档</span>' +
                '<span class="cn-dlv-spacer"></span>' +
                '<button class="cn-dlv-btn" data-dlv="close" title="关闭（Esc）">×</button>' +
              '</div>' +
              '<div class="cn-dlv-tabs"></div>' +
              '<div class="cn-dlv-body">' +
                '<div class="cn-dlv-pane" data-pane="arch"><div class="cn-dlv-doc"></div></div>' +
                '<div class="cn-dlv-pane" data-pane="uml"><div class="cn-dlv-doc"></div></div>' +
                '<div class="cn-dlv-pane" data-pane="manifest"><div class="cn-dlv-doc"></div></div>' +
                '<div class="cn-dlv-pane" data-pane="src"><div class="cn-dlv-src">' +
                  '<div class="cn-dlv-tree"></div>' +
                  '<div class="cn-dlv-code-wrap"><div class="cn-dlv-code-title">选择左侧文件查看源码</div>' +
                    '<pre class="cn-dlv-code"></pre></div>' +
                '</div></div>' +
              '</div>' +
              '<div class="cn-dlv-foot">' +
                '<span class="cn-dlv-path"></span>' +
                '<span class="cn-dlv-spacer"></span>' +
                '<button class="cn-dlv-primary" data-dlv="download">下载当前</button>' +
              '</div>' +
            '</div>';

        var tabs = [
            { key: 'arch', label: '架构图', item: parts.arch },
            { key: 'uml', label: 'UML 类图', item: parts.uml },
            { key: 'manifest', label: '文件清单', item: parts.manifest },
            { key: 'src', label: '源码（' + javaCount + '）', item: null }
        ].filter(function (t) { return t.key === 'src' ? javaCount > 0 : !!t.item; });

        var tabsEl = mask.querySelector('.cn-dlv-tabs');
        for (var ti = 0; ti < tabs.length; ti++) {
            var b = document.createElement('button');
            b.className = 'cn-dlv-tab';
            b.setAttribute('data-dlv-tab', tabs[ti].key);
            b.textContent = tabs[ti].label;
            tabsEl.appendChild(b);
        }

        var pathEl = mask.querySelector('.cn-dlv-path');
        var codeEl = mask.querySelector('.cn-dlv-code');
        var codeTitleEl = mask.querySelector('.cn-dlv-code-title');
        var loaded = {};

        function esc(s) { return self._esc(s); }

        function setActiveTab(key) {
            var tabEls = mask.querySelectorAll('.cn-dlv-tab');
            for (var i = 0; i < tabEls.length; i++) {
                tabEls[i].classList.toggle('on', tabEls[i].getAttribute('data-dlv-tab') === key);
            }
            var panes = mask.querySelectorAll('.cn-dlv-pane');
            for (var j = 0; j < panes.length; j++) {
                panes[j].classList.toggle('on', panes[j].getAttribute('data-pane') === key);
            }
            var part = null;
            for (var k = 0; k < tabs.length; k++) {
                if (tabs[k].key === key) part = tabs[k];
            }
            activeItem = part && part.item ? part.item : activeItem;
            pathEl.textContent = part && part.item ? (part.item.path || part.item.name || '') : '';
            if (key === 'src') {
                return;
            }
            if (!part || !part.item || loaded[key]) return;
            loaded[key] = true;
            var host = mask.querySelector('.cn-dlv-pane[data-pane="' + key + '"] .cn-dlv-doc');
            self._loadDocInto(part.item, host, part.label + ' · ' + sim);
        }

        function loadSource(index, btn) {
            var it = parts.sources[index];
            if (!it) return;
            activeItem = it;
            pathEl.textContent = it.path || it.name || '';
            var files = mask.querySelectorAll('.cn-dlv-file');
            for (var i = 0; i < files.length; i++) files[i].classList.toggle('on', files[i] === btn);
            codeTitleEl.textContent = it.name || it.path || '';
            codeEl.textContent = '正在读取…';
            var url = self._contentUrl(it);
            if (!url) {
                codeEl.textContent = '该源码没有可读取的落盘路径';
                return;
            }
            self._get(url, function (r) {
                if (!r || r.success === false) {
                    codeEl.textContent = '读取失败：' + ((r && r.error) || it.name || '');
                    return;
                }
                codeEl.textContent = r.content || '';
            });
        }

        var treeEl = mask.querySelector('.cn-dlv-tree');
        for (var si = 0; si < parts.sources.length; si++) {
            (function (idx) {
                var it = parts.sources[idx];
                var fb = document.createElement('button');
                fb.className = 'cn-dlv-file';
                fb.type = 'button';
                fb.title = it.path || it.name || '';
                fb.textContent = it.name || it.path || ('源码 ' + (idx + 1));
                fb.addEventListener('click', function () { loadSource(idx, fb); });
                treeEl.appendChild(fb);
            })(si);
        }

        var first = tabs.length ? tabs[0].key : '';
        if (first) setActiveTab(first);

        function close() {
            try { document.body.removeChild(mask); } catch (e) { /* 已移除 */ }
            document.removeEventListener('keydown', onKey);
        }
        function onKey(e) {
            if (e.key === 'Escape') close();
        }
        document.addEventListener('keydown', onKey);
        mask.addEventListener('click', function (e) {
            if (e.target === mask) { close(); return; }
            var tabBtn = e.target.closest ? e.target.closest('[data-dlv-tab]') : null;
            if (tabBtn) { setActiveTab(tabBtn.getAttribute('data-dlv-tab')); return; }
            var btn = e.target.closest ? e.target.closest('[data-dlv]') : null;
            if (!btn) return;
            if (btn.getAttribute('data-dlv') === 'close') { close(); return; }
            if (btn.getAttribute('data-dlv') === 'download') {
                if (activeItem) self._download(activeItem);
                else self._toast('当前没有可下载的文档');
            }
        });
        document.body.appendChild(mask);
    };

    ArtifactBar.prototype._icon = function (type, name) {
        var t = String(type || '').toLowerCase();
        var n = String(name || '').toLowerCase();
        if (t === 'excel' || /\.xlsx?$/.test(n) || /\.csv$/.test(n)) return 'ri-file-excel-2-line';
        if (t === 'markdown' || /\.md$/.test(n)) return 'ri-file-text-line';
        if (t === 'image' || /\.(png|jpe?g|svg)$/.test(n)) return 'ri-image-line';
        if (t === 'pdf' || /\.pdf$/.test(n)) return 'ri-file-pdf-line';
        return 'ri-file-line';
    };

    /* ==================== 交互 ==================== */

    ArtifactBar.prototype._onClick = function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('[data-art]') : null;
        if (!btn) return;
        var act = btn.getAttribute('data-art');
        if (act === 'close') { this.hide(); return; }
        if (act === 'reload') { this.load(); return; }
        if (act === 'delivery') {
            var gkey = String(btn.getAttribute('data-key') || '').replace(/^g:/, '');
            this._openDelivery(gkey);
            return;
        }
        if (act === 'download') { this._download(this.byKey[btn.getAttribute('data-key')]); return; }
        if (act === 'reupload') { this._openDecisionUpload(this.byKey[btn.getAttribute('data-key')]); return; }
        if (act === 'edit') { this._openEditor(this.byKey[btn.getAttribute('data-key')]); return; }
        if (act === 'compile') { this._compile(this.byKey[btn.getAttribute('data-key')]); return; }
        if (act === 'publish') { this._publishForm(this.byKey[btn.getAttribute('data-key')]); return; }
        if (act === 'preview') {
            var pv = previewUrlOf(this.byKey[btn.getAttribute('data-key')]);
            if (!pv) return;
            // ★ 2026-11-13（画布入口修复）：window.open 被弹窗拦截时当前页跳转，
            //   保证「预览页面」一定有反应（此前拦截后点了没动静，被误判为画布缺陷）。
            var w = window.open(pv, '_blank');
            if (!w) window.location.href = pv;
            return;
        }
        if (act === 'chip') {
            // 点卡片主体 = 下载（无 URL 则回落编辑）
            var it = this.byKey[btn.getAttribute('data-key')];
            if (it) { if (this._downloadUrl(it)) { this._download(it); } else { this._openEditor(it); } }
        }
    };

    ArtifactBar.prototype._downloadUrl = function (it) {
        if (!it) return '';
        if (it.url) return it.url;
        if (it.path) return BASE + '/artifacts/download?path=' + encodeURIComponent(it.path);
        return '';
    };

    ArtifactBar.prototype._download = function (it) {
        var url = this._downloadUrl(it);
        if (!url) return;
        // ★ 用户口径②：iframe 下载（复用全局 ChatNext.Download，与 CHOICE 卡/消息区同一口径）
        var D = global.ChatNext && global.ChatNext.Download;
        if (D && D.download) { D.download(url, it.name || ''); return; }
        var iframe = document.createElement('iframe');
        iframe.style.display = 'none';
        iframe.src = url;
        document.body.appendChild(iframe);
        setTimeout(function () { try { document.body.removeChild(iframe); } catch (e) { /* 已移除 */ } }, 60000);
    };

    /* ==================== 决策清单回传（预检 → 应用 → 结果卡） ==================== */

    /** 选文件（隐藏 input，避免原生弹窗约束下的 window.prompt 之类）。 */
    ArtifactBar.prototype._openDecisionUpload = function (it) {
        var pid = decisionPidOf(it);
        if (!pid) { this._toast('未识别到批次号，无法回传'); return; }
        var self = this;
        var input = document.createElement('input');
        input.type = 'file';
        input.accept = '.xlsx,.xls';
        input.style.display = 'none';
        input.addEventListener('change', function () {
            var f = input.files && input.files[0];
            try { document.body.removeChild(input); } catch (e) { /* 已移除 */ }
            if (f) self._precheckDecision(pid, f);
        });
        document.body.appendChild(input);
        input.click();
    };

    /** 上传（XHR：带进度，失败可重试）；返回 Promise<响应JSON>。 */
    ArtifactBar.prototype._decisionPost = function (url, file, onProgress) {
        return new Promise(function (resolve, reject) {
            var xhr = new XMLHttpRequest();
            xhr.open('POST', url, true);
            xhr.withCredentials = true;
            if (xhr.upload && typeof onProgress === 'function') {
                xhr.upload.onprogress = function (e) {
                    if (e.lengthComputable) onProgress(Math.round(e.loaded * 100 / e.total));
                };
            }
            xhr.onload = function () {
                var data;
                try { data = JSON.parse(xhr.responseText || '{}'); }
                catch (e) { data = { success: false, message: '服务返回无法解析（HTTP ' + xhr.status + '）' }; }
                resolve(data || {});
            };
            xhr.onerror = function () { reject(new Error('网络异常，上传失败，请重试')); };
            var fd = new FormData();
            fd.append('file', file, file.name || '待办决策清单.xlsx');
            xhr.send(fd);
        });
    };

    /** 预检：不落盘，逐行返回 通过/驳回/未填写。pid 为空时由服务端按 conversationId 找最近一批。 */
    ArtifactBar.prototype._precheckDecision = function (pid, file, conversationId) {
        var self = this;
        var url = pid
            ? '/api/voucher-fill/recon/' + encodeURIComponent(pid) + '/decision-precheck'
            : '/api/voucher-fill/decision-precheck?conversationId=' + encodeURIComponent(conversationId || '');
        this._toast('正在预检决策清单…');
        this._decisionPost(url, file, null)
            .then(function (pre) { self._showDecisionPrecheck(pid, file, pre || {}); })
            .catch(function (e) { self._toast(e && e.message ? e.message : '预检失败'); });
    };

    ArtifactBar.prototype._showDecisionPrecheck = function (pid, file, pre) {
        var self = this;
        var wrap = document.createElement('div');
        // 附件条入口只带 conversationId → 服务端解析出的批次号以此为准
        var effPid = (pre.batch && pre.batch.processInstId) || pid || '';

        var b = pre.batch || {};
        var info = document.createElement('div');
        info.style.cssText = 'background:#f7f8fa;border-radius:8px;padding:10px 12px;margin-bottom:10px;color:#4e5969';
        info.textContent = '批次 ' + (b.processInstId || effPid || '—')
            + ' · 公司 ' + (b.company || '—') + ' · 期间 ' + (b.period || '—')
            + ' · 本批凭证 ' + (b.voucherCount || 0) + ' 张'
            + ' · 待办 ' + (b.pendingCount || 0) + ' 条'
            + ' · 已决策 ' + (b.decidedCount || 0) + ' 条';
        wrap.appendChild(info);

        var msg = document.createElement('div');
        msg.style.cssText = 'margin-bottom:8px;font-weight:600;color:' + (pre.rejected > 0 ? '#d25f00' : '#1f2329');
        msg.textContent = pre.message || ('预检完成：可通过 ' + (pre.applied || 0) + ' 条');
        wrap.appendChild(msg);

        if (pre.fileNameWarning) {
            var warn = document.createElement('div');
            warn.style.cssText = 'margin-bottom:8px;color:#d25f00';
            warn.textContent = '提示：' + pre.fileNameWarning;
            wrap.appendChild(warn);
        }

        var rows = pre.rows || [];
        if (rows.length) {
            var tbl = document.createElement('table');
            tbl.style.cssText = 'width:100%;border-collapse:collapse;font-size:12px';
            tbl.innerHTML = '<thead><tr style="background:#f2f3f5;text-align:left">'
                + '<th style="padding:6px 8px;border:1px solid #e5e6eb">行</th>'
                + '<th style="padding:6px 8px;border:1px solid #e5e6eb">待办ID</th>'
                + '<th style="padding:6px 8px;border:1px solid #e5e6eb">会计决策</th>'
                + '<th style="padding:6px 8px;border:1px solid #e5e6eb">结果</th>'
                + '<th style="padding:6px 8px;border:1px solid #e5e6eb">原因</th></tr></thead>';
            var tb = document.createElement('tbody');
            var COLOR = { 'pass': '#00b42a', 'reject': '#f53f3f', 'skip': '#86909c' };
            var LABEL = { 'pass': '通过', 'reject': '驳回', 'skip': '未填写' };
            for (var i = 0; i < rows.length && i < 300; i++) {
                var r = rows[i] || {};
                var tr = document.createElement('tr');
                tr.innerHTML = '<td style="padding:5px 8px;border:1px solid #e5e6eb">' + this._esc(r.row) + '</td>'
                    + '<td style="padding:5px 8px;border:1px solid #e5e6eb">' + this._esc(r.pendingId) + '</td>'
                    + '<td style="padding:5px 8px;border:1px solid #e5e6eb">' + this._esc(r.decision) + '</td>'
                    + '<td style="padding:5px 8px;border:1px solid #e5e6eb;color:' + (COLOR[r.result] || '#4e5969') + '">'
                    + (LABEL[r.result] || this._esc(r.result)) + '</td>'
                    + '<td style="padding:5px 8px;border:1px solid #e5e6eb;color:#86909c">' + this._esc(r.reason || '') + '</td>';
                tb.appendChild(tr);
            }
            tbl.appendChild(tb);
            wrap.appendChild(tbl);
        }

        var foot = document.createElement('div');
        var cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.textContent = '取消';
        cancel.style.cssText = 'padding:6px 14px;border:1px solid #d9dade;background:#fff;border-radius:6px;cursor:pointer';
        var apply = document.createElement('button');
        apply.type = 'button';
        apply.textContent = '应用通过行（' + (pre.applied || 0) + '）';
        apply.disabled = !(pre.applied > 0);
        apply.style.cssText = 'padding:6px 14px;border:0;border-radius:6px;cursor:pointer;color:#fff;'
            + 'background:' + (pre.applied > 0 ? '#165dff' : '#c9cdd4');

        var m = this._decisionModal('决策清单预检 · 确认后应用', wrap, foot);
        cancel.addEventListener('click', m.close);
        apply.addEventListener('click', function () {
            if (!effPid) { self._toast('未识别到批次号，无法应用'); return; }
            apply.disabled = true;
            apply.textContent = '应用中…';
            // ★ 2026-11-19：带上会话号 —— 回填后的《补充分录 / 决策清单》才能推回本会话产出物横幅
            var conv = self._conv || self.conversationId || '';
            var upUrl = '/api/voucher-fill/recon/' + encodeURIComponent(effPid) + '/decision-upload'
                + (conv ? '?conversationId=' + encodeURIComponent(conv) : '');
            self._decisionPost(upUrl, file,
                function (p) { apply.textContent = '应用中…' + p + '%'; })
                .then(function (res) {
                    m.close();
                    self._showDecisionResult(res || {}, effPid);
                    self._pushDecisionArtifacts(res || {}, effPid);
                    self.load(true);
                })
                .catch(function (e) {
                    apply.disabled = false;
                    apply.textContent = '重试应用';
                    self._toast(e && e.message ? e.message : '应用失败');
                });
        });
        foot.appendChild(cancel);
        foot.appendChild(apply);
    };

    /**
     * ★ 2026-11-19（实测：新会话产物空白）：回传完成后把《补充分录 / 决策清单》
     * 即时补进**当前**产出物横幅，不依赖服务端会话号是否与页面一致。
     */
    ArtifactBar.prototype._pushDecisionArtifacts = function (res, pid) {
        var bar = ArtifactBar.current;
        if (!bar || typeof bar.push !== 'function') return;
        var card = res.resultCard || res;
        var items = [];
        if (card.supplementUrl) {
            items.push({ downloadUrl: card.supplementUrl, name: '待办补充分录.xls',
                type: 'VOUCHER_SUPPLEMENT', processInstId: pid });
        }
        if (card.decisionSheetUrl) {
            items.push({ downloadUrl: card.decisionSheetUrl, name: '待办决策清单.xlsx',
                type: 'VOUCHER_DECISION', processInstId: pid });
        }
        for (var i = 0; i < items.length; i++) bar.push(items[i]);
        if (items.length) bar.show();
    };

    ArtifactBar.prototype._showDecisionResult = function (res, pid) {
        var card = res.resultCard || res;
        var wrap = document.createElement('div');
        var title = document.createElement('div');
        title.style.cssText = 'font-size:15px;font-weight:600;margin-bottom:6px;color:' + (card.ok ? '#00b42a' : '#d25f00');
        title.textContent = (card.ok ? '回传完成' : '回传未完全生效');
        wrap.appendChild(title);

        var msg = document.createElement('div');
        msg.style.cssText = 'margin-bottom:10px';
        msg.textContent = card.message || res.message || '';
        wrap.appendChild(msg);

        var stat = document.createElement('div');
        stat.style.cssText = 'background:#f7f8fa;border-radius:8px;padding:10px 12px;margin-bottom:10px;color:#4e5969';
        stat.textContent = '已应用 ' + (card.applied || 0) + ' 条 · 驳回 ' + (card.rejected || 0)
            + ' 条 · 未填写 ' + (card.skipped || 0) + ' 条 · 累计已决策 ' + (card.totalDecided || 0) + ' 条';
        wrap.appendChild(stat);

        var reasons = card.reasons || [];
        if (reasons.length) {
            var list = document.createElement('ul');
            list.style.cssText = 'margin:0 0 10px 18px;padding:0;color:#d25f00';
            for (var i = 0; i < reasons.length && i < 50; i++) {
                var li = document.createElement('li');
                li.textContent = String(reasons[i]);
                list.appendChild(li);
            }
            wrap.appendChild(list);
        }

        var links = document.createElement('div');
        links.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap';
        if (card.supplementUrl) links.appendChild(this._linkBtn('下载待办补充分录', card.supplementUrl));
        if (card.decisionSheetUrl) links.appendChild(this._linkBtn('重新下载决策清单', card.decisionSheetUrl));
        if (links.children.length) wrap.appendChild(links);

        var foot = document.createElement('div');
        var ok = document.createElement('button');
        ok.type = 'button';
        ok.textContent = '知道了';
        ok.style.cssText = 'padding:6px 16px;border:0;border-radius:6px;background:#165dff;color:#fff;cursor:pointer';
        var m = this._decisionModal('决策回传结果', wrap, foot);
        ok.addEventListener('click', m.close);
        foot.appendChild(ok);
        // 附件条入口：应用完成后通知调用方（如刷新附件条/提示已生成补充分录）
        if (typeof this._onDecisionApplied === 'function') {
            try { this._onDecisionApplied(res); } catch (e) { /* 回调失败不影响结果卡 */ }
        }
    };

    /** 轻量弹层（项目禁用原生 alert/confirm）。 */
    ArtifactBar.prototype._decisionModal = function (title, bodyEl, footerEl) {
        var overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99999;'
            + 'display:flex;align-items:center;justify-content:center';
        var box = document.createElement('div');
        box.style.cssText = 'background:#fff;border-radius:12px;width:min(780px,94vw);max-height:84vh;'
            + 'display:flex;flex-direction:column;box-shadow:0 16px 48px rgba(0,0,0,.24);'
            + 'font:13px/1.6 system-ui,-apple-system,"Microsoft YaHei",sans-serif;color:#1f2329';
        var head = document.createElement('div');
        head.style.cssText = 'padding:14px 18px;border-bottom:1px solid #eef0f3;font-weight:600;font-size:14px;'
            + 'display:flex;justify-content:space-between;align-items:center';
        var headText = document.createElement('span');
        headText.textContent = title;
        var x = document.createElement('button');
        x.type = 'button';
        x.textContent = '×';
        x.style.cssText = 'border:0;background:transparent;font-size:20px;line-height:1;cursor:pointer;color:#8a919f';
        head.appendChild(headText);
        head.appendChild(x);
        var body = document.createElement('div');
        body.style.cssText = 'padding:14px 18px;overflow:auto;flex:1';
        if (bodyEl) body.appendChild(bodyEl);
        var foot = document.createElement('div');
        foot.style.cssText = 'padding:12px 18px;border-top:1px solid #eef0f3;display:flex;justify-content:flex-end;gap:8px';
        if (footerEl) foot.appendChild(footerEl);
        box.appendChild(head);
        box.appendChild(body);
        box.appendChild(foot);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        function close() { try { document.body.removeChild(overlay); } catch (e) { /* 已移除 */ } }
        x.addEventListener('click', close);
        return { overlay: overlay, body: body, footer: foot, close: close };
    };

    /* ==================== 编辑（自建弹层，禁原生弹窗） ==================== */

    ArtifactBar.prototype._openEditor = function (it) {
        if (!it) return;
        if (!isEditable(it)) {
            this._toast('该产出物不可编辑（仅文本类产物支持编辑）');
            return;
        }
        var fb = formArtifactBase(it);
        var url = fb
            ? fb + '/content?name=' + encodeURIComponent(it.name || '')
                + (this.conversationId ? '&conversationId=' + encodeURIComponent(this.conversationId) : '')
            : (it.path ? BASE + '/artifacts/content?path=' + encodeURIComponent(it.path) : null);
        if (!url) {
            this._toast('该产出物没有可编辑的落盘路径');
            return;
        }
        var self = this;
        this._get(url, function (r) {
            if (!r || r.success === false) { self._toast((r && r.error) || '读取失败'); return; }
            self._showEditorModal(it, r.content || '');
        });
    };

    /**
     * ★ 2026-11-13：发布为可用表单（`/api/studio/form/publish`）。
     *   发布后流程侧 `GET /api/studio/form/catalog` 会把它标成 `published=true`，
     *   设计器即可选择并把 `formRef` 绑定到人工节点。
     */
    ArtifactBar.prototype._publishForm = function (it) {
        if (!it) return;
        var project = projectOf(it);
        var formRef = formRefOf(it);
        if (!project) { this._toast('无法从产物路径反推工程名'); return; }
        var self = this;
        this._post('/api/studio/form/publish', { project: project, formRef: formRef }, function (r) {
            if (r && r.success) {
                self._toast('已发布 ' + formRef + '（字段 ' + (r.fieldCount || 0) + ' 个），流程表单列表可选');
            } else {
                self._toast('发布失败：' + ((r && r.error) || '未知错误'));
            }
        });
    };

    /**
     * ★ 2026-11-12：编译并发布（表单产物）。
     *   后端：export 注解载体 → javac → buildView（export/workspace/versionspace 三地址落盘）。
     */
    ArtifactBar.prototype._compile = function (it) {
        var fb = formArtifactBase(it);
        if (!fb || !it) return;
        var self = this;
        this._toast('正在编译并发布：' + it.name + ' …');
        this._post(fb + '/compile', {
            name: it.name,
            conversationId: this.conversationId || ''
        }, function (r) {
            if (r && r.success) {
                self._toast('编译通过，已发布：' + (r.entityClassName || '') + '（.cls 三地址已更新）');
                self.load();
            } else {
                self._toast('编译失败：' + ((r && r.error) || '未知错误'));
            }
        });
    };

    /**
     * ★ 2026-10-09（用户口径）：Markdown 类产出物（如「审计报告.md」）的弹窗**默认渲染解析后的
     * Markdown**（不再直出裸文本），并提供「预览/源码」切换；非 Markdown 产物维持源码编辑。
     * 渲染器复用 `RAD.RadMarkdownRenderer`（与消息区同一实现，含表格/代码块）；不可用时回落 `<pre>`。
     */
    ArtifactBar.prototype._showEditorModal = function (it, content) {
        var self = this;
        var isMd = /\.md$/i.test(String(it.name || '')) || String(it.type || '').toLowerCase() === 'markdown';
        var mask = document.createElement('div');
        mask.className = 'cn-art-modal-mask';
        mask.innerHTML =
            '<style>' +
              '.cn-art-md-preview{flex:1 1 auto;overflow:auto;padding:14px 20px;font-size:14px;line-height:1.75;' +
                'color:var(--ood-text,#e6edf3);text-align:left}' +
              '.cn-art-md-preview h1,.cn-art-md-preview h2,.cn-art-md-preview h3,.cn-art-md-preview h4,' +
                '.cn-art-md-preview h5,.cn-art-md-preview h6{margin:.7em 0 .4em;font-weight:600;line-height:1.35}' +
              '.cn-art-md-preview h1{font-size:1.35em}.cn-art-md-preview h2{font-size:1.22em}' +
                '.cn-art-md-preview h3{font-size:1.1em}.cn-art-md-preview h4{font-size:1.02em}' +
              '.cn-art-md-preview p{margin:0 0 .6em}' +
              '.cn-art-md-preview ul,.cn-art-md-preview ol{margin:.2em 0 .8em 1.4em}' +
              '.cn-art-md-preview table{border-collapse:collapse;margin:.5em 0;font-size:.95em}' +
              '.cn-art-md-preview th,.cn-art-md-preview td{border:1px solid var(--ood-border,#e5e7eb);' +
                'padding:4px 8px;text-align:left;vertical-align:top}' +
              '.cn-art-md-preview th{background:rgba(127,127,127,.12);font-weight:600}' +
              '.cn-art-md-preview code{background:rgba(127,127,127,.14);padding:0 3px;border-radius:4px}' +
              '.cn-art-md-preview pre{background:rgba(127,127,127,.10);padding:8px 10px;border-radius:6px;overflow:auto}' +
              '.cn-art-md-preview a{color:var(--ood-primary,#2563eb)}' +
              '.cn-art-md-preview hr{border:0;border-top:1px solid var(--ood-border,#e5e7eb);margin:1em 0}' +
            '</style>' +
            '<div class="cn-art-modal' + (isMd ? ' cn-art-modal--md' : '') + '">' +
              '<div class="cn-art-modal-head">' +
                '<i class="ri-edit-line"></i><span>' + this._esc(it.name) + '</span>' +
                (isMd ? '<button class="cn-art-btn" data-m="toggle" title="切换 预览/源码"><i class="ri-code-s-slash-line"></i></button>' : '') +
                '<button class="cn-art-btn" data-m="close" title="关闭"><i class="ri-close-line"></i></button>' +
              '</div>' +
              '<div class="cn-art-md-preview" style="display:none;"></div>' +
              '<textarea class="cn-art-modal-body" spellcheck="false"></textarea>' +
              '<div class="cn-art-modal-foot">' +
                '<span class="cn-art-modal-path">' + this._esc(it.path) + '</span>' +
                '<span class="cn-art-spacer"></span>' +
                '<button class="cn-art-primary" data-m="save"><i class="ri-save-3-line"></i> 保存</button>' +
              '</div>' +
            '</div>';
        document.body.appendChild(mask);
        var ta = mask.querySelector('.cn-art-modal-body');
        var prev = mask.querySelector('.cn-art-md-preview');
        var saveBtn = mask.querySelector('[data-m="save"]');
        ta.value = content;

        function renderPreview() {
            var html = '';
            try {
                if (global.RAD && global.RAD.RadMarkdownRenderer &&
                    typeof global.RAD.RadMarkdownRenderer.render === 'function') {
                    html = global.RAD.RadMarkdownRenderer.render(ta.value || '');
                }
            } catch (e) { html = ''; }
            if (!html) html = '<pre style="white-space:pre-wrap">' + self._esc(ta.value || '') + '</pre>';
            prev.innerHTML = html;
        }
        function setMode(previewOn) {
            prev.style.display = previewOn ? 'block' : 'none';
            ta.style.display = previewOn ? 'none' : 'block';
            if (saveBtn) saveBtn.style.display = previewOn ? 'none' : '';
            if (previewOn) renderPreview();
        }
        setMode(isMd);   // Markdown 产物默认「解析后预览」；非 Markdown 维持源码编辑

        function close() { try { document.body.removeChild(mask); } catch (e) { /* 已移除 */ } }
        mask.addEventListener('click', function (e) {
            var b = e.target && e.target.closest ? e.target.closest('[data-m]') : null;
            if (!b) { if (e.target === mask) close(); return; }
            var m = b.getAttribute('data-m');
            if (m === 'close') { close(); return; }
            if (m === 'toggle') { setMode(prev.style.display === 'none'); return; }
            if (m === 'save') {
                // ★ 2026-11-12：表单产物走 /api/form/artifact/{key}/content（.java/.cls 也可编辑）
                var fbSave = formArtifactBase(it);
                var urlSave = fbSave ? (fbSave + '/content') : (BASE + '/artifacts/content');
                var bodySave = fbSave
                    ? { name: it.name, content: ta.value, conversationId: self.conversationId || '' }
                    : { path: it.path, content: ta.value };
                self._put(urlSave, bodySave, function (r) {
                    if (r && r.success) { self._toast('已保存'); close(); self.load(); }
                    else { self._toast((r && r.error) || '保存失败'); }
                });
            }
        });
    };

    /** 结果卡里的下载按钮（普通链接，避免依赖宿主样式）。 */
    ArtifactBar.prototype._linkBtn = function (text, url) {
        var a = document.createElement('a');
        a.href = url;
        a.textContent = text;
        a.target = '_blank';
        a.rel = 'noopener';
        a.style.cssText = 'display:inline-block;padding:6px 12px;border-radius:6px;'
            + 'background:#f2f3f5;color:#165dff;text-decoration:none;font-size:13px';
        return a;
    };

    ArtifactBar.prototype._toast = function (msg) {
        try {
            if (global.ChatNext && global.ChatNext.Toast && global.ChatNext.Toast.show) {
                global.ChatNext.Toast.show(msg); return;
            }
        } catch (e) { /* 回落自建提示 */ }
        var t = document.createElement('div');
        t.className = 'cn-art-toast';
        t.textContent = msg;
        document.body.appendChild(t);
        setTimeout(function () { try { document.body.removeChild(t); } catch (e) { /* 已移除 */ } }, 2200);
    };

    /* ==================== HTTP ==================== */

    ArtifactBar.prototype._get = function (url, cb) {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            cb(ArtifactBar._json(xhr));
        };
        try { xhr.send(); } catch (e) { cb(null); }
    };

    ArtifactBar.prototype._put = function (url, body, cb) {
        var xhr = new XMLHttpRequest();
        xhr.open('PUT', url, true);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            cb(ArtifactBar._json(xhr));
        };
        try { xhr.send(JSON.stringify(body || {})); } catch (e) { cb(null); }
    };

    ArtifactBar.prototype._post = function (url, body, cb) {
        var xhr = new XMLHttpRequest();
        xhr.open('POST', url, true);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            cb(ArtifactBar._json(xhr));
        };
        try { xhr.send(JSON.stringify(body || {})); } catch (e) { cb(null); }
    };

    ArtifactBar._json = function (xhr) {
        try { return JSON.parse(xhr.responseText || '{}'); } catch (e) { return null; }
    };

    /* ==================== 工具 ==================== */

    ArtifactBar.prototype._esc = function (s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    };
    ArtifactBar.prototype._attr = function (s) {
        return this._esc(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
    ArtifactBar.prototype._time = function (at) {
        if (!at) return '';
        var d = new Date(Number(at));
        if (isNaN(d.getTime())) return '';
        function p(n) { return (n < 10 ? '0' : '') + n; }
        return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.ArtifactBar = ArtifactBar;

    /**
     * ★ 2026-11-19（附件条入口统一）：把「预检 → 应用 → 结果卡」暴露给输入框附件条。
     *
     * <p>AttachmentBar 上传《待办决策清单》时不再直发聊天工具（上传即落盘），
     * 改为调用本入口：同一套 dryRun 预检弹层，用户确认后才写决策。</p>
     *
     * @param {string} pid 批次号（可空：服务端按 conversationId 找最近一批）
     * @param {File} file 决策清单文件
     * @param {string} conversationId 会话号
     * @param {function} onApplied 应用完成回调（可选）
     */
    global.ChatNext.DecisionUI = {
        precheck: function (pid, file, conversationId, onApplied) {
            var ui = new ArtifactBar({});
            ui._onDecisionApplied = onApplied || null;
            ui._conv = conversationId || '';
            ui._precheckDecision(pid || '', file, conversationId || '');
        }
    };
})(window);
