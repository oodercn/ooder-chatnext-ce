/**
 * chatnext/ui/ConfirmBar.js — HUMAN 确认横幅（设计 §B2 唯一渲染出口）
 *
 * 订阅 HumanStore，按节点类型渲染不同交互体：
 *   CONFIRM/APPROVAL → **服务端操作栏**（`availableOperations` + `operationPermissions`，Q1 单源）
 *   CHOICE           → 选项按钮
 *   INPUT            → 文本输入 + 提交
 *   FILE_UPLOAD      → 拖拽/选择文件 + 上传并审查
 * 状态驱动：节点状态变化即整体重渲染**当前节点**（只动本容器，不影响消息区）。
 *
 * ★ Q1（批次 A，2026-09-12）：A2P **操作栏单源** —— 原「本地固定 确认/取消」分支已删除，
 *   操作一律由服务端 `availableOperations`（富对象 `{code,label,icon}`）+ `operationPermissions`
 *   （`available===false` → 禁用 + 原因）驱动，提交交 `options.onOperation`（App 按操作码分流端点）。
 *
 * ★ R2-8 超时倒计时（对齐旧 `_startApprovalCountdown`/`_startMicroCountdown` 的**可视化**）：
 *   - 文案区分：可自动通过者「N 秒后自动继续」，其余「N 秒后超时（需人工处理）」
 *   - 进度条复用 `.rad-interact-countdown*`（绿/黄/红三档）
 *   - **到期行为遵守硬约束**：FILE_UPLOAD/INPUT/APPROVAL/critical 永不自动提交，仅置 EXPIRED 并展示"已失效"
 *     （旧实现到期自动 `CONFIRM`，与此硬约束冲突，故此处以硬约束为准）
 */
(function (global) {
    'use strict';

    /**
     * ★★★ 2026-09-28（生产缺陷修复）：**文本字段一律走查询串**，不要放进 multipart 表单 part。
     *
     * 根因（8014 实测）：「选择公司」后上传银行流水报
     * `业务数据日报模板匹配失败：公司「æ²³åä¸°éç½ç»ç§ææéå¬å¸」`（HTTP 400）——
     * 这是 UTF-8 字节被按 ISO-8859-1 解码的典型乱码。Tomcat 对 multipart 的**文本 part 固定按
     * ISO-8859-1 解码**：`server.servlet.encoding.force=true`（已注入）与 part 自带
     * `charset=UTF-8`（已实测）**均不生效**；而**查询串**按容器 URI 编码（UTF-8）解码 → 正确。
     * ⇒ 带中文的 `accountName`/`company`/`fileName` 等必须走查询串。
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

    function ConfirmBar(container, humanStore, options, handlers) {
        this.el = container;
        this.store = humanStore;
        this.options = options || {};
        this.h = handlers || {};
        this._slotFiles = [];        // ★ 2026-09-23：本门**已上传**文件（服务端账本口径 + 刚上传的乐观项）
        this._slotReceived = null;   // 服务端回读的"已收到"数（null=未回读 → 回落节点下发值）
        this._pendingFiles = [];     // 上传失败的文件（「上传并审查」按钮重试用）
        this._filesKey = '';         // ★ 2026-09-23：已上传列表所属上传门（换门即清空）
        /**
         * ★ 2026-09-28：本门**上传成功**标记（键=门 key）。
         *   背景：`_refreshSlot` 以服务端槽位账本为权威，而 tax/ir/la/vf/reimburse 等场景的上传端点
         *   **不写槽位账本**（`GET /api/attachment/slot-files` 恒返回 `files:[]`）⇒ 空账本会清空
         *   `_slotFiles` 的乐观项，`_confirmAndResume` 随即判「未选择文件」直接 return，
         *   「上传并分析」按钮点了不提交人工门 ⇒ 门挂到超时（实测：税负分析上传 200 成功、产物已推，
         *   但从未发出 `/api/studio/chat/confirm`）。
         *   本标记与账本口径解耦：**本门确实上传成功过** → 允许提交续跑。
         */
        this._uploadedKeys = {};
        this._busy = false;          // 上传/删除进行中（防并发重复提交）
        this._suppressSlotEvent = false;  // 自身广播槽位事件时置位（避免自处理造成重复回读）
        this._dropBound = false;     // ★ 2026-09-23：横幅根节点级拖拽落区是否已绑定（一次性）
        this._cdTimer = null;
        this._expiredKey = '';
        this._expiredTimer = null;
        this._expEl = null;          // ★ R2-8：超时提示独立位
        var self = this;
        if (this.store) this.store.on(function () { self.render(); });
        /**
         * ★ 2026-09-23（列表/角标同源）：**任一上传链**（本横幅 / 对话框拖拽 / 输入区附件条）
         *   成功上传槽位后都会广播 `chatnext:attachment-slot-changed` → 本横幅回读服务端槽位。
         *   否则从输入区上传的文件不会出现在横幅列表里，用户看到"传了但列表空"。
         */
        if (global.document && global.document.addEventListener) {
            global.document.addEventListener('chatnext:attachment-slot-changed', function () {
                if (self._suppressSlotEvent) return;   // 自己广播的（已自行回读）→ 跳过，避免重复请求
                self._refreshSlot(self._uploadNode());
            });
        }
        this.render();
    }

    ConfirmBar.prototype.render = function () {
        if (!this.el) return this;
        this._checkExpired();                       // ★ R2-8：独立提示位先行（不受当前待确认节点占用影响）
        // ★ R2-9：只读协作（reader）不展示确认交互
        if (this.options.readonly && this.options.readonly()) {
            this._stopCountdown();
            this.el.style.display = 'none'; this.el.innerHTML = ''; return this;
        }
        var convoId = this.options.currentConvoId ? this.options.currentConvoId() : '';
        var node = this.store ? (this.store.currentFor ? this.store.currentFor(convoId) : this.store.current()) : null;
        if (!node) {
            this._stopCountdown();
            this.el.style.display = 'none'; this.el.innerHTML = ''; return this;
        }
        if (node.state !== 'PENDING' && node.state !== 'SUBMITTING') {
            this._stopCountdown();
            this.el.style.display = 'none'; this.el.innerHTML = ''; return this;
        }
        // 注：此处**不得** clearTimeout(_expiredTimer) —— 失效提示的 4s 收起定时器由 _showExpired 独占，
        //    若在此清除，存在其它 PENDING 节点占位时提示将永不收起（实测缺陷，2026-09-11）
        this.el.style.display = 'block';
        this.el.innerHTML = this._html(node);
        this._bind(node);
        // ★★★ 2026-09-23（用户实测：拖入/选择文件后列表仍显示"未上传"）：**上传态跨重渲染恢复**。
        //   本组件订阅 HumanStore —— 任一人工事件（如服务端随上传回推的 attachmentsProgress）都会
        //   `render()` 重建整段 innerHTML，而 `#cn-filelist` 的文本只由 `_pick` 写过一次 ⇒ 重建后即为空。
        //   现口径：列表与角标一律由**状态**重放（`_slotFiles` / `_slotReceived`），不再"只写一次 DOM"。
        this._renderFiles(node);
        this._renderProgress(node);
        /**
         * ★★★ 2026-09-23：FILE_UPLOAD 横幅每次渲染都**回读服务端槽位**（异步补齐）。
         *   必要性：服务端每次推送的 `confirmId` 带时间戳（`cfm_<scene>_<ts>`）⇒ 同一道门的
         *   **key 会变**；若本地列表只认 key，一旦服务端换了 confirmId 列表就会被清空（假性"未上传"）。
         *   统一以**流程账本**（pid 维度）为准即可自愈：列表/角标永远等于服务端"已收到"的真实集合。
         */
        if (node.type === 'FILE_UPLOAD' || node.confirmType === 'FILE_UPLOAD') {
            this._refreshSlot(node);
        }
        this._startCountdown(node);
        return this;
    };

    /**
     * ★★★ 文案修复(2026-09-28)：上传门按钮文案**按流程语义**给出，不再统一「上传并审查」。
     *
     * <p>缺陷：6 个财务流程的上传门共用硬编码「上传并审查」——对「业务数据日报/税负分析/往来挂账」
     * 等场景语义不符（它们的后置动作是解析/对账/分析/检查/生成凭证，而非"审查"）。</p>
     *
     * <p>取值优先级：① 服务端载荷 `uploadButtonText`（可覆盖）→ ② 按锚点 `activityId` 的流程前缀
     * （D3/D9 修复后已随门下发）→ ③ 按 `uploadUrl` 兜底 → ④ 通用「上传并继续」。</p>
     */
    ConfirmBar.prototype._uploadLabel = function (n) {
        if (n && n.uploadButtonText) return String(n.uploadButtonText);
        var key = String((n && (n.activityId || n.uploadUrl)) || '');
        var map = [
            ['bank-statement', '上传并转换'],
            ['invoice-receipt', '上传并对账'],
            ['tax-burden', '上传并分析'],
            ['ledger-aging', '上传并检查'],
            ['voucher-fill', '上传并生成凭证'],
            ['reimburse-pay', '上传并生成支付单']
        ];
        for (var i = 0; i < map.length; i++) {
            if (key.indexOf(map[i][0]) >= 0) return map[i][1];
        }
        return '上传并继续';
    };

    ConfirmBar.prototype._html = function (n) {
        // ★ Q15/Q16（批次 B）：红线（强制人工）与例外介入（错误恢复）在卡片上**一眼可辨**
        var badge = n.critical
            ? '<span class="rad-interact-level-badge cn-badge-redline"><i class="ri-shield-star-line"></i> 强制人工</span>'
            : (n.humanMode === 'EXCEPTION_INTERVENTION'
                ? '<span class="rad-interact-level-badge cn-badge-exception"><i class="ri-error-warning-line"></i> 例外介入</span>'
                : '<span class="rad-interact-level-badge">需要确认</span>');
        var head = '<div class="rad-interact-header">' + badge +
            '<span class="rad-interact-phase"><i class="ri-flow-chart"></i> ' +
            this._esc(n.displayName || n.phase || '通用') + '</span></div>';
        var msg = '<div class="rad-interact-message" title="' + this._attr(n.message || '是否继续执行？') + '">' +
            this._esc(n.message || '是否继续执行？') + '</div>';
        // ★ 2026-10-28（用户口径）：**不再展示「命中财务红线…」依据行**。
        //   背景：确认条上同时有「强制人工」红色角标 + 「🔴 命中财务红线（金额/对外承诺），须人工确认后继续」
        //   两处重复强调，业务反馈冗余。此处只去掉**展示文案**；`critical` 语义不变 ——
        //   仍由前端短路自动放行、后端 C18 红线求值照常生效（严禁把展示调整当成关闭红线）。
        var body = '';
        // ★ 2026-09-26（紧凑化）：动作按钮不再各占一行，统一收进底部尾行（倒计时在左、按钮右对齐），
        //   与 trae-code 对话内确认条一致；无动作的节点（服务端操作栏自带按钮）尾行只放倒计时。
        var acts = '';

        if (n.type === 'FILE_UPLOAD') {
            /**
             * ★★★ 2026-09-23（拖动即上传）：**附件进度角标**（`#cn-ap`）。
             *   初值取服务端随本节点下发的 `attachmentsProgress{required,received}`；
             *   之后每次"上传成功/删除成功"由 `_refreshSlot()` 回读
             *   `GET /api/attachment/slot-files` 的**服务端账本口径**覆盖 ——
             *   否则拖入即上传后角标停在旧值，与文件列表互相矛盾（用户实测缺陷）。
             *   样式内联，避免依赖 css 版本缓存。
             */
            body += '<div class="cn-attach-progress" id="cn-ap" style="display:none"></div>';
            /**
             * ★ 2026-09-26（紧凑化）：大虚线拖拽区（图标 36px / 上下 28px 内边距 / 三段文案）
             *   改为**单行附件条**：图标 + "拖拽或点击选择文件" + 右侧"支持 …"。
             *   原「拖入即上传、不自动推进流程」的说明不删，移入 `title` 悬浮说明（避免撑高卡片）。
             */
            body += '<div class="rad-interact-upload-area">' +
                '<div class="rad-interact-upload-dropzone" id="cn-drop" title="' +
                  this._attr('拖入或选择即上传到本流程（不会自动推进流程），确认无误后再点「' + this._uploadLabel(n) + '」') + '">' +
                  '<i class="ri-attachment-2 rad-interact-upload-icon"></i>' +
                  '<span class="rad-interact-upload-text">拖拽或点击选择文件</span>' +
                  '<span class="rad-interact-upload-hint">支持 ' + this._esc(n.acceptTypes || '常见文档') + '</span>' +
                  '<input type="file" class="rad-interact-file-input" id="cn-file" multiple style="display:none;">' +
                '</div>' +
                '<div class="rad-interact-upload-filelist" id="cn-filelist"></div>' +
              '</div>';
            acts = '<button class="rad-interact-btn-confirm rad-interact-btn-upload" data-act="upload"><i class="ri-check-line"></i> ' + this._esc(this._uploadLabel(n)) + '</button>';
            /**
             * ★ 2026-09-28：业财对账「回填回款时间」支持**跳过上传** ——
             *   不选文件直接回填，回款匹配源自动关联**已入库的业务数据日报/银行流水**
             *   （后端 `InvoiceReceiptConvertService.fillBackOnly`）。
             * ★ 2026-10-23：凭证引擎同样支持**跳过上传** —— 当月未开票（无开票明细）时，
             *   直接按有成单据 + 已入库业务数据日报银行流水生成凭证（后端 `VoucherFillConvertService.process` autoFetch）。
             */
            if (this._autoAssociateSupported(n)) {
                var skipScene = this._skipUploadScene(n);
                var skipLabel = skipScene === 'voucher-fill'
                    ? '跳过上传 · 拉取有成数据生成凭证'
                    : '跳过上传 · 自动关联业务数据日报';
                var skipTitle = skipScene === 'voucher-fill'
                    ? '不传文件，直接按有成单据与已入库业务数据日报银行流水生成凭证（当月未开票亦可）'
                    : '不传文件，直接按已入库的业务数据日报回填回款时间';
                acts += '<button class="rad-interact-btn-confirm" data-act="skip-upload"'
                    + ' style="background:transparent;color:var(--ood-primary,#3b82f6);border:1px solid var(--ood-border,#d0d7e2)"'
                    + ' title="' + this._attr(skipTitle) + '"><i class="ri-links-line"></i> ' + this._esc(skipLabel) + '</button>';
            }
            acts += '<button class="rad-interact-btn-reject" data-act="cancel"><i class="ri-close-line"></i> 取消</button>';
        } else if (n.type === 'CHOICE' || this._optionsFallback(n)) {
            // ★ 2026-11-05：防御非数组 options（HumanStore 已归一，此处兜底避免整卡渲染中断）
            var opts = Array.isArray(n.options) ? n.options : [];
            body += '<div class="rad-interact-options">' + opts.map(function (o, i) {
                var label = typeof o === 'string' ? o : (o.label || o.text || o.value || '');
                var val = typeof o === 'string' ? o : (o.value || o.code || label);
                /**
                 * ★★★ 2026-09-23（用户要求）：**「下载类」选项直接落文件**（不发会话文本）。
                 *   服务端把 `nextActions` 里 `act=download` 的项连 `url` 一起下发 →
                 *   点击即走隐藏 iframe 下载（`ChatNext.Download`），不产生"下载XX"这种无意义提问。
                 */
                var isDl = (typeof o === 'object') && o && String(o.act || '').toLowerCase() === 'download';
                // ★ 2026-09-26（紧凑化）：选项由「多行卡 + 假单选圆圈」改为**单行行项 + 右侧 chevron**
                //   （点击即提交，无"选中态"语义，圆圈会误导为单选组）。
                var arrow = '<i class="ri-arrow-right-s-line rad-interact-option-arrow"></i>';
                if (isDl && o.url) {
                    return '<button class="rad-interact-option rad-interact-option-download" data-act="download"'
                        + ' data-url="' + this._attr(o.url) + '" data-value="' + this._attr(val) + '">'
                        + '<span class="rad-interact-option-label">' + this._esc(label) + '</span>' + arrow + '</button>';
                }
                return '<button class="rad-interact-option" data-act="choice" data-value="' + this._attr(val) + '">'
                    + '<span class="rad-interact-option-label">' + this._esc(label) + '</span>' + arrow + '</button>';
            }, this).join('') + '</div>';
            acts = '<button class="rad-interact-btn-reject" data-act="cancel"><i class="ri-close-line"></i> 取消</button>';
        } else if (n.type === 'INPUT') {
            body += '<div class="rad-interact-input-wrap"><input class="rad-interact-input-field" id="cn-input" placeholder="请输入..."></div>';
            acts = '<button class="rad-interact-btn-confirm" data-act="input"><i class="ri-check-line"></i> 提交</button>' +
                '<button class="rad-interact-btn-reject" data-act="cancel"><i class="ri-close-line"></i> 取消</button>';
        } else {
            // ★ Q1（批次 A，2026-09-12）：A2P 操作栏**单源** —— 由服务端 `availableOperations` +
            //   `operationPermissions` 渲染（`HumanStore.operationsOf`）。
            //   删除原「本地固定 确认/取消」分支：服务端不下发即不出现（§11.7 验收口径 3）。
            body += this._operationBar(n);
        }
        // ★ 2026-09-26：尾行 = 倒计时（左）+ 动作按钮（右）；无动作节点只渲染倒计时。
        var foot = acts
            ? '<div class="rad-interact-foot">' + this._countdownHtml(n) +
              '<div class="rad-interact-actions">' + acts + '</div></div>'
            : this._countdownHtml(n);
        return '<div class="rad-chat-confirm-bar-content" data-confirm-id="' + this._attr(n.confirmId) + '">' +
               '<div class="rad-interact-approval">' + head + msg + body + foot + '</div></div>';
    };

    /**
     * ★ Q1：操作栏（服务端单源）
     * 数据来源：`node.operations`（服务端 `availableOperations` 富对象/字符串双形态）
     *          + `node.operationPermissions`（`available===false` → 禁用 + 原因）
     * 说明：无操作数据时**不渲染任何按钮**（禁止本地兜底），仅提示来源缺失；
     *      唯一例外是 `human_confirm` 工具型确认（按其工具契约给「确认/取消」，见 `_operationBar`）。
     */
    /**
     * ★ 2026-11-28（TODO-15）：**CONFIRM 门只有 options、没有可用操作**时的兜底渲染。
     *
     * <p>实证（dev 域 module-build 的「质量闸门」）：服务端 human_confirm 事件带
     * `confirmType=CONFIRM` + `options=[确认使用, 重新选择]`，但前端节点 `operations` 为空
     * ⇒ 走通用操作栏分支，只显示"服务端未下发可用操作（availableOperations 为空）"，
     * 用户没有任何可点按钮，流程永久停在该门（180s 后 FLOW_STALLED）。</p>
     *
     * <p>口径：**有选项就按选项渲染**（与 CHOICE 同一提交链：operation=选项值），
     * 仅当节点既无 operations 又无 options 时才保留"来源缺失"提示。</p>
     */
    ConfirmBar.prototype._optionsFallback = function (n) {
        if (!n) return false;
        var opts = n.options;
        if (!opts || !(opts.length > 0)) return false;
        var ops = (this.store && this.store.operationsOf) ? this.store.operationsOf(n) : [];
        return !ops.length;
    };

    ConfirmBar.prototype._operationBar = function (n) {
        var ops = this.store && this.store.operationsOf ? this.store.operationsOf(n) : [];
        /**
         * ★★★ 2026-10-28（业务侧实测：「推送不了个人信息」）：
         *   `human_confirm` **工具**事件（钉钉推送预览等 FC-Loop 确认）不属于流程人工门，
         *   服务端不下发 `availableOperations` → 旧逻辑只渲染「服务端未下发可用操作」，
         *   用户没有"确认"按钮 → 120s 后 AUTO_REJECT → 消息永远发不出去。
         *
         *   现口径：**仅对工具型确认**按其工具契约补「确认 / 取消」两项（不臆造业务操作；
         *   流程人工门仍严格单源）。`SEND`/`TERMINATE` 未在 humanOps 注册 → App 走
         *   HumanStore 续跑链；工具确认在 `App#_submitConfirm` 中路由到 `/build-confirm`
         *   （唤醒 BuildConfirmManager），流程门仍走 `/confirm`。
         */
        if (!ops.length && this._isToolConfirm(n)) {
            ops = [
                { code: 'SEND', label: '确认', icon: 'ri-check-line', available: true },
                { code: 'TERMINATE', label: '取消', icon: 'ri-close-line', available: true }
            ];
        }
        if (!ops.length) {
            return '<div class="cn-op-empty">服务端未下发可用操作（availableOperations 为空）</div>';
        }
        var self = this;
        var html = '<div class="cn-op-bar rad-chat-flow-activity-human-ops">';
        ops.forEach(function (op) {
            var title = op.available ? op.label : (op.label + '（' + (op.reason || '不可用') + '）');
            html += '<button class="rad-human-op-btn' + (op.available ? '' : ' rad-human-op-disabled') + '"' +
                    (op.available ? '' : ' disabled="disabled"') +
                    ' data-op="' + self._attr(op.code) + '"' +
                    ' title="' + self._attr(title) + '">' +
                    '<i class="' + self._attr(op.icon) + '"></i> ' +
                    '<span class="rad-human-op-label">' + self._esc(op.label) + '</span></button>';
        });
        html += '</div>';
        // ★ B 深挖 / Q6（2026-09-12）：RETURN/ROUTE_TO 的目标候选（服务端 `routeOptions`，
        //   回退取 BACKWARD、路由取 FORWARD）；无候选则不渲染，目标由服务端按定义推断。
        html += this._targetSelect(n, ops);
        if (this._needReason(ops)) {
            html += '<div class="cn-op-reason"><input class="cn-op-reason-input" id="cn-op-reason"' +
                    ' placeholder="处理意见（将写入会话决策记录）"/></div>';
        }
        return html;
    };

    /**
     * 是否 **工具型确认**（LLM 调 `human_confirm` 工具，如钉钉推送预览）——
     * 与流程人工门区分：前者按 `/build-confirm` 唤醒，后者按 processInstId 走 `/confirm`。
     */
    ConfirmBar.prototype._isToolConfirm = function (n) {
        var raw = n && n.raw;
        return !!(raw && String(raw.toolName || '') === 'human_confirm');
    };

    /**
     * ★ Q6：退回/路由**目标选择器**（单一 select，按 `操作码|activityId` 编码；仅当服务端下发候选时出现）
     * 数据源：`HumanStore.routeTargets(node, opCode)`（`HumanBehaviorKeys.ROUTE_OPTIONS`）。
     */
    ConfirmBar.prototype._targetSelect = function (n, ops) {
        var self = this;
        var items = [];
        ops.forEach(function (o) {
            if (!o.available || (o.code !== 'RETURN' && o.code !== 'ROUTE_TO')) return;
            var list = (self.store && self.store.routeTargets) ? self.store.routeTargets(n, o.code) : [];
            list.forEach(function (t) {
                items.push({ code: o.code, activityId: t.activityId, displayName: t.displayName, isDefault: t.isDefault });
            });
        });
        if (!items.length) return '';
        var html = '<div class="cn-op-target"><label class="cn-op-target-label">目标环节</label>' +
                   '<select class="cn-op-target-select" id="cn-op-target">';
        items.forEach(function (it, i) {
            html += '<option value="' + self._attr(it.code + '|' + it.activityId) + '"' + (i === 0 ? ' selected' : '') + '>' +
                self._esc((it.code === 'RETURN' ? '退回 → ' : '路由 → ') + it.displayName) + '</option>';
        });
        return html + '</select></div>';
    };

    /** ★ Q1：是否展示「处理意见」输入（仅 APPROVE/RETURN/INTERVENE_EXCEPTION 需要 reason） */
    ConfirmBar.prototype._needReason = function (ops) {
        var need = (this.store && this.store.constructor && this.store.constructor.REASON_OPS) || [];
        return ops.some(function (o) { return o.available && need.indexOf(o.code) >= 0; });
    };

    /**
     * ★ R2-8：倒计时块（仅 PENDING 渲染）
     * 注：可自动通过者（flash + 非 critical + 非 NEVER_AUTO）在 `receive()` 时即流转出 PENDING，
     *     不会停留在此处，故文案固定为"超时"口径。
     */
    ConfirmBar.prototype._countdownHtml = function (n) {
        if (n.state !== 'PENDING') return '';
        /**
         * ★★★ 2026-09-23（用户要求）：**下一步选择卡不显示倒计时**。
         *   此类卡不是流程门（服务端 `noTimeout=true`，如任务完成后的"下一步操作"），
         *   显示"N 秒后超时（需人工处理）"会让用户误以为任务要失败。
         */
        if (n.noTimeout) return '';
        /**
         * ★ 2026-11-21（倒计时口径修复）：服务端未显式下发 timeout 时（`timeoutDeclared=false`），
         *   不再用前端 30 分钟默认值渲染“N 秒后超时”——实测卡片显示 1781 秒，与事件/流程定义不一致。
         *   改为只陈述“等待人工处理”，具体时限以流程定义为准，避免误导用户的时间决策。
         */
        if (n.timeoutDeclared === false) {
            return '<div class="rad-interact-countdown">' +
                '<span class="rad-interact-countdown-text">等待人工处理（超时时间以流程定义为准）</span>' +
              '</div>';
        }
        var remain = this.store && this.store.remainMs ? this.store.remainMs(n) : 0;
        if (remain <= 0) return '';
        return '<div class="rad-interact-countdown">' +
            '<span class="rad-interact-countdown-text">' + this._countdownText(n, Math.ceil(remain / 1000)) + '</span>' +
            '<div class="rad-interact-countdown-bar"><div class="rad-interact-countdown-fill"></div></div>' +
          '</div>';
    };

    /**
     * ★ B 深挖（2026-09-12）：超时文案按服务端策略区分（`fallbackStrategy` = config.timeoutPolicy）
     *   - `ESCALATE_HUMAN` → 明确"升级人工例外介入，不会自动放行"（消除"到点自动继续"的误解）
     *   - 其余/未声明 → 通用"需人工处理"
     */
    ConfirmBar.prototype._countdownText = function (n, sec) {
        var fb = String((n && n.fallbackStrategy) || '').toUpperCase();
        if (fb === 'ESCALATE_HUMAN') return sec + ' 秒后超时 → 升级人工例外介入（不会自动放行）';
        return sec + ' 秒后超时（需人工处理）';
    };

    /** ★ R2-8：1s 心跳（只改文本与进度条，不重建 DOM） */
    ConfirmBar.prototype._startCountdown = function (node) {
        var self = this;
        this._stopCountdown();
        if (!node) return this;
        // ★ 2026-11-21：服务端未声明 timeout 时不启动秒级倒计时（静态文案，避免被 tick 覆盖成默认 30 分钟）。
        if (node.timeoutDeclared === false) return this;
        var total = this.store && this.store.timeoutMs ? this.store.timeoutMs(node) : 1800000;   // ★ B 深挖：节点级超时
        var tick = function () {
            var txtEl = self.el.querySelector('.rad-interact-countdown-text');
            var fillEl = self.el.querySelector('.rad-interact-countdown-fill');
            if (!txtEl && !fillEl) { self._stopCountdown(); return; }
            var ms = self.store.remainMs ? self.store.remainMs(node) : 0;
            var sec = Math.max(0, Math.ceil(ms / 1000));
            if (txtEl) txtEl.textContent = self._countdownText(node, sec);
            if (fillEl) {
                var pct = Math.max(0, Math.min(100, (ms / total) * 100));
                fillEl.style.width = pct + '%';
                fillEl.classList.remove('rad-countdown-green', 'rad-countdown-yellow', 'rad-countdown-red');
                fillEl.classList.add(pct > 50 ? 'rad-countdown-green' : (pct > 20 ? 'rad-countdown-yellow' : 'rad-countdown-red'));
            }
            if (ms <= 0) self._stopCountdown();
        };
        tick();
        this._cdTimer = setInterval(tick, 1000);
        return this;
    };

    ConfirmBar.prototype._stopCountdown = function () {
        if (this._cdTimer) { clearInterval(this._cdTimer); this._cdTimer = null; }
        return this;
    };

    /**
     * ★ R2-8：超时失效提示（**独立于确认条**的兄弟节点）
     * 为何独立：确认条同一时刻只能承载"当前待确认节点"，若把失效提示渲染在其中，
     * 多待办并发时会被其它 PENDING 节点抑制（用户看不到失效）。独立位后互不干扰。
     * 展示 4s 后自动收起。
     */
    ConfirmBar.prototype._checkExpired = function () {
        var exp = this.store && this.store.lastExpired ? this.store.lastExpired(Date.now() - 5000) : null;
        if (!exp || this._expiredKey === exp.key) return this;
        this._expiredKey = exp.key;
        this._showExpired(exp);
        return this;
    };

    ConfirmBar.prototype._expiredHost = function () {
        if (this._expEl && this._expEl.parentElement) return this._expEl;
        if (!this.el || !this.el.parentElement) return null;
        var d = document.createElement('div');
        d.className = 'cn-bar-expired';
        d.style.display = 'none';
        this.el.parentElement.insertBefore(d, this.el.nextSibling);
        this._expEl = d;
        return d;
    };

    ConfirmBar.prototype._showExpired = function (n) {
        var self = this;
        console.warn('[ChatNext.ConfirmBar] 确认超时失效: ' + n.key);
        var host = this._expiredHost();
        if (!host) return this;
        var sec = Math.round((this.store.timeoutMs ? this.store.timeoutMs(n) : 1800000) / 1000);   // ★ B 深挖：节点级超时
        host.innerHTML = '<span class="cn-bar-expired-badge">已超时</span>' +
            '<span class="cn-bar-expired-msg">' + this._esc(
                (n.displayName || n.phase || '确认') + ' 已超时未处理（' + sec + ' 秒），本次确认已失效，请重新发起。') + '</span>';
        host.style.display = 'block';
        clearTimeout(this._expiredTimer);
        this._expiredTimer = setTimeout(function () { host.style.display = 'none'; host.innerHTML = ''; }, 4000);
        return this;
    };

    ConfirmBar.prototype._bind = function (n) {
        var self = this;
        var acts = this.el.querySelectorAll('[data-act]');
        Array.prototype.forEach.call(acts, function (btn) {
            btn.addEventListener('click', function () {
                var act = btn.getAttribute('data-act');
                if (act === 'choice') {
                    var choiceVal = btn.getAttribute('data-value');
                    var choiceLabel = (btn.textContent || choiceVal || '').trim();
                    /**
                     * ★★★ 2026-09-23（生产复测：点选后流程停在 LLM_AGENT 节点不动）：
                     *   点选只发 `/confirm`（分支写入 selectedBranch 并 resume 引擎），但引擎 resume 后
                     *   会落在 `agentType=LLM_AGENT` 的**服务活动**上（如 `rp_youcheng_sync`）——
                     *   按引擎契约（`SkillFlowEngine`：LLM_AGENT「由 ChatScene 驱动 FC-Loop」），
                     *   该活动必须再有**一轮场景驱动**才会真正执行；而会话内其它交互（文本、上传）
                     *   天然都会产生一轮聊天请求，**唯独卡片点选不会** ⇒ 流程停在 `running` 零产出。
                     *   现口径：点选成功后续跑一轮（内容=选项文案，等价于用户手输），把流程推到底。
                     */
                    self._submit(n, 'CONFIRM', { operation: choiceVal, selected: choiceVal })
                        .then(function () {
                            if (self.options.onChoiceContinue) {
                                self.options.onChoiceContinue(choiceVal, choiceLabel, n);
                            }
                        })
                        .catch(function () { /* 提交失败已由状态机置 FAILED，不续跑 */ });
                }
                else if (act === 'download') {
                    // ★ 2026-09-23：产出物下载 —— 直接 iframe 落文件，不提交、不产生会话提问
                    var dUrl = btn.getAttribute('data-url');
                    if (global.ChatNext && global.ChatNext.Download && dUrl) {
                        global.ChatNext.Download.download(dUrl, (btn.textContent || '').trim());
                    }
                }
                else if (act === 'input') {
                    var v = (self.el.querySelector('#cn-input') || {}).value || '';
                    if (!v.trim()) return;
                    self._submit(n, 'CONFIRM', { input: v, text: v });
                } else if (act === 'upload') self._confirmAndResume(n);
                else if (act === 'skip-upload') self._skipUploadAndResume(n);
                else if (act === 'cancel') self._submit(n, 'REJECT', {});
            });
        });

        // ★ Q1（批次 A）：服务端操作栏按钮 → 统一操作提交通道
        //   （`options.onOperation(node, opCode, payload)` 由 App 按操作码分流：特殊操作走 /human-op，
        //    SEND/RESUME/PAUSE/TERMINATE 走 human_confirm 续跑链）
        var opBtns = this.el.querySelectorAll('[data-op]');
        Array.prototype.forEach.call(opBtns, function (btn) {
            btn.addEventListener('click', function () {
                if (btn.disabled) return;
                var op = btn.getAttribute('data-op');
                var reasonEl = self.el.querySelector('#cn-op-reason');
                var payload = { reason: reasonEl ? String(reasonEl.value || '').trim() : '' };
                if (op === 'RETURN' || op === 'ROUTE_TO') {
                    // ★ Q6：从服务端 routeOptions 渲染的目标选择器取值（value 编码 `操作码|activityId`）
                    payload.targetActivityId = '';
                    var sel = self.el.querySelector('#cn-op-target');
                    if (sel && sel.value) {
                        var seg = String(sel.value).split('|');
                        if (seg[0] === op) payload.targetActivityId = seg[1] || '';
                    }
                } else if (['SPECIAL_SEND', 'INTERVENE_EXCEPTION'].indexOf(op) >= 0) {
                    // 目标可选：服务端按定义推断（无候选时不臆测）
                    payload.targetActivityId = '';
                }
                btn.disabled = true;
                var p = self.options.onOperation
                    ? self.options.onOperation(n, op, payload)
                    : Promise.reject(new Error('未接入操作提交通道（onOperation）'));
                Promise.resolve(p).then(function () { /* 状态机流转会触发重渲染 */ })
                    .catch(function (e) {
                        btn.disabled = false;
                        self._notice((e && e.message) || '操作失败');
                    });
            });
        });

        // ★★★ 2026-09-23（用户实测：拖到横幅其他位置无反应）：落区从 `#cn-drop` 虚线框**扩到整条横幅**。
        //   原实现只给虚线框绑 drag 事件 —— 拖到横幅标题/说明/文件列表区一律无响应，观感即
        //   "文件拖进来了但列表仍显示未上传"。现改为在横幅根节点（跨重渲染不变）做一次性事件委托，
        //   高亮仍落在 `#cn-drop`；虚线框自身不再绑 drop（避免冒泡后二次接管）。
        var drop = this.el.querySelector('#cn-drop');
        var file = this.el.querySelector('#cn-file');
        if (drop && file) {
            drop.addEventListener('click', function () { file.click(); });
            // ★ 2026-09-23：**选择即上传**（与拖入同口径）——不再"只记下来等按钮"，避免"选了但看起来没上传"。
            file.addEventListener('change', function () {
                self.acceptFiles(file.files, n);
                file.value = '';   // 允许重复选同一文件
            });
        }
        this._bindDrop();
    };

    /**
     * ★ 2026-09-23：整条人工横幅作为拖拽落区（一次性绑定，不随 `_bind` 每次渲染累积监听）。
     * 非 FILE_UPLOAD 横幅（CHOICE/INPUT/操作栏）不接管拖拽，保持浏览器默认行为。
     */
    ConfirmBar.prototype._bindDrop = function () {
        if (this._dropBound || !this.el) return this;
        this._dropBound = true;
        var self = this;
        var zone = function () { return self.el ? self.el.querySelector('#cn-drop') : null; };
        ['dragover', 'dragenter'].forEach(function (ev) {
            self.el.addEventListener(ev, function (e) {
                var z = zone();
                if (!z) return;
                e.preventDefault();
                z.classList.add('dragging');
            });
        });
        self.el.addEventListener('dragleave', function (e) {
            var z = zone();
            if (!z) return;
            // 在横幅内部子元素间移动会连发 dragleave，仅当真正离开横幅时才取消高亮
            if (e.relatedTarget && self.el.contains(e.relatedTarget)) return;
            z.classList.remove('dragging');
        });
        self.el.addEventListener('drop', function (e) {
            var z = zone();
            if (!z) return;
            e.preventDefault();
            z.classList.remove('dragging');
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
                // ★ 2026-09-23：**拖入即上传**（不提交人工门、不驱动流程）
                self.acceptFiles(e.dataTransfer.files, self._uploadNode());
            }
        });
        return this;
    };

    /**
     * ★ 2026-09-23：取「当前会话待处理的 FILE_UPLOAD 人工门」（无则 null）。
     * 优先取渲染中的当前节点（`currentFor`，与 `render()` 同源），否则回退到最近一个 pending 上传门
     * （多门并存时 `currentFor` 可能停在别的人工门上）。
     */
    ConfirmBar.prototype._uploadNode = function () {
        var n = null;
        try {
            var convoId = this.options.currentConvoId ? (this.options.currentConvoId() || '') : '';
            n = this.store ? (this.store.currentFor ? this.store.currentFor(convoId) : this.store.current()) : null;
        } catch (e) { n = null; }
        if (n && (n.type === 'FILE_UPLOAD' || n.confirmType === 'FILE_UPLOAD')) return n;
        var list = [];
        try { list = (this.store && typeof this.store.pending === 'function') ? (this.store.pending() || []) : []; }
        catch (e2) { list = []; }
        for (var i = list.length - 1; i >= 0; i--) {
            var x = list[i];
            if (x && (x.type === 'FILE_UPLOAD' || x.confirmType === 'FILE_UPLOAD')) return x;
        }
        return null;
    };

    /**
     * ★★ 2026-09-23（本次口径：**拖动立即上传，但不驱动流程**）：
     * 「文件进入本横幅」的统一入口 —— 拖入 / 点击选择 / 对话框落区共用。
     *
     * <p>行为：立即把文件 POST 到本门上绑定的场景槽位端点（与「上传并审查」**同链同参**），
     * 但**不 `submit(CONFIRM)`、不 resume 引擎** ⇒ 流程停在原地，推进只由用户显式点
     * 「上传并审查」触发（避免"拖一下就跑了流程"）。</p>
     *
     * @return {boolean} true=已接管（本横幅正在渲染 FILE_UPLOAD 门，文件已开始上传）
     */
    ConfirmBar.prototype.acceptFiles = function (files, node) {
        if (!files || !files.length) return false;
        var n = node || this._uploadNode();
        if (!n) return false;
        if (!this.el || !this.el.querySelector('#cn-drop')) return false;   // 横幅未渲染该门 → 不接管
        this._postFiles(n, files, false);
        return true;
    };

    /** 取会话ID（`options.currentConvoId` 优先，回落节点自带） */
    ConfirmBar.prototype._convId = function (n) {
        var convId = '';
        try { if (typeof this.options.currentConvoId === 'function') convId = this.options.currentConvoId() || ''; }
        catch (e) { /* 忽略：无会话上下文不阻断上传 */ }
        if (!convId && n && n.conversationId) convId = n.conversationId;
        return convId || '';
    };

    /** 解析本门的场景上传端点：① 节点自带 ② confirmId 前缀映射 ③ profile 全局；均无 → 空串 */
    ConfirmBar.prototype._uploadUrlOf = function (n) {
        // ★ 2026-11-05：兼容"归一化节点未带 uploadUrl、但 raw 载荷有"的历史/回读卡片
        var direct = n && (n.uploadUrl || (n.raw && n.raw.uploadUrl));
        return direct || this._uploadUrlByConfirmId(n) || this.options.uploadUrl || '';
    };

    /**
     * 上传文件到本门槽位（**只上传，不提交**）。
     *
     * @param submitAfter true=上传成功后再提交人工门并续跑（「上传并审查」按钮口径）
     */
    ConfirmBar.prototype._postFiles = function (n, files, submitAfter) {
        var self = this;
        var url = this._uploadUrlOf(n);
        if (!url) {
            // ★ T10-6 B1：**不猜端点**（未配置 → 可见提示 + 阻止上传，不回落财务端点、不静默）
            console.warn('[ChatNext.ConfirmBar] 当前入口未配置附件上传端点（profile.uploadUrl 为空），已阻止上传');
            this._notice('当前入口未配置附件上传端点，无法上传附件');
            return this;
        }
        if (this._busy) { this._notice('上传/删除进行中，请稍候'); return this; }
        var list = Array.prototype.slice.call(files || []);
        if (!list.length) { this._notice('请先选择文件'); return this; }

        var fd = new FormData();
        list.forEach(function (f) { fd.append('files', f); });
        // ★★★ 2026-09-28：文本字段改走**查询串**（见 appendQuery 注释：multipart part 中文必乱码）
        var query = {
            confirmId: n.confirmId || '',
            activityId: n.activityId || '',
            processInstId: n.processInstId || '',
            // ★ F16（2026-09-21）：上传必须携带**当前会话ID**（后端 UploadArtifactEventPusher 据此只投本会话，防串流）
            conversationId: this._convId(n)
        };
        // ★ T10-6 B7a(2026-09-16)：附加参数由调用方 profile.formParams() 提供（本组件不认识业务键）
        var extra = null;
        if (typeof this.options.formParams === 'function') {
            try { extra = this.options.formParams(); }
            catch (e) { console.warn('[ChatNext.ConfirmBar] formParams 采集失败: ' + ((e && e.message) || e)); }
        }
        if (extra && typeof extra === 'object') {
            Object.keys(extra).forEach(function (k) {
                var v = extra[k];
                if (v === null || v === undefined || v === '' || typeof v === 'object') return;
                query[k] = v;
            });
        }
        url = appendQuery(url, query);

        this._busy = true;
        this._notice('正在上传 ' + list.length + ' 个文件…');
        var xhr = new XMLHttpRequest();
        xhr.open('POST', url, true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            self._busy = false;
            // ★ 2026-09-14 真机实测：非 2xx 时**必须透出服务端 error/message**（不得只报 HTTP 500）
            var resp = null;
            try { resp = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON 响应 */ }
            var ok = xhr.status >= 200 && xhr.status < 300 && !(resp && resp.success === false);
            if (!ok) {
                var detail = (resp && (resp.error || resp.message)) || '';
                console.error('[ChatNext.ConfirmBar] 上传失败 HTTP ' + xhr.status + (detail ? '：' + detail : ''));
                self._pendingFiles = list;      // 保留供「上传并审查」重试
                self._notice('上传失败（HTTP ' + xhr.status + '）' + (detail ? '：' + detail : ''));
                return;
            }
            self._pendingFiles = [];
            self._uploadedKeys[self._gateKey(n)] = true;   // ★ 2026-09-28：本门已上传成功（不依赖槽位账本）
            // ★ 2026-10-23（用户口径）：凭证以开票明细为准，跨月会生成多份报表 —— 上传回执直接说明原因
            var periodTip = (resp && resp.summary && (resp.summary.periods || []).length > 1)
                ? ('开票明细跨月（' + resp.summary.periods.join('、') + '）⇒ 已按月份生成 '
                    + (resp.summary.outputCount || 0) + ' 份凭证报表，全部计入产出物')
                : '';
            /**
             * ★ 2026-11-27（用户反馈「博睿的回传 没有回传成功的提示」）：
             *   单据回传门（cfm_bank_）上传即转换并回写固定模板，属"回传"动作 ——
             *   必须在会话里留下**持久**的成功回执（横幅 _notice 会被后续人工门渲染冲掉）。
             */
            if (!periodTip && ConfirmBar.isUploadDrivenGate(n) && self.options.onUploaded) {
                var bsCo = (resp && (resp.companyName || resp.company || resp.accountName)) || '';
                var bsNm = (resp && (resp.dailyFileName || resp.downloadFileName)) || '';
                var bsRows = resp && (resp.totalRows != null ? resp.totalRows
                    : (resp.rows && resp.rows.length != null ? resp.rows.length : null));
                var bsMsg = '✅ **回传成功**' + (bsCo ? '（' + bsCo + '）' : '')
                    + (bsNm ? '：' + bsNm : '')
                    + (bsRows != null ? '，本次流水 ' + bsRows + ' 行' : '')
                    + '。已写入该公司固定模板（06 参数/02/03 已同步），历史版本保留可查。';
                try { self.options.onUploaded(bsMsg, resp, n); }
                catch (ue) { console.warn('[ChatNext.ConfirmBar] 回传回执渲染失败: ' + ((ue && ue.message) || ue)); }
            }
            if (periodTip) self._notice(periodTip);
            console.info('[ChatNext.ConfirmBar] 上传成功（未提交人工门）: ' + list.length + ' 个');
            // 乐观加入列表：服务端回读前的即时反馈（随后以账本口径覆盖）
            list.forEach(function (f) {
                self._slotFiles.push({ fileName: f.name, size: f.size, contentHash: '', at: Date.now() });
            });
            self._renderFiles(n);
            self._refreshSlot(n, function (r) {
                if (!submitAfter && !ConfirmBar.isUploadDrivenGate(n)) {
                    self._notifySlotChanged();
                    self._notice('已上传 ' + list.length + ' 个文件'
                        + ((r && typeof r.received === 'number') ? '（本流程已收到 ' + r.received + ' 个）' : '')
                        + (periodTip ? '；' + periodTip : '')
                        + '；确认无误后点「上传并审查」继续。');
                    return;
                }
                // ★「上传并审查」：文件已就绪 → 提交人工门并续跑流程（流程推进的唯一入口）
                if (periodTip) self._notice(periodTip);
                self._submit(n, 'CONFIRM', { uploaded: true, operation: 'RESUME', activityId: n.activityId || '' });
            });
        };
        xhr.send(fd);
        return this;
    };

    /**
     * 「上传并审查」按钮 —— **推进流程的唯一入口**。
     * · 槽位已有文件（拖入/选择即上传已完成）→ 只提交，**不重复上传**（避免二次转换、二次登记）；
     * · 存在上传失败的文件 → 先重传，成功后再提交；
     * · 两者皆无 → 提示先选文件。
     */
    ConfirmBar.prototype._confirmAndResume = function (n) {
        // ★ 2026-09-28：本门**已上传成功**（`_uploadedKeys`）与槽位账本**解耦** ——
        //   非 bank 场景（tax/ir/la/vf/reimburse）上传端点不写槽位账本，账本回读恒空，
        //   若只看 `_slotFiles` 会判「请先选择文件」而永不提交 ⇒ 人工门挂到超时（实测缺陷）。
        if (this._slotFiles.length || this._uploadedKeys[this._gateKey(n)] === true) {
            this._submit(n, 'CONFIRM', { uploaded: true, operation: 'RESUME', activityId: n.activityId || '' });
            return this;
        }
        if (this._pendingFiles.length) { this._postFiles(n, this._pendingFiles, true); return this; }
        this._notice('请先选择文件');
        return this;
    };

    /**
     * 「跳过上传」场景判定 —— 决定按钮文案与后端口径：
     * · `invoice-receipt`（业财对账）：自动关联已入库业务数据日报**回填回款时间**；
     * · `voucher-fill`（凭证引擎）：拉取有成单据 + 已入库银行流水**生成凭证**（当月未开票亦可用）。
     */
    ConfirmBar.prototype._skipUploadScene = function (n) {
        // activityId 可能是短ID（如 vf_upload），须与 uploadUrl 一起判定（下划线归一为连字符）
        // ★ 2026-11-05：同时看归一化节点与原始载荷（历史卡片/不同归一化入口可能只带其中一份）
        var actId = (n && (n.activityId || n.activityInstId)) || (n && n.raw && n.raw.activityId) || '';
        var upUrl = (n && n.uploadUrl) || (n && n.raw && n.raw.uploadUrl) || '';
        var key = String(actId + '|' + upUrl);
        key = key.toLowerCase().replace(/_/g, '-');
        if (key.indexOf('voucher-fill') >= 0) return 'voucher-fill';
        if (key.indexOf('invoice-receipt') >= 0) return 'invoice-receipt';
        return '';
    };

    /**
     * 「跳过上传 · 自动关联」可用性 —— 仅对**支持自动关联**的流程开放。
     * 当前：业财对账（invoice-receipt）「回填回款时间」、凭证引擎（voucher-fill）「拉取有成数据生成凭证」。
     */
    ConfirmBar.prototype._autoAssociateSupported = function (n) {
        return !!this._skipUploadScene(n);
    };

    /**
     * ★ 2026-09-28：「跳过上传 · 自动关联业务数据日报」。
     *
     * <p>不选任何文件，直接以**空请求体**调用上传端点 → 后端走 `fillBackOnly`
     * （台账取上一次产出、回款匹配源自动关联已入库业务数据日报），成功后按与「上传并对账」
     * **同一提交口径**推进人工门。</p>
     *
     * <p>★ 2026-10-23：凭证引擎同理 —— 空请求体 + `autoFetch=true` → 后端
     * `VoucherFillConvertService.process` 自动取数（有成单据 + 业务数据日报银行流水）生成凭证，
     * **当月未开票也能生成**。</p>
     */
    ConfirmBar.prototype._skipUploadAndResume = function (n) {
        var self = this;
        var url = this._uploadUrlOf(n);
        if (!url) { this._notice('当前入口未配置附件上传端点，无法自动关联'); return this; }
        if (this._busy) { this._notice('上传/删除进行中，请稍候'); return this; }
        var isVoucher = this._skipUploadScene(n) === 'voucher-fill';
        var query = {
            confirmId: n.confirmId || '',
            activityId: n.activityId || '',
            processInstId: n.processInstId || '',
            conversationId: this._convId(n),
            autoAssociate: 'true',
            autoFetch: 'true'
        };
        var extra = null;
        if (typeof this.options.formParams === 'function') {
            try { extra = this.options.formParams(); }
            catch (e) { console.warn('[ChatNext.ConfirmBar] formParams 采集失败: ' + ((e && e.message) || e)); }
        }
        if (extra && typeof extra === 'object') {
            Object.keys(extra).forEach(function (k) {
                var v = extra[k];
                if (v === null || v === undefined || v === '' || typeof v === 'object') return;
                query[k] = v;
            });
        }
        url = appendQuery(url, query);

        this._busy = true;
        this._notice(isVoucher ? '正在拉取有成单据与银行流水生成凭证…' : '正在按已入库业务数据日报回填回款时间…');
        var xhr = new XMLHttpRequest();
        xhr.open('POST', url, true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            self._busy = false;
            var resp = null;
            try { resp = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON 响应 */ }
            var ok = xhr.status >= 200 && xhr.status < 300 && !(resp && resp.success === false);
            if (!ok) {
                var detail = (resp && (resp.error || resp.message)) || '';
                console.error('[ChatNext.ConfirmBar] 自动关联失败 HTTP ' + xhr.status + (detail ? '：' + detail : ''));
                self._notice('自动关联失败（HTTP ' + xhr.status + '）' + (detail ? '：' + detail : ''));
                return;
            }
            self._uploadedKeys[self._gateKey(n)] = true;
            if (isVoucher) {
                var sm = (resp && resp.summary) || {};
                var companies = sm.companyCount || 0;
                var vouchers = sm.voucherTotal || 0;
                var periods = sm.periods || [];
                var outputCount = sm.outputCount || 0;
                // ★ 2026-10-23（用户口径）：以开票明细为准；跨月时按月份输出多份报表并说明原因
                var tip = (periods.length > 1)
                    ? ('开票明细跨月（' + periods.join('、') + '）⇒ 已按月份生成 ' + outputCount
                        + ' 份凭证报表（' + vouchers + ' 张凭证），全部计入产出物')
                    : ('已生成 ' + vouchers + ' 张凭证（' + companies + ' 家公司，本期 ' + (periods[0] || '当前月') + '）');
                console.info('[ChatNext.ConfirmBar] 凭证生成完成: ' + tip);
                self._notice(tip);
            } else {
                var filled = (resp && resp.payFills ? resp.payFills.length : 0);
                var src = (resp && resp.receiptSource) || '已入库业务数据日报';
                console.info('[ChatNext.ConfirmBar] 自动关联完成: ' + src + '，回填 ' + filled + ' 条');
                self._notice('已自动关联：' + src + '，回填 ' + filled + ' 条回款时间');
            }
            self._submit(n, 'CONFIRM', { uploaded: true, operation: 'RESUME', activityId: n.activityId || '' });
        };
        xhr.send(null);
        return this;
    };

    /** 人工门 key（`_renderFiles` / `_uploadedKeys` 同一口径，避免两处漂移） */
    ConfirmBar.prototype._gateKey = function (n) { return (n && (n.key || n.confirmId)) || ''; };

    /** 广播「槽位附件已变化」——其它上传链（输入区附件条等）据此让本横幅回读；自身广播时跳过自处理 */
    ConfirmBar.prototype._notifySlotChanged = function () {
        try {
            if (global.document && global.document.dispatchEvent && global.CustomEvent) {
                this._suppressSlotEvent = true;
                global.document.dispatchEvent(new global.CustomEvent('chatnext:attachment-slot-changed'));
                this._suppressSlotEvent = false;
            }
        } catch (e) {
            this._suppressSlotEvent = false;
            console.warn('[ChatNext.ConfirmBar] 槽位变更事件广播失败: ' + ((e && e.message) || e));
        }
        return this;
    };

    /**
     * 回读槽位（**服务端账本口径**）：刷新「已上传文件列表」与「附件 K/N」角标。
     * 端点缺失/失败 → 保留本地口径（不打断用户），仅 WARN。
     */
    ConfirmBar.prototype._refreshSlot = function (n, cb) {
        var self = this;
        var node = n || this._uploadNode();
        var url = '/api/attachment/slot-files?conversationId=' + encodeURIComponent(this._convId(node))
            + '&processInstId=' + encodeURIComponent((node && node.processInstId) || '')
            + '&acceptTypes=' + encodeURIComponent((node && node.acceptTypes) || '');
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var r = null;
            try { r = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON */ }
            var okFiles = r && r.files && typeof r.files.length === 'number';
            if (xhr.status < 200 || xhr.status >= 300 || !r || r.success === false || !okFiles) {
                console.warn('[ChatNext.ConfirmBar] 槽位回读失败（保留本地口径）: HTTP ' + xhr.status);
                if (cb) cb(null);
                return;
            }
            /**
             * ★ 2026-09-28：账本返回**空数组**时，不得清掉"本门确实上传成功"的本地项 ——
             *   非 bank 场景上传端点不写槽位账本（恒 `files:[]`），照抄空账本会同时造成
             *   ①列表空白（用户观感"传了但没传"）②按钮无法推进。账本**有内容**时仍以账本为准。
             */
            if (r.files.length || self._uploadedKeys[self._gateKey(node)] !== true) {
                self._slotFiles = r.files;
            }
            self._slotReceived = (typeof r.received === 'number') ? r.received : r.files.length;
            self._renderFiles(node);
            self._renderProgress(node);
            if (cb) cb(r);
        };
        xhr.send();
        return this;
    };

    /**
     * 渲染「附件 K/N（还缺 M 个）」角标（`#cn-ap`）。
     * `required` 取节点下发值（服务端暂停时告知本槽位要几个）；`received` 优先取回读值、未回读回落节点值
     * —— 两者都取服务端口径，故与本场景 `findMatch` 的判定一致。
     */
    ConfirmBar.prototype._renderProgress = function (n) {
        var box = this.el && this.el.querySelector('#cn-ap');
        if (!box) return this;
        var ap = (n && n.attachmentsProgress) || null;
        var req = ap ? (parseInt(ap.required, 10) || 0) : 0;
        var got = (typeof this._slotReceived === 'number')
            ? this._slotReceived
            : (ap ? (parseInt(ap.received, 10) || 0) : this._slotFiles.length);
        if (req <= 0) { box.style.display = 'none'; box.innerHTML = ''; return this; }
        var miss = Math.max(0, req - got);
        var color = miss > 0 ? '#b45309' : '#15803d';
        var bg = miss > 0 ? '#fffbeb' : '#f0fdf4';
        var border = miss > 0 ? '#fde68a' : '#bbf7d0';
        box.style.cssText = 'display:inline-flex;align-items:center;gap:6px;margin:2px 0 8px;padding:3px 10px;'
            + 'border-radius:12px;font-size:12px;background:' + bg + ';color:' + color + ';border:1px solid ' + border + ';';
        box.innerHTML = '<i class="ri-attachment-2"></i> 附件 ' + got + '/' + req
            + (miss > 0 ? '（还缺 ' + miss + ' 个）' : '（已齐全）');
        return this;
    };

    /**
     * 渲染「已上传文件列表」（单一出口：`_postFiles` / `_refreshSlot` / `render()` 共用）。
     * `node` 为当前渲染节点时先做**归属校验**：换了另一道人工门 → 清空旧列表（避免张冠李戴）。
     * 每行带「删除」按钮：误传可撤回（服务端账本同步移除，见 {@link #removeSlotFile}）。
     */
    ConfirmBar.prototype._renderFiles = function (node) {
        if (node) {
            var key = this._gateKey(node);
            if (this._filesKey !== key) {
                this._slotFiles = [];
                this._slotReceived = null;
                this._filesKey = key;
            }
        }
        var box = this.el && this.el.querySelector('#cn-filelist');
        if (!box) return this;
        if (!this._slotFiles.length) { box.innerHTML = ''; return this; }
        var self = this;
        var html = '';
        for (var i = 0; i < this._slotFiles.length; i++) {
            var f = this._slotFiles[i] || {};
            var size = (typeof f.size === 'number' && f.size > 0) ? ('（' + (f.size / 1024).toFixed(1) + ' KB）') : '';
            html += '<div class="cn-file-row" data-idx="' + i + '" style="display:flex;align-items:center;gap:6px;'
                + 'padding:3px 6px;margin-top:4px;border-radius:6px;background:#f8fafc;font-size:12px;color:#334155;">'
                + '<i class="ri-file-line"></i>'
                + '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'
                + self._esc(f.fileName || '（未命名文件）') + self._esc(size) + '</span>'
                + '<span style="color:#15803d;font-size:11px;">已上传</span>'
                + '<button type="button" class="cn-file-del" data-idx="' + i + '" title="删除该附件（误传撤回）"'
                + ' style="border:none;background:transparent;cursor:pointer;color:#b91c1c;font-size:12px;padding:0 2px;">'
                + '<i class="ri-delete-bin-line"></i></button>'
                + '</div>';
        }
        box.innerHTML = html;
        Array.prototype.forEach.call(box.querySelectorAll('.cn-file-del'), function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                var idx = parseInt(btn.getAttribute('data-idx'), 10);
                self.removeSlotFile(self._slotFiles[idx], node);
            });
        });
        return this;
    };

    /**
     * ★★ 2026-09-23（误传可撤回）：删除一条已上传附件（**服务端账本 + 落盘文件**）并刷新列表/角标。
     * 端点 `POST /api/attachment/slot-remove`（见 `GenericAttachmentController#slotRemove`）——
     * 只删前端列表是不够的：账本才是"本流程是否已有符合要求的附件"的判定源。
     */
    ConfirmBar.prototype.removeSlotFile = function (file, node) {
        if (!file) return this;
        var self = this;
        var n = node || this._uploadNode();
        if (this._busy) { this._notice('上传/删除进行中，请稍候'); return this; }
        var fd = new FormData();
        var removeQuery = {
            conversationId: this._convId(n),
            processInstId: (n && n.processInstId) || '',
            contentHash: file.contentHash || '',
            // ★ 2026-09-28：fileName 可能含中文 → 必须走查询串（multipart part 中文必乱码）
            fileName: file.fileName || ''
        };
        this._busy = true;
        this._notice('正在删除 ' + (file.fileName || '附件') + '…');
        var xhr = new XMLHttpRequest();
        xhr.open('POST', appendQuery('/api/attachment/slot-remove', removeQuery), true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            self._busy = false;
            var r = null;
            try { r = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON */ }
            var ok = xhr.status >= 200 && xhr.status < 300 && r && r.success !== false;
            if (!ok) {
                var detail = (r && (r.error || r.message)) || ('HTTP ' + xhr.status);
                console.error('[ChatNext.ConfirmBar] 附件删除失败: ' + detail);
                self._notice('附件删除失败：' + detail);
                return;
            }
            console.info('[ChatNext.ConfirmBar] 附件已删除: ' + (file.fileName || '') + ' removed=' + r.removed);
            self._refreshSlot(n, function () {
                // ★ 2026-09-28：撤回后本门已无附件 → 同步清掉"已上传成功"标记，避免空提交续跑
                if (!self._slotFiles.length) { try { delete self._uploadedKeys[self._gateKey(n)]; } catch (e) { /* 忽略 */ } }
                self._notifySlotChanged();
                self._notice('已删除附件：' + (file.fileName || '') + '（误传撤回，流程状态不变）');
            });
        };
        xhr.send(fd);
        return this;
    };

    ConfirmBar.prototype._submit = function (n, action, payload) {
        var p;
        try { p = this.store.submit(n, action, payload); }
        catch (e) {
            console.error('[ChatNext.ConfirmBar] submit error', e);
            return Promise.reject(e);
        }
        p.then(function () { /* 状态变化会触发重渲染 */ })
         .catch(function (e) { console.warn('[ChatNext.ConfirmBar] 提交失败（可能是已自动确认）: ' + (e && e.message)); });
        /**
         * ★★★ 2026-09-23（生产复测：点选选项后流程零产出）：
         *   原实现**不返回** Promise ⇒ 调用方 `self._submit(...).then(...)` 读到 undefined →
         *   `TypeError: Cannot read properties of undefined (reading 'then')` →
         *   CHOICE 点选后的"续跑一轮"（`onChoiceContinue`）永不执行 ⇒ 卡片消失、流程停在
         *   `rp_youcheng_sync` 零产出。此处回传 Promise，续跑链才成立。
         */
        return p;
    };

    /**
     * ★★ F17（2026-09-21）：按人工门 `confirmId` 前缀解析**该场景**的上传端点。
     * ★ 2026-09-22：抽为**静态共享**（AttachmentBar 复用，避免两份映射漂移）。
     *
     * <p>后端人工门命名规则为 `cfm_<scene>_<timestamp>`，本方法据此映射到各业务上传端点；
     * 无法判定时返回 null（交由 `profile.uploadUrl` 或"阻止上传并提示"处理，**不猜端点**）。</p>
     */
    ConfirmBar.uploadUrlForNode = function (n) {
        var CID_MAP = {
            cfm_bank_: '/api/bank-statement/upload',
            cfm_ir_:   '/api/invoice-receipt/upload',
            cfm_la_:   '/api/ledger-aging/upload',
            cfm_tax_:  '/api/tax-burden/upload',
            cfm_vf_:   '/api/voucher-fill/upload'
        };
        var cid = (n && n.confirmId) || '';
        for (var k in CID_MAP) { if (cid.indexOf(k) === 0) return CID_MAP[k]; }
        return null;
    };

    ConfirmBar.prototype._uploadUrlByConfirmId = function (n) {
        return ConfirmBar.uploadUrlForNode(n);
    };

    /**
     * ★ 2026-11-24（上传后直接转换生成 · 用户口径）：该业务门（cfm_bank_）**上传成功即推进**，
     *   不再要求用户二次点「上传并审查」；其它场景保持原有两步口径不变。
     *   与 AttachmentBar 的 bankAutoDriven 同一判定口径（按 confirmId 前缀）。
     */
    ConfirmBar.isUploadDrivenGate = function (n) {
        var cid = (n && n.confirmId) || '';
        return cid.indexOf('cfm_bank_') === 0;
    };

    /** 行内提示（替代原生 alert —— 项目硬约束：禁止原生弹窗） */
    ConfirmBar.prototype._notice = function (msg) {
        if (!this.el) return;
        var old = this.el.querySelector('.cn-bar-notice');
        if (old) old.remove();
        var d = document.createElement('div');
        d.className = 'cn-bar-notice';
        d.textContent = msg;
        this.el.appendChild(d);
        var self = this;
        setTimeout(function () { if (d.parentElement) d.remove(); }, 2600);
    };

    ConfirmBar.prototype._esc = function (s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
    ConfirmBar.prototype._attr = function (s) { return String(s == null ? '' : s).replace(/"/g, '&quot;'); };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.ConfirmBar = ConfirmBar;
})(window);
