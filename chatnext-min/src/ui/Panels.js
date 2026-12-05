/**
 * chatnext/ui/Panels.js — 次级面板：工具卡片 / Agent 视图 / 文档面板
 * 三者均为"键控复用 + 只更新文本"的实现，避免结构性重排。
 */
(function (global) {
    'use strict';

    /**
     * ★ 2026-10-01（工具结果 TEXT 泄漏审计）：用户面文本统一闸门 —— 结构化数据不上屏，
     * 命中即整块替换为占位（原文写 console 供技术面取证）。
     * 实现下沉到 `ChatNext.Copy.sanitizeUserText`（含 Java `Map.toString` 形态识别）。
     */
    function sanitizeUserText(s) {
        var C = global.ChatNext && global.ChatNext.Copy;
        return (C && C.sanitizeUserText) ? C.sanitizeUserText(s) : s;
    }

    /* ---------------- 工具卡片 ---------------- */
    /**
     * @param {Element} container 宿主容器
     * @param {Object} [options]   `{ agentName(agentId)→显示名 }`：执行体徽标取名（缺省不显示徽标）
     */
    function ToolCard(container, options) {
        this.el = container;
        this.options = options || {};
        this._cards = {};
    }
    ToolCard.prototype._card = function (d) {
        // ★ 2026-10-03（工具卡 SSE 审计 P1-2）：toolCallId 优先 —— 同一轮内同名工具多次调用
        //   各占一卡（服务端 FunctionCallingLoopExecutor.TOOL_CALL_SEQ 生成、贯穿三类工具事件），
        //   修复原「activityInstId/toolName 键合并同名卡 → 进度行 N 倍重复」。
        var key = d.toolCallId || d.activityInstId || d.toolName || d.name || 'tool';
        var el = this._cards[key];
        if (!el) {
            el = document.createElement('div');
            el.className = 'cn-tool-card';
            // ★ 2026-09-13 对齐旧实现：body 内分「流式字幕区」与「工具输出区」两段
            //   （旧实现 subtitleCache / outputCache 分离且互不覆盖，见 NlpChatInlineFlow.js#L439-L495）
            el.innerHTML = '<div class="cn-tool-head"><i class="ri-tools-line"></i>' +
                '<span class="cn-tool-name"></span><span class="cn-tool-summary"></span>' +
                // ★ 2026-11-11（P1-C3）：执行体徽标 + 耗时。原来卡头只有「名称/摘要/状态」，
                //   用户无法判断"谁执行的、跑了多久、是不是卡住了"（方案 §C3）。
                '<span class="cn-tool-agent" style="display:none"></span>' +
                '<span class="cn-tool-elapsed"></span>' +
                '<span class="cn-tool-status"></span>' +
                '<i class="cn-tool-caret ri-arrow-down-s-line"></i></div>' +
                '<div class="cn-tool-body">' +
                  '<div class="cn-tool-subtitle" style="display:none"></div>' +
                  '<div class="cn-tool-out"></div>' +
                '</div>';
            // ★ 对齐旧 `_renderToolCallCards`：点击 header 折叠/展开 body（只切 class，不重建、不动内容）
            // ★ 2026-11-08（可访问性）：卡头改为可聚焦控件（role=button + tabindex + aria-expanded + 键盘 Enter/Space）
            var head = el.querySelector('.cn-tool-head');
            head.setAttribute('role', 'button');
            head.setAttribute('tabindex', '0');
            head.setAttribute('aria-expanded', 'true');
            var toggleCard = function () {
                var collapsed = el.classList.toggle('is-collapsed');
                head.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
            };
            head.addEventListener('click', toggleCard);
            head.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggleCard(); }
            });
            if (this.el) this.el.appendChild(el);
            this._cards[key] = el;
            el._cardKey = key;
        }
        return el;
    };
    ToolCard.prototype.upsert = function (d) {
        var tn = d.toolName || d.name || '';
        // ★ 2026-10-03（审计 P1-2）：键口径与 _card 对齐（toolCallId 优先）
        var key = d.toolCallId || d.activityInstId || d.toolName || d.name || 'tool';
        // ★ 2026-09-17（浏览器实测修复）：同一个工具被渲染成两张卡，导致「状态永远 running」。
        //   根因：`tool_call`（StudioChatSseController.onToolCall 推送，**不带** activityInstId）建卡时
        //   键=工具名；而 `flow_tool_call`（FC-Loop 终态完成/失败，**带** activityInstId）建卡时
        //   键=activityInstId ⇒ running 卡永不复位，每次完成另起一张同名单卡。
        //   实测：list_process_nodes / create_activity / create_route 三张卡恒为 running，
        //   另有一张 completed 卡与之并存（业务人员无法判断工具是否执行完）。
        //   此处把终态事件**收编**到同一工具名下唯一的那张 running 卡（与下方 `sub:` 占位卡升级同一思路）；
        //   同名工具并行调用（>1 张 running 卡）时不收编，避免张冠李戴。
        if (tn && !this._cards[key]) {
            var runCard = null, runCount = 0;
            var existKeys = Object.keys(this._cards);
            for (var i = 0; i < existKeys.length; i++) {
                var c0 = this._cards[existKeys[i]];
                if (c0 && c0._toolName === tn
                    && c0._status !== 'completed' && c0._status !== 'done' && c0._status !== 'failed') {
                    runCard = c0;
                    runCount++;
                }
            }
            if (runCard && runCount === 1) {
                delete this._cards[runCard._cardKey];
                this._cards[key] = runCard;
                runCard._cardKey = key;
            }
        }
        // ★ 字幕先行占位卡的**升级**：若 `tool_subtitle` 早于 `flow_tool_call` 到达（异常时序），
        //   subtitle() 会建键为 `sub:<toolName>` 的占位卡 → 此处改键复用为目标卡，
        //   既保证"字幕不丢"，又不产生重复卡。
        var holderKey = tn ? ('sub:' + tn) : '';
        var holder = holderKey ? this._cards[holderKey] : null;
        if (holder && holderKey !== key) {
            delete this._cards[holderKey];
            this._cards[key] = holder;
            holder._cardKey = key;
        }
        var el = this._card(d);
        var n = el.querySelector('.cn-tool-name');
        var name = d.displayName || d.toolName || d.name || '工具';
        if (n && n.textContent !== name) n.textContent = name;
        // ★ 记录工具名 —— 流式字幕按 `toolName` 归位（running 优先）的判定依据
        el._toolName = d.toolName || d.name || el._toolName || '';
        var st = el.querySelector('.cn-tool-status');
        var s = d.status || 'running';
        el._status = s;
        var statusText = this._statusText(s);
        if (st && st.textContent !== statusText) st.textContent = statusText;
        el.setAttribute('data-status', s);
        // ★ 2026-11-11（P1-C3）：执行体归属 + 耗时（运行中走秒，完成/失败定格）
        this._paintOwner(el, d);
        this._clock(el, s, d);
        // ★ 2026-10-18（摘要可见）：卡头直接显示业务摘要（折叠态也可见）
        var sumEl = el.querySelector('.cn-tool-summary');
        // ★ devAgent 闭环：卡头带阶段与重试次数，用户能看出“这一步属于哪个阶段”
        var devTag = '';
        if (d.devStageLabel) {
            devTag = '[' + d.devStageLabel + (d.devAttempt && d.devAttempt > 1 ? '·第' + d.devAttempt + '次' : '') + '] ';
        }
        var sumText = d.summary ? String(d.summary) : '';
        if (!sumText && d.mdContent) {
            sumText = String(d.mdContent).split('\n').filter(function (x) { return x.trim(); })[0] || '';
            sumText = sumText.replace(/^#+\s*/, '').replace(/[*`>_-]/g, '').trim();
        }
        sumText = (devTag + sumText).trim();
        if (sumText) {
            el._summary = sumText.length > 80 ? (sumText.slice(0, 80) + '…') : sumText;
            if (sumEl && sumEl.textContent !== el._summary) sumEl.textContent = el._summary;
        }
        var out = el.querySelector('.cn-tool-out');

        // ★ 对齐旧实现三态：运行中展开 / 完成后默认折叠（点击 header 展开）/ 失败精简展示
        var done = (s === 'completed' || s === 'done' || s === 'failed');
        if (done) el.classList.add('is-collapsed');
        else el.classList.remove('is-collapsed');

        // ★ 2026-10-03（工具卡 SSE 审计 P1-3）：mdContent **按内容变化重渲染**。
        //   原实现一次性守卫（data-has-md='1' 后永不重渲染）⇒ running 的「⏳ 执行中...」md
        //   在终态后仍占据卡体（实测 kb_search 卡完成后仍显示执行中）；流式 progress/knowledge
        //   覆盖正文后属性漂移，终态 md 又被守卫跳过。现以 `el._mdRendered` 记录已渲染内容，
        //   内容变化即重渲染；知识条目卡（_kbList）保留结构化列表，md 不覆盖。
        if (out && d.mdContent && el._mdRendered !== d.mdContent && !el._kbList) {
            out.innerHTML = this._md(sanitizeUserText(d.mdContent));
            out.setAttribute('data-has-md', '1');
            el._mdRendered = d.mdContent;
        }
        // ★ 对齐旧实现：空输出「未检索到」提示 + 失败错误精简（截 200 字符，不倾倒原始 JSON）
        if (out && !out.getAttribute('data-has-md') && !out.textContent.trim()) {
            var o = d.output;
            var isEmpty = (o === null || o === undefined || o === '' ||
                (typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === 0));
            if (s === 'failed') {
                var msg = (typeof o === 'string') ? o : ((o && (o.error || o.message)) || JSON.stringify(o == null ? '' : o));
                msg = String(msg);
                if (msg.length > 200) msg = msg.substring(0, 200) + '...';
                out.innerHTML = '<span class="cn-tool-error"><i class="ri-error-warning-line"></i> ' + this._esc(msg) + '</span>';
            } else if (done && isEmpty) {
                out.innerHTML = '<span class="cn-tool-empty"><i class="ri-information-line"></i> 没有发现相关内容，我需要换个方式查找</span>';
            }
        }
        // ★ 2026-09-15 修复（业务友好）：完成后回填**完整输出**（原实现停留尾部窗口，历史不可见）
        if (done && out && !out.getAttribute('data-has-md') && el._bufAll && el._bufAll.length > TOOL_TAIL_CHARS) {
            out.innerHTML = '<div class="cn-tool-out-note">完整输出 · 共 ' + el._bufAll.length +
                ' 字符<span class="cn-tool-out-hint">（流式期间仅显示最近 ' + TOOL_TAIL_CHARS + ' 字符）</span></div>' +
                this._esc(sanitizeUserText(el._bufAll));
        }
        // ★ 2026-09-13 完成态：有字幕 → 折叠为「摘要」下拉（对齐旧实现 running 滚动 / done 摘要下拉）
        if (done && el._subtitleBuf) {
            el._subtitleDone = true;
            this._renderSubtitle(el);
        }
        return this;
    };
    /**
     * ★ 2026-10-31（chatnext CLI P1）：**命令卡安全元信息**（风险 / 工作目录 / 退出码 / 复制 / 高危拦截说明）。
     *
     * <p>与旧链 `RAD/NlpChatInlineFlow._renderCliMeta` 同构，样式复用 `cn-cli-*`
     * （由 `RAD/css/NlpChatInline.css` 提供，各 chatnext 页面均已加载）。</p>
     *
     * <p>为什么挂在这里：`cli_command(start/exit)` 与 `flow_tool_call` 共用 `toolCallId`，
     * 工具卡由 `flow_tool_call` 建（`_card` 同键），本方法只负责把安全语义写进同一张卡；
     * 元信息插在 `.cn-tool-head` 之后 ⇒ **卡片折叠时依然可见**（与旧链口径一致）。</p>
     *
     * @param {Object} d `cli_command` 载荷（start/exit 由调用方按 toolCallId 归并）
     * @return {ToolCard} this
     */
    ToolCard.prototype.cli = function (d) {
        if (!d) return this;
        var el = this._card({
            toolCallId: d.toolCallId,
            activityInstId: d.activityInstId,
            toolName: d.toolName
        });
        if (!el) return this;
        var prev = el._cli || {};
        var merged = {};
        for (var k in prev) {
            if (Object.prototype.hasOwnProperty.call(prev, k)) merged[k] = prev[k];
        }
        for (var j in d) {
            if (!Object.prototype.hasOwnProperty.call(d, j)) continue;
            if (d[j] === null || d[j] === undefined || d[j] === '') continue;
            merged[j] = d[j];
        }
        el._cli = merged;
        this._renderCli(el, merged);
        return this;
    };

    /** 渲染（幂等：先移除旧节点再插入，避免 start→exit 叠加两份）。 */
    ToolCard.prototype._renderCli = function (el, cli) {
        var oldMeta = el.querySelector('.cn-cli-meta');
        if (oldMeta && oldMeta.parentNode) oldMeta.parentNode.removeChild(oldMeta);
        var oldGuard = el.querySelector('.cn-cli-guard');
        if (oldGuard && oldGuard.parentNode) oldGuard.parentNode.removeChild(oldGuard);

        var risk = cli.risk || 'low';
        var riskText = risk === 'high' ? '高危' : (risk === 'medium' ? '中风险' : '低风险');
        var hasExit = (cli.exitCode !== null && cli.exitCode !== undefined && cli.exitCode !== '');
        var html = '<span class="cn-cli-risk" data-risk="' + this._esc(risk) + '">' + riskText + '</span>';
        if (cli.cwd) {
            var cwd = String(cli.cwd);
            html += '<span class="cn-cli-cwd" title="' + this._esc(cwd) + '">' +
                this._esc(cwd.length > 48 ? '…' + cwd.slice(-48) : cwd) + '</span>';
        }
        if (hasExit) {
            html += '<span class="cn-cli-exit" data-code="' +
                (String(cli.exitCode) === '0' ? '0' : 'non0') + '">exit ' +
                this._esc(String(cli.exitCode)) + '</span>';
        }
        if (cli.command) {
            html += '<button type="button" class="cn-cli-copy">复制命令</button>';
        }

        var meta = document.createElement('div');
        meta.className = 'cn-cli-meta';
        meta.innerHTML = html;

        var copyBtn = meta.querySelector('.cn-cli-copy');
        if (copyBtn) {
            var cmd = String(cli.command || '');
            copyBtn.addEventListener('click', function () {
                var done = function () {
                    copyBtn.textContent = '已复制';
                    setTimeout(function () { copyBtn.textContent = '复制命令'; }, 1500);
                };
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(cmd).then(done, function () { /* 用户拒绝授权：不改文案 */ });
                    } else {
                        var ta = document.createElement('textarea');
                        ta.value = cmd;
                        document.body.appendChild(ta);
                        ta.select();
                        document.execCommand('copy');
                        document.body.removeChild(ta);
                        done();
                    }
                } catch (e) { /* 剪贴板不可用：保持按钮原状（不弹窗、不假装成功） */ }
            });
        }
        var head = el.querySelector('.cn-tool-head');
        if (head && head.parentNode === el) {
            el.insertBefore(meta, head.nextSibling);
        } else {
            el.insertBefore(meta, el.firstChild);
        }

        // 高危命令：执行侧 fail-close 拦截（与实际行为同源，不再声称"确认后可执行"）
        if (cli.needsConfirm && cli.status === 'running') {
            var guard = document.createElement('div');
            guard.className = 'cn-cli-guard';
            guard.textContent = '⚠ 高危命令：执行侧按 fail-close 拦截（如需放行请调整 deny 规则并留痕）';
            el.insertBefore(guard, meta.nextSibling);
        }
    };

    /**
     * 尾部窗口 `TOOL_TAIL_CHARS` 控制单卡 DOM 体量；滚动跟随尾部。
     * key 由调用方传入 `activityInstId`（App sink 从 channelId 解析），修正原先恒为 'tool' 的错配。
     */
    ToolCard.prototype.progress = function (d) {
        var el = this._card(d);
        var body = el.querySelector('.cn-tool-out');
        if (!body) return this;
        // ★ 2026-10-03（工具卡 SSE 审计 P1-3）：清理 data-has-md 漂移。
        //   原缺陷：running 事件的 mdContent 先渲染（data-has-md=1）→ 流式输出 textContent 覆盖正文
        //   但属性残留 → 终态 upsert 的 md 渲染被 `data-has-md==='1'` 守卫跳过 ⇒ 卡片永久停留在
        //   中间态文本（实测：原始 JSON 残留 + `**` 字面标记）。此处覆盖正文时同步移除属性，
        //   让终态 md 摘要能正常接管。
        if (body.getAttribute('data-has-md')) body.removeAttribute('data-has-md');
        el._mdRendered = null;   // ★ 同步失效 md 记忆，保证后续终态 md 能渲染
        // ★ 对齐旧实现：流式输出期间卡片保持展开（完成后才折叠）
        el.classList.remove('is-collapsed');
        var add = d.statusMessage || (d.progress != null ? ('进度 ' + d.progress + '%') : '');
        if (!add) return this;
        // ★ 2026-09-15 修复（业务友好）：**全量累积**在 `el._bufAll`（原实现把窗口裁剪后的值写回
        //   `el._buf` → 超限后历史被永久丢弃，业务人员看不到完整检索/执行记录，只留"仅显示最近 4000 字符"）；
        //   流式期间仍只渲染尾部窗口（DOM 体量与性能），**完成后由 upsert 渲染全文**。
        var all = (el._bufAll || '') + add + '\n';
        el._bufAll = all;
        var tail = all.length > TOOL_TAIL_CHARS ? all.slice(all.length - TOOL_TAIL_CHARS) : all;
        el._buf = tail;
        // ★ 2026-10-03（审计 P1）：知识条目卡（_kbList）**不做 textContent 整体覆盖** ——
        //   服务端时序为 progress(100% "搜索完成") 在 knowledge_result 条目之后到达，
        //   原实现整体覆盖会把已渲染的结构化条目一并抹掉（实测 kbItems 0 复现）。
        //   此处以轻量进度行（.cn-tool-prog-line）更新在列表上方，条目列表保持不动。
        if (el._kbList && el._kbList.parentNode === body) {
            var progLine = body.querySelector('.cn-tool-prog-line');
            if (!progLine) {
                progLine = document.createElement('div');
                progLine.className = 'cn-tool-prog-line';
                body.insertBefore(progLine, el._kbList);
            }
            progLine.textContent = add;
            body.scrollTop = body.scrollHeight;
            return this;
        }
        body.textContent = sanitizeUserText((all.length > TOOL_TAIL_CHARS
            ? '…（流式输出中，仅显示最近 ' + TOOL_TAIL_CHARS + ' 字符；完成后显示完整输出）\n' : '') + tail);
        body.scrollTop = body.scrollHeight;
        return this;
    };
    /**
     * ★ 2026-10-03（工具卡 SSE 审计 P0/P1）：知识检索结果**结构化条目**渲染。
     *
     * <p>服务端 chunk 已业务化（「【来源:x】摘要（匹配分 n）」，FunctionCallingLoopExecutor.
     * buildKnowledgeResultLine）；此处拆出<b>来源徽标 + 摘要 + 匹配分</b>渲染为 `.cn-kb-item`
     * 结构化条目（running 期实时追加），<b>不再进 textContent 累加通道</b>（原缺陷：原始 JSON
     * 与 `**` 字面标记直出，业务不可读）。终态 md 摘要照常接管完成态卡片。</p>
     *
     * @param d {toolCallId?, toolName, chunk, index?, total?}
     */
    ToolCard.prototype.knowledge = function (d) {
        if (!d) return this;
        var el = this._card(d);
        if (d.toolName) el._toolName = d.toolName;
        el.classList.remove('is-collapsed');
        var body = el.querySelector('.cn-tool-out');
        if (!body) return this;
        if (body.getAttribute('data-has-md')) body.removeAttribute('data-has-md');
        el._mdRendered = null;
        if (!el._kbList) {
            // 已有 progress 文本行（如「开始搜索知识库...」）收编为轻量进度行，避免被列表覆盖丢失
            var prevText = body.textContent.trim();
            body.textContent = '';
            var list = document.createElement('div');
            list.className = 'cn-kb-list';
            if (prevText) {
                var pre = document.createElement('div');
                pre.className = 'cn-tool-prog-line';
                pre.textContent = prevText.split('\n').pop();   // 只保留最近一条进度行作上下文
                body.appendChild(pre);
            }
            body.appendChild(list);
            el._kbList = list;
        }
        var line = String(d.chunk == null ? '' : d.chunk).trim();
        if (!line) return this;
        var m = /^【来源:([^】]+)】([\s\S]*?)（匹配分 ([\d.]+)）$/.exec(line);
        var item = document.createElement('div');
        item.className = 'cn-kb-item';
        var badge = document.createElement('span');
        badge.className = 'cn-kb-badge';
        badge.textContent = m ? ('KB · ' + m[1])
            : ('KB · ' + (d.index != null ? (Number(d.index) + 1) + '/' + (d.total || '?') : (d.toolName || '结果')));
        var txt = document.createElement('span');
        txt.className = 'cn-kb-txt';
        txt.textContent = m ? m[2] : line;
        item.appendChild(badge);
        item.appendChild(txt);
        if (m) {
            var score = document.createElement('span');
            score.className = 'cn-kb-score';
            score.textContent = '匹配分 ' + m[3];
            item.appendChild(score);
        }
        el._kbList.appendChild(item);
        body.scrollTop = body.scrollHeight;
        return this;
    };
    /**
     * ★ 2026-10-14（工具卡审计 §6.5「重复卡」）：把 `file_progress`（文件读取完成快照）**归位到对应工具卡内部**，
     *   消除"同一读取动作：工具卡 + 独立路径卡"两张卡。
     *   · 承接卡：按 `toolCallId` 精确命中（后端自 2026-10-14 起随事件下发），回退最近一张同名工具卡；
     *   · 落点：卡片**头部**（`.cn-tool-head`）的独立 span —— 头部恒可见（不受"完成后折叠"影响），
     *     且不与 body 的正文通道互相覆盖（body 会被 `progress`/`upsert` 整体重写）；
     *   · 无承接卡（重试路径 / 历史回放无 toolCallId）→ 返回 false，由调用方回退 DocPanel 行渲染，信息不丢。
     * @param d {toolCallId?, toolName?, filePath, fileName?, status, totalLines?}
     * @return {boolean} 是否已归位
     */
    /**
     * ★ 2026-10-23（三帧结构）：流程动作结果卡 —— 聊天里给「概要」，一键在**右侧第三帧**打开完整传统界面。
     *
     * <p>生产者：节点流程动作（todo.transfer / todo.routeback / todo.takeback / todo.jump）返回的 data
     * 固定带 {@code summary} + {@code openUrl}（见 TodoFlowActions）；ToolDomain.flow_tool_output 识别后调用本方法。</p>
     *
     * <p>打开方式：派发 {@code cn:browser_open} 自定义事件（WorkspacePanel.js:87 监听），
     * 由右侧工作区加载完整页（默认 {@code /flow-perform.html?processInstId=…&activityInstId=…}）。</p>
     */
    ToolCard.prototype.actionLink = function (d) {
        if (!d || !d.openUrl) { return; }
        var self = this;
        var card = (typeof this._findByToolName === 'function' ? this._findByToolName(d.toolName) : null)
            || (this.el || this.container || null);
        if (!card) { return; }
        var box = card.querySelector ? card.querySelector('.cn-tool-actions') : null;
        if (!box) {
            box = document.createElement('div');
            box.className = 'cn-tool-actions';
            box.style.cssText = 'display:flex;gap:8px;align-items:center;margin-top:6px';
            var host = card.querySelector ? (card.querySelector('.cn-tool-body') || card) : card;
            host.appendChild(box);
        }
        var ok = d.success !== false;
        if (d.summary) {
            var sum = box.querySelector('.cn-tool-summary');
            if (!sum) {
                sum = document.createElement('span');
                sum.className = 'cn-tool-summary';
                sum.style.cssText = 'font-size:12px;color:' + (ok ? '#15803d' : '#b91c1c');
                box.appendChild(sum);
            }
            sum.textContent = String(d.summary);
        }
        if (!box.querySelector('[data-open-url]')) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('data-open-url', d.openUrl);
            btn.className = 'cn-btn cn-btn-ghost';
            btn.style.cssText = 'font-size:12px;padding:2px 8px;border:1px solid #d0d7de;border-radius:6px;background:#fff;cursor:pointer';
            btn.textContent = '在右侧打开完整界面';
            btn.addEventListener('click', function () {
                try {
                    window.dispatchEvent(new CustomEvent('cn:browser_open', {
                        detail: { url: d.openUrl, title: (d.summary || '流程办理').slice(0, 40) }
                    }));
                } catch (e) { if (self.log) { self.log.warn('cn:browser_open 派发失败', e); } }
            });
            box.appendChild(btn);
        }
    };

    ToolCard.prototype.attachFile = function (d) {
        if (!d) return false;
        var el = (d.toolCallId && this._cards[d.toolCallId])
            || (d.toolName ? this._findByToolName(d.toolName) : null);
        var head = el ? el.querySelector('.cn-tool-head') : null;
        if (!head) return false;
        var failed = (d.status === 'failed');
        var name = d.fileName || (d.filePath || '').split('/').pop() || '文件';
        var txt = failed ? ('⚠️ 读取失败：' + (d.filePath || name)) : ('📖 读取 ' + name);
        if (!failed && d.totalLines != null && d.totalLines > 0) txt += '（共 ' + d.totalLines + ' 行）';
        var line = el._fileLine;
        if (!line || !line.parentNode) {
            line = document.createElement('span');
            line.className = 'cn-tool-file';
            var st = head.querySelector('.cn-tool-status');
            if (st) head.insertBefore(line, st); else head.appendChild(line);
            el._fileLine = line;
        }
        if (line.textContent !== txt) line.textContent = txt;
        return true;
    };
    /**
     * ★ 2026-09-13 对齐旧实现：`flow_tool_output.streamType='tool_subtitle'` 为**流式字幕**
     *   （后端 `FunctionCallingLoopExecutor.pushToolOutputSubtitle` / `SseEventAssembler.buildFlowToolOutputEvent`），
     *   需按 `toolName` **归位**到对应工具卡：running 卡片优先，其次最近一次同工具名卡片。
     *   与普通工具输出（`progress`，按 activityInstId 通道）**彼此独立、互不覆盖**。
     *   旧实现三级降级（工具卡 → 时间线条目 → 步骤 toolCallCards，NlpChatInlineFlow.js#L441-L479）的
     *   共同目标是"字幕不丢"；本实现无承接卡时按 `toolName` 新建卡片承接，达成同一目标。
     * @param d {toolName, chunk, status?}
     */
    ToolCard.prototype.subtitle = function (d) {
        if (!d) return this;
        // 无承接卡 → 先建**占位卡**（键 `sub:<toolName>`）；后续 upsert 会将其升级为真实卡（见上）
        var el = this._findByToolName(d.toolName) || this._card({ toolName: d.toolName ? ('sub:' + d.toolName) : 'tool' });
        if (d.toolName) el._toolName = d.toolName;
        if (d.status) el._status = d.status;
        // 流式期保持展开（对齐旧实现：running 实时滚动字幕）
        el.classList.remove('is-collapsed');
        var chunk = String(d.chunk == null ? '' : d.chunk);
        // ★ 2026-10-18（摘要可见）：字幕首行同步到卡头摘要（无 summary 字段时兜底）
        if (chunk && !el._summary) {
            var headLine = chunk.split('\n').filter(function (x) { return x.trim(); })[0] || '';
            headLine = headLine.replace(/^#+\s*/, '').replace(/[*`>_-]/g, '').trim();
            if (headLine) {
                el._summary = headLine.length > 80 ? (headLine.slice(0, 80) + '…') : headLine;
                var sumEl = el.querySelector('.cn-tool-summary');
                if (sumEl) sumEl.textContent = el._summary;
            }
        }
        // ★ 2026-09-17（浏览器实测修复）：**进度型字幕必须替换、不能累加**。
        //   生产者 `SwitchSceneFlowTool.pushStartProgress` 每 5s 推一条「流程实例启动中…已等待 Ns」，
        //   累加后渲染成「正在启动流程实例…（首次启动较慢，请稍候）流程实例启动中…已等待 5s流程实例启动中…已等待 10s…」
        //   一长串无分隔文本，业务人员不可读。改由生产者声明 `subtitleMode='replace'`，此处覆盖而非追加。
        if (d.subtitleMode === 'replace') {
            el._subtitleBuf = chunk;
        } else {
            el._subtitleBuf = (el._subtitleBuf || '') + chunk;
        }
        el._subtitleDone = false;
        this._renderSubtitle(el);
        return this;
    };
    /* ★ 2026-11-01（沙箱特性消费）：sandbox_* 工具的结构化出参 → 卡片内「变更 / 产物」视图。
       ------------------------------------------------------------------
       背景：`flow_tool_output(tool_subtitle)` 自 2026-10-21 起随事件下发 `result`（结构化出参，
       超 6000 字符时为 `{truncated,totalChars,preview}`），但 chatnext 只消费 `chunk` 字幕
       ⇒ 补丁命中哪些文件、git 提交/推送落到哪个 head、工程初始化哪一步失败、模块构建 exitCode
       全部不可见，用户只能看一句「已修改 xxx」。
       口径：结构化数据仍不上屏原始 JSON（见 sanitizeUserText 闸门），而是**逐类业务化渲染**：
         · apply_patch / revert_patch → 文件清单（op / 成功失败 / 备份目录）
         · git status|diff            → 变更文本（+/- 着色）
         · git checkout|pull|push     → 分支 / head / 工作区 / 作用域
         · git commit                 → 是否产生提交 / head / 无改动原因
         · project_init               → 步骤时间线 + 工作区 + 结论 + 下一步
         · 编译 / 构建 / 测试         → 成功与否 / exitCode / 错误数 / 耗时 / 错误摘要
       位置：`.cn-sbx` 与 `.cn-tool-out` **平级**（upsert 只重写 out，不会冲掉本视图）。 */
    var SANDBOX_TOOL_RE = /^sandbox_/;

    /** 安全取深层字段（`a.b.c`），任一层缺失返回 undefined */
    function sbxGet(obj, path) {
        var cur = obj;
        var parts = String(path).split('.');
        for (var i = 0; i < parts.length; i++) {
            if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
            cur = cur[parts[i]];
        }
        return cur;
    }
    /** 按候选路径取第一个"有值"的字段 */
    function sbxFirst(obj, paths) {
        for (var i = 0; i < paths.length; i++) {
            var v = sbxGet(obj, paths[i]);
            if (v !== undefined && v !== null && v !== '') return v;
        }
        return undefined;
    }
    function sbxIsObj(v) { return v !== null && typeof v === 'object'; }

    /**
     * 渲染沙箱工具的结构化结果（幂等：同 toolCallId 重复到达时整块替换）。
     * @param d `flow_tool_output` / `flow_tool_call` 载荷（需含 toolName 与 result|output）
     * @return {ToolCard} this
     */
    ToolCard.prototype.sandbox = function (d) {
        if (!d || !d.toolName || !SANDBOX_TOOL_RE.test(String(d.toolName))) return this;
        var payload = (d.result !== undefined && d.result !== null) ? d.result : d.output;
        if (!sbxIsObj(payload) && typeof payload !== 'string') return this;
        // 与 subtitle 同一承接卡口径：running 优先，否则沿用占位卡（后续 upsert 会改键升级）
        var el = this._findByToolName(d.toolName)
            || this._card({ toolCallId: d.toolCallId, activityInstId: d.activityInstId, toolName: 'sub:' + d.toolName });
        if (!el) return this;
        var body = el.querySelector('.cn-tool-body');
        if (!body) return this;
        var box = el.querySelector('.cn-sbx');
        if (!box) {
            box = document.createElement('div');
            box.className = 'cn-sbx';
            var out = body.querySelector('.cn-tool-out');
            if (out) body.insertBefore(box, out); else body.appendChild(box);
        }
        var html = this._sbxHtml(String(d.toolName), payload, d);
        if (!html) { box.innerHTML = ''; box.style.display = 'none'; return this; }
        box.style.display = '';
        if (box._html !== html) { box.innerHTML = html; box._html = html; }
        return this;
    };

    /** 结构化结果 → HTML（未知工具返回空串：保持字幕/原文兜底，不产生噪音） */
    ToolCard.prototype._sbxHtml = function (tool, payload, d) {
        var esc = this._esc;
        var parts = [];
        // 超大结果：服务端下发 {truncated,totalChars,preview}
        if (sbxIsObj(payload) && payload.truncated === true) {
            parts.push('<div class="cn-sbx-note"><i class="ri-information-line"></i> 结果较大（共 ' +
                esc(payload.totalChars || '?') + ' 字符），以下为预览</div>');
            if (payload.summary != null) parts.push('<div class="cn-sbx-sum">' + esc(payload.summary) + '</div>');
            parts.push(this._sbxPre(payload.preview));
            return parts.join('');
        }
        var data = sbxIsObj(payload) && payload.data !== undefined ? payload.data : payload;
        if (!sbxIsObj(data)) return this._sbxPre(payload);

        if (payload.success === false) {
            parts.push('<div class="cn-sbx-err"><i class="ri-error-warning-line"></i> ' +
                esc(payload.error || '执行失败') + '</div>');
        }

        switch (tool) {
            case 'sandbox_apply_patch':
            case 'sandbox_revert_patch':
                parts.push(this._sbxPatch(data));
                break;
            case 'sandbox_git_status':
            case 'sandbox_git_diff':
                parts.push(this._sbxGitText(data));
                break;
            case 'sandbox_git_checkout':
            case 'sandbox_git_pull':
            case 'sandbox_git_push':
            case 'sandbox_git_commit':
                parts.push(this._sbxGitResult(tool, data));
                break;
            case 'sandbox_search_code':
                parts.push(this._sbxSearch(data));
                break;
            case 'sandbox_project_init':
                parts.push(this._sbxProjectInit(data));
                break;
            case 'sandbox_module_build':
            case 'sandbox_compile':
            case 'sandbox_compile_workspace':
            case 'sandbox_compile_check':
            case 'sandbox_run_tests':
            case 'sandbox_last_verify':
                parts.push(this._sbxBuild(data));
                break;
            default:
                parts.push(this._sbxGeneric(data));
        }
        return parts.join('');
    };

    /** 代码文本（git status --porcelain / diff --stat）：行级着色，保留原始缩进 */
    ToolCard.prototype._sbxPre = function (text) {
        var esc = this._esc;
        var lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
        var out = [];
        for (var i = 0; i < lines.length; i++) {
            var ln = lines[i];
            var cls = '';
            if (/^(\+\+\+|---)/.test(ln)) cls = 'cn-sbx-meta';
            else if (/^\?\?/.test(ln)) cls = 'cn-sbx-new';
            else if (ln.charAt(0) === '+') cls = 'cn-sbx-add';
            else if (ln.charAt(0) === '-') cls = 'cn-sbx-del';
            out.push(cls ? ('<span class="' + cls + '">' + esc(ln) + '</span>') : esc(ln));
        }
        return '<pre class="cn-sbx-pre">' + out.join('\n') + '</pre>';
    };

    /** 结构化补丁：dryRun 徽标 + 文件清单（path / op / 结果 / 原因）+ 备份目录 */
    ToolCard.prototype._sbxPatch = function (data) {
        var esc = this._esc;
        var html = [];
        var plan = data.plan || data.edits || [];
        var dryRun = data.dryRun === true || data.dryRun === 'true';
        var okCount = 0;
        if (Array.isArray(plan)) {
            for (var i = 0; i < plan.length; i++) { if (plan[i] && plan[i].ok !== false) okCount++; }
        }
        // 业务失败（ok() 包装后顶层仍是 success:true）也要显式标红，不能只靠逐条 plan
        var applied = data.success !== false && !data.reverted;
        html.push('<div class="cn-sbx-chips">' +
            (dryRun ? '<span class="cn-sbx-chip cn-sbx-chip-warn">预览（未写盘）</span>'
                    : (applied ? '<span class="cn-sbx-chip cn-sbx-chip-ok">已落盘 ' + okCount + ' 个文件</span>'
                               : '<span class="cn-sbx-chip cn-sbx-chip-err">未落盘</span>')) +
            (data.backup ? '<span class="cn-sbx-chip">备份 ' + esc(data.backup) + '</span>' : '') +
            (data.reverted ? '<span class="cn-sbx-chip cn-sbx-chip-warn">已回滚</span>' : '') +
            '</div>');
        var failures = data.failures;
        if (Array.isArray(failures) && failures.length) {
            html.push('<div class="cn-sbx-files">');
            for (var f = 0; f < failures.length && f < 6; f++) {
                html.push('<div class="cn-sbx-file" data-ok="0"><i class="ri-error-warning-line"></i>' +
                    '<span class="cn-sbx-fpath">' + esc(failures[f]) + '</span></div>');
            }
            html.push('</div>');
        }
        if (Array.isArray(plan) && plan.length) {
            html.push('<div class="cn-sbx-files">');
            for (var j = 0; j < plan.length; j++) {
                var p = plan[j] || {};
                var ok = p.ok !== false;
                html.push('<div class="cn-sbx-file" data-ok="' + (ok ? '1' : '0') + '">' +
                    '<i class="' + (ok ? 'ri-checkbox-circle-line' : 'ri-close-circle-line') + '"></i>' +
                    '<span class="cn-sbx-fpath">' + esc(p.path || p.file || '') + '</span>' +
                    (p.op ? '<span class="cn-sbx-op">' + esc(p.op) + '</span>' : '') +
                    (p.reason ? '<span class="cn-sbx-reason">' + esc(p.reason) + '</span>' : '') +
                    '</div>');
            }
            html.push('</div>');
        }
        return html.join('');
    };

    /** git status / diff：优先取沙箱原始输出文本 */
    ToolCard.prototype._sbxGitText = function (data) {
        var esc = this._esc;
        var text = sbxFirst(data, ['sandboxResponse.output', 'output', 'outputTail']);
        var html = [];
        var head = sbxFirst(data, ['sandboxResponse.exitCode', 'exitCode']);
        if (head !== undefined) {
            html.push('<div class="cn-sbx-chips"><span class="cn-sbx-chip">exitCode ' + esc(head) + '</span></div>');
        }
        if (text !== undefined && String(text).trim()) html.push(this._sbxPre(text));
        else html.push('<div class="cn-sbx-note">工作区没有变更</div>');
        return html.join('');
    };

    /** git checkout / pull / push / commit：分支、head、工作区、作用域、尾部输出 */
    ToolCard.prototype._sbxGitResult = function (tool, data) {
        var esc = this._esc;
        // ★ 2026-11-01（活体实测）：git 写工具的出参是
        //   {action, httpStatus, sandboxResponse:{success,committed,head,branch,path,scope,outputTail}}
        //   （与 status/diff 同构），不能只读顶层字段，否则 head/分支/提交结果全部丢失。
        var r = (data.sandboxResponse && typeof data.sandboxResponse === 'object') ? data.sandboxResponse : data;
        var html = [];
        var chips = [];
        var committed = r.committed;
        var opFailed = r.success === false;
        if (tool === 'sandbox_git_commit') {
            chips.push(committed === true
                ? '<span class="cn-sbx-chip cn-sbx-chip-ok">已提交</span>'
                : (opFailed ? '<span class="cn-sbx-chip cn-sbx-chip-err">提交失败</span>'
                            : '<span class="cn-sbx-chip cn-sbx-chip-warn">无改动，未产生提交</span>'));
        } else if (tool === 'sandbox_git_push') {
            chips.push(opFailed
                ? '<span class="cn-sbx-chip cn-sbx-chip-err">推送失败</span>'
                : '<span class="cn-sbx-chip cn-sbx-chip-ok">已推送</span>');
        } else if (opFailed) {
            chips.push('<span class="cn-sbx-chip cn-sbx-chip-err">'
                + (tool === 'sandbox_git_pull' ? '快进失败' : '检出失败') + '</span>');
        } else if (tool === 'sandbox_git_checkout' && r.existed === true) {
            chips.push('<span class="cn-sbx-chip cn-sbx-chip-warn">工作区已存在，仅只读自查</span>');
        }
        var branch = sbxFirst(r, ['branch', 'ref']);
        var head = sbxFirst(r, ['head']);
        if (branch !== undefined) chips.push('<span class="cn-sbx-chip">分支 ' + esc(branch) + '</span>');
        if (head !== undefined) chips.push('<span class="cn-sbx-chip">head ' + esc(String(head).slice(0, 10)) + '</span>');
        if (chips.length) html.push('<div class="cn-sbx-chips">' + chips.join('') + '</div>');
        var kv = [];
        var path = sbxFirst(r, ['path', 'workspace']);
        var scope = sbxFirst(r, ['scope']);
        var policy = sbxFirst(r, ['policy']);
        var reason = sbxFirst(r, ['reason', 'message']);
        if (path !== undefined) kv.push(['工作区', path]);
        if (scope !== undefined) kv.push(['作用域', scope]);
        if (policy !== undefined) kv.push(['策略', policy]);
        if (reason !== undefined && committed === false) kv.push(['说明', reason]);
        if (kv.length) {
            html.push('<div class="cn-sbx-kv">');
            for (var i = 0; i < kv.length; i++) {
                html.push('<div><span>' + esc(kv[i][0]) + '</span><b>' + esc(kv[i][1]) + '</b></div>');
            }
            html.push('</div>');
        }
        var tail = sbxFirst(r, ['outputTail']);
        if (tail !== undefined) html.push(this._sbxPre(tail));
        return html.join('');
    };

    /** 源码检索：命中文件 + 行号片段（改码前的"定位"步骤可视化） */
    ToolCard.prototype._sbxSearch = function (data) {
        var esc = this._esc;
        var resp = data.sandboxResponse || {};
        // 沙箱端点回执键为 `files`（历史兼容 `hits`）
        var hits = resp.files || resp.hits || data.files || data.hits || [];
        var html = [];
        var chips = [];
        if (data.query) chips.push('<span class="cn-sbx-chip">' + esc(data.query) + '</span>');
        var fc = (resp.fileCount !== undefined) ? resp.fileCount : data.fileCount;
        var mc = (resp.matchCount !== undefined) ? resp.matchCount : data.matchCount;
        if (fc !== undefined) chips.push('<span class="cn-sbx-chip">' + esc(fc) + ' 个文件</span>');
        if (mc !== undefined) chips.push('<span class="cn-sbx-chip">' + esc(mc) + ' 处匹配</span>');
        if (chips.length) html.push('<div class="cn-sbx-chips">' + chips.join('') + '</div>');
        if (!Array.isArray(hits) || !hits.length) {
            html.push('<div class="cn-sbx-note">没有命中，换个关键字再试</div>');
            return html.join('');
        }
        html.push('<div class="cn-sbx-files">');
        var maxFiles = Math.min(hits.length, 8);
        for (var i = 0; i < maxFiles; i++) {
            var h = hits[i] || {};
            var ms = h.matches || [];
            html.push('<div class="cn-sbx-file" data-ok="1"><i class="ri-file-code-line"></i>' +
                '<span class="cn-sbx-fpath">' + esc(h.path || '') + '</span>' +
                (h.matchCount !== undefined ? '<span class="cn-sbx-op">' + esc(h.matchCount) + ' 处</span>' : '') +
                '</div>');
            var maxM = Math.min(ms.length, 2);
            for (var j = 0; j < maxM; j++) {
                var m = ms[j] || {};
                html.push('<div class="cn-sbx-file" data-ok="1"><span class="cn-sbx-op">L' + esc(m.line) + '</span>' +
                    '<span class="cn-sbx-fpath">' + esc(m.text || '') + '</span></div>');
            }
            if (ms.length > maxM) {
                html.push('<div class="cn-sbx-note" style="padding-left:22px">其余 ' + (ms.length - maxM) + ' 处略</div>');
            }
        }
        if (hits.length > maxFiles) html.push('<div class="cn-sbx-note">其余 ' + (hits.length - maxFiles) + ' 个文件略</div>');
        html.push('</div>');
        return html.join('');
    };

    /** 工程初始化编排：步骤时间线 + 工作区 + 结论 + 下一步 */
    ToolCard.prototype._sbxProjectInit = function (data) {
        var esc = this._esc;
        var html = [];
        var steps = data.steps || [];
        if (Array.isArray(steps) && steps.length) {
            html.push('<div class="cn-sbx-steps">');
            for (var i = 0; i < steps.length; i++) {
                var s = steps[i] || {};
                var ok = s.ok !== false;
                html.push('<div class="cn-sbx-step" data-ok="' + (ok ? '1' : '0') + '">' +
                    '<i class="' + (ok ? 'ri-checkbox-circle-fill' : 'ri-close-circle-fill') + '"></i>' +
                    '<span class="cn-sbx-step-name">' + esc(s.step || s.name || '') + '</span>' +
                    (s.detail ? '<span class="cn-sbx-step-detail">' + esc(s.detail) + '</span>' : '') +
                    '</div>');
            }
            html.push('</div>');
        }
        var kv = [];
        if (data.workspace) kv.push(['工作区', data.workspace]);
        if (data.module) kv.push(['模块', data.module]);
        if (data.test) kv.push(['测试', data.test]);
        if (data.conclusion) kv.push(['结论', data.conclusion]);
        if (kv.length) {
            html.push('<div class="cn-sbx-kv">');
            for (var j = 0; j < kv.length; j++) {
                html.push('<div><span>' + esc(kv[j][0]) + '</span><b>' + esc(kv[j][1]) + '</b></div>');
            }
            html.push('</div>');
        }
        if (Array.isArray(data.nextSteps) && data.nextSteps.length) {
            html.push('<ul class="cn-sbx-next">');
            for (var k = 0; k < data.nextSteps.length; k++) {
                html.push('<li>' + esc(data.nextSteps[k]) + '</li>');
            }
            html.push('</ul>');
        }
        return html.join('');
    };

    /** 编译 / 构建 / 测试：成功与否、exitCode、错误数、耗时、错误摘要 */
    ToolCard.prototype._sbxBuild = function (data) {
        var esc = this._esc;
        var html = [];
        var success = sbxFirst(data, ['buildSuccess', 'passed', 'sandboxResponse.success', 'success']);
        var result = sbxFirst(data, ['buildResult', 'sandboxResponse.buildResult']);
        var exit = sbxFirst(data, ['exitCode', 'sandboxResponse.exitCode']);
        var errCount = sbxFirst(data, ['errorCount', 'sandboxResponse.errorCount']);
        var ms = sbxFirst(data, ['durationMs', 'sandboxResponse.durationMs']);
        var chips = [];
        if (success !== undefined) {
            chips.push('<span class="cn-sbx-chip ' + (success === true ? 'cn-sbx-chip-ok' : 'cn-sbx-chip-err') + '">' +
                (success === true ? '构建成功' : '构建失败') + '</span>');
        } else if (result !== undefined) {
            var passed = /SUCCESS/i.test(String(result));
            chips.push('<span class="cn-sbx-chip ' + (passed ? 'cn-sbx-chip-ok' : 'cn-sbx-chip-err') + '">' +
                esc(String(result)) + '</span>');
        }
        if (exit !== undefined) chips.push('<span class="cn-sbx-chip">exitCode ' + esc(exit) + '</span>');
        if (errCount !== undefined) chips.push('<span class="cn-sbx-chip">' + esc(errCount) + ' 个错误</span>');
        if (ms !== undefined) chips.push('<span class="cn-sbx-chip">' + esc(Math.round(Number(ms) / 100) / 10) + 's</span>');
        if (chips.length) html.push('<div class="cn-sbx-chips">' + chips.join('') + '</div>');
        var errors = data.errors || sbxGet(data, 'sandboxResponse.errors');
        if (Array.isArray(errors) && errors.length) {
            html.push('<div class="cn-sbx-files">');
            var max = Math.min(errors.length, 6);
            for (var i = 0; i < max; i++) {
                var e = errors[i];
                var line = sbxIsObj(e) ? (e.message || e.text || e.error || JSON.stringify(e)) : String(e);
                html.push('<div class="cn-sbx-file" data-ok="0"><i class="ri-error-warning-line"></i>' +
                    '<span class="cn-sbx-fpath">' + esc(line) + '</span></div>');
            }
            if (errors.length > max) html.push('<div class="cn-sbx-note">其余 ' + (errors.length - max) + ' 条略</div>');
            html.push('</div>');
        }
        var output = sbxFirst(data, ['output', 'outputTail', 'sandboxResponse.output']);
        if (output !== undefined && String(output).trim()) {
            var t = String(output);
            // 测试/构建输出动辄上千行：只留尾部窗口，原文仍可从 flow_tool_call.output 取
            html.push(this._sbxPre(t.length > 1200 ? ('…（仅显示最近 1200 字符）\n' + t.slice(t.length - 1200)) : t));
        }
        return html.join('');
    };

    /** 兜底：只展示浅层标量字段（最多 8 项，超长文本不入卡），避免原始 JSON 上屏 */
    ToolCard.prototype._sbxGeneric = function (data) {
        var esc = this._esc;
        var kv = [];
        var keys = Object.keys(data);
        for (var i = 0; i < keys.length && kv.length < 8; i++) {
            var k = keys[i];
            var v = data[k];
            if (v === null || v === undefined || typeof v === 'object') continue;
            var s = String(v);
            if (s.length > 200) continue;
            kv.push([k, s]);
        }
        if (!kv.length) return '';
        var html = ['<div class="cn-sbx-kv">'];
        for (var j = 0; j < kv.length; j++) {
            html.push('<div><span>' + esc(kv[j][0]) + '</span><b>' + esc(kv[j][1]) + '</b></div>');
        }
        html.push('</div>');
        return html.join('');
    };

    /**
     * ★ 2026-09-17（浏览器实测修复）：把仍处于 running 的工具卡**收敛为 completed**（本轮结束时由
     * `ToolDomain.complete` 调用）。只翻转状态与折叠态，不改动已渲染内容；已完成/失败的卡片不动。
     * @return {number} 被收敛的卡片数
     */
    ToolCard.prototype.completeRunning = function () {
        var self = this;
        var n = 0;
        Object.keys(this._cards).forEach(function (k) {
            var el = self._cards[k];
            if (!el) return;
            var s = el._status;
            if (s === 'completed' || s === 'done' || s === 'failed') return;
            el._status = 'completed';
            var st = el.querySelector('.cn-tool-status');
            if (st) st.textContent = self._statusText('completed');
            el.setAttribute('data-status', 'completed');
            el.classList.add('is-collapsed');
            if (el._subtitleBuf && !el._subtitleDone) { el._subtitleDone = true; self._renderSubtitle(el); }
            n++;
        });
        return n;
    };
    /** 按工具名定位承接卡：running 优先（流式期），否则最近一张同工具名卡（对齐旧 `_findToolCardForSubtitle`） */
    ToolCard.prototype._findByToolName = function (toolName) {
        if (!toolName) return null;
        var keys = Object.keys(this._cards);
        var last = null;
        for (var i = 0; i < keys.length; i++) {
            var el = this._cards[keys[i]];
            if (!el || el._toolName !== toolName) continue;
            if (el._status !== 'completed' && el._status !== 'done' && el._status !== 'failed') return el;
            last = el;
        }
        return last;
    };
    /** ★ 2026-10-18：状态中文映射（实时/历史同口径，避免用户面出现英文枚举） */
    ToolCard.prototype._statusText = function (s) {
        if (s === 'completed' || s === 'done') return '已完成';
        if (s === 'failed') return '失败';
        if (s === 'running') return '执行中';
        return s || '';
    };
    /**
     * 字幕渲染：running → 尾部窗口实时滚动；done → 折叠为「摘要」下拉。
     * 尾部窗口 `SUBTITLE_TAIL_CHARS`（字幕为低频推送，无高频节流问题，对齐旧实现口径）。
     */
    ToolCard.prototype._renderSubtitle = function (el) {
        var box = el.querySelector('.cn-tool-subtitle');
        if (!box) return;
        var buf = String(el._subtitleBuf || '');
        if (!buf) { box.style.display = 'none'; return; }
        box.style.display = '';
        if (el._subtitleDone) {
            // 完成态：折叠为「摘要」下拉（对齐旧实现 done 折叠）
            box.innerHTML = '<details class="cn-tool-sub"><summary>摘要（' + buf.length + ' 字）</summary>' +
                '<div class="cn-tool-sub-body"></div></details>';
            box.querySelector('.cn-tool-sub-body').textContent = sanitizeUserText(buf);
            return;
        }
        var live = box.querySelector('.cn-tool-sub-live');
        if (!live) {
            box.innerHTML = '<div class="cn-tool-sub-live"></div>';
            live = box.querySelector('.cn-tool-sub-live');
        }
        var tail = buf.length > SUBTITLE_TAIL_CHARS ? buf.slice(buf.length - SUBTITLE_TAIL_CHARS) : buf;
        live.textContent = sanitizeUserText((buf.length > SUBTITLE_TAIL_CHARS ? '…（仅显示最近 ' + SUBTITLE_TAIL_CHARS + ' 字符）\n' : '') + tail);
        box.scrollTop = box.scrollHeight;
    };
    ToolCard.prototype._md = function (t) {
        try { if (global.RAD && RAD.RadMarkdownRenderer) return RAD.RadMarkdownRenderer.render(t || ''); } catch (e) { }
        var d = document.createElement('div'); d.textContent = t || ''; return d.innerHTML;
    };
    ToolCard.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };
    /* ===== ★ 2026-11-11（P1-C3）：工具卡「执行体 / 耗时」 ===== */

    /** 执行体徽标：优先 d.agentName，其次 options.agentName(agentId)；都没有则隐藏（不编造） */
    ToolCard.prototype._paintOwner = function (el, d) {
        if (!el || !d) return this;
        var span = el.querySelector('.cn-tool-agent');
        if (!span) return this;
        var id = d.agentId || '';
        var name = d.agentName || '';
        if (!name && id && typeof this.options.agentName === 'function') {
            try { name = this.options.agentName(id) || ''; } catch (e) { name = ''; }
        }
        if (!name) { span.style.display = 'none'; return this; }
        if (span.textContent !== name) span.textContent = name;
        span.title = '执行体：' + name + (id ? '（' + id + '）' : '');
        span.style.display = '';
        return this;
    };

    /**
     * 耗时：首次见到该卡即为开始时刻；完成/失败定格。
     * 运行中每 1s 重绘一次（只改文本，不重建 DOM）；终态清定时器，避免泄漏。
     * 真实开始时间优先取载荷 `startedAt`（后端若下发），否则取首次收到事件的时间。
     */
    ToolCard.prototype._clock = function (el, status, d) {
        if (!el) return this;
        var done = (status === 'completed' || status === 'done' || status === 'failed');
        if (!el._startedAt) {
            var ts = d && d.startedAt ? Number(d.startedAt) : 0;
            el._startedAt = (ts && !isNaN(ts)) ? ts : Date.now();
        }
        if (done && !el._endedAt) el._endedAt = Date.now();
        var paint = function () {
            var span = el.querySelector('.cn-tool-elapsed');
            if (!span || !el._startedAt) return;
            var end = el._endedAt || Date.now();
            var sec = Math.max(0, Math.round((end - el._startedAt) / 1000));
            var txt = sec < 60 ? (sec + 's') : (Math.floor(sec / 60) + 'm' + (sec % 60) + 's');
            if (span.textContent !== txt) span.textContent = txt;
            try {
                span.title = '开始 ' + new Date(el._startedAt).toLocaleTimeString()
                    + (el._endedAt ? '（耗时 ' + txt + '）' : '（进行中）');
            } catch (e) { /* 非致命 */ }
        };
        paint();
        if (done) {
            if (el._timer) { clearInterval(el._timer); el._timer = null; }
        } else if (!el._timer) {
            el._timer = setInterval(paint, 1000);
        }
        return this;
    };

    /** ★ R3-12：清空工具卡（含 DOM，避免切会话后旧卡片残留） */
    ToolCard.prototype.clear = function () {
        var self = this;
        Object.keys(this._cards).forEach(function (k) {
            var el = self._cards[k];
            if (el && el._timer) { clearInterval(el._timer); el._timer = null; }   // ★ P1-C3：清走秒定时器
            if (el && el.parentElement) el.remove();
        });
        this._cards = {};
        return this;
    };

    /* ---------------- Agent 视图（设计 §B3） ---------------- */
    function AgentView(chipEl, listEl, stateAccessor) {
        this.chip = chipEl;
        this.list = listEl;
        this.state = stateAccessor;
        this._rows = {};
        this._open = false;
    }
    AgentView.prototype._metrics = function () {
        try { return global.ChatNext.agentMetrics(this.state()); }
        catch (e) { return { total: 0, agents: 0, edges: 0, p95GapMs: 0, byType: {} }; }
    };
    AgentView.prototype.message = function () { this.refresh(); return this; };
    AgentView.prototype.refresh = function () {
        var m = this._metrics();
        if (this.chip) this.chip.textContent = (m.total ? ('Agent ' + m.total + ' 条 / ' + m.agents + ' 体 / ' + m.edges + ' 关系') : '');
        if (this.chip) this.chip.style.display = m.total ? '' : 'none';
        if (!this._open || !this.list) return this;
        var t = this.state().agent;
        // ★ 2026-09-27（SSE 文案治理 S5/P2-2）：本面板属**技术面**（允许原值），但须"中文标签 + 原值可复制"——
        //   agentId/类型统一走 `ChatNext.Copy` 出中文名，原值放 title（复制排障用）。
        var CP = global.ChatNext && global.ChatNext.Copy;
        var an = function (x) { return CP ? CP.agentName(x) : (x || '?'); };
        var ty = function (x) { return CP ? (CP.a2aType(x) || '协同消息') : (x || ''); };
        var edges = Object.keys(t.edges).map(function (k) {
            var e = t.edges[k];
            var eType = ty(e.messageType);
            return '<div class="cn-agent-edge" title="' + this._esc((e.from || '?') + ' → ' + (e.to || '?') + ' [' + (e.messageType || '') + ']') + '">' +
                this._esc(an(e.from)) + ' → ' + this._esc(an(e.to)) +
                ' <b>' + this._esc(eType) + '</b> ×' + e.count + '</div>';
        }, this).join('');
        // ★ G3-2：消息明细表（设计 §B3「图/表/指标」之表；按时间倒序，最多 30 条）
        var p2 = function (x) { return (x < 10 ? '0' : '') + x; };
        var rows = t.messages.slice(-30).reverse().map(function (mm) {
            var d = mm.at ? new Date(mm.at) : null;
            var hhmm = d ? (p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds())) : '';
            var c = mm.content == null ? '' : String(mm.content);
            if (c.length > 80) c = c.slice(0, 80) + '…';
            return '<div class="cn-agent-msg" title="' + this._esc((mm.from || '?') + ' → ' + (mm.to || '?') + ' [' + (mm.messageType || '') + ']') + '">' +
                '<span class="cn-agent-t">' + hhmm + '</span>' +
                '<span class="cn-agent-ft">' + this._esc(an(mm.from)) + ' → ' + this._esc(an(mm.to)) + '</span>' +
                '<span class="cn-agent-type">' + this._esc(ty(mm.messageType)) + '</span>' +
                '<span class="cn-agent-c">' + this._esc(c) + '</span></div>';
        }, this).join('');
        // ★ 2026-11-08（G5）：显式标注作用域 = 本会话（切会话已复位并按会话回放，见 App._resetAgentState）
        this.list.innerHTML = '<div class="cn-agent-head">Agent 协同（本会话 · ' + m.total + ' 条，p95 间隔 ' + m.p95GapMs + 'ms）</div>' +
            (edges || '<div class="cn-agent-empty">暂无协作关系</div>') +
            (rows ? ('<div class="cn-agent-head">消息明细（最近 ' + Math.min(30, t.messages.length) + ' 条）</div>' + rows) : '');
        return this;
    };
    AgentView.prototype.toggle = function () { this._open = !this._open; this.refresh(); return this._open; };
    AgentView.prototype._esc = function (s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };

    /** docview_render 的匿名文档 key 序号（同一毫秒多图时避免 key 冲突） */
    var RENDER_SEQ = 0;

    /* ---------------- 文档面板（★ G4：doc_command 闭环 = 执行 + ack） ---------------- */
    /**
     * 对齐 /OOD `NlpChatInlineDocPanel.handleDocCommand` 的命令分类与后端契约：
     *   doc_open / doc_highlight / doc_annotation / doc_locate / doc_edit
     *   → 执行后 POST /api/studio/chat/doc-command-ack（写入 ChatContext，供 LLM 下一轮感知结果）
     * 内容获取链路同旧实现：GET /api/vfs/read → 回退 GET /api/attachment/docview
     * 渲染：逐行 `data-line` 元素（保证 locate/edit 行级精确寻址），文本用零依赖的 RadMarkdownRenderer。
     */
    function DocPanel(container, options) {
        this.el = container;
        this.options = options || {};
        this._docs = {};      // normPath -> rec
        this._order = [];
        this._views = {};     // format -> renderer(host, content, rec) → true=已处理
    }

    /**
     * ★ 2026-10-17（通用视图插件）：注册/覆盖某格式的**外部渲染器**。
     *
     * <p>宿主（DocPanel）只保留"文档块容器 + 文本/表格等基础格式"，图表等专业视图由插件
     * 经此扩展点注册；内核不 import 任何图表库，也不认识具体插件。返回 `true` 表示已处理，
     * `false` 则回退到内置渲染/文本降级。</p>
     *
     * @param {string} format  docview_render.format（如 chart）
     * @param {Function} renderer `(hostEl, content, rec) => boolean`
     */
    DocPanel.prototype.registerView = function (format, renderer) {
        var f = String(format == null ? '' : format).trim().toLowerCase();
        if (!f || typeof renderer !== 'function') {
            console.warn('[ChatNext.DocPanel] registerView 参数非法: format=' + format);
            return this;
        }
        this._views[f] = renderer;
        return this;
    };

    /** 注销外部渲染器（插件停用/热替换用） */
    DocPanel.prototype.unregisterView = function (format) {
        var f = String(format == null ? '' : format).trim().toLowerCase();
        if (f) delete this._views[f];
        return this;
    };

    DocPanel.prototype._norm = function (p) { return String(p == null ? '' : p).replace(/\\/g, '/'); };

    DocPanel.prototype._inferFormat = function (path) {
        var ext = String(path || '').split('.').pop().toLowerCase();
        var map = { md: 'md', markdown: 'md', docx: 'docx', doc: 'docx', xlsx: 'xlsx', xls: 'xlsx',
                    csv: 'csv', pdf: 'pdf', json: 'json', txt: 'txt', cls: 'txt',
                    html: 'html', htm: 'html', pptx: 'pptx', ppt: 'pptx', svg: 'svg',
                    // ★ 2026-11-04（P0 docview image）
                    png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image' };
        return map[ext] || 'txt';   // ★ R3-8：未知/无扩展名回退 **txt**（旧默认 md → 纯文本被误当 markdown）
    };

    DocPanel.prototype._esc = function (s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
    DocPanel.prototype._int = function (v, dft) { var n = parseInt(v, 10); return isNaN(n) ? dft : n; };

    DocPanel.prototype._md = function (text) {
        try { if (global.RAD && RAD.RadMarkdownRenderer) return RAD.RadMarkdownRenderer.render(text || ''); } catch (e) { }
        return this._esc(text);
    };

    /** 取得（或惰性创建）文档块 */
    DocPanel.prototype._rec = function (path, title) {
        var key = this._norm(path);
        if (!key) key = 'doc_' + Date.now();
        var rec = this._docs[key];
        if (rec) { if (title && !rec.title) { rec.title = title; this._paintHead(rec); } return rec; }

        var el = document.createElement('div');
        el.className = 'cn-doc-item';
        el.setAttribute('data-doc-path', key);
        el.innerHTML = '<div class="cn-doc-head"><i class="ri-file-text-line"></i>' +
              '<span class="cn-doc-title"></span><span class="cn-doc-path"></span></div>' +
            '<div class="cn-doc-body"></div>' +
            '<div class="cn-doc-annos" style="display:none;"></div>';
        if (this.el) this.el.appendChild(el);

        rec = {
            key: key, path: key, title: title || '', format: this._inferFormat(key),
            text: '', lines: [], annos: [], highlights: [], edits: 0,
            loaded: false, loading: false, renderTool: '',
            sheets: null, renderAs: '', parsedChars: 0,
            el: el,
            headEl: el.querySelector('.cn-doc-title'), pathEl: el.querySelector('.cn-doc-path'),
            bodyEl: el.querySelector('.cn-doc-body'), annoEl: el.querySelector('.cn-doc-annos')
        };
        this._docs[key] = rec;
        this._order.push(key);
        this._paintHead(rec);
        return rec;
    };

    DocPanel.prototype._paintHead = function (rec) {
        if (rec.headEl) rec.headEl.textContent = rec.title || (rec.path.split('/').pop() || '文档');
        if (rec.pathEl) rec.pathEl.textContent = rec.path;
        return this;
    };

    /** 渲染：表格（xlsx/csv）优先 → SVG 图形查看器 → HTML 直出 → 逐行文本 */
    DocPanel.prototype._paint = function (rec) {
        if (!rec.bodyEl) return this;
        // ★ d2：结构化表格（xlsx/csv）走网格渲染
        if (rec.sheets && rec.sheets.length) return this._paintGrid(rec);
        var f = rec.renderAs || rec.format;
        // ★ 2026-10-17（通用视图插件）：外部渲染器优先（如 chart → DynamicGraphicsPlugin）。
        //   返回 false / 抛错 → 继续走内置渲染与文本降级（插件故障不影响主链）。
        var ext = this._views && this._views[f];
        if (typeof ext === 'function') {
            try {
                if (ext(rec.bodyEl, rec.text, rec)) return this;
            } catch (e) {
                console.error('[ChatNext.DocPanel] 外部视图渲染失败(format=' + f + '):', e);
            }
        }
        // 内置 chart 兜底（插件未加载时仍可用；语义与插件渲染器一致）
        if (f === 'chart' && global.ChatNext && global.ChatNext.DynamicGraphics &&
            global.ChatNext.DynamicGraphics.render(rec.bodyEl, rec.text)) {
            return this;
        }
        // ★ i：SVG 走零依赖查看器（支持 SVGPaper 配置 JSON / 原生 <svg>；含缩放·平移·下载）
        //   非图形内容（如纯文本误标为 svg）由查看器返回 false → 继续走文本兜底
        if (f === 'svg' && global.ChatNext && global.ChatNext.SvgViewer &&
            global.ChatNext.SvgViewer.render(rec.bodyEl, rec.text, rec.title)) {
            return this;
        }
        // HTML：内容本身即标记，直接呈现（与旧 _renderDocViewInline 支持 html 对齐）
        if (f === 'svg' || f === 'html') {
            rec.bodyEl.innerHTML = '<div class="cn-doc-line" data-line="1">' + rec.text + '</div>';
            return this;
        }
        // ★ 图表解析失败（非法 JSON / ECharts 未加载）→ 明确提示 + 原文可查，不静默丢内容
        if (f === 'chart') {
            rec.bodyEl.innerHTML = '<div class="cn-chart-fallback">图表渲染不可用（需 ECharts option JSON）；'
                + '以下为服务端原始内容：</div><pre class="cn-chart-raw">' + this._esc(rec.text) + '</pre>';
            return this;
        }
        // ★ 2026-11-04（P0 docview image）：图片直出（content = 地址 或 imageId）
        if (f === 'image') {
            var src = String(rec.text == null ? '' : rec.text).trim();
            if (/^img_[A-Za-z0-9_-]+$/.test(src)) src = '/api/chat/images/' + src + '.png';
            if (!src) {
                rec.bodyEl.innerHTML = '<div class="cn-doc-empty">（图片地址为空）</div>';
                return this;
            }
            var cap = rec.title ? '<div class="cn-doc-img-cap">' + this._esc(rec.title) + '</div>' : '';
            rec.bodyEl.innerHTML = '<div class="cn-doc-img">'
                + '<a href="' + this._esc(src) + '" target="_blank" rel="noopener">'
                + '<img src="' + this._esc(src) + '" alt="' + this._esc(rec.title || '图片') + '"'
                + ' style="display:block;max-width:100%;height:auto;border-radius:8px;cursor:zoom-in;" />'
                + '</a></div>' + cap
                + '<div class="cn-doc-img-actions" style="margin-top:6px;font-size:12px;">'
                + '<a href="' + this._esc(src) + '" target="_blank" rel="noopener">在新窗口打开/下载</a></div>';
            return this;
        }
        // ★ R3-8：md **整篇渲染一次**（逐行渲染会破坏跨行结构：代码块 / 表格 / 列表续行）
        if (f === 'md') {
            rec.bodyEl.innerHTML = '<div class="cn-doc-md">' + this._md(rec.text) + '</div>';
            if (rec.highlights && rec.highlights.length) this._applyHighlight(rec);
            return this;
        }
        // ★ R3-7：纯文本**行数上限**（超限只渲染前 N 行 + 提示，避免万行文档 DOM 爆炸）
        var total = rec.lines.length;
        var cap = Math.min(total, TEXT_MAX_LINES);
        var html = '';
        for (var i = 0; i < cap; i++) {
            html += '<div class="cn-doc-line" data-line="' + (i + 1) + '">' + (this._esc(rec.lines[i]) || '&nbsp;') + '</div>';
        }
        if (total > cap) html += '<div class="cn-doc-empty">仅渲染前 ' + cap + ' 行（共 ' + total + ' 行）</div>';
        rec.bodyEl.innerHTML = html || '<div class="cn-doc-empty">（文档为空）</div>';
        if (rec.highlights && rec.highlights.length) this._applyHighlight(rec);
        return this;
    };

    /** 单 sheet 最多渲染行数（避免超大表格拖垮 DOM；超出仅提示） */
    var GRID_MAX_ROWS = 200;
    /** ★ R3-7：文本文档最多渲染行数（与网格口径一致，超出仅提示） */
    var TEXT_MAX_LINES = 2000;
    /** ★ R3-6：工具卡输出尾部窗口字符数（累加展示 + 上限，避免覆盖式丢历史与撑高） */
    var TOOL_TAIL_CHARS = 4000;
    /** ★ 2026-09-13：工具卡**流式字幕**尾部窗口（对齐旧 `subtitleCache` 滚动字幕；done 折叠为摘要） */
    var SUBTITLE_TAIL_CHARS = 2000;

    /**
     * ★ d2：结构化表格渲染（零第三方依赖，纯 DOM）
     * 数据来源：GET /api/attachment/docview-xlsx → structuredData
     *   = {sheets:[{sheetName, headers:[], data:[{列名:值}]}], textContent, format}
     * 多 sheet → 逐段堆叠（不做交互切换，避免额外状态与重排）。
     */
    DocPanel.prototype._paintGrid = function (rec) {
        if (!rec.bodyEl) return this;
        var sheets = rec.sheets || [];
        if (!sheets.length) { rec.bodyEl.innerHTML = '<div class="cn-doc-empty">（无表格数据）</div>'; return this; }
        var html = '';
        for (var s = 0; s < sheets.length; s++) {
            var sh = sheets[s] || {};
            var headers = sh.headers || [];
            var rows = sh.data || [];
            html += '<div class="cn-doc-sheet">' +
                '<div class="cn-doc-sheet-head"><i class="ri-table-2"></i> ' + this._esc(sh.sheetName || ('Sheet' + (s + 1))) +
                  '<span class="cn-doc-sheet-n">' + rows.length + ' 行 × ' + headers.length + ' 列</span></div>' +
                '<div class="cn-doc-grid-wrap"><table class="cn-doc-grid"><thead><tr>';
            for (var h = 0; h < headers.length; h++) html += '<th>' + this._esc(headers[h]) + '</th>';
            html += '</tr></thead><tbody>';
            var cap = Math.min(rows.length, GRID_MAX_ROWS);
            for (var r = 0; r < cap; r++) {
                html += '<tr>';
                for (var c = 0; c < headers.length; c++) {
                    var v = rows[r] ? rows[r][headers[c]] : '';
                    html += '<td>' + this._esc(v == null ? '' : v) + '</td>';
                }
                html += '</tr>';
            }
            html += '</tbody></table></div>';
            if (rows.length > cap) html += '<div class="cn-doc-empty">仅渲染前 ' + cap + ' 行（共 ' + rows.length + ' 行）</div>';
            html += '</div>';
        }
        rec.bodyEl.innerHTML = html;
        return this;
    };

    DocPanel.prototype._setContent = function (rec, content, format) {
        rec.text = String(content == null ? '' : content);
        rec.lines = rec.text.split(/\r?\n/);
        rec.error = null;       // ★ 2026-11-08（§9.5）：重新拿到内容 → 清掉上次失败标记
        if (format) rec.format = format;
        rec.renderAs = '';      // 直读内容 → 回到按 format 渲染
        rec.sheets = null;
        return this._paint(rec);
    };

    DocPanel.prototype._scrollTop = function (el) {
        if (el && el.scrollIntoView) { try { el.scrollIntoView({ block: 'start' }); } catch (e) { el.scrollIntoView(); } }
        return this;
    };

    /* ---------- docview_render（文档/图表/SVG 渲染事件） ---------- */
    DocPanel.prototype.render = function (d) {
        if (!this.el || !d) return this;
        // ★ 2026-10-17：同一轮可能连续下发多张图（同一毫秒）→ 加序号，避免 key 冲突后互相覆盖
        var path = this._norm(d.vfsPath || d.docPath || d.path) || ('render_' + Date.now() + '_' + (++RENDER_SEQ));
        var rec = this._rec(path, d.caption || d.docTitle || d.title);
        rec.renderTool = d.renderTool || '';
        var fmt = d.format || this._inferFormat(path);
        // ★ d2：docview_render 直接带 excel 结构化内容时也走网格渲染
        if ((fmt === 'excel' || fmt === 'xlsx') && typeof d.content === 'string' && d.content.charAt(0) === '{') {
            try {
                var sd = JSON.parse(d.content);
                if (sd && sd.sheets) {
                    rec.format = 'xlsx';
                    rec.sheets = sd.sheets;
                    rec.text = sd.textContent || '';
                    rec.lines = rec.text ? rec.text.split(/\r?\n/) : [];
                    rec.loaded = true;
                    this._paintGrid(rec);
                    this._scrollTop(rec.el);
                    return this;
                }
            } catch (e) { /* 非结构化 → 走文本 */ }
        }
        if (fmt === 'word' || fmt === 'excel') fmt = 'txt';     // 文本化呈现（无客户端库）
        this._setContent(rec, d.content, fmt);
        this._scrollTop(rec.el);
        return this;
    };

    /* ---------- capability_gap（P0 能力缺口卡） ---------- */
    /**
     * ★ 2026-11-04：**能力缺口卡** —— 由 `tool_gap_report` 推送的 `capability_gap` 事件渲染。
     *
     * <p>展示：缺什么（missing）→ 能用什么替代（alternatives，仅真实工具）→ 「申请开通」。
     * 按钮不直接调接口，而是把动作写回统一发送通道（与用户手输等价，便于模型继续承接）。</p>
     */
    DocPanel.prototype.capabilityGap = function (d) {
        if (!this.el || !d) return this;
        var gapId = String(d.gapId || ('gap_' + Date.now()));
        var rec = this._rec('gap_' + gapId, d.title || '能力缺口');
        rec.renderTool = 'tool_gap_report';
        var missing = d.missing || [];
        var alts = d.alternatives || [];
        var intent = String(d.intent || '');
        var needed = String(d.neededAction || '');
        var summary = String(d.summary || needed || intent || '当前不具备该能力');

        var html = '<div class="cn-gap" style="border:1px solid #FDE68A;background:#FFFBEB;border-radius:10px;'
            + 'padding:12px 14px;margin:2px 0 6px;">'
            + '<div style="font-weight:600;color:#92400E;margin-bottom:6px;">⚠ 能力缺口 · ' + this._esc(summary) + '</div>';
        if (missing.length) {
            html += '<ul style="margin:4px 0 8px 18px;padding:0;color:#374151;font-size:13px;line-height:1.6;">';
            for (var i = 0; i < missing.length && i < 6; i++) {
                var m = missing[i] || {};
                var nm = m.name || m.kind || '未命名能力';
                html += '<li>' + this._esc(nm)
                    + (m.reason ? ' — ' + this._esc(m.reason) : '') + '</li>';
            }
            html += '</ul>';
        }
        html += '<div style="font-size:12px;color:#6B7280;margin-bottom:8px;">gapId：' + this._esc(gapId) + '</div>'
            + '<div style="display:flex;gap:8px;flex-wrap:wrap;">';
        for (var k = 0; k < alts.length; k++) {
            var a = alts[k] || {};
            var label = a.label || a.name || a.tool || ('方案 ' + (k + 1));
            html += '<button type="button" data-gap-alt="' + k + '" style="cursor:pointer;border:1px solid #D1D5DB;'
                + 'background:#fff;color:#111827;border-radius:8px;padding:6px 12px;font-size:13px;">用「'
                + this._esc(label) + '」继续</button>';
        }
        html += '<button type="button" data-gap-request="1" style="cursor:pointer;border:1px solid #2563EB;'
            + 'background:#2563EB;color:#fff;border-radius:8px;padding:6px 12px;font-size:13px;">申请开通</button>'
            + '<button type="button" data-gap-ops="1" style="cursor:pointer;border:1px solid #D1D5DB;'
            + 'background:#fff;color:#4B5563;border-radius:8px;padding:6px 12px;font-size:13px;">运营看板</button>'
            + '</div></div>';
        rec.bodyEl.innerHTML = html;

        var handler = (this.options && typeof this.options.onGapAction === 'function')
            ? this.options.onGapAction : null;
        var act = function (text) {
            if (handler) { handler(text); return; }
            // 降级：写进输入区，用户手按发送（不静默丢动作）
            var box = document.querySelector('.cn-composer textarea, .cn-composer input, #cn-input');
            if (box) {
                box.value = text;
                box.focus();
                console.warn('[ChatNext.DocPanel] onGapAction 未装配，已把动作写入输入区');
            } else {
                console.warn('[ChatNext.DocPanel] 缺口动作无处投递: ' + text);
            }
        };
        var aBtns = rec.bodyEl.querySelectorAll('[data-gap-alt]');
        Array.prototype.forEach.call(aBtns, function (btn) {
            btn.addEventListener('click', function () {
                var idx = parseInt(btn.getAttribute('data-gap-alt'), 10);
                var a = alts[idx] || {};
                var label = a.label || a.tool || ('方案 ' + (idx + 1));
                act('请用「' + label + '」继续完成：' + (needed || intent || summary));
            });
        });
        var reqBtn = rec.bodyEl.querySelector('[data-gap-request]');
        if (reqBtn) {
            reqBtn.addEventListener('click', function () {
                // ★ 2026-11-19：真正落库「开通申请」（此前只往会话写一句话，用户点了像没生效）
                var payload = {
                    gapId: gapId,
                    summary: summary,
                    intent: intent,
                    neededAction: needed,
                    missing: missing,
                    conversationId: (window.ChatNext && (ChatNext.conversationId || ChatNext.sessionId)) || null,
                    scene: (window.ChatNext && ChatNext.sceneId) || null
                };
                reqBtn.disabled = true;
                reqBtn.textContent = '提交中…';
                fetch('/api/chat/ops/gaps/request', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                }).then(function (r) { return r.json(); }).then(function (res) {
                    if (!res || !res.success) throw new Error((res && res.message) || '提交失败');
                    reqBtn.textContent = '已提交（' + (res.requestId || '') + '）';
                    reqBtn.style.background = '#059669';
                    reqBtn.style.borderColor = '#059669';
                    var tip = document.createElement('div');
                    tip.style.cssText = 'font-size:12px;color:#065F46;margin-top:8px;line-height:1.5;';
                    tip.textContent = res.message || '已提交开通申请，研发会跟进';
                    var box = rec.bodyEl.querySelector('.cn-gap');
                    if (box) box.appendChild(tip);
                }).catch(function (e) {
                    // 接口不可用时降级为「把动作写回会话」，不静默丢请求
                    reqBtn.disabled = false;
                    reqBtn.textContent = '申请开通';
                    console.warn('[ChatNext.DocPanel] 开通申请提交失败，降级为会话动作:', e);
                    act('申请开通能力：' + (needed || intent || summary) + '（gapId=' + gapId + '）');
                });
            });
        }
        var opsBtn = rec.bodyEl.querySelector('[data-gap-ops]');
        if (opsBtn) {
            opsBtn.addEventListener('click', function () {
                try { window.open('/api/chat/ops/gaps/dashboard', '_blank'); }
                catch (e) { console.warn('[ChatNext.DocPanel] 打开运营看板失败:', e); }
            });
        }
        this._scrollTop(rec.el);
        return this;
    };

    /* ---------- tool_authorization_required（P3 独立授权卡） ---------- */
    /**
     * ★ 2026-11-04：**授权卡** —— 写类/DANGER 工具被能力级门禁拦截时渲染。
     *
     * <p>按钮直连 {@code POST /api/chat/authz/grant}（与 LLM 工具同一条服务实现），
     * 不依赖模型二次调用；生效后给「继续执行」，待批时给「审批台」入口。</p>
     */
    DocPanel.prototype.authzRequired = function (d) {
        if (!this.el || !d) return this;
        var self = this;
        var tool = String(d.tool || '');
        if (!tool) return this;
        var risk = String(d.risk || 'WRITE').toUpperCase();
        var subject = String(d.subject || '');
        var reason = String(d.reason || '');
        var conv = (this.options && typeof this.options.conversationId === 'function')
            ? this.options.conversationId() : '';
        var rec = this._rec('authz_' + tool + '_' + Date.now(), d.title || '需要授权');
        rec.renderTool = 'capability_authz';

        var danger = risk === 'DANGER';
        var theme = danger
            ? { bd: '#FECACA', bg: '#FEF2F2', fg: '#991B1B', btn: '#DC2626', tag: '#B91C1C' }
            : { bd: '#FDE68A', bg: '#FFFBEB', fg: '#92400E', btn: '#D97706', tag: '#B45309' };

        var html = '<div style="border:1px solid ' + theme.bd + ';background:' + theme.bg + ';border-radius:10px;'
            + 'padding:12px 14px;margin:2px 0 6px;">'
            + '<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">'
            + '<span style="font-weight:600;color:' + theme.fg + ';">🔐 需要授权</span>'
            + '<span style="font-size:11px;padding:1px 8px;border-radius:999px;background:#fff;border:1px solid '
            + theme.bd + ';color:' + theme.tag + ';">' + this._esc(risk) + ' 级</span>'
            + '<code style="font-size:12px;color:#374151;background:#fff;border:1px solid ' + theme.bd
            + ';border-radius:5px;padding:1px 6px;">' + this._esc(tool) + '</code></div>'
            + (reason ? '<div style="font-size:12.5px;color:#4B5563;margin-bottom:8px;">' + this._esc(reason) + '</div>' : '')
            + '<div style="font-size:12px;color:#6B7280;margin-bottom:8px;">选择授权范围（写操作不会在授权前执行）</div>'
            + '<div style="display:flex;gap:8px;flex-wrap:wrap;">'
            + '<button type="button" data-authz-scope="once" style="cursor:pointer;border:1px solid ' + theme.btn
            + ';background:' + theme.btn + ';color:#fff;border-radius:8px;padding:6px 12px;font-size:13px;">仅本次</button>'
            + '<button type="button" data-authz-scope="session" style="cursor:pointer;border:1px solid ' + theme.bd
            + ';background:#fff;color:#374151;border-radius:8px;padding:6px 12px;font-size:13px;">本会话</button>'
            + '<button type="button" data-authz-scope="ttl" style="cursor:pointer;border:1px solid ' + theme.bd
            + ';background:#fff;color:#374151;border-radius:8px;padding:6px 12px;font-size:13px;">24 小时</button>'
            + '<button type="button" data-authz-scope="reject" style="cursor:pointer;border:1px solid #D1D5DB;'
            + 'background:#fff;color:#6B7280;border-radius:8px;padding:6px 12px;font-size:13px;">拒绝</button>'
            + '</div>'
            + '<div data-authz-status="1" style="font-size:12.5px;margin-top:8px;color:' + theme.fg + ';"></div>'
            + '</div>';
        rec.bodyEl.innerHTML = html;

        var statusEl = rec.bodyEl.querySelector('[data-authz-status]');
        var handler = (this.options && typeof this.options.onAuthzAction === 'function')
            ? this.options.onAuthzAction : null;

        function say(text, color) {
            if (!statusEl) return;
            statusEl.style.color = color || theme.fg;
            statusEl.innerHTML = text;
        }

        function continueChat(note) {
            var text = '授权已完成（' + tool + '，' + note + '），请继续执行刚才的操作。';
            if (handler) handler(text);
        }

        function showActive(scope) {
            var label = scope === 'once' ? '仅本次' : (scope === 'session' ? '本会话' : '24 小时');
            say('✅ 授权已生效（' + label + '）。', '#047857');
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = '继续执行';
            btn.style.cssText = 'margin-left:8px;cursor:pointer;border:1px solid #059669;background:#059669;'
                + 'color:#fff;border-radius:8px;padding:4px 10px;font-size:12px;';
            btn.addEventListener('click', function () { continueChat(label); });
            if (statusEl) statusEl.appendChild(btn);
        }

        function showPending(grantId) {
            say('⏳ 已提交管理员审批（' + self._esc(grantId || '') + '），通过后即可执行。', '#B45309');
            var a = document.createElement('a');
            a.href = '/api/chat/ops/gaps/dashboard?subject=' + encodeURIComponent(subject);
            a.target = '_blank';
            a.textContent = '打开审批台';
            a.style.cssText = 'margin-left:8px;font-size:12px;color:#2563EB;text-decoration:underline;';
            if (statusEl) statusEl.appendChild(a);
        }

        function grant(scope) {
            say('处理中…', '#6B7280');
            try {
                fetch('/api/chat/authz/grant', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ toolId: tool, scope: scope, subject: subject, conversationId: conv })
                }).then(function (r) { return r.json(); }).then(function (res) {
                    if (!res || !res.success) {
                        say('⚠ ' + (res && (res.message || res.error) ? (res.message || res.error) : '授权申请失败'), '#B91C1C');
                        return;
                    }
                    if (res.stage === 'active' || res.alreadyAllowed) showActive(scope);
                    else if (res.stage === 'pending_approval') showPending(res.grant && res.grant.grantId);
                    else say('已提交（stage=' + self._esc(res.stage || '') + '）', theme.fg);
                }).catch(function (e) {
                    // 降级：把动作写回发送通道（不静默丢失）
                    if (handler) {
                        handler('申请授权：' + tool + '（scope=' + scope + '）');
                        say('已转为会话申请（网络不可用）。', '#B45309');
                    } else {
                        say('⚠ 授权请求失败：' + e, '#B91C1C');
                    }
                });
            } catch (e) {
                say('⚠ 授权请求异常：' + e, '#B91C1C');
            }
        }

        var btns = rec.bodyEl.querySelectorAll('[data-authz-scope]');
        Array.prototype.forEach.call(btns, function (btn) {
            btn.addEventListener('click', function () {
                var scope = btn.getAttribute('data-authz-scope');
                if (scope === 'reject') {
                    say('已取消，未执行。', '#6B7280');
                    if (handler) handler('用户拒绝了 ' + tool + ' 的授权，本次操作取消，请勿执行。');
                    return;
                }
                grant(scope);
            });
        });
        this._scrollTop(rec.el);
        return this;
    };

    /* ---------- doc_command（LLM → 前端执行 → ack） ---------- */
    DocPanel.prototype.command = function (d) {
        if (!d || !d.commandType) return this;
        var type = d.commandType;
        var path = this._norm(d.docPath);
        var args = d.arguments || d;
        var applied = false, err = '';
        try {
            if (type === 'doc_open') applied = this._cmdOpen(d, path, args);
            else if (type === 'doc_highlight') applied = this._cmdHighlight(path, d.keywords || args.keywords);
            else if (type === 'doc_annotation') applied = this._cmdAnnotate(path, d, args);
            else if (type === 'doc_locate') applied = this._cmdLocate(path, d, args);
            else if (type === 'doc_edit') applied = this._cmdEdit(path, d, args);
            else { err = 'unknown commandType: ' + type; console.warn('[ChatNext.DocPanel] ' + err); }
        } catch (e) {
            err = (e && e.message) || String(e);
            console.error('[ChatNext.DocPanel] doc_command 执行失败: ' + type, e);   // 不静默吞错
        }
        this._ack(d, applied, err);
        return this;
    };

    DocPanel.prototype._cmdOpen = function (d, path, args) {
        var self = this;
        var rec = this._rec(path, d.docTitle || args.docTitle);
        this._scrollTop(rec.el);
        if (!rec.loaded && !rec.loading) {
            this._fetch(rec, function () {
                self._loadPersistedAnnotations(rec);
                var anchor = d.lineAnchor || args.lineAnchor;
                if (anchor) self._scrollToAnchor(rec, anchor);
            });
        } else {
            this._loadPersistedAnnotations(rec);
            var anchor2 = d.lineAnchor || args.lineAnchor;
            if (anchor2) this._scrollToAnchor(rec, anchor2);
        }
        return true;
    };

    DocPanel.prototype._cmdHighlight = function (path, keywords) {
        var rec = this._docs[this._norm(path)];
        if (!rec) { rec = this._rec(path); }
        var kws = this._kwList(keywords);
        if (!kws.length) return false;
        rec.highlights = kws;
        this._applyHighlight(rec);
        return true;
    };

    DocPanel.prototype._cmdAnnotate = function (path, d, args) {
        var rec = this._docs[this._norm(path)] || this._rec(path);
        var text = d.annotationText || args.annotationText || '';
        if (!text) return false;
        var anno = {
            id: 'cn-anno-' + Date.now(),
            text: text,
            type: d.annotationType || args.annotationType || 'note',
            lineStart: this._int(d.lineStart != null ? d.lineStart : args.lineStart, 0),
            lineEnd: this._int(d.lineEnd != null ? d.lineEnd : args.lineEnd, -1),
            source: 'llm'
        };
        this._upsertAnno(rec, anno);
        if (anno.lineStart) this._locateLines(rec, anno.lineStart, anno.lineEnd);
        return true;
    };

    DocPanel.prototype._cmdLocate = function (path, d, args) {
        var rec = this._docs[this._norm(path)];
        if (!rec) return false;
        var ls = this._int(d.lineStart != null ? d.lineStart : args.lineStart, 0);
        var le = this._int(d.lineEnd != null ? d.lineEnd : args.lineEnd, -1);
        if (!ls) return false;
        return this._locateLines(rec, ls, le);
    };

    DocPanel.prototype._cmdEdit = function (path, d, args) {
        var rec = this._docs[this._norm(path)];
        if (!rec) return false;
        var editType = d.editType || args.editType || 'replace';
        var ls = this._int(d.lineStart != null ? d.lineStart : args.lineStart, 0);
        var le = this._int(d.lineEnd != null ? d.lineEnd : args.lineEnd, ls);
        var content = d.newContent != null ? d.newContent : (args.newContent || '');
        if (!ls) return false;
        var from = Math.max(1, ls) - 1;                      // 0-based
        var to = Math.max(from + 1, Math.max(1, le));        // 1-based 末端
        var newLines = String(content).split(/\r?\n/);
        if (editType === 'insert') rec.lines.splice.apply(rec.lines, [from, 0].concat(newLines));
        else if (editType === 'delete') rec.lines.splice(from, to - from);
        else rec.lines.splice.apply(rec.lines, [from, to - from].concat(newLines));   // replace（默认）
        rec.text = rec.lines.join('\n');
        rec.edits++;
        this._paint(rec);
        this._locateLines(rec, from + 1, from + newLines.length);
        return true;
    };

    /* ---------- 行级操作辅助 ---------- */
    DocPanel.prototype._locateLines = function (rec, lineStart, lineEnd) {
        if (!rec.bodyEl) return false;
        var all = rec.bodyEl.querySelectorAll('.cn-doc-line');
        // ★ R3-8 降级：md 整篇渲染无行锚 → 用该行文本在正文中定位并高亮（保留 doc_locate 能力）
        if (!all.length && (rec.renderAs || rec.format) === 'md') {
            var t = String(rec.lines[Math.max(0, lineStart - 1)] || '').trim().slice(0, 40);
            if (!t) return false;
            rec.highlights = [t];
            this._applyHighlight(rec);
            var hit = rec.bodyEl.querySelector('mark.cn-doc-hl');
            if (hit && hit.scrollIntoView) { try { hit.scrollIntoView({ block: 'center' }); } catch (e) { hit.scrollIntoView(); } }
            return !!hit;
        }
        Array.prototype.forEach.call(all, function (e) { e.classList.remove('is-located'); });
        var from = Math.max(1, lineStart);
        var to = (lineEnd && lineEnd >= from) ? lineEnd : from;
        var first = null;
        for (var i = from; i <= to; i++) {
            var e2 = rec.bodyEl.querySelector('.cn-doc-line[data-line="' + i + '"]');
            if (e2) { e2.classList.add('is-located'); if (!first) first = e2; }
        }
        if (first && first.scrollIntoView) { try { first.scrollIntoView({ block: 'center' }); } catch (e3) { first.scrollIntoView(); } }
        return !!first;
    };

    DocPanel.prototype._scrollToAnchor = function (rec, anchor) {
        var m = /^L?(\d+)$/.exec(String(anchor).trim());
        if (m) this._locateLines(rec, parseInt(m[1], 10), 0);
        return this;
    };

    DocPanel.prototype._kwList = function (keywords) {
        var out = [];
        if (!keywords) return out;
        var arr = (keywords instanceof Array) ? keywords : [keywords];
        for (var i = 0; i < arr.length; i++) {
            var k = arr[i];
            var s = (typeof k === 'string') ? k : (k && (k.keyword || k.text || k.word));
            s = String(s == null ? '' : s).trim();
            if (s) out.push(s);      // ★ 过滤空串：空关键字会造成 indexOf 死循环
        }
        return out;
    };

    /** 高亮（TreeWalker 文本节点级，不改结构、可重复执行） */
    DocPanel.prototype._applyHighlight = function (rec) {
        if (!rec.bodyEl) return this;
        Array.prototype.forEach.call(rec.bodyEl.querySelectorAll('mark.cn-doc-hl'), function (m) {
            var t = document.createTextNode(m.textContent);
            if (m.parentNode) m.parentNode.replaceChild(t, m);
        });
        var kws = rec.highlights || [];
        if (!kws.length) return this;

        var walker = document.createTreeWalker(rec.bodyEl, NodeFilter.SHOW_TEXT, null);
        var targets = [], n;
        while ((n = walker.nextNode())) targets.push(n);
        targets.forEach(function (node) {
            var text = node.nodeValue || '';
            var hit = false;
            for (var i = 0; i < kws.length; i++) {
                if (text.toLowerCase().indexOf(kws[i].toLowerCase()) >= 0) { hit = true; break; }
            }
            if (!hit || !node.parentNode) return;
            var frag = document.createDocumentFragment();
            var rest = text;
            while (rest) {
                var best = -1, len = 0;
                for (var j = 0; j < kws.length; j++) {
                    var idx = rest.toLowerCase().indexOf(kws[j].toLowerCase());
                    if (idx >= 0 && (best < 0 || idx < best)) { best = idx; len = kws[j].length; }
                }
                if (best < 0) { frag.appendChild(document.createTextNode(rest)); break; }
                if (best > 0) frag.appendChild(document.createTextNode(rest.slice(0, best)));
                var mk = document.createElement('mark');
                mk.className = 'cn-doc-hl';
                mk.textContent = rest.substr(best, len);
                frag.appendChild(mk);
                rest = rest.slice(best + len);
            }
            node.parentNode.replaceChild(frag, node);
        });
        return this;
    };

    /* ---------- 批注 ---------- */
    DocPanel.prototype._upsertAnno = function (rec, anno) {
        for (var i = 0; i < rec.annos.length; i++) {
            if (rec.annos[i].id === anno.id) { rec.annos[i] = anno; return this._paintAnnos(rec); }
        }
        rec.annos.push(anno);
        return this._paintAnnos(rec);
    };

    DocPanel.prototype._paintAnnos = function (rec) {
        if (!rec.annoEl) return this;
        if (!rec.annos.length) { rec.annoEl.style.display = 'none'; return this; }
        var html = '';
        for (var i = 0; i < rec.annos.length; i++) {
            var a = rec.annos[i];
            var rng = a.lineStart ? ('L' + a.lineStart + (a.lineEnd && a.lineEnd > a.lineStart ? '-L' + a.lineEnd : '')) : '';
            html += '<div class="cn-doc-anno">' + this._esc(a.text) +
                '<span class="cn-doc-anno-type">' + this._esc(a.type || 'note') + (rng ? ' · ' + rng : '') + '</span></div>';
        }
        rec.annoEl.innerHTML = html;
        rec.annoEl.style.display = 'block';
        return this;
    };

    /** annotation_change（SSE 跨端同步：action=upsert|remove） */
    DocPanel.prototype.annotation = function (d) {
        if (!d || !d.docPath) return this;
        var rec = this._docs[this._norm(d.docPath)];
        if (!rec) return this;                    // 未打开则忽略（下次 open 全量加载）
        var ann = d.annotation || {};
        if (d.action === 'remove') {
            rec.annos = rec.annos.filter(function (a) { return a.id !== ann.id; });
            return this._paintAnnos(rec);
        }
        this._upsertAnno(rec, {
            id: ann.id || ('cn-anno-' + Date.now()), text: ann.text || ann.annotationText || '',
            type: ann.type || ann.annotationType || 'note',
            lineStart: this._int(ann.lineStart, 0), lineEnd: this._int(ann.lineEnd, -1), source: 'sse'
        });
        return this;
    };

    /** 打开文档时全量加载已持久化批注（GET /api/attachment/annotation） */
    DocPanel.prototype._loadPersistedAnnotations = function (rec) {
        var self = this;
        var convoId = this.options.conversationId ? this.options.conversationId() : '';
        if (!convoId || !rec || rec.annosLoaded) return this;
        rec.annosLoaded = true;
        var xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/attachment/annotation?conversationId=' + encodeURIComponent(convoId) +
            '&docPath=' + encodeURIComponent(rec.path), true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4 || xhr.status !== 200) return;
            try {
                var r = JSON.parse(xhr.responseText);
                var list = (r && r.annotations) || [];
                for (var i = 0; i < list.length; i++) {
                    var a = list[i];
                    self._upsertAnno(rec, {
                        id: a.id || ('persist-' + i), text: a.text || a.annotationText || '',
                        type: a.type || a.annotationType || 'note',
                        lineStart: self._int(a.lineStart, 0), lineEnd: self._int(a.lineEnd, -1), source: 'persisted'
                    });
                }
            } catch (e) { console.warn('[ChatNext.DocPanel] 批注加载解析失败: ' + e.message); }
        };
        xhr.send();
        return this;
    };

    /* ---------- 内容获取（★ d2：按格式选择零依赖链路） ---------- */
    /**
     * 格式 → 获取策略（前端零第三方库、后端零改动，全部复用既有端点）：
     *   xlsx/csv        → GET /api/attachment/docview-xlsx（结构化 JSON）→ 纯 DOM 网格
     *   docx/pdf/pptx   → GET /api/attachment/docview（二进制）→ POST /api/attachment/parse（后端解析）→ 文本
     *   其它(md/txt/…)  → GET /api/vfs/read → 回退 GET /api/attachment/docview（文本）
     */
    DocPanel.prototype._fetch = function (rec, cb) {
        var f = rec.format;
        if (f === 'xlsx' || f === 'csv') return this._fetchGrid(rec, cb);
        if (f === 'docx' || f === 'pdf' || f === 'pptx') return this._fetchBinaryParsed(rec, cb);
        return this._fetchText(rec, cb);
    };

    /** xlsx/csv：后端结构化解析 → 纯 DOM 网格（无 Handsontable 等依赖） */
    DocPanel.prototype._fetchGrid = function (rec, cb) {
        var self = this;
        rec.loading = true;
        var xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/attachment/docview-xlsx?path=' + encodeURIComponent(rec.path), true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            rec.loading = false;
            if (xhr.status === 200) {
                try {
                    var r = JSON.parse(xhr.responseText);
                    if (r && r.success && r.structuredData) {
                        var sd = (typeof r.structuredData === 'string') ? JSON.parse(r.structuredData) : r.structuredData;
                        rec.sheets = (sd && sd.sheets) || [];
                        rec.text = (sd && sd.textContent) || '';
                        rec.lines = rec.text ? rec.text.split(/\r?\n/) : [];
                        rec.loaded = true;
                        self._paintGrid(rec);
                        if (cb) cb(rec);
                        return;
                    }
                } catch (e) { console.warn('[ChatNext.DocPanel] xlsx 结构化解析失败: ' + e.message); }
            }
            self._fetchText(rec, cb);       // 降级：按文本链路
        };
        xhr.send();
        return this;
    };

    /** docx/pdf/pptx：取二进制 → 交后端 /parse 转文本（避免前端引入 mammoth/PDF.js） */
    DocPanel.prototype._fetchBinaryParsed = function (rec, cb) {
        var self = this;
        rec.loading = true;
        var xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/attachment/docview?path=' + encodeURIComponent(rec.path), true);
        xhr.responseType = 'blob';
        xhr.onload = function () {
            if (xhr.status !== 200 || !xhr.response) {
                // ★ 2026-11-08（§9.5）：失败上抛抽屉提示条（原文案不变）
                self._fail(rec, { reason: 'http', status: xhr.status }, '文档获取失败（HTTP ' + xhr.status + '）');
                if (cb) cb(rec);
                return;
            }
            var name = rec.path.split('/').pop() || ('doc.' + rec.format);
            var fd = new FormData();
            fd.append('file', xhr.response, name);      // ★ 保留原文件名：后端按扩展名选解析器
            var x2 = new XMLHttpRequest();
            x2.open('POST', '/api/attachment/parse', true);
            x2.onreadystatechange = function () {
                if (x2.readyState !== 4) return;
                rec.loading = false;
                if (x2.status === 200) {
                    try {
                        var r = JSON.parse(x2.responseText);
                        if (r && r.success) {
                            rec.text = r.rawText || '';
                            rec.lines = rec.text.split(/\r?\n/);
                            rec.parsedChars = r.charCount || 0;
                            rec.renderAs = 'txt';        // 解析结果按纯文本逐行渲染
                            rec.sheets = null;
                            rec.loaded = true;
                            self._paint(rec);
                            if (cb) cb(rec);
                            return;
                        }
                    } catch (e) { console.warn('[ChatNext.DocPanel] parse 响应解析失败: ' + e.message); }
                }
                self._fail(rec, { reason: 'parse', status: x2.status }, '文档解析失败（HTTP ' + x2.status + '）');
                if (cb) cb(rec);
            };
            x2.send(fd);
        };
        xhr.onerror = function () {
            self._fail(rec, { reason: 'network', status: 0 }, '文档获取失败（网络错误）');
            if (cb) cb(rec);
        };
        xhr.send();
        return this;
    };

    /** 文本链路：/api/vfs/read 优先，回退 /api/attachment/docview */
    DocPanel.prototype._fetchText = function (rec, cb) {
        var self = this;
        rec.loading = true;
        var proj = this.options.projectName ? (this.options.projectName() || '') : '';
        var xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/vfs/read?path=' + encodeURIComponent(rec.path) +
            '&projectName=' + encodeURIComponent(proj), true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            if (xhr.status === 200) {
                try {
                    var r = JSON.parse(xhr.responseText);
                    if (r && r.success && r.content != null) {
                        rec.loading = false; rec.loaded = true;
                        if (rec.format === 'md' || !rec.format) rec.format = self._inferFormat(rec.path);
                        self._setContent(rec, r.content);
                        if (cb) cb(rec);
                        return;
                    }
                } catch (e) { /* 落到回退分支 */ }
            }
            self._fetchViaAttachment(rec, cb);
        };
        xhr.send();
        return this;
    };

    DocPanel.prototype._fetchViaAttachment = function (rec, cb) {
        var self = this;
        var xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/attachment/docview?path=' + encodeURIComponent(rec.path), true);
        xhr.responseType = 'arraybuffer';
        xhr.onload = function () {
            rec.loading = false;
            if (xhr.status === 200 && xhr.response) {
                var text = '';
                try { text = new TextDecoder('utf-8').decode(xhr.response); } catch (e) { text = ''; }
                rec.loaded = true;
                rec.error = null;
                self._setContent(rec, text);
            } else {
                self._fail(rec, { reason: 'http', status: xhr.status }, '文档内容获取失败（HTTP ' + xhr.status + '）');
            }
            if (cb) cb(rec);
        };
        xhr.onerror = function () {
            self._fail(rec, { reason: 'network', status: 0 }, '文档内容获取失败（网络错误）');
            if (cb) cb(rec);
        };
        xhr.send();
        return this;
    };

    /**
     * ★ 2026-11-08（右侧内容区改造 §9.5）：**失败统一出口**。
     *
     * <p>原有失败分支只把文案写进 `rec.bodyEl`，抽屉无从感知。此处只做两件事：
     * ①保留原 DOM 文案（行为不变）；②把失败信息上抛给 `rec.onError` / `options.onError`，
     * 由抽屉提示条渲染「重试 / 下载 / 新窗口」。**不改取文链路、不发 ack**。</p>
     *
     * @param {Object} rec   文档块
     * @param {Object} info  `{reason:'http'|'network'|'parse', status:number}`
     * @param {string} msg   用户面文案（与改造前完全一致）
     */
    DocPanel.prototype._fail = function (rec, info, msg) {
        if (rec) {
            rec.loading = false;
            rec.error = info || null;
            if (rec.bodyEl) rec.bodyEl.innerHTML = '<div class="cn-doc-empty">' + this._esc(msg) + '</div>';
        }
        var cb = (rec && rec.onError) || this.options.onError;
        if (typeof cb === 'function') {
            try { cb(rec, info || {}); } catch (e) {
                console.error('[ChatNext.DocPanel] onError 回调异常:', e);
            }
        }
        return this;
    };

    /**
     * ★ 2026-11-08（右侧内容区改造 §9.5）：**只读预览**入口。
     *
     * <p>用途：用户在对话里点击文档/知识库链接时，把内容呈现到右侧抽屉。
     * 与 `command('doc_open')` 的差别：**不调用 `_ack()`**，不写 ChatContext，不影响 LLM 下一轮；
     * 取文仍复用 `_fetch` 既有链路（vfs/read → docview → parse），不新增第二条链路。</p>
     *
     * @param {Object|string} pathOrPayload `{path,title,kind}` 或纯路径
     * @param {Object|string} opts          `{title,onLoad(rec),onError(rec,info),force}` 或标题字符串
     * @return {Object|null} rec（参数非法时返回 null）
     */
    DocPanel.prototype.preview = function (pathOrPayload, opts) {
        var d = (pathOrPayload && typeof pathOrPayload === 'object') ? pathOrPayload : null;
        var o = (opts && typeof opts === 'object') ? opts : { title: opts };
        var path = this._norm(d ? (d.path || d.url || '') : pathOrPayload);
        if (!path) return null;
        var rec = this._rec(path, o.title || (d && d.title) || '');
        rec.onError = (typeof o.onError === 'function') ? o.onError : null;
        if (rec.loaded && rec.text && !o.force) {
            if (typeof o.onLoad === 'function') o.onLoad(rec);
            return rec;
        }
        if (rec.loading) return rec;
        var self = this;
        this._fetch(rec, function (r) {
            if (typeof o.onLoad === 'function') o.onLoad(r);
        });
        return rec;
    };

    /** ★ 2026-11-08（§9.5）：清空抽屉内的预览块与缓存（等价既有 `clearViews`，不重复实现） */
    DocPanel.prototype.clearPreview = function () {
        return this.clearViews();
    };

    /** ★ G4 闭环：命令执行后回传 ack（对齐旧 _sendDocCommandAck 的字段与静默失败语义） */
    DocPanel.prototype._ack = function (d, applied, err) {
        var sessionId = this.options.conversationId ? this.options.conversationId() : '';
        if (!sessionId) return this;                       // 无会话ID则不发送（同旧实现）
        var result = { applied: !!applied, timestamp: Date.now() };
        if (err) result.error = err;
        var body = {
            sessionId: sessionId,
            processInstId: d.processInstId || '',
            activityId: d.activityId || '',
            commandType: d.commandType || '',
            docPath: d.docPath || '',
            commandTimestamp: d.timestamp || 0,
            result: result
        };
        try {
            var xhr = new XMLHttpRequest();
            xhr.open('POST', '/api/studio/chat/doc-command-ack', true);
            xhr.setRequestHeader('Content-Type', 'application/json');
            xhr.send(JSON.stringify(body));
        } catch (e) { /* 静默失败，不影响文档操作（与旧 JS 一致） */ }
        return this;
    };

    /* ---------- 文件读写进度/变更（可见化，不再空实现） ---------- */
    DocPanel.prototype._fileRow = function (key, icon) {
        var el = this._files && this._files[key];
        if (!el) {
            el = document.createElement('div');
            el.className = 'cn-doc-file';
            el.innerHTML = '<i class="' + icon + '"></i><span class="cn-doc-file-name"></span>' +
                '<span class="cn-doc-file-progress"><i></i></span><span class="cn-doc-file-meta"></span>';
            if (this.el) this.el.appendChild(el);
            this._files = this._files || {};
            this._files[key] = el;
        }
        return el;
    };

    /**
     * ★ 2026-10-14（工具卡「无名 / 显示成路径」修复 · 对照《财务流程测试用例全集》§6.5）：
     *   原实现有两处业务不可读：
     *   ① 标题取 `filePath.split('/')` 的**裸路径段**（无动作语义、无工具名）——读取 kb 域/目录时
     *      只剩 `knowledge` / `process-def` / `scene-overview.md`，业务看不出"这是哪个工具在做什么"；
     *   ② 副标题 `currentLine + '/' + (totalLines || '?')` —— `totalLines=0` 是**合法值**却被 `||`
     *      判成"未知"，恒显示 `done 0/?` / `failed 0/?`；且失败态后端也按 `percent=100` 下发，
     *      进度条被画满，误导"已读完"。
     *   现口径：标题优先用后端已透传的 `fileName`（回退路径末段）并**前置动作语义**（失败给全路径便于定位）；
     *   副标题改**显式判空**（0 合法）+ 人类可读状态，行数仅在确有内容时给出；失败不画满进度条。
     */
    DocPanel.prototype.fileProgress = function (d) {
        if (!this.el || !d) return this;
        var key = 'read:' + (d.filePath || '');
        var el = this._fileRow(key, 'ri-file-download-line');
        var failed = (d.status === 'failed');
        // 标题：fileName 优先（后端已给），回退路径末段；失败态给全路径便于定位来源
        var name = d.fileName || (d.filePath || '').split('/').pop() || '文件';
        el.querySelector('.cn-doc-file-name').textContent =
            failed ? ('⚠️ 读取失败：' + (d.filePath || name)) : ('📖 读取 ' + name);
        // 进度条：失败不画满（原实现失败亦按 percent=100 画满）
        var pct = failed ? 0 : (d.percent != null ? d.percent : 0);
        el.querySelector('.cn-doc-file-progress > i').style.width = pct + '%';
        // 副标题：显式判空（totalLines=0 为合法值，不再降级为 '?'）+ 人类可读状态
        var meta = failed ? '读取失败' : (d.status === 'done' ? '完成' : '读取中');
        if (!failed && d.totalLines != null && d.totalLines > 0) meta += ' · 共 ' + d.totalLines + ' 行';
        el.querySelector('.cn-doc-file-meta').textContent = meta;
        return this;
    };

    DocPanel.prototype.fileChange = function (d) {
        if (!this.el || !d) return this;
        var key = 'write:' + (d.filePath || '');
        var el = this._fileRow(key, 'ri-file-edit-line');
        // ★ 2026-10-14（§6.5 同口径）：写入行标题不再用裸路径段，前置动作语义（file_change 无 fileName 字段）
        el.querySelector('.cn-doc-file-name').textContent =
            '📝 写入 ' + ((d.filePath || '').split('/').pop() || '文件');
        el.querySelector('.cn-doc-file-progress > i').style.width = '100%';
        // ★ 2026-10-14：操作码中文化（后端下发 overwrite→created / append→appended / delete→deleted / changed，
        //   原实现把英文码直接上屏；lineNumber=0 是终态快照的合法值，改显式 >0 判定，不再靠 falsy 兜底）
        var OP_LABEL = { created: '新建', appended: '追加', deleted: '删除', changed: '更新', overwrite: '覆盖' };
        el.querySelector('.cn-doc-file-meta').textContent =
            (OP_LABEL[d.operation] || d.operation || '写入') +
            (d.lineNumber != null && d.lineNumber > 0 ? ' L' + d.lineNumber : '') +
            (d.totalChanges != null ? ' (' + d.totalChanges + ' 处)' : '');
        // ★ R3-10：展示写入内容**预览**（过程性：截断展示 + 可观测提示；原实现只给元信息，无法核对写入结果）
        var prev = el.querySelector('.cn-doc-file-preview');
        if (!prev) {
            prev = document.createElement('div');
            prev.className = 'cn-doc-file-preview';
            el.appendChild(prev);
        }
        if (d.content) {
            var t = String(d.content);
            var cap = 300;
            prev.textContent = t.length > cap ? (t.slice(0, cap) + '…') : t;
            prev.title = (d.contentTotalLength != null
                ? ('总长 ' + d.contentTotalLength + ' 字符' + (d.contentTruncated ? '（已截断展示）' : ''))
                : '');
            prev.style.display = 'block';
        } else {
            prev.style.display = 'none';
        }
        return this;
    };

    DocPanel.prototype.docCount = function () { return this._order.length; };

    /** ★ R3-12：清理文件行（会话切换时调用；原 `_files` 只增不删 → 长会话持续增长） */
    DocPanel.prototype.clearFiles = function () {
        var self = this;
        if (this._files) {
            Object.keys(this._files).forEach(function (k) {
                var el = self._files[k];
                if (el && el.parentElement) el.remove();
            });
        }
        this._files = {};
        return this;
    };

    /**
     * ★ 2026-10-17（SSE 重放）：清空**视图块**（docview_render 产出的文档/图表/SVG 块）。
     *
     * <p>用途：切换会话或整段历史重建前调用 —— 视图块属于会话内的运行时产物，
     * 不随 `/messages` 历史持久化；清空后由 `App#replayDocViews` 按会话重放补齐，
     * 避免"上一会话的图表串显到当前会话"与重复叠加。</p>
     */
    DocPanel.prototype.clearViews = function () {
        var self = this;
        if (this._order) {
            this._order.forEach(function (k) {
                var rec = self._docs[k];
                if (rec && rec.el && rec.el.parentElement) rec.el.remove();
            });
        }
        this._docs = {};
        this._order = [];
        return this;
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.ToolCard = ToolCard;
    global.ChatNext.AgentView = AgentView;
    global.ChatNext.DocPanel = DocPanel;
})(window);
