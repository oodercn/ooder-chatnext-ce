/**
 * chatnext/ui/AttachmentBar.js — 通用附件上传（对齐 /OOD `_uploadFiles` / `_handleUploadSuccessForDispatch`）
 *
 * 后端契约（与旧 JS 完全同源）：
 *   POST /api/attachment/upload-batch   multipart: files[] (+可选 confirmId/category/sceneId)
 *     → {success, fileCount, files:[{success,fileName,format,charCount,rawText,rawTextPreview,
 *                                    vfsPath,parsedTextVfsPath,filePath,fileSize}], totalCharCount}
 *
 * 闭环（与旧 JS 行为一致）：
 *   选文件 → 上传 → 构造 contextAttachments → 展示 chips + 解析摘要 → 以
 *   `contextAttachments` 参数发起 SSE（后端 IntentDispatchScene 据此做意图分发）。
 *
 * 复用 /OOD 既有样式：.rad-chat-attachments / .rad-chat-ctx-chip / .rad-chat-ctx-component。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';

    var UPLOAD_URL = '/api/attachment/upload-batch';
    var TIMEOUT_MS = 60000;

    /**
     * ★★★ 2026-09-28：文本字段 → 查询串（UTF-8）。见 upload() 内注释：
     *   Tomcat 对 multipart 文本 part 固定 ISO-8859-1 解码，中文公司名会乱码致 400。
     */
    function appendQuery(url, obj) {
        var parts = [];
        Object.keys(obj || {}).forEach(function (k) {
            var v = obj[k];
            if (v === null || v === undefined || v === '') return;
            parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
        });
        if (!parts.length) return url;
        return url + (url.indexOf('?') >= 0 ? '&' : '?') + parts.join('&');
    }

    function AttachmentBar(chipsEl, options) {
        options = options || {};
        this.el = chipsEl;
        this.options = options;
        this._items = [];
        this._busy = false;
    }

    AttachmentBar.prototype.mount = function (inputEl, btnEl) {
        var self = this;
        if (btnEl && inputEl) {
            btnEl.addEventListener('click', function () { if (!self._busy) inputEl.click(); });
        }
        if (inputEl) {
            // ★ 2026-11-20：格式白名单由 profile 声明（accept），前端先挡一层，后端仍二次校验
            var accept = this.options.accept;
            if (accept && !inputEl.getAttribute('accept')) inputEl.setAttribute('accept', accept);
            inputEl.addEventListener('change', function () {
                if (inputEl.files && inputEl.files.length) self.upload(inputEl.files);
                inputEl.value = '';   // 允许重复选同一文件
            });
        }
        return this;
    };

    AttachmentBar.prototype._icon = function (fmt) {
        var f = String(fmt || '').toLowerCase();
        if (f.indexOf('xls') >= 0 || f === 'excel') return 'ri-file-excel-2-line';
        if (f.indexOf('doc') >= 0 || f === 'word') return 'ri-file-word-2-line';
        if (f.indexOf('pdf') >= 0) return 'ri-file-pdf-2-line';
        if (f.indexOf('csv') >= 0 || f.indexOf('txt') >= 0 || f.indexOf('md') >= 0) return 'ri-file-text-line';
        return 'ri-file-line';
    };

    /**
     * ★ R2-14：输入区**拖拽 / 粘贴**上传（旧架构仅确认卡支持拖拽，此处通用化到输入区）
     * @param containerEl 拖拽落区（`.rad-chat-input-container`）
     * @param pasteEl     粘贴来源（textarea）
     */
    AttachmentBar.prototype.mountDrop = function (containerEl, pasteEl) {
        var self = this;
        if (containerEl) {
            ['dragover', 'dragenter'].forEach(function (ev) {
                containerEl.addEventListener(ev, function (e) {
                    e.preventDefault();
                    containerEl.classList.add('is-dragging');
                });
            });
            ['dragleave', 'drop'].forEach(function (ev) {
                containerEl.addEventListener(ev, function (e) {
                    e.preventDefault();
                    containerEl.classList.remove('is-dragging');
                    if (ev === 'drop' && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
                        console.info('[ChatNext.AttachmentBar] 拖拽上传 ' + e.dataTransfer.files.length + ' 个文件');
                        self.upload(e.dataTransfer.files);
                    }
                });
            });
        }
        if (pasteEl) {
            pasteEl.addEventListener('paste', function (e) {
                var files = e.clipboardData && e.clipboardData.files;
                if (files && files.length) {
                    e.preventDefault();
                    console.info('[ChatNext.AttachmentBar] 粘贴上传 ' + files.length + ' 个文件');
                    self.upload(files);
                }
            });
        }
        return this;
    };

    /**
     * ★ 2026-09-22 方案A：取当前会话内**待处理的 FILE_UPLOAD 人工门**（无则 null）。
     *
     * <p>数据源 `options.humanStore`（HumanStore，与 ConfirmBar 同源），只认最近一个未决上传门。</p>
     */
    AttachmentBar.prototype._sceneUploadNode = function () {
        var hs = this.options.humanStore;
        if (!hs || typeof hs.pending !== 'function') return null;
        var list = null;
        try { list = hs.pending() || []; } catch (e) { return null; }
        for (var i = list.length - 1; i >= 0; i--) {
            var n = list[i];
            if (!n) continue;
            if (n.type === 'FILE_UPLOAD' || n.confirmType === 'FILE_UPLOAD') return n;
            /**
             * ★ 2026-11-18（上传门识别修复 · form-convert 实测）：
             *   「选择来源」这类门同时下发 `confirmType=FILE_UPLOAD` 与 `options[]`（其一
             *   `followUp=FILE_UPLOAD`），HumanStore 合并后 `type` 被升级为 `UPLOAD_OR_CHOICE`
             *   （且归一化节点没有 `confirmType` 字段）⇒ 旧口径两个判断都不命中，返回 null。
             *   结果：输入区附件条回落 `/api/attachment/upload-batch`（只解析、不推进），
             *   用户随后点「上传并继续」以**空分支** resume，流程走默认边归档 → 「0 产物」。
             *   现按「是否带上传端点 / 原始载荷是否为 FILE_UPLOAD / 是否含上传选项」识别。
             */
            var rawType = String(((n.raw && (n.raw.type || n.raw.confirmType)) || '')).toUpperCase();
            if (n.type === 'UPLOAD_OR_CHOICE' || rawType === 'FILE_UPLOAD'
                || n.uploadUrl || (n.raw && n.raw.uploadUrl)) return n;
            var opts = n.options || (n.raw && n.raw.options) || [];
            for (var k = 0; k < opts.length; k++) {
                if (opts[k] && String(opts[k].followUp || '').toUpperCase() === 'FILE_UPLOAD') return n;
            }
        }
        return null;
    };

    /** 上传入口：files 为 FileList 或 File[] */
    AttachmentBar.prototype.upload = function (files) {
        var self = this;
        if (!files || !files.length) return this;
        this._lastFiles = Array.prototype.slice.call(files);   // ★ 2026-11-08：失败重试复用同一批文件
        this._clearFail();
        if (this._busy) { this._notice('已有文件正在上传中，请稍候'); return this; }

        var names = [];
        for (var i = 0; i < files.length; i++) {
            names.push(files[i].name + ' (' + (files[i].size / 1024).toFixed(1) + ' KB)');
        }
        if (this.options.onMessage) this.options.onMessage('user', '📎 已上传 ' + files.length + ' 个文件：\n' + names.join('\n'));

        // ★★ 2026-09-22 方案A（统一附件入口）：**会话内存在待处理 FILE_UPLOAD 门时，改走场景上传端点**。
        //   背景：输入区附件条原走 /api/attachment/upload-batch（只带 files，无 confirmId）→ 附件仅进
        //   contextAttachments，与确认卡「上传并审查」并存两条路径/两条路由（实测被分流到 query 分支、不产日报）。
        //   现口径：有待处理上传门 → 走该门下发端点（带 confirmId/activityId/processInstId），与确认卡同链；
        //   无门（通用问答等）→ 保持原 upload-batch 路径不变。
        var node = this._sceneUploadNode();
        var sceneUrl = '';
        if (node) {
            if (node.uploadUrl) sceneUrl = node.uploadUrl;
            // ★ 2026-11-18：端点可能只存在于原始载荷（归一化字段为空）——同样按场景门处理
            if (!sceneUrl && node.raw && node.raw.uploadUrl) sceneUrl = node.raw.uploadUrl;
            if (!sceneUrl && global.ChatNext && global.ChatNext.ConfirmBar
                && typeof global.ChatNext.ConfirmBar.uploadUrlForNode === 'function') {
                sceneUrl = global.ChatNext.ConfirmBar.uploadUrlForNode(node) || '';
            }
        }
        var useScene = !!sceneUrl;
        /**
         * ★ 2026-11-20：**profile 声明上传端点**（与财务流程的 uploadUrl 同口径）。
         * 无待处理上传门但 profile 指定了 uploadUrl（如 kb-agent → /api/v1/knowledge/attachments）时，
         * 走该端点并按"业务结果"回显（不做意图分发），使"聊天内传附件 → 知识候选"成为确定性闭环。
         */
        var profileUrl = this.options.uploadUrl || '';
        var useDirect = !useScene && !!profileUrl;
        if (this.options.onMessage) {
            this.options.onMessage('assistant', useScene
                ? '🔄 正在提交到场景处理（走确认卡同一条上传链）...'
                : (useDirect ? '🔄 正在解析文件并提交知识库...' : '🔄 正在解析文件内容并理解意图...'));
        }

        var fd = new FormData();
        for (var j = 0; j < files.length; j++) fd.append('files', files[j]);
        // ★★★ 2026-09-28（生产缺陷修复）：会话号/流程号/公司主体等**文本字段改走查询串** ——
        //   Tomcat 对 multipart 文本 part 固定按 ISO-8859-1 解码（part 自声明 charset 与
        //   server.servlet.encoding.force 均实测无效），带中文的 accountName 会变成
        //   「æ²³åä¸°é...」→ 后端公司模板匹配失败 HTTP 400；查询串按 UTF-8 解码 → 正确。
        // ★ 2026-09-22：会话/流程归属**两条路径都要带**（原来只在场景模式下带）——
        //   通用 upload-batch 端据此把附件归一登记到"当前流程"（FlowAttachmentLedger），
        //   否则用户在对话框上传的文件无法被流程横幅侧回读到（只解析不干活）。
        var convId = '';
        try { if (typeof this.options.currentConvoId === 'function') convId = this.options.currentConvoId() || ''; }
        catch (e) { /* 忽略 */ }
        if (!convId && node && node.conversationId) convId = node.conversationId;
        var query = {};
        if (convId) query.conversationId = convId;
        if (node && node.processInstId) query.processInstId = node.processInstId;
        if (useScene) {
            if (node.confirmId) query.confirmId = node.confirmId;
            if (node.activityId) query.activityId = node.activityId;
            var extra = null;
            if (typeof this.options.formParams === 'function') {
                try { extra = this.options.formParams(); } catch (e) { /* 忽略 */ }
            }
            if (extra && typeof extra === 'object') {
                Object.keys(extra).forEach(function (k) {
                    var v = extra[k];
                    if (v === null || v === undefined || v === '' || typeof v === 'object') return;
                    query[k] = v;
                });
            }
        }
        // ★ 2026-11-20：profile 可声明 uploadParams（如 {kbId:'kb_xxx'} / {sceneGroupId:'SG-xxx'}），
        //   随查询串上送；后端对非法 kbId 返回 404，不再静默回落到默认库。
        var uploadParams = this.options.uploadParams;
        if (uploadParams && typeof uploadParams === 'object') {
            Object.keys(uploadParams).forEach(function (k) {
                var v = uploadParams[k];
                if (v === null || v === undefined || v === '' || typeof v === 'object') return;
                if (query[k] === undefined) query[k] = v;
            });
        }
        var targetUrl = appendQuery(useScene ? sceneUrl : (profileUrl || UPLOAD_URL), query);

        this._busy = true;
        // ★ 2026-11-20：发送模式用字符串表达（scene / direct / default），不再用布尔兼表两义
        this._sendMode = useScene ? 'scene' : (useDirect ? 'direct' : 'default');
        this._usedSceneEndpoint = this._sendMode;
        this._sceneNode = node;   // ★ 组件跨方法传递该节点（_onSuccess 里补确认要用，不能依赖 upload 的局部变量）
        var xhr = new XMLHttpRequest();
        xhr.open('POST', targetUrl, true);
        xhr.timeout = TIMEOUT_MS;
        xhr.ontimeout = function () {
            self._busy = false;
            if (self.options.onMessage) self.options.onMessage('error', '⚠️ 文件上传超时（' + (TIMEOUT_MS / 1000) + '秒未完成），请检查文件大小或网络后重试');
            self._fail('上传超时（' + (TIMEOUT_MS / 1000) + ' 秒）');
        };
        xhr.onerror = function () {
            self._busy = false;
            if (self.options.onMessage) self.options.onMessage('error', '❌ 上传网络错误，请检查网络连接');
            self._fail('网络错误，上传未完成');
        };
        xhr.onload = function () {
            self._busy = false;
            if (xhr.status !== 200) {
                // ★ 2026-11-20：透出后端业务错误（404 目标库不存在 / 403 无权限 / 400 超限）
                var msg = '';
                try {
                    var ebody = JSON.parse(xhr.responseText);
                    msg = (ebody && (ebody.message || ebody.error)) || '';
                } catch (e) { /* 非 JSON 响应 */ }
                if (self.options.onMessage) {
                    self.options.onMessage('error', '❌ 上传请求失败 (HTTP ' + xhr.status + ')'
                        + (msg ? ('：' + msg) : ''));
                }
                self._fail('上传请求失败（HTTP ' + xhr.status + (msg ? ('：' + msg) : '') + '）');
                return;
            }
            var result = null;
            try { result = JSON.parse(xhr.responseText); }
            catch (e) {
                if (self.options.onMessage) self.options.onMessage('error', '❌ 解析上传响应失败：' + e.message);
                self._fail('上传响应解析失败：' + e.message);
                return;
            }
            // ★ 2026-11-20：知识库应答以 successCount 为准（success=true 只表示"请求已处理"，全失败时计数为 0）
            var okFlag = !!(result && (typeof result.successCount === 'number'
                ? result.successCount > 0 : result.success));
            if (!okFlag) {
                var em = (result && (result.error || result.message)) || '未知错误';
                if (self.options.onMessage) self.options.onMessage('error', '❌ 文件上传失败：' + em);
                self._fail('文件上传失败：' + em);
                return;
            }
            self._clearFail();
            self._onSuccess(result, self._usedSceneEndpoint);
        };
        xhr.send(fd);
        return this;
    };

    AttachmentBar.prototype._onSuccess = function (result, mode) {
        // ★ 2026-09-22 方案A：**场景上传链**的响应体是业务结果（如 {success,totalRows,stats,downloadUrl}），
        //   不是通用附件契约的 files[]。此处直接汇报结果并**不再触发 G1 意图分发**
        //   （否则同一文件既走场景转换又走 contextAttachments，形成双消费）。
        // ★ 2026-11-20：mode 改为字符串（scene / direct / default），兼容旧布尔 true=scene。
        var sceneMode = (mode === 'scene' || mode === true);
        var directMode = (mode === 'direct');
        if (sceneMode || directMode) {
            // 知识库业务结果以 successCount 为准（success 仅表示"请求已处理"）
            var ok = !!(result && (typeof result.successCount === 'number'
                ? result.successCount > 0 : result.success));
            // ★ 2026-11-20：知识库直传 —— 业务结果回显，不触发意图分发；kind 可由 profile.resultKind 声明
            if (result && result.kind === (this.options.resultKind || 'kb')) {
                var kbLines = [];
                var kbFiles = (result.files || []);
                for (var kf = 0; kf < kbFiles.length; kf++) {
                    var fi = kbFiles[kf];
                    kbLines.push(fi.success === false
                        ? ('  · ❌ ' + fi.fileName + '：' + (fi.error || '入库失败'))
                        : ('  · ✅ ' + fi.fileName + ' — ' + (fi.charCount || 0) + ' 字符'
                            + (fi.reused ? ' · 已存在候选 ' : ' · 候选 ') + (fi.candidateId || '')
                            + (fi.truncated ? '（正文已截断）' : '')));
                }
                if (this.options.onMessage) {
                    this.options.onMessage(ok ? 'assistant' : 'error',
                        (ok ? '✅ **已提交知识候选**（待审核）\n\n' : '❌ 知识入库失败\n\n')
                        + (result.message || '') + '\n' + kbLines.join('\n')
                        + '\n\n下一步：打开「候选审核」（KbPanel 审核页）采纳并发布，内容才会进入检索。');
                }
                return this;
            }
            if (directMode) {
                // 直传端点返回了非知识业务结果：按通用业务结果回显（不猜测流程语义）
                if (this.options.onMessage) {
                    this.options.onMessage(ok ? 'assistant' : 'error',
                        (ok ? '✅ 已提交：' : '❌ 提交失败：')
                        + (result && (result.message || result.error) ? (result.message || result.error) : ''));
                }
                return this;
            }
            // ★★★ 2026-09-23（用户口径：**拖动即上传，但不驱动流程**）：
            //   原实现上传成功后补一次 `humanStore.submit(node,'CONFIRM',{uploaded:true,operation:'RESUME'})`
            //   来"立刻解挂人工门"—— 但这使"拖一个文件进输入区"就等于推进了流程，与本次口径冲突。
            //   现改为：**只上传**，并广播 `chatnext:attachment-slot-changed` 让确认横幅回读槽位
            //   （横幅列表/角标同步刷新）；是否继续由用户在横幅上显式点「上传并审查」决定。
            //   ★ 2026-11-24 例外：该业务门（cfm_bank_）改为上传即推进，见下方 bankAutoDriven。
            //   注：`_sceneNode` 仅用于日志留痕，不再触发提交。
            if (ok) {
                this._notifySlotChanged();
            }
            /**
             * ★★★ 2026-11-24（上传后直接转换生成 · 用户口径变更，**仅该业务门 cfm_bank_**）：
             *   原口径（2026-09-23）是“拖入只上传、需在横幅再点『上传并审查』”，
             *   但实测用户拖完文件不会再去点按钮 ⇒ 流程停在歧义门、对话侧没有任何产出回执。
             *   现口径：该业务门上传成功即推进人工门（等价于点「上传并审查」）；
             *   其它场景（cfm_vf_ / cfm_ir_ / cfm_la_ / cfm_tax_ 等）保持原两步口径，不受影响。
             *   分支值不在此处指定：后端上传端点已写 selectedBranch=upload_doc，
             *   载荷与 ConfirmBar 的「上传并审查」完全一致，避免两套语义。
             */
            var bankAutoDriven = false;
            if (ok && this._sceneNode
                    && String(this._sceneNode.confirmId || '').indexOf('cfm_bank_') === 0
                    && this.options.humanStore
                    && typeof this.options.humanStore.submit === 'function') {
                var bankGateNode = this._sceneNode;
                try {
                    this.options.humanStore.submit(bankGateNode, 'CONFIRM', {
                        uploaded: true,
                        operation: 'RESUME',
                        activityId: bankGateNode.activityId || ''
                    }).catch(function (e) {
                        console.warn('[ChatNext.AttachmentBar] 上传后自动推进失败（可能已被其它路径推进）: '
                            + ((e && e.message) || e));
                    });
                    bankAutoDriven = true;
                } catch (e) {
                    console.warn('[ChatNext.AttachmentBar] 上传后自动推进异常: ' + ((e && e.message) || e));
                }
            }
            /**
             * ★ 2026-11-18（上传即续跑的门 · 表单中心实测）：
             *   `/api/form/upload` 在服务端收文件后**直接 resume**（回执 `resumed=true`），
             *   此时本门已被这次上传推进。若不在此收敛，确认横幅会残留在界面上，
             *   用户再点一次「上传并审查」会二次 resume（实测重复建模 / 走错分支）。
             *   口径与 ConfirmBar `_postFiles` 的 `resp.resumed` 分支一致：只收敛本门，不重复提交。
             */
            var resumedGate = !!(ok && result && result.resumed === true && this._sceneNode);
            if (resumedGate) {
                try {
                    this.options.humanStore.onResponse({
                        confirmId: this._sceneNode.confirmId, action: 'CONFIRM',
                        confirmType: this._sceneNode.type, http: 200,
                        response: JSON.stringify(result), auto: false
                    });
                } catch (e) { /* 收敛失败不阻断上传主流程 */ }
            }
            if (this.options.onMessage) {
                var lines2 = [];
                if (result && result.totalRows != null) lines2.push('  · 解析行数：' + result.totalRows);
                if (result && result.stats) {
                    if (result.stats['收款合计'] != null) lines2.push('  · 收款合计：' + result.stats['收款合计']);
                    if (result.stats['支付合计'] != null) lines2.push('  · 支付合计：' + result.stats['支付合计']);
                }
                if (result && result.templateMatched) lines2.push('  · 命中模板：' + result.templateMatched);
                if (result && result.dailyFileName) lines2.push('  · 产出日报：' + result.dailyFileName);
                // ★ 2026-11-08：产出/附件预览统一进右栏 docView（标签链接由 MessageList 拦截）
                var previewUrl = (result && (result.previewUrl || result.downloadUrl)) || '';
                if (previewUrl) {
                    lines2.push('  · [预览产出](/doc-view.html?url=' + encodeURIComponent(previewUrl) + ')');
                }
                this.options.onMessage(ok ? 'assistant' : 'error',
                    (ok ? (resumedGate
                            ? '✅ **已上传并继续处理**（本门已随这次上传推进，无需再次确认）\n\n'
                            : (bankAutoDriven
                                ? '✅ **已上传并自动开始转换**（完成后产出物会出现在下方横幅）\n\n'
                                : '✅ **文件已上传到当前流程**（未推进流程）\n\n'
                                  + '确认无误后，请在下方确认横幅点「上传并审查」继续；传错了可在那里直接删除。'))
                        : '❌ 场景上传失败：' + ((result && (result.error || result.message)) || '未知错误') + '\n\n')
                    + lines2.join('\n'));
            }
            return this;
        }
        var fileList = result.files || [];
        var attachments = [];
        for (var i = 0; i < fileList.length; i++) {
            var f = fileList[i];
            if (f.success === false) continue;
            attachments.push({
                id: 'att_' + Date.now() + '_' + i,
                fileName: f.fileName || ('文件' + (i + 1)),
                rawText: f.rawText || '',
                summary: f.rawTextPreview || '',
                format: f.format || 'unknown',
                charCount: f.charCount || 0,
                fileSize: f.fileSize || 0,
                vfsPath: f.vfsPath || null,
                parsedTextVfsPath: f.parsedTextVfsPath || null,
                filePath: f.filePath || null
            });
        }
        if (!attachments.length) {
            if (this.options.onMessage) this.options.onMessage('assistant', '❌ 所有文件解析失败，请检查文件格式');
            return this;
        }

        // chips（复用旧 chip 结构/样式）
        for (var k = 0; k < attachments.length; k++) this._items.push(attachments[k]);
        this.render();

        // 解析摘要（与旧 JS 文案一致）
        var totalChars = 0, lines = [];
        for (var m = 0; m < attachments.length; m++) {
            totalChars += attachments[m].charCount;
            lines.push('  ✅ ' + attachments[m].fileName + ' — ' + attachments[m].charCount + ' 字符 (' + attachments[m].format + ')');
        }
        // ★ 2026-11-08：识别结果给出可点预览（vfsPath/filePath → 右栏 docView）
        var first = attachments[0];
        var firstPath = first && (first.vfsPath || first.filePath);
        if (firstPath) {
            lines.push('  · [预览 ' + first.fileName + '](/doc-view.html?file=' + encodeURIComponent(firstPath) + ')');
        }
        if (this.options.onMessage) {
            this.options.onMessage('assistant',
                '✅ **文件解析完成**\n\n' +
                '共解析 ' + attachments.length + ' 个文件，总计 ' + totalChars + ' 字符：\n' +
                lines.join('\n') + '\n\n' +
                '🤖 正在基于文件内容理解意图并分发到业务流程...');
        }

        // ★ 2026-09-22：后端按"附件→场景槽位"匹配出的场景（suggestedSceneId）——
        //   随 `onReady` 透传，由 App 把这一轮**锁定到该场景**直达启动（避免只解析不干活）。
        var suggestedSceneId = (result && result.suggestedSceneId) || '';
        if (suggestedSceneId && this.options.onMessage) {
            this.options.onMessage('assistant', '🎯 **已识别到匹配的业务流程**：`' + suggestedSceneId + '`，正在直达启动…');
        }

        // ★ 2026-11-19（流程优化）：**待办决策清单**是"回传件"，不是普通 Excel。
        //   实测缺陷：按通用"理解意图"发送 → 被分到错误场景（弹"上传科目余额表/查询挂账异常"），
        //   用户也没有输入框继续补充要求。这里改成确定性指令：直达凭证场景 + 调用专用回填工具。
        var decisionAtt = null;
        // ★ 2026-11-19（实测缺陷）：仅按文件名识别「待办决策清单」时，用户改名（如 decision-filled.xlsx）
        //   会被当成普通 Excel 走意图分发（实测被误分到 ledger-aging-scene）。
        //   现按「文件名 或 表头特征（会计决策 + 指纹）」双判据识别，改名也能回传。
        for (var di = 0; di < attachments.length; di++) {
            var aDi = attachments[di];
            var textDi = String(aDi.rawText || aDi.summary || '');
            if (/待办决策清单/.test(aDi.fileName || '')
                || (/会计决策/.test(textDi) && /指纹/.test(textDi) && /待办ID/i.test(textDi))) {
                decisionAtt = aDi; break;
            }
        }
        if (decisionAtt) {
            var dPath = decisionAtt.filePath || decisionAtt.vfsPath || '';
            var dConv = '';
            try { if (typeof this.options.currentConvoId === 'function') dConv = this.options.currentConvoId() || ''; } catch (e) { }
            // ★ 2026-11-19（交互优化）：与产出物横幅走同一条「预检 → 应用」链路 ——
            //   上传后先 dryRun 预检（不写决策），逐行展示通过/驳回/未填写，用户确认后才应用；
            //   预检 UI 不可用（脚本未加载等）时回落到对话工具，保持旧行为兜底。
            var dFile = null;
            var lastFiles = this._lastFiles || [];
            for (var fi = 0; fi < lastFiles.length; fi++) {
                // 以「附件名 == 原始 File 名」匹配（改名的清单也能取到原始字节流）
                if (lastFiles[fi].name === decisionAtt.fileName) { dFile = lastFiles[fi]; break; }
                if (/待办决策清单/.test(lastFiles[fi].name || '')) { dFile = lastFiles[fi]; break; }
            }
            var dui = global.ChatNext && global.ChatNext.DecisionUI;
            if (dFile && dui && typeof dui.precheck === 'function') {
                if (this.options.onMessage) {
                    this.options.onMessage('assistant',
                        '🧾 已识别为《待办决策清单》回传：正在预检（**不会直接落盘**），请核对逐行结果后点「应用通过行」。');
                }
                var selfD = this;
                dui.precheck('', dFile, dConv, function (res) {
                    var card = (res && res.resultCard) || {};
                    if (selfD.options.onMessage) {
                        selfD.options.onMessage('assistant', '✅ ' + (card.message || '决策清单已应用')
                            + (card.supplementUrl ? '\n\n📥 [下载待办补充分录](' + card.supplementUrl + ')' : ''));
                    }
                });
                return this;
            }
            if (this.options.onMessage) {
                this.options.onMessage('assistant',
                    '🧾 已识别为《待办决策清单》回传：将按「待办ID + 指纹」应用会计决策，并生成《待办补充分录》。');
            }
            var dc = '我回传了《待办决策清单》（凭证手工待办决策），请调用工具 `voucher_decision_import` 解析：\n'
                + '- filePath: ' + dPath + '\n'
                + (dConv ? ('- conversationId: ' + dConv + '\n') : '')
                + '\n要求：\n'
                + '1. 按「待办ID + 指纹」逐行应用「会计决策 / 自定义科目编码 / 自定义科目名称」；\n'
                + '2. 返回成功/驳回/跳过条数与《待办补充分录》的下载链接；\n'
                + '3. **不要**把该文件当普通 Excel 做数据分析，也不要启动新的凭证生成流程；\n'
                + '4. 若我随后要"重新生成凭证"，你告诉我需要基于该批次补充分录重导，并说明下一步。';
            if (this.options.onReady) this.options.onReady(dc, JSON.stringify(attachments), 'voucher-fill-scene');
            return this;
        }

        // ★ 2026-11-19（对齐凭证流程）：**业务数据日报**是"回传件"，不是银行流水源文件。
        //   若按通用意图分发，会被当成流水重新解析/转换并覆盖原产物，且表内补好的科目无法反哺「06 参数」。
        //   这里改成确定性指令：直达业务数据流水场景 + 调用日报回传工具（解析参数 → 补全科目 → 落盘为最新累积基）。
        var dailyAtt = null;
        for (var qi = 0; qi < attachments.length; qi++) {
            if (/业务数据日报/.test(attachments[qi].fileName || '')) { dailyAtt = attachments[qi]; break; }
        }
        if (dailyAtt) {
            var qPath = dailyAtt.filePath || dailyAtt.vfsPath || '';
            var qName = dailyAtt.fileName || '';
            // 文件名形如「业务数据日报-华澜-导出-2026...xlsx」→ 主体兜底传给后端（识别失败时仍可路由模板）
            var qm = qName.match(/业务数据日报[_-]([^-_.]+)/);
            var qCompany = qm ? qm[1] : '';
            if (this.options.onMessage) {
                this.options.onMessage('assistant',
                    '📋 已识别为《业务数据日报》回传：将解析「06 参数」、补全清单外科目，并把该文件设为最新累积基。');
            }
            var qc = '我回传了业务数据日报：' + qName + '，请调用工具 `bank_statement_daily_import`（action=import）处理：\n'
                + '- filePath: ' + qPath + '\n'
                + (qCompany ? ('- accountName: ' + qCompany + '\n') : '')
                + '\n要求：\n'
                + '1. 先解析该文件的「06 参数」收入/支出科目清单与「01 流水账」实际用到的项目；\n'
                + '2. 把不在清单内的项目按收/付方向补进「06 参数」，并同步「02 业务数据日报 / 03 全年数据」科目行；\n'
                + '3. 输出：数据行、收付合计、新增科目、仍为空的科目行数；\n'
                + '4. **不要**把它当银行流水源文件重新解析/转换，也不要重新生成一份日报。';
            if (this.options.onReady) this.options.onReady(qc, JSON.stringify(attachments), 'bank-statement-convert-scene');
            return this;
        }

        // 驱动后端意图分发（contextAttachments 契约与旧 JS 同形）
        if (this.options.onReady) {
            var parts = [];
            for (var n = 0; n < attachments.length; n++) {
                var a = attachments[n];
                var preview = (a.summary || a.rawText || '').substring(0, 200);
                parts.push('【文件' + (n + 1) + '】' + a.fileName + '\n' +
                    '  - 格式: ' + a.format + '\n' +
                    '  - 字符数: ' + a.charCount + '\n' +
                    '  - 内容预览: ' + preview + (a.charCount > 200 ? '...' : ''));
            }
            var content = '我上传了 ' + attachments.length + ' 个文件，请基于文件内容理解我的意图，分发到最匹配的业务流程进行处理。\n\n' +
                '## 文件信息摘要\n' + parts.join('\n\n') + '\n\n' +
                '## 要求\n' +
                '1. 分析文件内容，理解用户意图\n' +
                '2. 匹配最合适的业务流程（如知识问答、文档审查、数据分析等）\n' +
                '3. 若无匹配流程，走通用知识问答\n' +
                '4. 请先输出思考过程，再给出分发决策';
            // ★ 2026-09-22：第三参 = 匹配到的场景（无则空串 → App 按原逻辑走 intent-dispatch）
            this.options.onReady(content, JSON.stringify(attachments), suggestedSceneId);
        }
        return this;
    };

    /** 渲染 chips（`.rad-chat-attachments` 默认 display:none，有内容才 flex） */
    AttachmentBar.prototype.render = function () {
        if (!this.el) return this;
        if (!this._items.length) {
            this.el.innerHTML = '';
            this.el.style.display = 'none';
            return this;
        }
        var self = this;
        var html = '';
        for (var i = 0; i < this._items.length; i++) {
            var a = this._items[i];
            html += '<div class="rad-chat-ctx-chip rad-chat-ctx-component" title="' + this._attr(a.summary || a.fileName) + '">' +
                '<i class="' + this._icon(a.format) + ' rad-chat-ctx-icon"></i>' +
                '<span class="rad-chat-ctx-label">' + this._esc(a.fileName) + '</span>' +
                '<span class="rad-chat-ctx-summary">' + this._esc(a.charCount ? (a.charCount + ' 字符') : '') + '</span>' +
                // ★ 2026-11-08：识别结果可预览（右栏 docView），不再只有"移除"
                (a.vfsPath || a.filePath
                    ? '<button class="rad-chat-ctx-preview" data-ctx-preview="' + this._attr(a.id) + '" title="在右侧预览"><i class="ri-eye-line"></i></button>'
                    : '') +
                '<button class="rad-chat-ctx-remove" data-ctx-id="' + this._attr(a.id) + '" title="移除"><i class="ri-close-line"></i></button>' +
            '</div>';
        }
        this.el.innerHTML = html;
        this.el.style.display = 'flex';
        Array.prototype.forEach.call(this.el.querySelectorAll('.rad-chat-ctx-remove'), function (b) {
            b.addEventListener('click', function () { self.remove(b.getAttribute('data-ctx-id')); });
        });
        Array.prototype.forEach.call(this.el.querySelectorAll('[data-ctx-preview]'), function (b) {
            b.addEventListener('click', function () {
                var id = b.getAttribute('data-ctx-preview');
                var item = null;
                for (var i = 0; i < self._items.length; i++) if (self._items[i].id === id) item = self._items[i];
                if (!item) return;
                var url = item.vfsPath || item.filePath || '';
                if (!url) return;
                try {
                    global.dispatchEvent(new global.CustomEvent('cn:doc_open', {
                        detail: { url: '/doc-view.html?file=' + encodeURIComponent(url), title: item.fileName || '附件预览' }
                    }));
                } catch (e) { /* 忽略 */ }
            });
        });
        return this;
    };

    /**
     * ★ 2026-11-08（附件 UI 升级）：失败不再是"聊天里一行红字"——
     * 在附件条旁给出可见的失败条 + 重试 / 关闭，重试复用同一批 File 对象。
     */
    AttachmentBar.prototype._fail = function (msg) {
        var self = this;
        var host = this.el && (this.el.parentNode || this.el.parentElement);
        if (!host) return this;
        if (!this._failEl) {
            this._failEl = document.createElement('div');
            this._failEl.className = 'cn-attach-fail';
            this._failEl.setAttribute('role', 'alert');
            host.insertBefore(this._failEl, this.el.nextSibling);
        }
        this._failEl.innerHTML = '<i class="ri-error-warning-line"></i>' +
            '<span class="cn-attach-fail-msg"></span>' +
            '<button class="cn-ws-mini-btn" data-attach-retry="1">重试</button>' +
            '<button class="cn-ws-mini-btn" data-attach-dismiss="1" title="关闭">×</button>';
        this._failEl.querySelector('.cn-attach-fail-msg').textContent = msg || '上传失败';
        this._failEl.querySelector('[data-attach-retry]').addEventListener('click', function () { self.retry(); });
        this._failEl.querySelector('[data-attach-dismiss]').addEventListener('click', function () { self._clearFail(); });
        this._failEl.style.display = 'flex';
        return this;
    };

    AttachmentBar.prototype._clearFail = function () {
        if (this._failEl) {
            this._failEl.style.display = 'none';
            this._failEl.innerHTML = '';
        }
        return this;
    };

    AttachmentBar.prototype.retry = function () {
        if (!this._lastFiles || !this._lastFiles.length) { this._notice('没有可重试的文件'); return this; }
        this._clearFail();
        return this.upload(this._lastFiles);
    };

    AttachmentBar.prototype.remove = function (id) {
        var out = [];
        for (var i = 0; i < this._items.length; i++) if (this._items[i].id !== id) out.push(this._items[i]);
        this._items = out;
        return this.render();
    };

    AttachmentBar.prototype.clear = function () { this._items = []; return this.render(); };
    AttachmentBar.prototype.items = function () { return this._items.slice(); };

    /** 行内提示（项目硬约束：禁止原生弹窗） */
    AttachmentBar.prototype._notice = function (msg) {
        if (this.options.onMessage) this.options.onMessage('info', msg);
    };

    /**
     * ★ 2026-09-23（拖动即上传，但不驱动流程）：广播「槽位附件已变化」——
     * 确认横幅（ConfirmBar）监听本事件后回读服务端槽位，刷新「已上传文件列表 + 附件 K/N 角标」。
     * 本附件条只上传、不提交人工门 ⇒ 必须让横幅自己把状态取回来，否则用户看到"传了但列表空"。
     */
    AttachmentBar.prototype._notifySlotChanged = function () {
        try {
            if (global.document && global.document.dispatchEvent && global.CustomEvent) {
                global.document.dispatchEvent(new global.CustomEvent('chatnext:attachment-slot-changed'));
            }
        } catch (e) {
            console.warn('[ChatNext.AttachmentBar] 槽位变更事件广播失败: ' + ((e && e.message) || e));
        }
        return this;
    };

    AttachmentBar.prototype._esc = function (s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
    AttachmentBar.prototype._attr = function (s) { return String(s == null ? '' : s).replace(/"/g, '&quot;'); };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.AttachmentBar = AttachmentBar;
})(window);
