/**
 * chatnext/App.js — 新架构装配与运行（唯一入口）
 *
 * 装配链：Shell → Stores(EventStore/HumanStore/StreamChannel) → Views → Bus + 10 域 → Transport
 * 数据链：SSE → Transport → Bus → 域(状态+树) → View(键控更新)
 *
 * ★ 本文件不引用任何旧 NlpChatInline*.js；仅复用纯资源（markdown 渲染器、CSS）。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';
    var CN = global.ChatNext;
    var NO_BIZ_TIMEOUT = 120000;   // 业务活性超时（对齐旧行为：120s 无进展提示）

    function App(options) {
        options = options || {};
        this.options = options;
        // ★ T6-1(2026-09-14)：Agent Profile —— 页面级业务配置（行业差异）外置，
        //   优先级：options.profile > window.CHATNEXT_PROFILE > 空对象（回退既有财务默认值）。
        this.profile = options.profile || global.CHATNEXT_PROFILE || {};
        this.conversationId = '';
        this.sessionId = '';
        /**
         * ★ 2026-11-11（P0-B1/B2）：执行闸不再是一个全局布尔。
         *
         * 原实现 `this._busy` 是 App 级单值，且 `send()` 在忙时直接 return —— 而 Composer.send
         * 已先把输入框清空 ⇒ 用户按回车后「输入消失且零反馈」（详见
         * `docs/chatnext-traelike-optimization-plan-20261111.md` §B1）。
         *
         * 现口径：
         *   · `_turn` = 当前**占用执行闸**的那一轮 `{convoId, startedAt}`，同一时刻最多一轮；
         *   · `_isBusy(convoId)` = 该会话是否就是这一轮（会话级判定，供停止按钮/看门狗使用）；
         *   · `_gateBusy()` = 执行闸是否被占用（全局判定，用于入队）；
         *   · 忙时消息进入 `_queue[convoId]`，上屏为「待发送」气泡，本轮结束后自动出队。
         *
         * 为什么仍是"最多一轮"：`Bus` 把 `connected/complete/error/flow_heartbeat` 列为
         * `ALWAYS_DISPATCH`（不受前台门控），两条流并存时终态会串到当前会话。
         * 真正的并行流属于后续项，不在本次范围（方案 §7「不做多列/不并发开流」）。
         */
        this._turn = null;
        this._queue = {};           // convoId -> [item]（忙时入队，绝不丢输入）
        this._queueMax = 5;         // 单会话待发上限（超出丢最旧，保留最新）
        this._intensity = 'flash';
        this._drafts = {};          // ★ R2-6：按会话记忆未发送文本（对齐旧 _draftMap）
        this._readonly = false;     // ★ R2-9：当前会话是否只读协作（mineRole=reader）
        // ★ T10-6 B3(2026-09-15)：页面级插件实例（由 profile.plugins 装配；未声明则为空数组）
        this.plugins = [];
        // ★ T10-6 B7a(2026-09-16)（内核污染 R2）：AI 回复收尾的**通用回调集合** ——
        //   内核只负责"收尾时依次调用"；"收尾时做什么"由注册方（组件/插件）自述，
        //   注册入口 `app.registerAssistantFinished(fn)`，注销用其返回的函数。
        this.assistantFinishedHooks = [];
        // ★ T10-6 B7a(2026-09-16)（内核污染 R5+R11）：统一装配器（装配链唯一出口，懒建见 _makeResolver）
        this.pluginResolver = null;
        // ★ T10-6 B7b(2026-09-16)（内核污染 R3）：**时间轴扩展动作**注册表（[{id,label,icon,title,handler(ctx)}]）
        //   —— 内核只渲染按钮并把 id 回调给注册方；按钮文案/图标/跳转目标全在注册方（插件）
        this.timelineActions = [];
        // ★ T10-6 B7b(2026-09-16)（内核污染 R6）：**人工操作码处理器**注册表（code → {endpoint, pick?, receipt?}）
        this.humanOps = {};
        // ★ T10-6 B7b(2026-09-16)（内核污染 R6）：**待办动作端点**注册表（name → {url, body?, receipt}）
        this.todoActions = {};
        // ★ T10-6 B7b(2026-09-16)（内核污染 R10/R14）：声明式订阅的通用落点（域只按**事件名**分派）
        this.consumers = null;
    }

    /**
     * 当前生效的工作模式。
     * 优先级：options.workMode（实例显式覆盖）> profile.workMode（页面级配置）> business（内置默认）。
     *
     * ★ T16(2026-09-16)：**已降级为派生兼容值** —— 后端以 `entryProfile` 为权威，
     *   并据它反推回填 workMode。前端仍下发本值以兼容未迁移的旧链路，**新代码勿读**。
     */
    App.prototype.profileWorkMode = function () {
        return this.options.workMode || this.profile.workMode || 'business';
    };

    /**
     * ★ T16(2026-09-16) 当前生效的**入口 profile**（会话权威粘性键 / 能力域）。
     *
     * 取值 = `profiles/*.js` 的 `id`（dev-agent / bpm-workbench / bpmview / finance-agent / kb-agent / chat-agent）。
     * 优先级：options.entryProfile（实例显式覆盖）> profile.id（页面级）> ''（后端回退旧 workMode 推导）。
     *
     * 后端权威链：请求显式 > 会话粘性 > 旧 workMode 推导（`StudioChatRouter.applyConversationDefaults`）。
     * 与 `profileWorkMode()` 并存下发直到后端 ~60 处模式读取点迁移完成（strangler 收口）。
     */
    App.prototype.profileEntryProfile = function () {
        return this.options.entryProfile || (this.profile && this.profile.id) || '';
    };

    /**
     * 当前生效的附件上传端点（options > profile）。
     *
     * ★ T10-6 B1(2026-09-15)（职责 9 + 内核污染 R1）：**去掉财务端点兜底**。
     *   原实现在 profile 未配置时兜底为**财务的银行流水上传端点**，即把财务专用端点写进内核 ⇒
     *   软件行业/通用问答/流程抽屉等入口在未配置时也会拿到该端点（点"上传"即打到银行流水接口）。
     *   现语义：**未显式配置即无上传端点**（''），由 `ConfirmBar._upload` 给出可见提示并阻止上传，
     *   不猜端点、不静默。财务页零变化（`profiles/finance-agent.js` 已显式配置该端点）。
     */
    App.prototype.profileUploadUrl = function () {
        return this.options.uploadUrl || this.profile.uploadUrl || '';
    };

    /**
     * ★ M-3(2026-09-16)：**布局锚点自检**（必需锚点缺失 → 显式告警，绝不静默）。
     *
     * 背景：内核的 20+ 处 `shell.el.X` 与各组件内部对 null 容器一律判空（不抛异常），
     *   因此"布局少给一个锚点"的后果是**功能静默消失**（M-2 实测：把 App 放到只有 6 个槽位的
     *   workbench 布局上时，对话区/输入区不报错也不可见）。这里把"必需锚点"显式化：
     *   缺失即 console.error + `#fa-errbar` 可见提示，便于任何新布局在开发期立刻暴露问题。
     * 锚点集合与 `Shell.CHAT_CORE_HTML`（两布局共用）保持一致。
     */
    var REQUIRED_ANCHORS = ['messages', 'taskPanel', 'timeline', 'agent', 'confirmBar',
        'textarea', 'sendBtn', 'stopBtn', 'inputContainer', 'conversations', 'mainTb'];

    App.prototype._checkShellAnchors = function () {
        var shell = this.shell || {};
        var el = shell.el || {};
        var miss = [];
        for (var i = 0; i < REQUIRED_ANCHORS.length; i++) {
            if (!el[REQUIRED_ANCHORS[i]]) miss.push(REQUIRED_ANCHORS[i]);
        }
        if (!miss.length) {
            this._anchorsOk = true;
            console.info('[ChatNext] 布局锚点自检通过（layout=' + (shell.layout || '-') + '）');
            return true;
        }
        this._anchorsOk = false;
        var msg = '布局锚点缺失（layout=' + (shell.layout || '-') + '）：' + miss.join(', ') +
            ' → 对应功能不可用（请检查 Shell 模板与槽位）';
        console.error('[ChatNext] ' + msg);
        try {
            var bar = document.getElementById('fa-errbar');
            if (bar) {
                bar.textContent = (bar.textContent ? bar.textContent + '\n' : '') + '【ChatNext】' + msg;
                bar.classList.add('show');
            }
        } catch (e) { /* 无错误条时仅日志 */ }
        return false;
    };

    /* ============ 启动 ============ */
    App.prototype.start = function () {
        var self = this;
        this.shell = new CN.Shell({ hostId: 'chatnext' }).mount(this.options.hostEl);
        this.shell.show();
        // ★ M-3：锚点自检（缺失不静默；布局由 profile.layout 决定，Shell 内部已做回退）
        this._checkShellAnchors();
        // ★ T10-6 B7a(2026-09-16)：装配器就位（profile 开关 / 依赖脚本 / 挂载点判定唯一出口）
        this._makeResolver();

        // --- stores ---
        this.store = new CN.EventStore();
        this.resolver = new CN.EventTreeResolver();
        this.state = {
            conn: { sessionId: '', at: 0, completed: false, errors: [], infra: '' },
            stream: { count: {}, chars: 0, phase: '' },
            tool: { count: {} },
            flow: { processInstId: '', scene: '', route: '', status: 'idle', steps: [], artifacts: [], pausedMessage: '', pausedSummary: '', startedAt: 0, completedAt: 0 },
            phase: { current: '', trace: [], advanced: 0, closed: 0, summary: null },
            skill: { matched: [], lastResult: null, orchestrate: null, plan: null, progress: null, configResult: null, lastToolResult: null, scene: '', harness: { phase: '', trace: [], lastAt: 0 } },
            agent: { nodes: {}, edges: {}, messages: [] },
            collab: { imShell: null },
            docs: { renders: 0, commands: [], attachments: [], fileProgress: 0, fileChanges: 0, last: null, designer: null },
            // ★ G3-c：工作台域（独立 SSE 通道）
            wb: { todos: {}, notices: [], counts: {}, lastAt: 0 },
            stats: {}
        };

        // --- views ---
        this.messages = new CN.MessageList(this.shell.el.messages, {
            convoId: function () { return self.conversationId; },
            // ★ 2026-09-15：AI 回复行发言人名称（profile.agentName 可配；缺省「财务智能体」）
            agentName: (this.profile && this.profile.agentName) || undefined,
            // ★ T10-6 B7a(2026-09-16)（内核污染 R2）：收尾 → 通用回调集合（内核不解释各回调用途）
            onFinished: function (text) { self._emitAssistantFinished(text); },
            // ★ R2-5：重新生成 = 复用最后一条用户消息重发（对齐旧 _bindMessageActions 的 refresh）
            onRegenerate: function () {
                var last = self.messages.lastUserText();
                if (!last) { console.warn('[ChatNext] 重新生成：未找到上一条用户消息'); return; }
                console.info('[ChatNext] 重新生成：复用最后一条用户消息（len=' + last.length + '）');
                self.send(last, self._intensity);
            },
            // ★ R2-5：点赞/点踩 → POST /api/studio/chat/feedback
            onFeedback: function (type, msgEl) { self._sendFeedback(type, msgEl); }
        });
        this.taskPanel = new CN.TaskPanel(this.shell.el.taskPanel);
        this.timeline = new CN.TimelineTree(this.shell.el.timeline, this.store, {
            // ★ R2-13：时间轴头部流程控制（暂停/恢复/终止）→ /human-op
            onFlowOp: function (op) { self.flowOp(op); },
            // ★ R2-7：检查点面板（会话上下文快照 创建/列表/恢复）
            onCheckpoint: function () { self.openCheckpoints(); },
            // ★ T10-6 B7b(2026-09-16)（内核污染 R3）：时间轴**扩展动作**（通用槽位）——
            //   按钮（文案/图标）来自注册方（`registerTimelineAction`），点击原样回调动作 id；
            //   内核不含任何页面/实例语义（原时间轴上的跳转按钮及其参数拼装已下沉到插件）
            actions: function () { return self.timelineActions; },
            onAction: function (id) { self.runTimelineAction(id); }
        });
        this.toolCard = new CN.ToolCard(this.shell.el.messages, {
            // ★ 2026-11-11（P1-C3）：工具卡执行体徽标取名 —— 与会话参与者 🤖N 复用同一注册表，口径一致。
            //   内部编排管道（local/studio/sa-router/p2a-route）不显示徽标（它们不是"执行体"）；
            //   词典未收录的执行体回落到原始 agentId（可追溯），不写成"业务智能体"这种无信息占位。
            agentName: function (id) {
                var s = String(id || '');
                if (!s || /^(local|studio|sa-router|p2a-route|__default__)$/i.test(s)) return '';
                var n = self._agentDisplayName(s);
                return (n === '业务智能体' || n === '智能体') ? s : n;
            }
        });
        // ★ P1-2/3(2026-09-26)：**产出物横幅**（2026-09-27 起位于输入框上方常驻）—— 与「事件时间轴」并列的底部按钮开关它。
        //   数据源 = `GET /api/studio/chat/artifacts`（服务端合并 flow_artifact 累积 + 产物目录扫描）；
        //   `flow_artifact` 到达时由 FlowDomain 调 `push()` 即时追加（最底部），再节流 `load()` 对齐权威。
        this.artifactBar = new CN.ArtifactBar({
            handlers: {
                artifactCount: function (n) {
                    var b = self.shell.el.artifactBadge;
                    if (!b) return;
                    b.textContent = n > 99 ? '99+' : String(n);
                    b.style.display = n ? '' : 'none';
                }
            }
        });
        if (CN.ArtifactBar && this.shell.el.artifactBar) this.artifactBar.mount(this.shell.el.artifactBar);
        this.docPanel = new CN.DocPanel(this.shell.el.messages, {
            conversationId: function () { return self.conversationId; },
            projectName: function () { return global.currProjectName || ''; },
            // ★ 2026-11-04（P0 能力缺口卡）：卡片按钮把动作写回统一发送通道（等价用户手输）
            onGapAction: function (text) { if (text) self.send(text); },
            // ★ 2026-11-04（P3 独立授权卡）：授权完成/拒绝后继续对话（授权本身直连 REST，不经模型）
            onAuthzAction: function (text) { if (text) self.send(text); }
        });
        // ★ T10-6 B7b(2026-09-16)（内核污染 R10/R14）：原「设计器产出卡」「属性建议卡」的装配点已
        //   下沉为**插件**（`plugins/bpm/DesignerCardPlugin.js` / `plugins/bpm/PropertyCardPlugin.js`）：
        //   插件自述订阅（`subscribes`）、自行经装配器挂载到 `messages` 槽位，并由域按**事件名**分派。
        //   内核不再持有任何具体卡片实例（`ctx.ui.designerCard/propertyCard` 已移除）。
        // ★ T10-6 B3(2026-09-15)：页面级插件装配（通用；profile.plugins 未声明 → 不装配任何插件）
        this.plugins = this.resolvePlugins();
        // ★ T10-6 B7b：插件**声明式订阅**的通用落点（域只按事件名分派；内核不解释任何插件的用途）
        this.consumers = new CN.PluginConsumers({
            log: {
                info: function (m) { try { console.info(m); } catch (e) { } },
                warn: function (m) { try { console.warn(m); } catch (e) { } },
                error: function (m) { try { console.error(m); } catch (e) { } }
            }
        });
        // ★ G3-2 协作渲染：邀请条 + A2A 聚合行
        this.collabView = new CN.CollabView(this.shell.el.messages, {
            // ★ Q8（批次 C，2026-09-12）：接受/拒绝走真实服务端动作（见 _acceptInvite/_rejectInvite）
            onAccept: function (cr) { self._acceptInvite(cr); },
            onReject: function (cr) { self._rejectInvite(cr); }
        });
        // ★ G3-c：工作台待办/协同面板
        this.wbPanel = new CN.WorkbenchPanel(this.shell.el.wb, {
            onCounts: function (c) {
                if (!self.shell.el.wbBadge) return;
                var n = c.open;
                self.shell.el.wbBadge.textContent = n > 99 ? '99+' : String(n);
                self.shell.el.wbBadge.style.display = n ? '' : 'none';
            }
        });
        // ★ P0-4：右侧按需内容抽屉
        // ★ 2026-11-08（改造）：取消常驻页签/导轨，锚点由 WorkspacePanel 在 #cn-ws 内自取；
        //   监控与数据合并为「运行数据」，直接读 App.state / 连接统计（真实运行态，不做假数据）。
        if (CN.WorkspacePanel && this.shell.el.ws) {
            this.workspace = new CN.WorkspacePanel({
                el: this.shell.el.ws,
                trigger: this.shell.el.wsTrigger,
                resizer: this.shell.el.wsResizer,
                closeBtn: this.shell.el.wsClose,
                state: function () { return self.state; },
                conversationId: function () { return self.conversationId; },
                isBusy: function () { return self._isBusy(); },
                connStat: function () {
                    try { return (self.convoStream && self.convoStream.stat) ? self.convoStream.stat() : {}; }
                    catch (e) { return {}; }
                }
            }).mount();
        }
        // ★ T8-1：KB 管理抽屉（知识库列表 / 文档详情 / 检索）—— profile.kbEntry === false 时不装配
        //   数据面只读 /api/v1/knowledge/**；触发按钮显隐与点击绑定见 _bindKb
        // ★ T10-6 B7a(2026-09-16)（内核污染 R11）：装配判定收敛到装配器；告警语义与改造前一致
        //   （启用但依赖脚本缺失才告警，文案原样保留，仅由装配器统一出口告警一次）
        this.kbPanel = this.pluginResolver.mount('kbPanel', {
            flag: 'kbEntry', flagMode: 'default-on',
            ctor: CN.KbPanel, script: 'ui/KbPanel.js', elFirst: true,
            mountPoint: { slot: 'kb-panel' },
            missingMessage: '[ChatNext] profile.kbEntry=true 但 KB 面板未装配（CN.KbPanel 未加载？）',
            options: {
                onClose: function () {
                    if (self.shell.el.kbTrigger) self.shell.el.kbTrigger.classList.remove('active');
                }
            }
        });
        // ★ 2026-09-30：console.ai 统一管理台入口 —— profile.consoleEntry 声明才显示（默认隐藏，其他入口页不受影响）。
        //   用原生 <a target="_blank">（Shell.js 模板内已就位），不在 JS 里 window.open，避免被浏览器弹窗拦截。
        (function () {
            var ce = self.profile && self.profile.consoleEntry;
            var el = document.getElementById('cn-console-trigger');
            if (!ce || !el || !ce.url) return;
            el.setAttribute('href', ce.url);
            el.setAttribute('title', ce.label || 'console.ai 控制台');
            el.style.display = '';
        })();
        // ★ 2026-11-08（改造）：Agent 指标改用工具栏内独立 chip —— AgentView 会清空/隐藏该节点，
        //   若继续指向 #cn-main-tb 会连带把「内容」开关一起清掉（开关必须常驻可见）。
        this.agentView = new CN.AgentView(
            (this.shell.el.mainTb && this.shell.el.mainTb.querySelector('#cn-agent-chip')) || null,
            this.shell.el.agent,
            function () { return self.state; });
        this.convoList = new CN.ConvoList(this.shell.el.conversations, {
            workMode: this.profileWorkMode(),
            entryProfile: this.profileEntryProfile(),   // ★ T16：会话权威粘性键（会话列表按入口隔离）
            // ★ 2026-09-23（财务屏蔽无关选项卡）：按 Agent Profile 的 `tabIds` 白名单裁剪会话一级页签，
            //   未声明的入口页保持全量页签（见 ConvoList._views）。
            tabIds: (this.profile && this.profile.tabIds && this.profile.tabIds.length)
                ? this.profile.tabIds : null,
            /**
             * ★ M-10（流程绑定，2026-09-16）：`options.processDefId()` 返回**当前打开的流程定义ID**。
             * - 新建会话时随 `createConversation` 落库（后端 `CreateConversationRequestDTO.processDefId` 已支持）
             *   ⇒ **一个对话只对应一个流程**（口径：一流程多会话，但会话不跨流程）；
             * - **仅工作台类页面注入**（`bpm-workbench.js`→`bpm-workbench.html`）；其它入口不注入 ⇒ 行为不变。
             */
            processDefId: (typeof this.options.processDefId === 'function') ? this.options.processDefId : null,
            onSelect: function (id) { self.selectConversation(id); },
            onNew: function (c) {
                self.conversationId = c.conversationId;
                self.sessionId = c.conversationId;
                // ★ M-10：记录本条会话绑定的流程（新建时 = 当前打开的流程；provider 未注入则为空）
                self.conversationProcessDefId = (c && c.processDefId) || self._currentProcessDefId();
                self.messages.clear();
                self.welcome.show();
                self._resetFlowState();                        // ★ 2026-10-18：新会话不继承上一会话流程名/步骤
                self._resetAgentState();                       // ★ 2026-11-08（G5）：新会话不继承上一会话协作面板
                try { if (self.confirmBar && self.confirmBar._clearRecover) self.confirmBar._clearRecover(); } catch (e) { /* 非致命 */ }
                if (self.composer) self.composer.value('');    // ★ R2-6：新会话清空输入
                self._syncComposerBusy();                      // ★ 2026-11-11（P0-B2）：新会话无自身轮次
                self._applyReadOnly('owner');                  // ★ R2-9：新会话为本人所有 → 退出只读态
                // ★ M-3：通知页面「当前会话已变」（非侧栏布局用它同步顶部下拉的会话名）
                self._notifyConversationChange(c.conversationId, c.title || '');
            },
            onDeleted: function (id) {
                if (id === self.conversationId) {
                    self.conversationId = ''; self.sessionId = '';
                    delete self._queue[id];            // ★ 2026-11-11（P0-B1）：删除会话 → 清其待发队列
                    self.messages.clear(); self.welcome.show();
                    self._resetAgentState();
                    self._syncComposerBusy();
                }
            },
            // ★ R2-2：委托办理 → 统一走 /human-op（转办操作码由注册表按角色给出，见 _delegateH2H）
            onDelegate: function (id, data, targetUserId) { self._delegateH2H(id, data, targetUserId); },
            // ★ R2-3：退出协作 → 与删除同语义（清空当前会话视图）
            onLeft: function (id) {
                if (id === self.conversationId) {
                    self.conversationId = ''; self.sessionId = '';
                    delete self._queue[id];            // ★ 2026-11-11（P0-B1）：退出协作 → 清其待发队列
                    self.messages.clear(); self.welcome.show();
                    self._resetAgentState();
                    self._syncComposerBusy();
                }
            }
        });

        // --- 欢迎区 + 快捷卡（P0-4：页面业务入口；★ T6-1 起卡片/文案来自 Agent Profile） ---
        this.welcome = new CN.Welcome(this.shell.el.messages, {
            profile: this.profile,
            onPick: function (text, label, card) {
                console.log('[ChatNext] 快捷方式触发: ' + label);
                // ★ T11(2026-09-16)：卡片可声明 profile 级**本地动作**（card.action）——
                //   本地动作卡不走发送链（避免一句话被后端关键词硬路由截到别的流程），
                //   直接打开对应消费面（当前支持 openKb → KbPanel 抽屉）。见 App._runCardAction。
                if (card && card.action) { self._runCardAction(card); return; }
                // ★ 2026-09-23（快捷卡场景直达）：卡片带 `sceneId` 时——
                //   先 `scenePicker.select(id,false)` 把场景**显式锁定**（置 `_userLocked`，不触发直发）
                //   → 发送链据此带 `sceneId=<id>&lockedScene=1` 直达该场景，修复"快捷卡场景在执行中丢失、
                //   串到默认 UI组件设计"。
                // ★ 2026-10-18：**不再联动切换会话列表页签**。原实现点击即 `load('TODO')`，
                //   会把用户当前「全部」页签强行切到「待办」，并因列表重载丢失当前会话的选中/滚动位置
                //   （用户实测：新建对话点快捷标签后焦点被切走）。页签由用户自行控制，快捷卡只负责发送。
                if (card && card.sceneId && self.scenePicker && typeof self.scenePicker.select === 'function') {
                    self.scenePicker.select(card.sceneId, false);
                }
                // ★ 2026-10-17（快捷卡）：`displayText` 只用于用户气泡展示，发送内容仍是完整提示词
                //   （数据决策卡片的提示词含渲染契约，较长；气泡里只显示一句人话）。
                self.send(text, self._intensity, null, null, (card && card.displayText) || '');
            }
        });

        // --- 侧栏「新建对话」 ---
        this.shell.qa('[data-action=newConversation]').forEach(function (b) {
            b.addEventListener('click', function () {
                // ★★★ 2026-09-22：**新会话不得继承上一会话的场景锁**。
                //   实测缺陷：新建对话仍带 `lockedScene=1&sceneId=<上一会话场景>`（如 bank-statement-convert-scene）
                //   → 首条消息被静默路由到错误场景（用户观感"为什么直接跳过/没进对流程"）。
                //   现口径：新建会话即清除用户显式锁定，回到默认分发链（intent-dispatch → 关键词路由）。
                try {
                    if (self.scenePicker && typeof self.scenePicker.setCurrent === 'function') {
                        self.scenePicker.setCurrent('rad');   // setCurrent 会清 _userLocked（程序化设定≠用户选择）
                    }
                } catch (e) { /* 无场景选择器的壳忽略 */ }
                // ★ 2026-11-05（串会话修复）：新建对话必须清空输入区与草稿。
                //   实证：切到新会话后输入框仍保留上一会话的文字，一次误点「发送」就把旧内容发进新会话
                //   （日志表现为同一会话先后出现两条语义无关的用户消息 / 两条互相矛盾的回答）。
                try {
                    if (self.composer && typeof self.composer.value === 'function') self.composer.value('');
                    self._drafts = {};
                } catch (e) { /* 清空失败不得阻断新建 */ }
                self.convoList.newConversation();
            });
        });

        // --- human store（提交后端确认） ---
        this.human = new CN.HumanStore({
            designIntensity: this._intensity,
            timeoutMs: 1800000,   // ★ 2026-09-23：人工门默认超时 30 分钟（原 120s）
            // ★ 2026-11-08（SSE 审计 H-4）：跨会话阻断 —— 上一个会话的人工门关闭事件不得串进本会话
            currentConvoId: function () { return self.conversationId; },
            submitter: function (node, action, payload) { return self._submitConfirm(node, action, payload); }
        });
        this.confirmBar = new CN.ConfirmBar(this.shell.el.confirmBar, this.human, {
            uploadUrl: this.profileUploadUrl(),
            currentConvoId: function () { return self.conversationId; },
            // ★ T10-6 B7a(2026-09-16)（内核污染 R7）：上传表单附加参数改为**通用参数提供者** ——
            //   键的业务含义由 profile 决定（见 extraParams/_mergeExtraParams），内核只做追加
            formParams: function () {
                return self.extraParams({ kind: 'upload', conversationId: self.conversationId || '' });
            },
            // ★ R2-9：只读协作（reader）不展示确认交互
            readonly: function () { return self._readonly; },
            /**
             * ★ 2026-11-27（用户反馈「上传流水后没有回传成功提示」）：
             *   上传驱动的单据回传门成功后，把服务端回执作为一条**持久** assistant 消息落到时间线
             *   （横幅提示只活 3 秒且会被下一个人工门覆盖）。
             */
            onUploaded: function (text) {
                try {
                    if (!text) return;
                    if (self.messages && typeof self.messages.append === 'function') {
                        self.messages.append('assistant', text);
                    }
                } catch (e) {
                    console.warn('[ChatNext] 上传回执渲染失败: ' + ((e && e.message) || e));
                }
            },
            /**
             * ★ 2026-11-08（A2）：门出现时折叠正文里**重复的选项列表**（助手先回一遍、门卡再列一遍）。
             *   只在选项高置信度命中时折叠，保留「展开原文」；门关闭后**保持折叠**（用户口径）。
             */
            onGateShown: function (node) {
                try {
                    if (self.messages && typeof self.messages.collapseDuplicatePrompt === 'function') {
                        self.messages.collapseDuplicatePrompt(node);
                    }
                } catch (e) { /* 折叠失败不影响门渲染 */ }
            },
            onGateHidden: function () { /* 门关闭后保持折叠，不自动展开 */ },
            // ★ Q1（批次 A，2026-09-12）：A2P 操作栏单源提交入口 —— 按操作码分流端点（见 submitOperation）
            onOperation: function (node, opCode, payload) {
                return self.submitOperation(
                    { node: node, processInstId: node.processInstId, activityId: node.activityId }, opCode, payload);
            },
            /**
             * ★★★ 2026-09-23（生产复测：CHOICE 卡点选后流程停在 LLM_AGENT 节点、零产出）：
             *   点选已由 ConfirmBar 走 `/confirm` 写入分支并 resume 引擎；但引擎会落在
             *   `agentType=LLM_AGENT` 的服务活动（如 `rp_youcheng_sync`）上等待"场景驱动一轮"。
             *   会话内其它交互（文本输入 / 上传附件）天然产生聊天请求，**唯独卡片点选不会** ——
             *   故此处补发一轮续跑消息（内容取选项文案，等价于用户手输），把流程推到底。
             *   领头的图标/符号剥离，保持与"用户手输业务语义"同形（如「☁️ 从有成导入单据」→「从有成导入单据」）。
             */
            onChoiceContinue: function (choiceVal, choiceLabel) {
                var text = String(choiceLabel || choiceVal || '')
                    .replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '').trim();
                if (!text) text = String(choiceVal || '').trim();
                if (!text) return;
                console.log('[ChatNext] 卡片点选后续跑一轮: ' + choiceVal + ' → ' + text);
                /**
                 * ★★★ 2026-11-15（K-01，实测确诊）：点选 CHOICE 后 `/api/studio/chat/confirm` 已
                 *   返回 `{"success":true,"message":"确认已接收，流程正在恢复"}`，但**旧的执行闸仍被
                 *   占用**（人工门所在的上一轮没有终态事件，`_endTurn` 不触发）⇒ 紧随其后的续跑
                 *   消息被 `send()` 判定为忙，进入 `_queue` 上屏「待发送 · 当前有任务在执行」，
                 *   且永不自动出队（实测 30s 后 `pending=1` 不变，流程停在「等待人工处理」）。
                 *   口径：**人工门一旦提交成功，上一轮即视为结束** —— 先释放执行闸再续跑，
                 *   让续跑消息直接开新流（Transport.open 会以 superseded 关闭旧连接，与既有约定一致）。
                 */
                try {
                    if (self._gateBusy && self._gateBusy()) {
                        console.log('[ChatNext] 人工门已提交，释放旧执行闸后续跑');
                        self._endTurn(self.conversationId);
                    }
                } catch (e) { /* 释放失败不阻断续跑 */ }
                self.send(text, self._intensity);
            }
        });

        // ★ P0-3：给人工节点打上会话归属（前台事件才走到这里，故 self.conversationId 即其所属会话）
        this.human.on(function (node) {
            if (node && !node.conversationId) node.conversationId = self.conversationId || '__default__';
        });

        // ★ HUMAN 状态 → 事件树同步（避免树节点长期停留在 waiting）
        var TREE_STATE = { PENDING: 'waiting', SUBMITTING: 'waiting', AUTO_PASSING: 'waiting',
                           AUTO_PASSED: 'done', RESOLVED: 'done', FAILED: 'failed', EXPIRED: 'failed' };
        this.human.on(function (node) {
            if (!node || !node.confirmId) return;      // 防御：_emit 可能被探针以空节点调用（否则读 node.processInstId 抛错）
            var pid = node.processInstId || self.state.flow.processInstId || '';
            var id = 'human:' + pid + ':' + node.confirmId;
            if (self.store.has(id)) {
                self.store.update(id, { status: TREE_STATE[node.state] || 'running', t1: Date.now() });
            }
        });

        // --- stream channel（sink → 消息流） ---
        this.channels = new CN.StreamChannel({
            // ★ R3-3：字符级背压（默认 32KB/通道）；达上限先合并冲刷，**不丢内容**
            maxChars: 32 * 1024,
            sink: function (channelId, text, meta) {
                // ★ 2026-09-27（多 agent 并发 P1）：channelId 首段 = agentId（StreamDomain.chId），
                //   跨 agent 到达时 streamAssistant/streamThinking 先收尾当前气泡再开新归属气泡。
                var segs = String(channelId).split(':');
                var chanAgent = segs.length >= 3 ? segs[0] : 'local';
                if (meta.kind === 'token') self.messages.streamAssistant(text, chanAgent);
                // ★ R3-2：思考过程走独立折叠块（与正文分流，避免污染正文与文本爆炸）
                else if (meta.kind === 'thinking') self.messages.streamThinking(text, chanAgent);
                else if (meta.kind === 'tool_output') {
                    // ★ R3-6：从 channelId（pid:activityInstId:kind）解析 activityInstId 作为卡片 key
                    //   （原实现不传 key → 所有工具输出落到同一张名为 'tool' 的卡片，卡片错配 + 历史丢失）
                    var seg = String(channelId).split(':');
                    var aid = seg.length >= 2 ? seg[seg.length - 2] : '';
                    self.toolCard.progress({ statusMessage: text, activityInstId: aid || 'tool' });
                }
                // ★ R3-3：正常路径 dropped 恒为 0（合并而非丢弃）；异常路径**不得静默**
                if (meta.dropped && !self._droppedNotified) {
                    self._droppedNotified = true;
                    console.warn('[ChatNext] 流缓冲异常丢弃 ' + meta.dropped + ' 段');
                    self.messages.append('info', '⚠️ 流式输出有 ' + meta.dropped + ' 段被丢弃，展示可能不完整');
                }
            }
        });

        // --- transport ---
        this.transport = new CN.Transport({ silent: false });

        // --- ★ 会话订阅长连接（消息可达）---
        //   上游独立事件名（`a2a_message`/`a2a_failed`）经 `broadcastToConversation` 推送，
        //   **仅在该会话有活跃订阅者时送达**；`Transport` 的一次性 `/stream` 只在单轮对话内存在，
        //   无法承载"对话之外"异步到达的 A2A/P2P 事件 → 故常驻订阅本会话（见 ConvoStream 文件头）。
        this.convoStream = new CN.ConvoStream({
            log: function (m) { try { console.info('[ChatNext.Convo] ' + m); } catch (e) { } },
            onEvent: function (type, e, convId) {
                // Bus.dispatch 自行解析 `event.data`；scope 按事件所属会话（门控判定依据）
                self.bus.dispatch(type, e, { conversationId: convId || '' });
            }
        });

        // --- bus + domains ---
        this.bus = new CN.Bus();
        // ★ 2026-10-17（SSE 重放）：按会话记录已收到的 docview seq；流关闭/中断后按缺口补拉
        //   （docview_render 是产物型事件，HTTP2 断流/多标签页竞争会导致永久丢失）
        this._docSeqByConv = {};
        this.bus.subscribe('docview_render', 'doc-seq', function (c, d) {
            var seq = d ? Number(d.seq) : 0;
            if (!seq) return;
            var k = self.conversationId || '';
            if (k && seq > (self._docSeqByConv[k] || 0)) self._docSeqByConv[k] = seq;
        });
        this.ctx = {
            state: this.state, store: this.store, resolver: this.resolver,
            channels: this.channels, human: this.human,
            // ★ T10-6 B7b(2026-09-16)（内核污染 R10/R14）：**通用消费者注册表** ——
            //   域只按事件名分派（`ctx.consumers.invoke(event, d, type)`），不按名引用任何插件实例；
            //   返回 0 = 无消费者 → 域按既有口径**留痕**（不静默丢弃）。契约与留痕仍归域所有。
            consumers: this.consumers,
            ui: { messages: this.messages, taskPanel: this.taskPanel, toolCard: this.toolCard,
                  agentView: this.agentView, docPanel: this.docPanel, convoList: this.convoList,
                  collabView: this.collabView, wbPanel: this.wbPanel,
                  // ★ 2026-11-28（P0-03）：任务面板暂停态「继续」按钮的发送能力（域插件不直接依赖 App）
                  sendText: function (text) { return self.send(text); },
                  // ★ P1-2(2026-09-26)：产出物横幅（FlowDomain 收到 flow_artifact 时 push 到它）
                  artifactBar: this.artifactBar,
                  // ★ T8-1：KB 管理抽屉（profile.kbEntry 未启用/脚本未加载时为 null）
                  kbPanel: this.kbPanel },
            // ★ 2026-09-12：会话订阅长连接（诊断可见；域插件只读其 stat()）
            convoStream: this.convoStream,
            // ★ G3-2：协作域所需的应用级能力（前台重载 / 忙碌判定 / 列表刷新）
            isBusy: function () { return self._isBusy(); },
            reloadHistory: function (convoId) { if (convoId === self.conversationId) self._loadHistory(convoId); },
            reloadWorklist: function () { self.convoList.load(); },
            // ★ 2026-09-22：会话标题自动命名（LLM 主题优先 → flow_route 路由时；无 LLM → complete 兜底）
            applyConvoTitle: function (title, convoId) { return self._applyConvoTitle(title, convoId); },
            // ★ 2026-09-13：基础设施不可用自愈（ConnDomain.error 判定后回调应用层执行诊断 + 修复）
            infraRepair: function (d) { return self._handleInfrastructureError(d); },
            // ★ 2026-11-08（G1）：聊天终帧失败（complete.success=false）→ 在收尾气泡上挂操作条
            onTurnFailed: function (d) { try { return self._renderChatFailureActions(d); } catch (e) { /* 非致命 */ } },
            watchdog: this._makeWatchdog(),
            log: {
                info: function (m) { try { console.log(m); } catch (e) { } },
                warn: function (m) { try { console.warn(m); } catch (e) { } },
                error: function (m) { try { console.error(m); } catch (e) { } }
            },
            meta: { isForeground: function (convoId) { return !convoId || convoId === self.conversationId; } }
        };
        // ★ P0-2/P0-3：后台会话事件（门控丢弃）交回应用层缓存，避免"切标签页/切会话丢确认"
        this._bgHuman = {};       // convoId -> [human_confirm payload]
        this.ctx.onBackgroundEvent = function (convoId, type, data) {
            if (type === 'human_confirm' || (type === 'tool_call' && (data.toolName === 'human_confirm' || data.toolName === 'build_user_confirm'))) {
                /**
                 * ★★★ 2026-10-19（CHOICE 卡丢失修复）：同一人工门存在**两个生产者**——
                 *   ① 引擎通用 HUMAN 事件（type=CONFIRM，无 options，会话归属=聊天会话）；
                 *   ② SseEventPushListener 的 CHOICE 卡（带 options，会话归属=流程会话）。
                 *   两者 conversationId 不一致时，② 会被当成后台事件只缓存 → 前台停留在
                 *   「发送/暂停/终止/认可/恢复」通用操作栏，**看不到上传分支**。
                 *   现口径：若该门（confirmId/processInstId 归一后同键）已挂在前台 HumanStore，
                 *   直接把后台载荷**合并升级**进去（HumanStore 负责 type→CHOICE 升级与字段补齐），
                 *   不再仅缓存。
                 */
                try {
                    if (type === 'human_confirm' && self.human && typeof self.human.find === 'function') {
                        var exist = self.human.find(data || {});
                        if (exist && typeof self.human.receive === 'function') {
                            console.info('[ChatNext] 后台 CHOICE 归并到已挂载人工门: confirmId='
                                + ((data && data.confirmId) || '(none)'));
                            self.human.receive(data);
                            return;
                        }
                    }
                } catch (e) { /* 归并失败不影响缓存兜底 */ }
                var key = convoId || '__default__';
                var arr = self._bgHuman[key] = self._bgHuman[key] || [];
                arr.push(data);
                if (arr.length > 20) arr.shift();
                console.info('[ChatNext] 后台会话缓存确认事件: conv=' + key + ', type=' + type);
                if (convoId) self.convoList.patch(convoId, { state: 'pendingConfirm' });
            }
        };
        var domainIds = ['conn', 'stream', 'tool', 'flow', 'phase', 'human', 'agent', 'collab', 'skill', 'docctx', 'wb'];
        domainIds.forEach(function (id) {
            var d = CN.domains[id];
            if (!d) throw new Error('[ChatNext.App] domain not loaded: ' + id);
            self.bus.useDomain(d);
        });
        // ★ 域处理器接收的 ctx = 本装配 ctx（含 state/store/resolver/channels/human/ui）
        this.ctx.isForeground = this.ctx.meta.isForeground;
        this.bus.setContext(this.ctx);
        // ★ 2026-10-10（产出物自动刷新）：产出物面板订阅总线，收到 flow_artifact / agent_message
        //   即自动防抖刷新列表，无需用户手动点「刷新」。
        if (this.artifactBar && typeof this.artifactBar.bindBus === 'function') {
            this.artifactBar.bindBus(this.bus);
        }
        // ★ T10-6 B4(2026-09-15)：插件**通用挂载钩子**（把总线/事件树等句柄交给已装配插件；
        //   内核只传句柄，不解释插件用途；插件自行订阅，异常不静默——见 _attachPlugins）
        this._attachPlugins();

        // --- contract ---
        // ★ 契约 JSON 需与脚本同版本（否则浏览器缓存旧契约 → registered/contract 漂移误报）
        this.contract = new CN.Contract({ url: '/shared/chatnext-base/events.contract.json' + (function () {
            // ★ 2026-09-28 修复：原选择器 `chatnext/App.js` 与实际路径 `/shared/chatnext-base/App.js`
            //   永不匹配 ⇒ 契约 JSON 恒无版本号 ⇒ 浏览器缓存旧契约与新版脚本错配（registered/contract 漂移）。
            var s = document.querySelector('script[src*="chatnext-base/App.js"]');
            var m = s && String(s.getAttribute('src') || '').match(/[?&]v=([^&]+)/);
            return m ? ('?v=' + m[1]) : '';
        })() });
        this.contract.setConsumerProbe(function (t) { return self.bus.consumerOf(t); });
        this.bus.contract = this.contract;
        this.contract.load(function (ct) {
            var s = ct.summary();
            if (s.issues.length) console.warn('[ChatNext] 契约自检问题: ' + s.issues.join(' | '));
            else console.log('[ChatNext] 契约自检通过: ' + JSON.stringify(s.counts));
            // ★ Q13（批次 D）：payloadKey 引用探测结果（非阻塞提示，不静默）
            if (s.warnings && s.warnings.length) {
                console.warn('[ChatNext] 契约提示（payloadKeys 未被引用）: ' + s.warnings.join(' | '));
            }
        });

        // --- ★ 2026-09-27/28（多 agent 审计 U3 + 失败可见性）：A2A 消息 → **发言人气泡**（agent 也是"人"） ---
        //   与实时事件、台账回放共用同一渲染入口；幂等（同 messageId 只出一泡，状态推进原地更新）。
        //   ★ 2026-09-28（补齐）：`a2a_failed` 此前**未订阅** ⇒ 投递失败/执行失败只落在面板与台账，
        //   消息流里看不到（"有生产无消费"）。现一并订阅：同 messageId 命中已出泡即原地刷新为失败文案
        //   （`Copy.a2aLine` 对 FAILED/UNDELIVERABLE 走「⚠️ 未能送达…」分档）。
        ['a2a_record', 'a2a_message', 'a2a_failed'].forEach(function (t) {
            // ★ 注意：Bus.dispatch 调用订阅者为 (ctx, data, type) —— data 已是解析后的对象
            self.bus.subscribe(t, 'app-a2a-speaker', function (ctx, data) {
                try { self._appendA2aBubble(data || {}); } catch (e) { /* 单条渲染失败不影响主链 */ }
            });
        });

        // --- 终态收口：complete/error 后**关闭流且不自动重连**（否则 EventSource 重连会重复执行同一流程） ---
        ['complete', 'error'].forEach(function (t) {
            self.bus.subscribe(t, 'app-terminal', function (ctx, data) {
                // ★ 2026-11-11（P0-B2）：终态只收敛**本轮所属会话**。
                //   旧实现用 `self.conversationId` 关流，若用户在流式期间切走了会话，会关错会话
                //   （把新会话的流关掉）并误清新会话的忙碌态。
                var turnCid = self._turnConvoId() || self.conversationId;
                setTimeout(function () { self.transport.close(turnCid, 'terminal:' + t); }, 30);
                self._endTurn(turnCid);
                self.ctx.watchdog.stop();
                // ★ P4 检查点生产方（2026-10-01）：本轮正常完成 → 自动落一个上下文检查点。
                //   纯新增；异常全部吞掉（仅 console），绝不阻断主对话链路。
                if (t === 'complete') {
                    try { self._autoCheckpoint('complete'); } catch (e) { /* 不影响主链 */ }
                }
                /**
                 * ★★★ 2026-10-19（会话号对齐）：新会话首条消息前端用 `local_<ts>` 占位，
                 *   后端可能另行创建权威会话（`conv_<16hex>`）并在 complete 事件回传。
                 *   原先前端从不采纳 ⇒ 后续 HUMAN 门/历史都落在后端会话，而 UI 仍用 local_ 拉取，
                 *   表现为「流程已启动但卡片/待办看不到」。此处仅在本地是临时会话时采纳。
                 */
                try {
                    var evCid = data && data.conversationId;
                    if (evCid && evCid !== self.conversationId
                            && (!self.conversationId || /^local_/.test(self.conversationId))) {
                        console.info('[ChatNext] 采纳后端会话号: ' + self.conversationId + ' → ' + evCid);
                        // ★ 2026-11-11（P0-B1）：待发队列跟着会话号一起迁移，
                        //   否则 local_ 期间入队的消息在采纳权威会话号后变成孤儿（再也发不出去）。
                        if (self.conversationId && self._queue[self.conversationId]) {
                            var moved = self._queue[self.conversationId];
                            delete self._queue[self.conversationId];
                            self._queue[evCid] = (self._queue[evCid] || []).concat(moved);
                        }
                        self.conversationId = evCid;
                        self.sessionId = evCid;
                    }
                } catch (e2) { /* 非主链 */ }
                /**
                 * ★★★ 2026-10-19（异步 HUMAN 门补拉）：A2A 委托「已为你启动流程」属于**先回执、后暂停**——
                 *   场景引擎在委托回执之后才推进到 HUMAN 门，此时本轮 chat SSE 已 complete 并关闭
                 *   （实测 `[MessageBus-AUDIT] event=human_confirm delivered=false dropped=true`），
                 *   前端因此收不到 CHOICE/上传卡。
                 *   现口径：终态后按短延迟补拉会话消息里的 `pendingHumanGates`，
                 *   交回 HumanStore 重建卡片（按 confirmId 幂等去重，重复调用无副作用）。
                 */
                self._refreshPendingGatesSoon();
            });
        });

        // --- ★ 2026-11-28（TODO-15b）：流程一启动就开启待决门轮询（覆盖订阅注销导致的丢事件）---
        self.bus.subscribe('flow_start', 'app-gate-poll', function () {
            try { self._startGatePoll('flow_start'); } catch (e) { /* 不影响主链 */ }
        });

        // --- ★ P4 检查点生产方（2026-10-01）：人工关卡/阶段边界（flow_paused）→ 自动落一个上下文检查点 ---
        //   说明：流程在人工关卡暂停时**走 flow_paused 且不推 complete**，只挂 complete 会漏拍；
        //   故补一条 flow_paused 订阅（与 complete 同一条 `_autoCheckpoint`，内部按会话 2s 去重）。
        self.bus.subscribe('flow_paused', 'app-checkpoint', function () {
            try { self._autoCheckpoint('flow_paused'); } catch (e) { /* 不影响主链 */ }
        });

        // --- composer ---
        this.composer = new CN.Composer(this.shell, {
            onSend: function (text, intensity, mentions) { self.send(text, intensity, undefined, undefined, undefined, mentions); },
            onStop: function () { self.stop(); },
            onIntensity: function (v) { self._intensity = v; self.human.setIntensity(v); },
            onToggleTimeline: function () {
                var open = self.timeline.toggle();
                if (self.shell.el.agent) self.shell.el.agent.style.display = open ? 'block' : 'none';
                self.agentView._open = open; self.agentView.refresh();
            },
            // ★ P1-3(2026-09-26)：底部「产出物」按钮（与事件时间轴并列）→ 开关上方产出物横幅
            onToggleArtifacts: function () {
                if (!self.artifactBar) return;
                var open = self.artifactBar.toggle();
                self.shell.qa('[data-action=toggleArtifacts]').forEach(function (b) {
                    b.classList.toggle('active', !!open);
                });
            },
            // ★ 2026-09-27（多 agent 审计 U2/S3）：底部「Agent 协同」按钮 → 独立开关 Agent 面板并刷新
            onToggleAgents: function () {
                if (!self.agentView) return;
                var open = self.agentView.toggle();
                if (self.shell.el.agent) self.shell.el.agent.style.display = open ? 'block' : 'none';
                self.shell.qa('[data-action=toggleAgents]').forEach(function (b) {
                    b.classList.toggle('active', !!open);
                });
            }
        });

        // --- ★ G2 模型切换（对齐 /OOD：_loadModels / _switchModel，直连同一后端契约） ---
        this.modelPicker = new CN.ModelPicker({
            onSwitched: function (id) { console.log('[ChatNext] 当前模型: ' + id); }
        });
        this.modelPicker.mount(this.shell.el.modelBtn, this.shell.el.modelName);
        this.modelPicker.load();

        // --- ★ G1 通用附件上传（对齐 /OOD：upload-batch → contextAttachments → 意图分发） ---
        //   ★ 2026-09-22 方案A（统一附件入口）：额外注入 humanStore/currentConvoId/formParams ——
        //   会话内存在待处理 FILE_UPLOAD 门时，附件条改走**该门的场景上传端点**（与确认卡同链）；
        //   无门时保持原 upload-batch 路径。
        this.attachments = new CN.AttachmentBar(this.shell.el.attachments, {
            onMessage: function (role, text) { self.messages.append(role, text); },
            humanStore: self.human,
            // ★ 2026-11-20：profile 声明的上传端点（如 kb-agent → 知识库附件候选入库）；
            //   与 ConfirmBar 同源取值，未声明时 AttachmentBar 仍走 /api/attachment/upload-batch。
            uploadUrl: this.profileUploadUrl(),
            // ★ 2026-11-20：目标库/结果类型/格式白名单由 profile 声明（uploadParams.kbId / resultKind / uploadAccept）
            uploadParams: (this.profile && this.profile.uploadParams) || null,
            resultKind: (this.profile && this.profile.resultKind) || 'kb',
            accept: (this.profile && this.profile.uploadAccept) || null,
            currentConvoId: function () { return self.conversationId || ''; },
            formParams: function () {
                var out = {};
                try {
                    var acct = (global.ChatNext && global.ChatNext.CompanyPicker
                        && typeof global.ChatNext.CompanyPicker.current === 'function')
                        ? (global.ChatNext.CompanyPicker.current() || '') : '';
                    if (acct) out.accountName = acct;
                } catch (e) { /* 忽略：主体缺失不阻断上传 */ }
                return out;
            },
            onReady: function (content, contextAttachmentsJson, suggestedSceneId) {
                // 与旧 JS 一致：附件解析完成后立即以 contextAttachments 驱动后端意图分发
                // ★ 2026-09-22：若后端按"附件→场景槽位"匹配出了场景（suggestedSceneId），
                //   则把**这一轮锁定到该场景**（sceneId + lockedScene=1 直达）——
                //   使"上传即启动对应流程"成为确定性行为，而不是等 LLM 路由碰运气（只解析不干活）。
                self.send(content, self._intensity, contextAttachmentsJson, suggestedSceneId);
            }
        });
        this.attachments.mount(this.shell.el.fileInput, this.shell.el.attachBtn);
        // ★ R2-14：输入区拖拽 / 粘贴上传（旧架构仅确认卡支持拖拽，此处通用化）
        this.attachments.mountDrop(this.shell.el.inputContainer, this.shell.el.textarea);
        // ★★★ 2026-09-23（用户实测：把文件拖到对话框不生效）：**对话框（消息区）也是拖拽落区**。
        //   原先全页只有两处落区 —— 输入区 `.rad-chat-input-container`（上一行）与确认卡内的
        //   `#cn-drop` 虚线框 ⇒ 拖到消息区时既无高亮也无 drop 处理（浏览器默认行为直接丢弃/打开文件），
        //   用户观感即"文件拖进来了，但人工横幅的附件列表仍显示未上传"。
        this._mountDialogDrop();

        // --- ★ h 场景/技能选择（对齐 /OOD：_workModeScenes + _notifySceneGroupSwitch） ---
        //   发送时 sceneId 仍固定 intent-dispatch（旧架构同此，见 NlpChatInlineNetwork#L1566）；
        //   本选择器负责"场景上下文 + 后端 SceneGroup 切换通知"，带 prompt 的场景可一键直发。
        this.scenePicker = new CN.ScenePicker({
            workMode: this.profileWorkMode(),
            entryProfile: this.profileEntryProfile(),   // ★ T16：权威粘性键（与 workMode 并存，勿新增 workMode 依赖）
            // ★ 2026-09-23（财务屏蔽无关场景）：按 Agent Profile 的 `sceneIds` 白名单裁剪场景选择器目录，
            //   未声明的入口页保持全量目录（见 ScenePicker.scenes）。
            sceneIds: (this.profile && this.profile.sceneIds && this.profile.sceneIds.length)
                ? this.profile.sceneIds : null,
            // ★ 2026-10-09（剥离业务污染 R-3）：**业务场景目录由 profile 声明**。
            //   此前财务/专利等业务场景直接内联在底座 ScenePicker.SCENES 里 ⇒ 未声明白名单的入口
            //   （codeagent/kb/dev/…）场景下拉里会出现"业务数据日报/业务单据直付/专利慧眼"等业务项。
            //   现底座只保留通用/设计场景，业务场景经本字段注入（见 profiles/finance-agent.js、patent-agent.js）。
            scenes: (this.profile && this.profile.scenes && this.profile.scenes.length)
                ? this.profile.scenes : null,
            projectName: function () { return global.currProjectName || ''; },
            sessionId: function () { return self.sessionId || ''; },
            onSelect: function (id, s) {
                self.state.skill.scene = id;
                console.log('[ChatNext] 场景切换: ' + id + (s && s.desc ? '（' + s.desc + '）' : ''));
                self._pluginScenePick(id);      // ★ T10-6 B3(2026-09-15)：插件场景钩子（通用）
            },
            onRun: function (text, label) {
                console.log('[ChatNext] 场景直发: ' + label);
                self.send(text, self._intensity);
            }
        });
        this.scenePicker.mount(this.shell.el.sceneBtn, this.shell.el.sceneLabel);
        // 启动默认场景 = 当前模式首个场景（对齐旧 `_switchWorkMode`：defaultScene = _scenes[0]）；
        // notify=false —— 启动不产生无谓的 SceneGroup 切换请求
        var scene0 = this.scenePicker.scenes()[0];
        if (scene0) this.scenePicker.setCurrent(scene0.id, false);
        this.ctx.ui.scenePicker = this.scenePicker;

        // --- ★ G6 主题切换（复用 RAD.RadThemeToggle 的 6 主题体系，零重复实现） ---
        this._bindTheme();

        // --- ★ G3-c 工作台事件通道（独立 SSE：待办 / 协同） ---
        this._bindWorkbench();

        // --- ★ T8-1 KB 管理抽屉（profile.kbEntry === true 时才显示触发按钮） ---
        this._bindKb();

        // --- ★ 2026-09-13 侧栏折叠 / 拖拽调宽（对齐旧 _toggleSidebar / _initSidebarResize） ---
        this._bindSidebar();

        // --- ★ P0（2026-09-13）信息层级：设置 / 用户区 / 通知中心 / 公司主体 ---
        // 设置面板（思考强度默认 / 新待办通知开关；持久化 cn.settings）
        this.settings = new CN.SettingsPanel();
        this.settings.onChange = function (k, v) {
            if (k === 'intensity') {
                self._intensity = v;
                self.human.setIntensity(v);
                if (self.composer) self.composer.setIntensity(v);
            }
        };
        this.settings.mount(this.shell.el.settingsTrigger);
        var _s0 = this.settings.get();
        if (_s0.intensity) {
            this._intensity = _s0.intensity;
            this.human.setIntensity(_s0.intensity);
            if (this.composer) this.composer.setIntensity(_s0.intensity);
        }
        // 用户区（身份/切换用户/退出登录）
        this.userMenu = new CN.UserMenu();
        this.userMenu.mount(this.shell.el.userTrigger);
        // 通知中心（铃铛 + 未读角标 + 面板；数据源见 _notifyFromWb）
        this.notifyCenter = new CN.NotifyCenter();
        this.notifyCenter.mount(this.shell.el.notifyTrigger);
        // ★ 2026-10-31（多租户反馈闭环）：反馈处理结果主动提醒（仅 finance-agent + 有租户时生效）
        this._startFeedbackWatch();
        // ★ 2026-10-08：点击通知条目 → 打开对应会话（ref = conversationId；无 ref 时仅标记已读 + 收起）。
        //   原实现条目无点击处理，用户实测「不可点击」；且 push 未带 conversationId ⇒ 无跳转目标。
        this.notifyCenter.onOpen = function (ref) {
            if (ref && self.convoList && typeof self.convoList.select === 'function') {
                self.convoList.select(ref);
            }
        };
        // ★ 2026-09-14 配置管理（财务专属：公司维护 / 日报模板 / 定时任务 / 外部接入 / 人员授权 / 其他）
        //   数据面 /api/finance/config/**；profile.configPanel 开关（非财务 agent 不装配、按钮不显示）
        // ★ T10-6 B7a(2026-09-16)（内核污染 R5+R11）：装配 + 显隐 + 挂载点收敛到装配器；
        //   口径与改造前一致（truthy 才启用；依赖脚本/挂载点缺失时静默不装配）
        this.configPanel = this.pluginResolver.mount('configPanel', {
            flag: 'configPanel', flagMode: 'truthy',
            ctor: CN.ConfigPanel, script: 'plugins/finance/ConfigPanel.js?v=20261024biz',
            mountPoint: { slot: 'config-trigger' }, onMissing: 'silent',
            options: {
                // ★ 2026-11-08（三帧布局）：配置改为右栏「配置」页签内嵌呈现，不再浮层抢焦点。
                embedded: true,
                container: self.shell.el.wsConfig,
                onRequestOpen: function () {
                    if (self.workspace && typeof self.workspace.show === 'function') self.workspace.show('config');
                },
                onCompaniesChanged: function () {
                    if (self.companyPicker && self.companyPicker.reload) self.companyPicker.reload();
                }
            },
            afterMount: function (inst, el) {
                el.style.display = '';
                console.info('[ChatNext] 配置管理已装配（profile.configPanel=true）');
            }
        });
        // 公司主体（回显 + 手动覆盖；识别链见 CompanyPicker.registerAssistantHook）
        // ★ T6-1：财务专属能力 —— profile.companyPicker !== false 时才装配（软件行业 agent 不挂载）
        // ★ T10-6 B7a(2026-09-16)（内核污染 R5）：挂载点由**组件自述**（CN.CompanyPicker.mountSpec）给出，
        //   装配链不再直接 insertBefore 到具体 DOM 位置；依赖脚本缺失 → 统一告警跳过（原为 TypeError）
        // ★ 2026-10-09（剥离业务污染 R-2）：**默认值由 default-on 改为 truthy（opt-in）**。
        //   为什么必须改：公司主体是**财务业务概念**（数据面 /api/finance/config/companies），
        //   `default-on` 意味着"任何未显式声明 companyPicker:false 的入口都会挂上财务公司选择器"
        //   ⇒ 新增入口（如 codeAgent/知识库）默认被污染，且缺陷只在页面上肉眼可见、难以追。
        //   改后口径：只有显式 `companyPicker: true` 的入口（当前 = finance-agent）才装配。
        this.companyPicker = this.pluginResolver.mount('companyPicker', {
            flag: 'companyPicker', flagMode: 'truthy',
            ctor: CN.CompanyPicker, script: 'plugins/finance/CompanyPicker.js',
            afterMount: function (inst) {
                if (inst && typeof inst.registerAssistantHook === 'function') inst.registerAssistantHook(self);
            }
        });

        // ★ 本地伪事件需有消费者（否则总线记 no consumer）
        this.bus.subscribe('visibilitychange', 'app-local', function () { self.confirmBar.render(); });

        // --- 本地伪事件 ---
        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) {
                // ★ P0-2：Tab 隐藏期间 rAF 被浏览器暂停，恢复时强制冲刷积压的流帧（防最后一段丢失）
                try { self.channels.flush(); } catch (e) { }
                self.bus.emitLocal('visibilitychange', { reason: 'foreground' });
                self._replayBackgroundConfirms(self.conversationId);   // ★ 切回前台：重放缓存确认
            }
        });

        // ★ `_confirm_response` 本地回执接线：提交成功后经总线 → HumanStore.onResponse 收敛状态
        //   （该事件后端不下发，为前端本地协议，见 NlpChatInlineNetwork.js:4306 与审计 dump）
        this.bus.subscribe('_confirm_response', 'app-confirm-receipt', function (ctx, data) {
            self.human.onResponse(data);
        });

        // --- 诊断入口 ---
        global.faDiag = function () { return self.diagnose(); };
        global.faContract = function () { return self.contract.summary(); };
        global.ChatNext.app = this;

        console.log('[ChatNext] 新架构已启动: domains=' + this.bus.stats().domains.join(',') +
            ' boundTypes=' + this.bus.stats().boundTypes);

        this.convoList.load();
        // ★ P0-4：首屏渲染欢迎区 + 财务快捷卡（替代原先的纯文本提示）
        this.welcome.show();
        return this;
    };

    /* ============ G6 主题切换 ============ */
    /**
     * 复用 RAD.RadThemeToggle（6 主题：dark/light/high-contrast/blue/green/purple）。
     * 该工具是纯 UI 工具（写 #theme-style.href + documentElement[data-theme] + localStorage），
     * 已解耦 ood 框架，可在零 ood 依赖页面直接使用。
     */
    App.prototype._bindTheme = function () {
        var btn = this.shell.el.themeTrigger;
        if (!btn) return this;
        // 幂等：RadThemeToggle 自身在 DOMContentLoaded 已创建时不会重复创建
        if (global.RAD && typeof global.RAD.addThemeToggle === 'function') {
            try { global.RAD.addThemeToggle(); } catch (e) { console.warn('[ChatNext] 主题面板初始化失败', e); }
        }
        btn.addEventListener('click', function () {
            if (global.RAD && typeof global.RAD.toggleThemePanel === 'function') {
                global.RAD.toggleThemePanel();
            } else {
                console.warn('[ChatNext] RAD.RadThemeToggle 未加载，主题面板不可用');
            }
        });
        return this;
    };

    /* ============ G3-c 工作台通道 ============ */
    /**
     * 独立 SSE 通道 `/api/workbench/events/stream`（全局广播、无会话归属、允许自动重连）。
     * 后端 `EventSseBridge.createEmitter` 建连时回放最近 100 条历史（EventSseBridge.java#L94-L103）
     * → 前端无需额外补种；只订阅 wb 域类型（不含 agent_message，避免与 chat 流重复消费）。
     */
    App.prototype._bindWorkbench = function () {
        var self = this;
        var btn = this.shell.el.wbTrigger;
        if (btn) btn.addEventListener('click', function () { self.wbPanel.toggle(); });
        this.wbStream = new CN.WorkbenchStream({
            log: function (m) { try { console.info('[ChatNext.WB] ' + m); } catch (e) { } },
            onEvent: function (type, e) {
                // scope 固定空会话 → wb 事件全局可见（不做前台门控）
                self.bus.dispatch(type, e, { conversationId: '' });
                // ★ P0（2026-09-13）：通知中心 + 新待办 toast
                self._notifyFromWb(type, e);
            }
        }).start();
        return this;
    };

    /**
     * ★ T8-1：KB 管理抽屉接线。
     * 面板已由 profile.kbEntry !== false 在 start() 中装配；此处仅在 `kbEntry === true` 时
     * **显示**顶栏触发按钮（默认 `display:none`）并绑定点击 → toggle（关面板走 close() → display:none）。
     */
    App.prototype._bindKb = function () {
        var self = this;
        var btn = this.shell.el.kbTrigger;
        if (!btn) return this;
        // ★ T10-6 B7a(2026-09-16)（内核污染 R11）：显示口径 = opt-in（仅显式 true），由装配器单点判定
        if (!this.pluginResolver.isEnabled('kbEntry', 'opt-in')) return this;   // 未显式开启 → 保持隐藏
        // 依赖脚本缺失的告警已由装配器统一出口（见 start() 的 kbPanel 装配），此处不重复告警
        if (!this.kbPanel) return this;
        btn.style.display = '';
        btn.addEventListener('click', function () {
            self.kbPanel.toggle();
            btn.classList.toggle('active', self.kbPanel.isOpen());
        });
        console.info('[ChatNext] KB 管理抽屉已装配（profile.kbEntry=true）');
        return this;
    };

    /**
     * ★ T11(2026-09-16)：快捷卡**本地动作**执行器（不发消息、不进入后端流程路由）。
     *
     * 背景（入口↔消费对齐审计 2026-09-16）：dev-agent 页「知识库检索/知识库维护」两张卡原先只发一句
     * 自然语言，而 `knowledge/intent-keyword-route-config.json` 中 `bpm-scene`（priority=10）的泛词
     * 「流程」会先把含该词的知识类文案截走（实测"…历史流程经验"→ bpm-scene）；且知识类流程
     * `workMode=chat`（knowledge-init-pipeline / kb-maintain-pipeline）不在 architect 会话的 LLM
     * 候选集内。结果是**卡片承诺的消费面（知识库）与实际落点不一致**。
     * 改为直接打开知识库消费面（KbPanel：知识库/文档详情/检索/审核，REST `/api/v1/knowledge/**`）。
     *
     * 支持动作：
     *   · `openKb` —— 打开知识库抽屉；`card.tab` 指定页签（bases | detail | search | review）
     *   · `openDomain` —— 跳转本页 `?domain=<card.domain>`（域导航卡，不复制目标域业务配置）
     *
     * 依赖缺失（profile.kbEntry=true 但本页未引入 `ui/KbPanel.js`）与未知动作均**显式告警**，不静默丢弃。
     */
    App.prototype._runCardAction = function (card) {
        var act = card && card.action;
        if (act === 'openDomain') {
            // ★ 2026-10-17（数据决策图集）：域导航卡 —— 跳转本页 `?domain=<key>`。
            //   只做导航，不复制目标域的业务卡（业务配置单一真源在对应 profile）。
            var key = card.domain || '';
            if (!key) {
                console.warn('[ChatNext] 卡片动作 openDomain 缺少 card.domain');
                return this;
            }
            var url = global.location.pathname + '?domain=' + encodeURIComponent(key);
            console.info('[ChatNext] 切换对话域: ' + key);
            global.location.href = url;
            return this;
        }
        if (act === 'openKb') {
            if (!this.kbPanel) {
                console.warn('[ChatNext] 卡片动作 openKb 无法执行：KB 面板未装配（检查 profile.kbEntry 与本页是否引入 ui/KbPanel.js）');
                return this;
            }
            this.kbPanel.openTab(card.tab || 'bases');
            // 同步顶栏触发按钮态（与 _bindKb 的点击逻辑同口径；kbEntry 未开启时按钮本身隐藏，此处无副作用）
            if (this.shell.el.kbTrigger) this.shell.el.kbTrigger.classList.add('active');
            return this;
        }
        console.warn('[ChatNext] 未知卡片动作：' + act + '（当前支持：openKb）');
        return this;
    };

    /**
     * ★ P0（2026-09-13）：工作台事件 → 通知中心（todo 类 → 待办通知 + toast；协作类 → 普通通知）
     */
    App.prototype._notifyFromWb = function (type, e) {
        if (!this.notifyCenter) return;
        var d = e && e.data ? e.data : (e || {});
        var title = '', text = '', kind = 'notice';
        if (type === 'workbench.todo.created') {
            kind = 'todo';
            title = '新待办：' + (d.title || d.todoTitle || '待办事项');
            text = (d.assigneeId ? '办理人：' + d.assigneeId : '') + (d.status ? ' · ' + d.status : '');
        } else if (type === 'workbench.todo.updated' || type === 'workbench.todo.completed') {
            kind = 'todo';
            title = '待办更新：' + (d.title || d.todoTitle || '待办事项');
            text = d.status ? d.status : '';
        } else if (type === 'scene_event' || type === 'sg_message' ||
                   type === 'workbench.collaboration.updated' || type === 'workbench.collaboration.assigned') {
            title = d.title || '协作通知';
            text = d.text || d.message || '';
        } else {
            return;
        }
        this.notifyCenter.push(kind, title, text, d.conversationId || '');
        if (this.settings && this.settings.get().newTodoToast && kind === 'todo') {
            this._notifyToast(title, text);
        }
    };

    /**
     * ★ 2026-10-31（多租户反馈闭环）：**反馈处理结果主动提醒**。
     *
     * 仅 finance-agent 且有租户时启用；60s 轮询增量（不引入新 SSE 事件契约）。
     * 首次运行只建立基线，不把历史已修复单全部弹出来。
     */
    App.prototype._startFeedbackWatch = function () {
        var self = this;
        if (this._fbWatchTimer) return this;
        var tick = function () {
            try { self._pollFeedbackUpdates(); } catch (e) { /* 旁路能力，失败不影响主链 */ }
        };
        this._fbWatchTimer = setInterval(tick, 60000);
        setTimeout(tick, 8000);
        return this;
    };

    App.prototype._pollFeedbackUpdates = function () {
        var self = this;
        if (this.profileEntryProfile() !== 'finance-agent') return;
        var tenant = this.tenantId();
        if (!tenant) return;
        var key = 'cn.fb.seen.' + tenant;
        var since = 0;
        try { since = parseInt(localStorage.getItem(key) || '0', 10) || 0; } catch (e) { /* ignore */ }
        fetch('/api/studio/chat/feedback/updates?tenant=' + encodeURIComponent(tenant)
            + '&since=' + since + '&limit=20', { credentials: 'include' })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                var items = (d && d.items) || [];
                if (!items.length) return;
                var maxMs = since;
                items.forEach(function (it) {
                    if (it.updatedAtMs && it.updatedAtMs > maxMs) maxMs = it.updatedAtMs;
                });
                if (!since) {
                    // 首次：只落基线，避免把历史已处理反馈全弹一遍
                    try { localStorage.setItem(key, String(maxMs || Date.now())); } catch (e) { /* ignore */ }
                    return;
                }
                items.forEach(function (it) {
                    var line = '反馈 ' + (it.id || '') + ' ' + self._fbStatusText(it.status)
                        + (it.resolution ? '：' + it.resolution : '');
                    try {
                        if (self.notifyCenter && self.notifyCenter.push) {
                            self.notifyCenter.push('feedback', '反馈已处理', line, '');
                        }
                    } catch (e) { /* ignore */ }
                    self._notifyToast('反馈已处理', line);
                });
                if (maxMs > since) {
                    try { localStorage.setItem(key, String(maxMs)); } catch (e) { /* ignore */ }
                }
            })
            .catch(function () { /* 旁路失败静默 */ });
    };

    App.prototype._fbStatusText = function (s) {
        var m = { NEW: '待受理', TRIAGE: '已受理', DOING: '处理中', WAIT_USER: '待你确认', FIXED: '已修复', CLOSED: '已关闭' };
        return m[String(s || '').toUpperCase()] || String(s || '');
    };

    /** P0：新待办右下角 toast（受 SettingsPanel.newTodoToast 门控） */
    App.prototype._notifyToast = function (title, text) {
        var self = this;
        var t = document.getElementById('cn-notify-toast');
        if (!t) {
            t = document.createElement('div');
            t.id = 'cn-notify-toast';
            t.className = 'cn-notify-toast';
            document.body.appendChild(t);
        }
        t.innerHTML = '<i class="ri-todo-line"></i><div class="cn-notify-toast-body">' +
            '<div class="cn-notify-toast-title">' + this._esc(title) + '</div>' +
            (text ? '<div class="cn-notify-toast-text">' + this._esc(text) + '</div>' : '') +
            '</div>';
        t.setAttribute('data-open', '1');
        if (this._toastTimer) clearTimeout(this._toastTimer);
        this._toastTimer = setTimeout(function () {
            if (t) t.setAttribute('data-open', '0');
        }, 5000);
    };

    App.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    /* ============ ★ 2026-09-13 侧栏折叠 / 拖拽调宽 ============ */
    /**
     * 对齐旧实现：
     *   - 折叠/展开：`NlpChatInline.js#L1494 _toggleSidebar`（隐藏侧栏与分隔条 + 图标切换）
     *   - 拖拽调宽：`#L1555 _initSidebarResize`（180–480px，mouseup 持久化 `rad-chat-sidebar-width`）
     *   - 窄屏自动折叠：`#L1529 _initSidebarResizeGuard`（<350 折叠 / ≥420 展开，迟滞避免抖动）
     * 复用旧 CSS 资产：`.rad-chat-sidebar-collapsed` / `.rad-chat-sidebar-resizer` / `.rad-chat-resizing`。
     */
    App.prototype._bindSidebar = function () {
        var self = this;
        var sidebar = this.shell.el.sidebar;
        if (!sidebar) return this;
        var layout = this.shell.root;                 // .rad-chat-layout（flex 容器）
        var resizer = this.shell.el.sidebarResizer;
        var LS_W = 'rad-chat-sidebar-width';          // 与旧实现同一持久化键（用户偏好可继承）
        var LS_C = 'cn.sidebar.collapsed';
        var MIN_W = 180, MAX_W = 480;

        // ① 恢复折叠态（默认展开）
        try { this._sidebarCollapsed = (localStorage.getItem(LS_C) === '1'); } catch (e) { this._sidebarCollapsed = false; }
        this._applySidebar();

        // ② 折叠/展开按钮（两处：侧栏内=折叠；主区常显=展开，保证折叠后可逆）
        if (this.shell.el.sidebarToggle) {
            this.shell.el.sidebarToggle.addEventListener('click', function () { self.toggleSidebar(); });
        }
        if (this.shell.el.sidebarExpand) {
            this.shell.el.sidebarExpand.addEventListener('click', function () { self.toggleSidebar(false); });
        }

        // ③ 拖拽调宽（分隔条 mousedown → document mousemove/up）
        if (resizer) {
            try {
                var saved = localStorage.getItem(LS_W);
                var w0 = saved ? parseInt(saved, 10) : NaN;
                if (!isNaN(w0) && w0 >= MIN_W && w0 <= MAX_W) { sidebar.style.width = w0 + 'px'; this._sidebarWidth = w0; }
                else { this._sidebarWidth = sidebar.offsetWidth || 220; }
            } catch (e) { this._sidebarWidth = sidebar.offsetWidth || 220; /* 隐私模式不可读 */ }
            resizer.addEventListener('mousedown', function (e) {
                e.preventDefault();
                e.stopPropagation();
                var startX = e.clientX, startW = sidebar.offsetWidth;
                var curW = startW;                 // ★ 持久化"计算宽度"而非 offsetWidth（后者含边框，还原时会漂移）
                if (layout) layout.classList.add('rad-chat-resizing');
                document.body.style.cursor = 'col-resize';
                document.body.style.userSelect = 'none';
                var onMove = function (ev) {
                    var w = startW + (ev.clientX - startX);
                    if (w < MIN_W) w = MIN_W;
                    if (w > MAX_W) w = MAX_W;
                    curW = w;
                    self._sidebarWidth = w;            // ★ 记住宽度，供展开时恢复（折叠会清内联宽度）
                    sidebar.style.width = w + 'px';
                };
                var onUp = function () {
                    document.removeEventListener('mousemove', onMove);
                    document.removeEventListener('mouseup', onUp);
                    if (layout) layout.classList.remove('rad-chat-resizing');
                    document.body.style.cursor = '';
                    document.body.style.userSelect = '';
                    try { localStorage.setItem(LS_W, String(Math.round(curW))); } catch (e2) { /* 隐私模式不可写 */ }
                };
                document.addEventListener('mousemove', onMove);
                document.addEventListener('mouseup', onUp);
            });
        }

        // ④ 窄屏自动折叠（带迟滞，避免频繁切换）
        // ★★★ UI/UE 审计 U13(2026-09-28)：**阈值由 350/420 上调为 900/1000**。
        //   原阈值只在"极窄容器"（<350px）才折叠，而工作台在 768/1024 档仍常驻 220px 左栏
        //   ⇒ 消息区被压到约 530px（审计实测），窄屏阅读体验差、且左栏并无足够信息量补偿。
        //   现口径：**窄屏优先保证对话区**（<900 自动收起，≥1000 自动展开，中间留迟滞带）。
        //   ★ 同时补上原注释承诺却未实现的「自动折叠来源标记」：
        //     只用自动逻辑撤销"自动造成的折叠"，绝不覆盖用户的手动选择（否则会与用户互相打架）。
        if (layout && typeof ResizeObserver !== 'undefined') {
            var THRESHOLD_COLLAPSE = 900, THRESHOLD_EXPAND = 1000;
            this._sidebarRO = new ResizeObserver(function (entries) {
                for (var i = 0; i < entries.length; i++) {
                    var w = entries[i].contentRect.width;
                    if (w < THRESHOLD_COLLAPSE && !self._sidebarCollapsed) {
                        self._sidebarAutoCollapsed = true;
                        self.toggleSidebar(true, { auto: true });
                        console.info('[ChatNext] 窄屏自动折叠侧栏: 容器宽=' + Math.round(w) + 'px < ' + THRESHOLD_COLLAPSE);
                    } else if (w >= THRESHOLD_EXPAND && self._sidebarCollapsed && self._sidebarAutoCollapsed) {
                        self._sidebarAutoCollapsed = false;
                        self.toggleSidebar(false, { auto: true });
                        console.info('[ChatNext] 宽屏自动展开侧栏: 容器宽=' + Math.round(w) + 'px ≥ ' + THRESHOLD_EXPAND);
                    }
                }
            });
            this._sidebarRO.observe(layout);
        }
        console.info('[ChatNext] 侧栏装配: collapsed=' + !!this._sidebarCollapsed +
            ', width=' + sidebar.offsetWidth + 'px（拖动分隔条调宽 180–480，持久化 ' + LS_W + '）');
        return this;
    };

    /** 按当前 `_sidebarCollapsed` 同步 DOM（类名切换 + 分隔条显隐 + 图标） */
    App.prototype._applySidebar = function () {
        var collapsed = !!this._sidebarCollapsed;
        var sidebar = this.shell.el.sidebar;
        if (sidebar) {
            sidebar.classList.toggle('rad-chat-sidebar-collapsed', collapsed);
            // ★★★ U13 续(2026-09-28)：折叠后侧栏内容必须**退出交互与可访问树**。
            //   缺陷：折叠只是 `width:0 + overflow:hidden`，里面的「公司主体」「加载更多」
            //   等控件仍**可被 Tab 聚焦**（实测在 768px 下探针量到 18px 宽的"命中区"）
            //   ⇒ 键盘用户会 focus 到看不见的东西（不可见焦点，WCAG 2.4.7 反例）。
            //   `inert` 一步同时做到：移出 Tab 序 + 移出 a11y 树 + 屏蔽指针事件。
            if (collapsed) {
                sidebar.setAttribute('inert', '');
                sidebar.setAttribute('aria-hidden', 'true');
            } else {
                sidebar.removeAttribute('inert');
                sidebar.removeAttribute('aria-hidden');
            }
            // ★ 2026-09-14 真机实测缺陷修复：拖拽持久化写入的是**内联** width，其优先级高于
            //   `.rad-chat-sidebar-collapsed { width:0 }` → 折叠后侧栏仍占原宽度（未真正收起）。
            //   故折叠时清空内联宽度让类生效，展开时用记忆宽度恢复。
            if (collapsed) sidebar.style.width = '';
            else if (this._sidebarWidth) sidebar.style.width = this._sidebarWidth + 'px';
        }
        var resizer = this.shell.el.sidebarResizer;
        if (resizer) resizer.style.display = collapsed ? 'none' : 'block';
        var btn = this.shell.el.sidebarToggle;
        if (btn) {
            var i = btn.querySelector('i');
            if (i) i.className = collapsed ? 'ri-sidebar-unfold-line' : 'ri-side-bar-line';
            btn.setAttribute('title', collapsed ? '展开侧栏' : '折叠侧栏');
        }
        // ★ 2026-09-14：主区常显「展开」按钮 —— 仅折叠时可见（侧栏内按钮此时不可点，必须留可逆入口）
        var exp = this.shell.el.sidebarExpand;
        if (exp) {
            exp.style.display = collapsed ? 'flex' : 'none';
            var ei = exp.querySelector('i');
            if (ei) ei.className = 'ri-side-bar-line';
        }
        return this;
    };

    /**
     * 折叠/展开侧栏。
     * @param force true=折叠 / false=展开 / 省略=取反
     * @param opts  `{auto:true}` = 由**环境**（窄屏）驱动 —— 不写入用户偏好，见下
     *
     * ★★★ U13 续(2026-09-28)：**自动折叠不持久化**。
     *   原实现把每次折叠都写进 `cn.sidebar.collapsed` ⇒ 在 768px 窗口被自动收起后，
     *   下次在 1440px 打开仍是收起的（用户看到"侧栏莫名其妙没了"，且无从归因）。
     *   语义澄清：
     *     · 用户显式操作 ⇒ 是**偏好**，持久化；
     *     · 环境驱动（视口过窄）⇒ 是**当前会话的适配**，不持久化。
     */
    App.prototype.toggleSidebar = function (force, opts) {
        var auto = !!(opts && opts.auto);
        // 显式操作（用户点击）才清除"自动折叠"标记 ⇒ 后续尺寸变化不再覆盖用户选择
        if (!auto) this._sidebarAutoCollapsed = false;
        this._sidebarCollapsed = (force == null) ? !this._sidebarCollapsed : !!force;
        this._applySidebar();
        if (!auto) {
            try { localStorage.setItem('cn.sidebar.collapsed', this._sidebarCollapsed ? '1' : '0'); } catch (e) { /* 隐私模式 */ }
        }
        console.info('[ChatNext] 侧栏' + (this._sidebarCollapsed ? '已折叠' : '已展开') + (auto ? '（窄屏自动，不写入偏好）' : ''));
        return this;
    };

    /* ============ ★ 2026-09-13 基础设施不可用自愈 ============ */
    /**
     * 对齐旧实现 `NlpChatInlineNetwork._handleInfrastructureError`(#L5135) + `_tryAutoRepair`(#L5223)：
     *   ① 展示错误与建议（含诊断服务健康明细，非静默）；
     *   ② 主动 `POST /api/infrastructure/repair` 尝试修复；
     *   ③ 成功 → 提示重发；失败 → 给出**手动启动指南**（`GET /api/infrastructure/diagnostics` 的 startScripts）。
     * 触发条件：SSE `error` 载荷 `error=infrastructure_unavailable`
     *   （生产者 `SseEventPushService#L629`；修复端点 `DynamicDataController#L981`）。
     */
    App.prototype._handleInfrastructureError = function (d) {
        var self = this;
        d = d || {};
        var msg = d.message || '服务连接失败';
        var lines = ['⚠️ ' + msg];
        if (d.suggestion) lines.push(d.suggestion);
        // 诊断明细（服务健康）：对齐旧实现的服务列表展示，转为文本不倾倒原始 JSON
        var diag = d.diagnostics;
        if (diag && diag.services) {
            var svcLines = [];
            for (var svc in diag.services) {
                var h = diag.services[svc] || {};
                svcLines.push((h.healthy ? '✅ ' : '❌ ') + svc + '：' + (h.healthy ? '正常' : (h.message || '异常')));
            }
            if (svcLines.length) lines.push('诊断信息：\n' + svcLines.join('\n'));
        }
        if (diag && diag.suggestedActions && diag.suggestedActions.length) {
            lines.push('建议操作：\n' + diag.suggestedActions.map(function (a, i) { return (i + 1) + '. ' + a; }).join('\n'));
        }
        // ★ 2026-11-11（P1-C4）：统一错误卡（原因/影响/下一步 + 动作），替代纯文本追加
        this._appendErrorCard({
            code: 'INFRA_UNAVAILABLE',
            title: '服务连接失败',
            cause: msg,
            impact: '本轮请求未执行，已有会话内容不受影响。',
            next: '正在自动尝试修复；若仍失败，请按「诊断详情」中的启动指引处理后重新发送。',
            detail: lines.slice(1).join('\n'),
            actions: ['copy']
        });
        this.taskPanel.step('infra', '检测到基础设施不可用，尝试自动修复...', 'running');
        // 终止本轮忙碌态（对齐旧实现：错误后收起停止按钮 / 进度归零）
        this._endTurn(this._turnConvoId());
        if (this.ctx.watchdog) this.ctx.watchdog.stop();

        // 主动修复（60s 超时口径与旧实现一致）
        var xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/infrastructure/repair', true);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var resp = null;
            try { resp = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON → 按失败处理 */ }
            var allHealthy = (xhr.status === 200);
            if (resp && resp.results) {
                for (var s in resp.results) {
                    if (resp.results[s] && resp.results[s].success === false) { allHealthy = false; break; }
                }
            }
            console.info('[ChatNext] 基础设施修复: http=' + xhr.status + ', allHealthy=' + allHealthy);
            if (allHealthy) {
                self.taskPanel.step('infra', '自动修复成功', 'done');
                self.messages.append('assistant', '✅ 基础设施已修复，请重新发送消息。');
            } else {
                self.taskPanel.step('infra', '自动修复失败，请手动启动服务', 'failed');
                self._showInfraGuide();
            }
        };
        xhr.timeout = 60000;
        xhr.ontimeout = function () {
            console.warn('[ChatNext] 基础设施修复请求超时');
            self.taskPanel.step('infra', '自动修复超时，请手动启动服务', 'failed');
            self._showInfraGuide();
        };
        xhr.send(JSON.stringify({}));
        return this;
    };

    /** 修复失败 → 手动启动指南（对齐旧 `_showManualStartupGuide` / `_renderManualGuide`，文本形态） */
    App.prototype._showInfraGuide = function () {
        var self = this;
        var xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/infrastructure/diagnostics', true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var diag = null;
            try { diag = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON → 走兜底文案 */ }
            var lines = ['【手动启动指南】'];
            if (diag && diag.startScripts) {
                for (var svc in diag.startScripts) lines.push('· ' + svc + '：' + diag.startScripts[svc]);
            } else {
                lines.push('请检查服务状态并手动启动 aiserver（端口 9004）。');
            }
            if (diag && diag.deploymentProfile) lines.push('部署版本：' + diag.deploymentProfile);
            self.messages.append('assistant', lines.join('\n'));
        };
        xhr.send();
        return this;
    };

    /* ============ watchdog ============ */
    App.prototype._makeWatchdog = function () {
        var self = this;
        return {
            _lastBiz: 0, _lastAny: 0, _timer: null,
            touch: function (type, isBiz) {
                var now = Date.now();
                this._lastAny = now;
                if (isBiz) this._lastBiz = now;
            },
            start: function () { this._lastBiz = Date.now(); this._lastAny = Date.now(); this.stop(); this._timer = setInterval(function () { self._checkWatchdog(); }, 5000); },
            stop: function () { if (this._timer) { clearInterval(this._timer); this._timer = null; } }
        };
    };

    App.prototype._checkWatchdog = function () {
        var wd = this.ctx.watchdog;
        if (!this._gateBusy()) { wd.stop(); return; }
        // ★ 合法等待不算"无进展"：存在待处理人工确认，或流程处于 paused/waiting 时，续命不报错
        var pendingHuman = this.human.pending().length > 0;
        var st = this.state.flow.status;
        if (pendingHuman || st === 'paused' || st === 'waiting') { wd._lastBiz = Date.now(); return; }
        if (Date.now() - wd._lastBiz > NO_BIZ_TIMEOUT) {
            console.warn('[ChatNext] Watchdog: 长时间无进展（' + Math.round(NO_BIZ_TIMEOUT / 1000) + 's）');
            this.taskPanel.step('watchdog', '长时间无响应（120秒无进展），可能后端处理中，请重试', 'failed');
            this.messages.finishAssistant();
            // ★ 2026-11-11（P1-C4）：看门狗超时也走统一错误卡（带可操作动作）
            this._appendErrorCard({
                code: 'NO_PROGRESS_120S',
                title: '长时间无响应',
                cause: '连续 ' + Math.round(NO_BIZ_TIMEOUT / 1000) + ' 秒没有收到任何业务进展。',
                impact: '本轮结果可能不完整；服务端可能仍在处理。',
                next: '可重试上一条；若反复出现，请转交技术智能体排查。',
                actions: ['retry', 'copy', 'handoff']
            });
            this._endTurn(this._turnConvoId());
            wd.stop();
        }
    };

    /* ============ 会话 ============ */
    /**
     * ★ 2026-09-22：**会话标题自动命名**（LLM 主题优先 → 路由时；无 LLM 主题 → 兜底）。
     *
     * 需求口径：
     *   ① 优先由 LLM 在**意图分解**处返回的"主题"作为标题 —— 该主题随 `flow_route` 事件在
     *      **路由时**到达（见 domains/FlowDomain.js#flow_route），做到"路由即命名、前端即刷新"；
     *   ② 若无 LLM 主题（走零 LLM 关键词预路由 / 通用问答等），由 `complete` 兜底
     *      （优先 `metadata.title`（LLM 主题，无条件写入）→ `complete.title`
     *       → 首条用户消息前 20 字，见 domains/ConnDomain.js#complete）。
     *
     * 保护规则（避免自动命名与人工意图打架）：
     *   · 该会话被**人工重命名**过（`ConvoList#rename` 已登记）→ 自动命名**永不**覆盖；
     *   · 目标标题与会话当前标题相同 → 不发请求（幂等，防事件重放）。
     *
     * @param {string} title    候选标题（空则忽略）
     * @param {string} [convoId] 目标会话（缺省取当前前台会话）
     * @returns {boolean} 是否发起了命名请求
     */
    App.prototype._applyConvoTitle = function (title, convoId) {
        var t = String(title == null ? '' : title).replace(/[\r\n]+/g, ' ').trim();
        if (!t) return false;
        var id = convoId || this.conversationId || '';
        if (!id) { console.warn('[ChatNext] 标题自动命名跳过：无会话 id'); return false; }
        if (!this.convoList || typeof this.convoList.applyTitle !== 'function') return false;
        if (typeof this.convoList.isManuallyRenamed === 'function' && this.convoList.isManuallyRenamed(id)) {
            console.info('[ChatNext] 标题自动命名跳过（会话已被人工重命名）: ' + id);
            return false;
        }
        var row = this.convoList._rows && this.convoList._rows[id];
        var cur = String((row && row.data && row.data.title) || '');
        if (cur === t) return false;                        // 已生效（幂等）
        this.convoList.applyTitle(id, t);
        return true;
    };

    /** ★ M-10：当前"打开的流程定义ID"（`options.processDefId` 未注入时返回 ''，即不参与流程绑定） */
    App.prototype._currentProcessDefId = function () {
        try { return (typeof this.options.processDefId === 'function') ? (this.options.processDefId() || '') : ''; } catch (e) { return ''; }
    };

    /** ★ M-10：某会话绑定的流程定义ID（来自 worklist 条目 `processDefId`；未绑定返回 ''） */
    App.prototype._processDefIdOf = function (convoId) {
        var row = this.convoList && this.convoList._rows && this.convoList._rows[convoId];
        return (row && row.data && row.data.processDefId) || '';
    };

    /**
     * ★ M-10：保证「当前会话 ↔ 当前流程」一致 —— 口径：**一流程可多会话，但一个会话只属于一个流程**。
     * · 会话未绑定（老会话/首次）→ 只补记，不打扰；
     * · 会话绑定的是**别的**流程 → **自动新建对话**（不污染原流程的历史）；
     * · 相同 → 无操作。
     * @param {string} [pid] 目标流程定义ID（缺省取 provider 当前值）
     * @returns {boolean} 是否新建了对话
     */
    App.prototype.ensureProcessBinding = function (pid) {
        pid = pid || this._currentProcessDefId();
        if (!pid) return false;
        var cur = this.conversationProcessDefId || this._processDefIdOf(this.conversationId);
        if (!cur) { this.conversationProcessDefId = pid; return false; }
        if (cur === pid) return false;
        if (this.convoList && typeof this.convoList.newConversation === 'function') {
            this.convoList.newConversation();       // → onNew 中按 provider 重记绑定
            return true;
        }
        return false;
    };

    /** ★ M-10：按流程定义过滤侧栏会话列表（工作台"点流程 → 展开该流程的对话"；'' = 不过滤） */
    App.prototype.filterConversationsByProcess = function (pid) {
        if (this.convoList && typeof this.convoList.setProcessFilter === 'function') {
            this.convoList.setProcessFilter(pid || '');
        }
    };

    /**
     * ★ 2026-09-27（多 agent 审计 U1/S1）：**A2A 台账回放**。
     *   打开/切换会话时拉取该会话的 A2A 权威台账（`GET /api/studio/a2a/messages?conversationId=`），
     *   以**与实时事件同构**的载荷经 `bus.dispatch('a2a_record', …)` 注入 —— 复用 AgentDomain 的
     *   幂等去重（键含事件类型+状态）与事件树/AgentView 单一实现，使多 agent 交互在刷新/换机后可见。
     *   同时聚合「参与协作的 Agent」用于参与者统一展示（人在 👥N，agent 在 🤖）。
     */
    App.prototype.replayA2A = function (convoId) {
        var self = this;
        if (!convoId) { this._renderAgentParts([]); return; }
        try {
            var url = '/api/studio/a2a/messages?conversationId=' + encodeURIComponent(convoId) + '&limit=50';
            global.fetch(url, { credentials: 'include' })
                .then(function (r) { return r.json(); })
                .then(function (j) {
                    var rows = (j && (j.data || j.rows || j.items)) || [];
                    if (!Array.isArray(rows)) { rows = []; }
                    var agents = {};
                    rows.forEach(function (row) {
                        if (!row) return;
                        var from = row.from_agent_id || row.fromAgentId || '';
                        var to = row.to_agent_id || row.toAgentId || '';
                        if (from) agents[from] = 1;
                        if (to) agents[to] = 1;
                        var payload = {
                            messageId: row.message_id || row.messageId || '',
                            direction: row.direction || '',
                            status: row.status || '',
                            messageType: row.message_type || row.messageType || '',
                            fromAgentId: from, toAgentId: to,
                            targetNodeId: row.target_node_id || row.targetNodeId || '',
                            conversationId: convoId,
                            requestId: row.request_id || row.requestId || '',
                            timestamp: row.created_at || row.createdAt || 0
                        };
                        try { self.bus.dispatch('a2a_record', { data: JSON.stringify(payload) }); } catch (e) { /* 单条回放失败不影响其余 */ }
                    });
                    // ★ 2026-09-28：账本回放同时回填「执行体返回原文 + 参与 Agent 集合」
                    //   （后者只收业务执行体，内部管道 p2a-route 等不计入 🤖N）
                    self._applyA2aLedger(rows, convoId);
                    // 回放后刷新 Agent 指标/明细（面板已打开时内容立即就位）
                    try { if (self.agentView) self.agentView.refresh(); } catch (e) {}
                })
                .catch(function () { self._renderAgentParts([]); });
        } catch (e) { this._renderAgentParts([]); }
    };

    /**
     * ★ 2026-10-17（SSE 重放）：补拉本会话未收到的 docview_render 事件。
     *
     * <p>时机：每轮 chat 流关闭/中断后（`_startStream` 的 onClose/onError），
     * 以及切换会话后的延迟回放（与 {@link #replayA2A} 同节奏）。</p>
     *
     * <p>去重：服务端为每条 docview 事件分配全局 {@code seq}，本端按会话维护"已见最大 seq"
     * （`_docSeqByConv[conversationId]`）作为水位；重放只派发水位之后的事件，并走与实时事件
     * **完全相同**的 Bus → DocCtxDomain → DocPanel → 视图插件链路。</p>
     *
     * @param {string} [convoId] 指定会话（缺省当前会话；非当前会话不派发，避免串窗）
     */
    App.prototype.replayDocViews = function (convoId) {
        var self = this;
        var cid = convoId || this.conversationId;
        if (!cid) return;
        if (cid !== this.conversationId) return;          // 只回放到当前可见会话
        this._docSeqByConv = this._docSeqByConv || {};
        var after = this._docSeqByConv[cid] || 0;
        try {
            var url = '/api/studio/chat/docview/replay?conversationId=' + encodeURIComponent(cid) +
                '&afterSeq=' + after;
            global.fetch(url, { credentials: 'include' })
                .then(function (r) { return r.json(); })
                .then(function (j) {
                    var list = j && j.events;
                    if (!Array.isArray(list) || !list.length) return;
                    var applied = 0;
                    list.forEach(function (d) {
                        var seq = d ? Number(d.seq) : 0;
                        if (seq && seq <= (self._docSeqByConv[cid] || 0)) return;
                        try {
                            self.bus.dispatch('docview_render', { data: JSON.stringify(d) },
                                { conversationId: cid });
                            applied++;
                            if (seq) self._docSeqByConv[cid] = seq;
                        } catch (e) {
                            console.error('[ChatNext] docview 重放单条失败:', e);
                        }
                    });
                    if (applied) {
                        console.info('[ChatNext] docview 重放补拉: conv=' + cid + ', afterSeq=' + after +
                            ', 补 ' + applied + ' 条');
                    }
                })
                .catch(function (e) {
                    console.warn('[ChatNext] docview 重放请求失败: ' + (e && e.message ? e.message : e));
                });
        } catch (e) {
            console.warn('[ChatNext] docview 重放异常: ' + (e && e.message ? e.message : e));
        }
    };

    /** 协作 Agent 参与者展示（S2：与会话参与者 👥N 并列，避免两套参与者口径分叉） */
    App.prototype._renderAgentParts = function (ids) {
        var el = global.document.getElementById('cn-agent-parts');
        if (!el) return;
        if (!ids || !ids.length) { el.textContent = ''; el.style.display = 'none'; return; }
        // ★ 文案治理：展示**中文名**（不暴露 fin./llm. 前缀与英文能力段）；tooltip 保留原名便于排障
        var self = this;
        var names = ids.map(function (x) { return self._agentDisplayName(x); });
        el.textContent = '🤖' + ids.length + ' · ' + names.join('、');
        el.title = '参与协作的 Agent：' + names.join('、') + '（' + ids.join('、') + '）';
        el.style.display = '';
    };

    /**
     * ★ 2026-09-27（多 agent 审计 U3 + 文案治理）：**agentId → 中文显示名**。
     *   纯英文能力段（bank-statement/tax/…）不直接展示，映射为业务可读名。
     *   ★ S1(2026-09-27)：映射统一收口到 `ChatNext.Copy`（前端唯一映射源），避免 App/CollabView 两处漂移。
     */
    App.prototype._agentDisplayName = function (agentId) {
        var CP = global.ChatNext && global.ChatNext.Copy;
        if (CP) return CP.agentName(agentId);
        if (!agentId) return '智能体';
        return /[\u4e00-\u9fa5]/.test(String(agentId)) ? String(agentId) : '业务智能体';
    };

    /**
     * ★★★ 2026-09-28（展示审计 R3 + P1-6 收口）：**A2A 历史记录回读 → 与实时同一条渲染路径**。
     *
     * <p>此前 `channel=a2a_record` 的历史记录只交给 {@code CollabView} 渲染成"台账行"，
     * 而实时消息走"发言人气泡" ⇒ <b>刷新前后同一事实两种呈现</b>（审计实测 live 气泡 / reload 台账行，
     * 视觉与文案口径均漂移）。现统一：</p>
     * <ol>
     *   <li>先按台账行渲染（保持既有降级能力）；</li>
     *   <li>再用同一份 {@code rec} 出**气泡** —— {@code _appendA2aBubble} 幂等（同 messageId 只更新正文），
     *       并会移除同名台账行（P1-6：同一事实只呈现一次，气泡为唯一呈现）。</li>
     * </ol>
     *
     * <p>本方法对 R3 尤其关键：本地持能路径的受理记录<b>不在协议台账</b>（`a2a_message` 表）里，
     * 只落会话账本；若回读不出气泡，就会出现"实时有受理提示、刷新后消失"。</p>
     */
    App.prototype._onA2aHistoryRecord = function (rec) {
        var self = this;
        if (!rec) return;
        try { if (this.collabView) this.collabView.appendA2A(rec); } catch (e) { /* 非致命 */ }
        try { this._appendA2aBubble(rec, rec.payload, true); } catch (e) {
            console.warn('[ChatNext] A2A 历史记录出泡失败(降级为台账行): ' + e);
        }
    };

    /** 内部管道身份（非业务执行体）：归「系统」发言人，且不计入 🤖N 角标 */
    // ★ 2026-11-07：sa-router 是 SuperAgent 的内部派发管道（与 p2a-route 同级），
    //   此前未登记导致 SA 派发气泡被当成"跨节点未验签执行体"，用户面出现「未验证」徽章。
    var A2A_INTERNAL_SENDERS = { 'studio': 1, 'collaboration-service': 1, 'p2a-route': 1, 'sa-router': 1, '': 1 };

    /** 是否内部管道（含节点 ID 串，如 clone-t-split-llmagent） */
    function isA2aInternal(id) {
        return A2A_INTERNAL_SENDERS[id] === 1 || String(id).indexOf('t-split-') >= 0;
    }

    /**
     * ★ 2026-11-07（SA 交互契约 v1）：身份信任级。
     *
     * <p>优先取后端 {@code identityVerdict}（A2aAgentIdentity 判定结论）：
     * {@code OK/NOT_CONFIGURED} = 可信（不显示徽章）、{@code UNSIGNED} = 未验证。
     * 无该字段（旧记录/旧节点）才回落"跨节点即声称级"的历史口径。</p>
     */
    function trustOfA2a(d, internal) {
        if (internal) return '';
        var v = (d && d.identityVerdict) ? String(d.identityVerdict).toUpperCase() : '';
        if (v === 'OK' || v === 'NOT_CONFIGURED') return '';
        if (v === 'UNSIGNED') return 'claimed';
        return (d && d.targetNodeId && String(d.targetNodeId).trim()) ? 'claimed' : '';
    }

    /**
     * ★★★ 2026-09-28（双渲染器口径统一）：A2A 行 → **用户可读文案**。
     *
     * <p>唯一文案源已收口到 {@code ChatNext.Copy.a2aLine}（与 `CollabView` 会话台账行共用同一实现），
     * 本方法退化为**薄委托**——禁止再在 App 内复写一套（历史上气泡与台账行各写一套，同一事件两种说法）。</p>
     *
     * @param payload 执行体返回载荷（来自会话账本 `payload_json`；SSE 事件本身不带）
     */
    App.prototype._a2aCopy = function (d, payload) {
        var CP = global.ChatNext && global.ChatNext.Copy;
        if (CP && CP.a2aLine) return CP.a2aLine(d, payload);
        return '';
    };

    /**
     * ★ 2026-09-28：执行体返回**原文**抽取（薄委托，唯一实现在 {@code ChatNext.Copy.a2aPayloadText}）。
     *   原文只对**执行体返回值**有意义；请求信封（`{action,parameters}`）不外泄。
     */
    App.prototype._a2aPayloadText = function (payload) {
        var CP = global.ChatNext && global.ChatNext.Copy;
        if (CP && CP.a2aPayloadText) return CP.a2aPayloadText(payload);
        return '';
    };

    /**
     * ★★★ 2026-09-28（多 Agent 发言人框 + 原文回显 + 状态原地更新）：
     *   把 A2A 消息渲染为**发言人气泡**（agent 也是"人"，每家一个独立发言人框）。
     *
     * <p>与旧版差异：幂等键 = **messageId**；同一 messageId 的后续状态推进
     * （`SENT→PUBLISHED→LOCAL_CONSUMED/UNDELIVERABLE`）与原文到达，都**原地更新同一气泡**
     * ——旧版首次出泡即 `return`，气泡永远停在首帧文案（假成功 / 无原文的根因之一）。</p>
     *
     * <p>发言人口径：内部管道（studio/collaboration-service/p2a-route/空/节点 ID 串）→「系统」；
     * 其余一律以 Agent 中文名作为**独立发言人**（`speakerKind='agent'` → 渲染为「✨ 名称：」）。</p>
     *
     * @param skipSync 账本同步自身的补泡调用置 true，避免 sync→append→sync 递归
     */
    App.prototype._appendA2aBubble = function (d, payload, skipSync) {
        if (!d || !this.messages) return;
        // ★★★ 2026-09-28（审计 P0-1）：内部中继批次（FLOW-RELAY FLOW_BATCH）**不出气泡**。
        //   文案源已返回空串，但此处再显式拦一道（防文案源被绕过 / payload 缺失场景）。
        var CP0 = global.ChatNext && global.ChatNext.Copy;
        if (CP0 && CP0.isRelayInternal && CP0.isRelayInternal(d, payload)) return;
        /**
         * ★ 2026-11-14（消费归一）：聊天链路已有助手正文承载结果 ⇒ 不再出重复 A2A 气泡。
         * 标记来源：实时事件 `saResult.suppressA2aBubble`；历史台账 `suppressBubble`。
         * Trigger 结果传 false，仍按执行体气泡展示。
         */
        var sr0 = (CP0 && CP0.saResult) ? CP0.saResult(d) : null;
        if ((sr0 && sr0.suppressA2aBubble) || d.suppressBubble) return;
        // 实时 a2a_failed 不带信封：SA 内部派发的失败由助手正文承载，不再重复出气泡。
        // Trigger 结果走 a2a_record/TRIGGER_RESULT，不受此判定影响。
        var saInternal = d.fromAgentId === 'sa-router' || d.toAgentId === 'sa-router';
        if (d.eventType === 'a2a_failed' && saInternal) return;
        var text = this._a2aCopy(d, payload);
        if (!text) return;
        var mid = d.messageId || '';
        if (!mid) return;
        var from = d.fromAgentId || '';
        var internal = isA2aInternal(from);
        // ★ 2026-11-07（SA 交互契约 v1）：身份信任级改由 trustOfA2a 统一判定
        //   （后端 identityVerdict 优先，缺省回落旧的"跨节点=声称级"口径）。
        var trust = trustOfA2a(d, internal);
        // ★ 2026-09-28（审计 Y6）：失败态驱动气泡红色边框（此前成功/失败同色，失败被"看起来正常"）
        var fail = false;
        try {
            // ★ 2026-10-24：失败判定与文案源统一 —— a2aLine 走 a2aFailureView（含 d.error），
            //   此处也必须同源，否则"文案已是失败、气泡却仍是成功样式"。
            var fv0 = (CP0 && CP0.a2aFailureView) ? CP0.a2aFailureView(d, payload) : null;
            if (fv0) {
                fail = true;
            } else {
                var stt = String(d.status || '').toUpperCase();
                if (CP0 && CP0.isFailStatus) fail = CP0.isFailStatus(stt);
                else fail = /UNDELIVERABLE|FAILED|ERROR|TIMEOUT/.test(stt);
                if (payload && payload.success === false) fail = true;
            }
        } catch (e) { /* 非致命 */ }
        this._a2aBubbleMsgIds = this._a2aBubbleMsgIds || {};
        var msgId = this._a2aBubbleMsgIds[mid];
        if (msgId) {
            // 已出泡 → 仅刷新正文（状态推进 / 原文到达）
            this.messages.updateContent(msgId, text);
            try { this.messages.markFail && this.messages.markFail(msgId, fail); } catch (e) { }
            // ★ 2026-11-07：身份结论会随状态推进（SENT=UNSIGNED → PUBLISHED=OK），
            //   徽章必须同步刷新，否则首个事件会把「未验证」固化在气泡上。
            try { this.messages.markTrust && this.messages.markTrust(msgId, trust); } catch (e) { }
        } else {
            var el = this.messages.append('user', text, 'a2a_' + mid, {
                senderUserId: internal ? '__system__' : from,
                senderName: internal ? '系统' : this._agentDisplayName(from),
                speakerKind: internal ? 'system' : 'agent',
                a2a: true,               // ★ 审计 P0-2/Y4：任何 A2A 气泡都走协作外观
                agentTrust: trust,
                a2aFail: fail
            });
            if (el) this._a2aBubbleMsgIds[mid] = 'a2a_' + mid;
        }
        // ★★★ 2026-11-08（G1）：失败回执必须可操作 —— 重试上一条 / 换个智能体；
        //   系统类失败再追加「转交技术智能体排查」（业务失败不出现技术转交）。
        try { this._renderA2aActions(d, payload); } catch (e) { /* 非致命 */ }
        // ★★★ 2026-11-08（G2）：失败回执 → 本轮不再宣称「本轮完成」。
        //   判定：当前会话 + 本轮新鲜（执行中或发送后 5 分钟内），避免历史回放误伤。
        try {
            var sameConv = !d.conversationId || !this.conversationId || d.conversationId === this.conversationId;
            if (fail && sameConv && this._turnIsFresh()) {
                this.state.conn.turnFailure = { at: Date.now(), messageId: mid, fromAgentId: from };
                this.taskPanel.markIncomplete('本轮未完成');
            }
        } catch (e) { /* 非致命 */ }
        // ★★★ 2026-09-28（审计 P1-6）：气泡已成唯一呈现 ⇒ 移除同 messageId 的台账行
        //   （同一事实此前在消息流里出现两次；见 CollabView.removeLine 注释）
        try {
            if (this.collabView && this.collabView.removeLine) this.collabView.removeLine(mid);
        } catch (e) { /* 非致命 */ }
        if (!skipSync) this._scheduleA2aLedgerSync();
    };

    /**
     * ★★★ 2026-11-08（G1）：**失败回执的操作条**。
     *
     * <p>旧实现只在系统类失败时给一个「转交技术智能体排查」，业务失败（如
     * `UNDELIVERABLE` 投递未受理）只有一句文案，用户只能重新打字。现口径：</p>
     * <ul>
     *   <li><b>重试上一条</b>：把上一条用户请求填回输入框（**不自动发送**）——
     *       后端按「时间戳 + 内容哈希」生成消息 ID，自动重发会产生第二条用户消息并再次执行；
     *       填回 + 人工确认是当前唯一不破坏幂等口径的重试方式；</li>
     *   <li><b>换个智能体</b>：预填 `@` 并打开候选面板，让用户换一个执行体；</li>
     *   <li><b>转交技术智能体排查</b>：仅 {@code a2aFailureView().system === true} 时出现，
     *       业务失败不出现（避免把业务问题当技术故障）。</li>
     * </ul>
     *
     * <p>幂等：同一 messageId 的气泡可能被状态推进/账本回填多次刷新，
     * 每次先移除旧操作条再按最新判定重建，不会堆叠。</p>
     */
    App.prototype._renderA2aActions = function (d, payload) {
        if (!d || !d.messageId || !this.messages || !this.messages.el) return;
        var CP = global.ChatNext && global.ChatNext.Copy;
        var mid = String(d.messageId).replace(/["\\]/g, '');
        var el = this.messages.el.querySelector('[data-msg-id="a2a_' + mid + '"]');
        if (!el) return;
        var body = el.querySelector('.rad-chat-msg-body');
        if (!body) return;
        var old = body.querySelector('.cn-a2a-actions');
        if (old) old.remove();
        var view = (CP && CP.a2aFailureView) ? CP.a2aFailureView(d, payload) : null;
        if (!view) return;                       // 成功回执不出操作条
        var self = this;
        var bar = this._buildFailureActionBar({
            system: !!view.system,
            onHandoff: function (btn) { self._handoffA2aToDevAgent(d, payload, btn); }
        });
        body.appendChild(bar);
    };

    /**
     * ★ 2026-11-09（工具失败恢复口径）：本轮**工具级失败**的计数。
     *
     * <p>用途：收尾时判断本轮失败到底是「执行体没送达/没回执」（可以换个执行体重发），
     * 还是「某一个工具报错」（重发同一句话大概率复现同一个参数错误，给「重试上一条」
     * 只会诱导用户原地重试）。工具卡的终态记录在 {@code ToolCard._cards[*]._status}。</p>
     */
    App.prototype._failedToolCount = function () {
        var tc = this.toolCard;
        if (!tc || !tc._cards) return 0;
        var n = 0;
        for (var k in tc._cards) {
            if (!Object.prototype.hasOwnProperty.call(tc._cards, k)) continue;
            var st = tc._cards[k] && tc._cards[k]._status;
            if (st === 'failed' || st === 'error') n++;
        }
        return n;
    };

    /**
     * ★ 2026-11-08（G1）：失败操作条（消息级通用）。
     *
     * @param {{system?:boolean, kind?:string, onHandoff?:function}} opts
     *        kind='tool' 时隐藏「重试上一条」——工具级失败通常是参数/技能归属错误，
     *        原样重发会复现同一个错误，保留「换个智能体」即可。
     * @returns {HTMLElement}
     */
    App.prototype._buildFailureActionBar = function (opts) {
        opts = opts || {};
        var self = this;
        var bar = document.createElement('div');
        bar.className = 'cn-a2a-actions';
        bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:8px';
        var mk = function (label, icon, title, fn) {
            var b = document.createElement('button');
            b.type = 'button';
            b.title = title || '';
            b.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:6px;' +
                'border:1px solid #cbd5e1;background:#fff;color:#334155;font-size:12px;cursor:pointer';
            b.innerHTML = '<i class="' + icon + '"></i><span>' + label + '</span>';
            b.addEventListener('click', function (e) {
                if (e) { e.preventDefault(); e.stopPropagation(); }
                fn(b);
            });
            return b;
        };
        // ① 重试上一条：只填回输入框，不自动发送（服务端无"按原 messageId 重放"的幂等接口）
        //    ★ 2026-11-09：工具级失败（kind='tool'）不渲染该按钮 —— 参数/技能归属错误
        //    原样重发会复现同一个失败，只会诱导用户原地重试。
        var noteRetry = function (msg) {
            var note = bar.querySelector('.cn-a2a-retry-note');
            if (!note) {
                note = document.createElement('span');
                note.className = 'cn-a2a-retry-note';
                note.style.cssText = 'font-size:11.5px;color:#64748b;align-self:center';
                bar.appendChild(note);
            }
            note.textContent = msg;
            setTimeout(function () { if (note.parentNode) note.parentNode.removeChild(note); }, 4000);
        };
        if (opts.kind !== 'tool') bar.appendChild(mk('重试上一条', 'ri-refresh-line',
            '把本轮请求（含 @ 智能体绑定）填回输入框，确认后发送；不会自动重复执行',
            function () {
                var turn = self._lastTurn;
                var text = turn && turn.display
                    ? turn.display
                    : (self.messages.lastUserText ? self.messages.lastUserText() : '');
                if (!text) return;
                if (self._gateBusy()) {
                    noteRetry('当前轮仍在执行，请先停止再重试');
                    return;
                }
                try { if (self.composer) self.composer.value(text); } catch (e) { /* 忽略 */ }
                // ★ 恢复本轮结构化 @ 绑定：候选目录未加载时，单靠文本解析会丢寻址
                try {
                    if (turn && turn.mentions && self.composer && self.composer.setPendingMentions) {
                        self.composer.setPendingMentions(turn.mentions);
                    }
                } catch (e) { /* 忽略 */ }
                var ta = self.shell && self.shell.el && self.shell.el.textarea;
                if (ta) { try { ta.focus(); } catch (e) { /* 忽略 */ } }
                noteRetry('已填回，请确认后发送（不会自动执行）');
            }));
        // ② 换个智能体：预填 @ 并打开候选面板
        bar.appendChild(mk('换个智能体', 'ri-robot-2-line',
            '打开智能体候选，换一个执行体重发',
            function () {
                try {
                    if (!self.composer) return;
                    self.composer.value('@');
                    var ta = self.shell && self.shell.el && self.shell.el.textarea;
                    if (ta) { ta.focus(); }
                    if (self.composer._mentionInput) self.composer._mentionInput();
                } catch (e) { /* 忽略 */ }
            }));
        // ③ 系统类失败：保留技术转交入口
        if (opts.system && typeof opts.onHandoff === 'function') {
            bar.appendChild(mk('转交技术智能体排查', 'ri-customer-service-2-line',
                '把本次失败的原始技术信息（错误详情、消息ID、节点、载荷）转交技术智能体排查；业务对话不展示这些专业信息',
                function (btn) {
                    btn.disabled = true;
                    btn.classList.add('is-sent');
                    var sp = btn.querySelector('span');
                    if (sp) sp.textContent = '已打开技术智能体';
                    opts.onHandoff(btn);
                }));
        }
        return bar;
    };

    /**
     * ★ 2026-11-08（G1/G2）：**聊天终帧失败**的操作条 —— 挂在收尾的 assistant 气泡上。
     *
     * <p>与 A2A 失败气泡不同：SuperAgent 的失败终帧是 `complete.success=false`
     * （文案 `「llm.tax」未能完成该请求：投递未获受理回执(5000ms)`），它走 chat 流而不是 A2A 事件。
     * 旧实现只把这句话上屏，用户没有任何可点的下一步。</p>
     */
    App.prototype._renderChatFailureActions = function (d) {
        var self = this;
        // ★ 2026-11-09：区分「工具级失败」与「整轮失败」——
        //   本轮新增了 failed 工具卡 ⇒ 失败原因是单个工具（参数/技能归属/上游报错），
        //   此时不给「重试上一条」（原样重发会复现），只保留「换个智能体」。
        var base = (typeof this._toolFailBase === 'number') ? this._toolFailBase : 0;
        var stored = this.state && this.state.conn ? this.state.conn.turnFailure : null;
        var kind = (stored && stored.kind) ? stored.kind
            : ((this._failedToolCount() > base) ? 'tool' : 'turn');
        // 落回本轮事实：历史重载后重挂操作条时，口径不因工具卡已清空而退回「整轮失败」
        if (stored && typeof stored === 'object' && !stored.kind) stored.kind = kind;
        var attach = function () {
            var el = self.messages && self.messages.lastAssistantEl ? self.messages.lastAssistantEl() : null;
            // ★ 收尾气泡可能刚被 append/替换（lastAssistantEl 还指向旧的进度气泡）→ 回落 DOM 末条助手消息
            if (!el || !global.document.body.contains(el)) {
                var list = (self.messages && self.messages.el)
                    ? self.messages.el.querySelectorAll('.rad-chat-msg-assistant') : [];
                el = list.length ? list[list.length - 1] : null;
            }
            if (!el) return;
            var body = el.querySelector('.rad-chat-msg-body') || el;
            var old = body.querySelector('.cn-a2a-actions');
            if (old) old.remove();
            // 聊天终帧没有结构化 retryable/system 字段 → 只给业务动作（重试 / 换执行体）
            body.appendChild(self._buildFailureActionBar({ system: false, kind: kind }));
        };
        attach();
        // ★ 2026-11-08（G1 补）：complete 与气泡收尾存在一帧时序差 —— 150ms 后再挂一次（幂等重建）
        try { setTimeout(attach, 150); } catch (e) { /* 忽略 */ }
    };

    /** 本轮是否仍在有效窗口内（用于失败态收敛，避免历史回放误伤当前任务面板） */
    App.prototype._turnIsFresh = function () {
        if (this._gateBusy()) return true;
        return !!(this._turnStartedAt && (Date.now() - this._turnStartedAt) < 300000);
    };

    /**
     * ★★★ 2026-10-24：打开技术智能体入口并预填**技术排查报告**。
     *
     * <p>为什么走页面预填而不是在当前业务会话里发消息：聊天正文会被持久化并在刷新后回显，
     * 若把 agentId/节点/原始堆栈直接发进业务会话，等于把专业信息永久摊在业务人员面前。
     * 预填到 devAgent 输入框既完成"转交"，又让专业信息只出现在技术智能体上下文里。</p>
     */
    App.prototype._handoffA2aToDevAgent = function (d, payload, btn) {
        var CP = global.ChatNext && global.ChatNext.Copy;
        var report = (CP && CP.a2aTechnicalReport) ? CP.a2aTechnicalReport(d, payload) : '';
        if (!report) return;
        if (btn) {
            btn.disabled = true;
            btn.classList.add('is-sent');
            var sp = btn.querySelector('span');
            if (sp) sp.textContent = '已打开技术智能体';
        }
        var url = 'dev-agent.html?prefill=' + encodeURIComponent(report);
        // ★ 2026-10-24：dev-agent.html 已改为 desktop-chat.html 的别名并会跨页转发，
        //   直接带 prefill 会被转发脚本丢弃 ⇒ 这里直接指向统一对话宿主（domain=dev）。
        try {
            var u = new global.URL('desktop-chat.html', global.location.href);
            u.search = '';
            u.hash = '';
            url = u.href + '?domain=dev&prefill=' + encodeURIComponent(report);
        } catch (e) { /* 老浏览器保留相对 dev-agent.html 兜底 */ }
        var win = null;
        try { win = global.open(url, '_blank'); } catch (e) { win = null; }
        if (!win) {
            // 弹窗被拦截 → 当前页跳转（仍完成转交，不静默失败）
            global.location.href = url;
        }
    };

    /** 账本同步节流（同一批 A2A 事件只拉一次账本） */
    App.prototype._scheduleA2aLedgerSync = function () {
        var self = this;
        if (this._a2aSyncTimer) return;
        this._a2aSyncTimer = global.setTimeout(function () {
            self._a2aSyncTimer = null;
            try { self._syncA2aLedger(); } catch (e) { /* 非致命：原文缺失时退化为信封文案 */ }
        }, 700);
    };

    /**
     * ★ 2026-09-28：从**会话账本**取回「执行体返回原文 + 参与 Agent 集合」。
     *
     * <p>为什么必须走账本：A2A 的 SSE 事件只带信封（messageId/direction/status/…），
     * 返回内容（`payload_json`）只在协议侧台账与会话账本里；账本才是原文权威源。</p>
     * <p>一次拉取同时解决两件事：① 已出泡气泡的正文刷新（原文/失败原因）；
     * ② 🤖N 角标实时刷新（旧版只在切会话时刷新 ⇒ 实时不亮）。</p>
     */
    App.prototype._syncA2aLedger = function () {
        var self = this;
        var cid = this.conversationId;
        if (!cid) return;
        global.fetch('/api/studio/a2a/messages?conversationId=' + encodeURIComponent(cid) + '&limit=50',
            { credentials: 'include' })
            .then(function (r) { return r.json(); })
            .then(function (j) {
                var rows = (j && (j.data || j.rows || j.items)) || [];
                self._applyA2aLedger(Array.isArray(rows) ? rows : [], cid);
            })
            .catch(function () { /* 非致命 */ });
    };

    /** 把账本行落到 UI：① 原文刷新已出泡 ② 缺失的补泡 ③ agent 集合刷新 🤖N 角标 */
    App.prototype._applyA2aLedger = function (rows, cid) {
        var self = this;
        var agents = {};
        this._a2aPayloads = this._a2aPayloads || {};
        (rows || []).forEach(function (row) {
            if (!row) return;
            var from = row.from_agent_id || row.fromAgentId || '';
            var to = row.to_agent_id || row.toAgentId || '';
            var mid0 = row.message_id || row.messageId || '';
            var payload0 = null;
            try {
                var raw0 = row.payload_json || row.payloadJson;
                if (raw0) payload0 = (typeof raw0 === 'string') ? JSON.parse(raw0) : raw0;
            } catch (e) { payload0 = null; }
            // ★★★ 2026-09-28（审计 P0-1）：内部中继批次不计入参与者、不补泡、不刷台账行
            //   （此前 8 条 fr_* 批次既进 🤖N 集合又各出一个 JSON 气泡）
            var CPz = global.ChatNext && global.ChatNext.Copy;
            if (CPz && CPz.isRelayInternal && CPz.isRelayInternal({
                messageId: mid0, sceneGroupId: row.scene_group_id || row.sceneGroupId || ''
            }, payload0)) return;
            // 参与者集合只收**业务执行体**（内部管道与节点 ID 不算 Agent）
            if (from && !isA2aInternal(from)) agents[from] = 1;
            if (to && !isA2aInternal(to)) agents[to] = 1;
            var mid = mid0;
            if (!mid) return;
            var payload = payload0;
            self._a2aPayloads[mid] = payload;
            var d = {
                messageId: mid,
                direction: row.direction || '',
                status: row.status || '',
                messageType: row.message_type || row.messageType || '',
                fromAgentId: from, toAgentId: to,
                targetNodeId: row.target_node_id || row.targetNodeId || '',
                sceneGroupId: row.scene_group_id || row.sceneGroupId || '',
                // ★★ UI/UE 审计第二波(2026-09-28)：**失败原因透传**。协议台账 `a2a_message.error`
                //   本来就有原因，但此前未并入 `d` ⇒ 回读时 `a2aLine` 取不到 reason，
                //   同一失败在"实时"显示具体原因、在"刷新后"退化成「投递失败」（表现不一致）。
                error: row.error || '',
                conversationId: cid,
                timestamp: row.created_at || row.createdAt || 0
            };
            var text = self._a2aCopy(d, payload);
            var msgId = (self._a2aBubbleMsgIds || {})[mid];
            if (msgId) {
                self.messages.updateContent(msgId, text);
                // ★ 2026-10-24：回填账本后失败判定可能变化（如原文到达才知道是系统异常），
                //   同步刷新「转交技术智能体」选项（幂等重建）。
                try { self._renderA2aHandoff(d, payload); } catch (e) { /* 非致命 */ }
            } else if (text) {
                self._appendA2aBubble(d, payload, true);
            }
            // ★★★ 2026-09-28（P1-4 收口）：协议台账才有 `target_node_id` ⇒ 在此**后知身份**，
            //   原位补信任徽章（否则"实时有徽章、刷新后消失"——实测回归）。
            try {
                if (self.messages.markTrust) {
                    self.messages.markTrust('a2a_' + mid, d.targetNodeId ? 'claimed' : '');
                }
            } catch (e) { /* 非致命 */ }
            // ★★★ 2026-09-28（双渲染器口径统一）：台账行**同源刷新**
            //   台账行只拿到事件信封（无 payload），若不回填会与气泡口径分叉
            //   （实测：气泡已示失败原因，台账行仍写「已回复（正文同步中…）」）。
            try {
                if (self.collabView && self.collabView.updateLineText) {
                    self.collabView.updateLineText(mid, text);
                }
            } catch (e) { /* 单行刷新失败不影响主链 */ }
        });
        this._renderAgentParts(Object.keys(agents));
    };

    /**
     * ★ 2026-10-18（UI/UE 审计）：会话切换/新建时复位流程态。
     *   缺陷：`state.flow.scene` 会保留上一会话的流程名（实测「任务步骤 · 业务单据导出0/0 步完成」
     *   串到新会话），`send` 里 `taskPanel.reset(state.flow.scene)` 把它带进本轮。
     *   本方法只清 UI 归属，不动事件树（事件树由 selectConversation 的 store.clear 处理）。
     */
    App.prototype._resetFlowState = function () {
        var f = this.state.flow || (this.state.flow = {});
        f.processInstId = '';
        f.scene = '';
        f.route = '';
        f.status = 'idle';
        f.steps = [];
        f.artifacts = [];
        f.pausedMessage = '';
        f.pausedSummary = '';
        f.startedAt = 0;
        f.completedAt = 0;
        if (this.taskPanel && typeof this.taskPanel.reset === 'function') this.taskPanel.reset('');
    };

    /**
     * ★ 2026-11-08（G5）：复位协作面板/指标。
     *
     * <p>缺陷（通道 ft 实测，证据见
     *   docs\blog\superagent-uiux-20261108\superagent-uiux-20261108.md 协作图复位一节）：
     *   `state.agent` 是全局单例，切会话时只清了事件树/工具卡，
     * 协作面板仍显示上一个会话的委托记录（打开 18:31 会话，面板却是 19:19 的两条委托）。
     * 现口径：切会话/新建/删除/退出协作都先清空，再由 `replayA2A(convoId)` 按会话回放补齐。</p>
     */
    App.prototype._resetAgentState = function () {
        this.state.agent = { nodes: {}, edges: {}, messages: [] };
        try { if (this.agentView && this.agentView.refresh) this.agentView.refresh(); } catch (e) { /* 非致命 */ }
        return this;
    };

    App.prototype.selectConversation = function (convoId) {
        var self = this;
        this._saveDraft();                       // ★ R2-6：切走前保存当前会话草稿
        // ★ R3-12：清理跨会话残留（事件树/工具卡/文档文件行），避免"显示上一会话的执行树"与内存单调增长
        if (this.store && this.store.clear) this.store.clear();
        // ★ 2026-11-08（G5）：协作面板/指标按会话隔离 —— 否则切到 A 会话仍显示 B 会话的委托记录
        this._resetAgentState();
        // ★ 2026-11-08（G2）：本轮连接态/失败态不得跨会话残留
        this.state.conn.completed = false;
        this.state.conn.errors = [];
        this.state.conn.turnFailure = null;
        // ★ 2026-11-08（G3 补）：上一个会话的"门已失效"提示条不得跟到新会话
        try { if (this.confirmBar && this.confirmBar._clearRecover) this.confirmBar._clearRecover(); } catch (e) { /* 非致命 */ }
        if (this.timeline) this.timeline.clear();
        if (this.toolCard && this.toolCard.clear) this.toolCard.clear();
        this._toolFailBase = 0;
        if (this.docPanel && this.docPanel.clearFiles) this.docPanel.clearFiles();
        // ★ 2026-10-17（SSE 重放）：视图块属于会话运行时产物，切会话先清空，再由重放补齐
        if (this.docPanel && this.docPanel.clearViews) this.docPanel.clearViews();
        this._docSeqByConv = this._docSeqByConv || {};
        // ★ 2026-09-27/28（多 agent U3 + 发言人框）：切会话 → A2A 发言人幂等表与原文缓存复位
        //   （回放可重新出泡；避免上一会话的 messageId/原文串显到当前会话）
        this._a2aBubbleMsgIds = {};
        this._a2aPayloads = {};
        this._resetFlowState();                  // ★ 2026-10-18：切会话不继承上一会话流程名/步骤
        this.conversationId = convoId; this.sessionId = convoId;        // ★ M-10：切换会话 → 同步该会话绑定的流程（供"流程 ↔ 会话"一致性判断）
        // ★ P1-2(2026-09-26)：产出物横幅按会话重载（产物归属以会话为维度，不可跨会话串显）
        if (this.artifactBar) {
            this.artifactBar.hide();
            this.artifactBar.setConversation(convoId);
        }
        this.shell.qa('[data-action=toggleArtifacts]').forEach(function (b) { b.classList.remove('active'); });
        // ★ 2026-09-27（多 agent 审计 U1/U3）：切会话 → **A2A 台账回放**。
        //   时序：必须在 `_loadHistory` **之后**执行 —— 历史装载会重建消息列表，
        //   若在其前回放，发言人气泡会被历史渲染覆盖（实测缺陷）。此处延后触发（幂等：同会话重复触发无副作用）。
        (function (cid) {
            setTimeout(function () { self.replayA2A(cid); }, 1500);
        })(convoId);
        // ★ 2026-10-17（SSE 重放）：切会话 → 视图块已清空，按会话重放 docview（含刷新后重进）
        (function (cid) {
            self._docSeqByConv[cid] = 0;
            setTimeout(function () { self.replayDocViews(cid); }, 1600);
        })(convoId);
        this._historyLimit = 50;   // ★ P2：切会话 → 历史窗口复位为最近 50 条（"加载更早"按需扩大）
        this.conversationProcessDefId = this._processDefIdOf(convoId);
        // ★ 2026-09-12：切会话 → 重建**会话订阅长连接**（消息可达：A2A/P2P 异步事件落到本会话）
        if (this.convoStream) {
            var csUser = '';
            try { csUser = global.localStorage.getItem('ooder.userId') || ''; } catch (e) { /* 隐私模式不可读 */ }
            this.convoStream.open(convoId, csUser);
        }
        this._loadHistory(convoId);
        // ★ P0-2/P0-3：切到该会话时重放其后台缓存的人工确认（不丢确认）
        this._replayBackgroundConfirms(convoId);
        // ★ 按会话重渲染确认条（否则会把上一个会话的确认卡带到当前会话）
        if (this.confirmBar) this.confirmBar.render();
        this._restoreDraft(convoId);             // ★ R2-6：切回后恢复草稿
        this._applyReadOnly(this._roleOf(convoId));          // ★ R2-9：只读协作态
        this._syncComposerBusy();                // ★ 2026-11-11（P0-B2）：停止按钮按"本会话是否本轮"显示
        // ★ M-3(2026-09-16)：通知页面「当前会话已变」（内核不做任何 DOM 操作；无钩子 → 静默跳过）
        this._notifyConversationChange(convoId, this._convoTitleOf(convoId));
        return this;
    };

    /**
     * ★ M-3(2026-09-16)：会话切换/新建/删除后的**页面级可选钩子**
     *   `options.onConversationChange(convoId, title)` —— 供非侧栏布局（如 workbench 的顶部下拉）
     *   同步「当前会话」显示。内核只透传，不解释用途；未提供即跳过；回调抛错仅告警、不影响切换。
     */
    App.prototype._notifyConversationChange = function (convoId, title) {
        var fn = this.options && this.options.onConversationChange;
        if (typeof fn !== 'function') return;
        try {
            fn(convoId || '', title || '');
        } catch (e) {
            console.warn('[ChatNext] options.onConversationChange 异常: ' + ((e && e.message) || e));
        }
    };

    /** 会话标题（尽力从已加载的行数据取；取不到给空串，由页面自行兜底显示） */
    App.prototype._convoTitleOf = function (convoId) {
        var rows = this.convoList && this.convoList._rows;
        var r = (rows && convoId) ? rows[convoId] : null;
        var d = r && r.data;
        return (d && (d.title || d.name)) || '';
    };

    /**
     * ★ R2-9：取指定会话的角色
     * 优先按 convoId 直查行数据（覆盖"程序化切换未走 ConvoList.select"的路径），
     * 回退到 ConvoList 当前选中行。
     */
    App.prototype._roleOf = function (convoId) {
        var rows = this.convoList && this.convoList._rows;
        if (rows && convoId && rows[convoId] && rows[convoId].data) return rows[convoId].data.mineRole || '';
        return this.convoList ? this.convoList.currentRole() : '';
    };

    /**
     * ★ R2-9：只读协作态（mineRole=reader）—— 禁用发言 + 隐藏确认交互（对齐旧 `_applyReadOnlyState`）
     */
    App.prototype._applyReadOnly = function (role) {
        var ro = role === 'reader';
        if (this._readonly === ro) return this;
        this._readonly = ro;
        if (this.composer && this.composer.readonly) this.composer.readonly(ro, '只读协作，无法发言');
        if (this.confirmBar) this.confirmBar.render();
        console.info('[ChatNext] 会话角色: ' + (role || 'owner') + (ro ? '（只读协作：已禁用发言与确认交互）' : ''));
        return this;
    };

    /** ★ R2-6：按会话记忆未发送文本（对齐旧 NlpChatInlineNetwork 的 _draftMap） */
    App.prototype._saveDraft = function () {
        if (!this.conversationId || !this.composer) return this;
        var v = this.composer.value() || '';
        if (v.trim()) this._drafts[this.conversationId] = v;
        else delete this._drafts[this.conversationId];
        return this;
    };

    App.prototype._restoreDraft = function (convoId) {
        if (this.composer) this.composer.value(this._drafts[convoId] || '');
        return this;
    };

    /** 重放某会话在后台期间缓存的 human_confirm（P0-2） */
    App.prototype._replayBackgroundConfirms = function (convoId) {
        var key = convoId || '__default__';
        var arr = this._bgHuman[key];
        if (!arr || !arr.length) return this;
        this._bgHuman[key] = [];
        console.info('[ChatNext] 重放后台缓存确认: conv=' + key + ', count=' + arr.length);
        for (var i = 0; i < arr.length; i++) {
            try { this.human.receive(arr[i]); } catch (e) { console.warn('[ChatNext] 重放确认失败', e); }
        }
        return this;
    };

    /**
     * ★★★ 2026-10-19（异步 HUMAN 门补拉）：从会话消息接口补拉 `pendingHumanGates` 并重建卡片。
     *
     * <p>背景：A2A 委托路径的 HUMAN 门在「委托回执」之后才产生，届时 chat SSE 已关闭，
     * 推送被 `SseEventPushService` 判为 `dropped(no emitter)`；卡片只落在 HumanGateStore
     * （`channel=human_gate`）里，必须由前端主动回读才能出现。与 `_loadHistory` 复用同一契约。</p>
     */
    App.prototype._refreshPendingGates = function () {
        var self = this;
        var cid = this.conversationId;
        if (!cid) return this;
        // 本地临时会话（local_*）后端可能尚无消息行；仍请求一次，成本可忽略
        var xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/studio/chat/conversations/' + encodeURIComponent(cid)
            + '/messages?limit=20&offset=0', true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4 || xhr.status !== 200) return;
            var j = null;
            try { j = JSON.parse(xhr.responseText); } catch (e) { return; }
            var gates = (j && j.pendingHumanGates && j.pendingHumanGates.length)
                ? j.pendingHumanGates
                : (j && j.pendingHumanGate ? [j.pendingHumanGate] : []);
            if (!gates.length) return;
            console.info('[ChatNext] 补拉待决人工门: conv=' + cid + ', count=' + gates.length);
            for (var i = 0; i < gates.length; i++) {
                // HumanStore.receive 按 confirmId 幂等：重复补拉只补全字段，不会重复建卡
                try { self.human.receive(gates[i]); } catch (e) {
                    console.warn('[ChatNext] 补拉人工门重建失败', e);
                }
            }
        };
        xhr.send();
        return this;
    };

    /**
     * 终态后的短延迟补拉：门可能在回执后 1~10s 才落库，故分档重试（幂等）。
     */
    App.prototype._refreshPendingGatesSoon = function () {
        var self = this;
        [800, 4000, 12000].forEach(function (ms) {
            setTimeout(function () {
                try { self._refreshPendingGates(); } catch (e) { /* 非主链 */ }
            }, ms);
        });
        return this;
    };

    /**
     * ★ 2026-11-28（TODO-15b）：运行期「待决人工门」轮询兜底。
     *
     * <p>背景：续跑轮结束后浏览器会话订阅会注销，后续人工门（如 module-build 的质量闸门）
     * 即使服务端 `sent=1` 也可能落不到当前页面 ⇒ 卡片时有时无、流程看起来"卡住"。
     * 这里 15s 轮询一次 `/messages` 的 `pendingHumanGates`（HumanStore.receive 幂等），
     * 命中待决门 / 流程进入终态 / 会话切换 即停止。</p>
     */
    App.prototype._startGatePoll = function (reason) {
        var self = this;
        if (this._gatePollTimer) return this;
        var conv = this.conversationId;
        var ticks = 0;
        console.info('[ChatNext] 启动待决门轮询(' + (reason || '') + '), conv=' + conv);
        this._gatePollTimer = setInterval(function () {
            ticks++;
            if (!conv || conv !== self.conversationId || ticks > 40) {
                clearInterval(self._gatePollTimer); self._gatePollTimer = null; return;
            }
            if (self.human && self.human.pending && self.human.pending().length) {
                console.info('[ChatNext] 待决门轮询命中，停止');
                clearInterval(self._gatePollTimer); self._gatePollTimer = null; return;
            }
            // 说明：不按 `state.flow.status` 提前停 —— 续跑期间前端可能短暂停在 completed/paused，
            // 真实后续门（如质量闸门）仍会在 ~48s 后才出现（实测）。仅按次数上限/会话切换收敛。
            try { self._refreshPendingGates(); } catch (e) { /* 非主链 */ }
        }, 15000);
        return this;
    };

    App.prototype._loadHistory = function (convoId, limit) {        var self = this;
        /**
         * ★★★ 2026-09-23（历史完整性审计 P2）：**历史窗口可按需扩大**（"加载更早的消息"）。
         *   后端 `limit` 默认 50 且取"最近 N 条"，此前前端不支持分页 ⇒ 长会话更早内容不可达。
         */
        var lim = limit || this._historyLimit || 50;
        this._historyLimit = lim;
        var xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/studio/chat/conversations/' + encodeURIComponent(convoId)
            + '/messages?limit=' + lim + '&offset=0', true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            if (xhr.status !== 200) {
                self.messages.clear(); self.welcome.show();
                // ★ 2026-11-11（P0-B1）：历史不可用时仍要露出该会话的待发气泡（否则用户以为消息丢了）
                if (convoId === self.conversationId) self._restoreQueue();
                return;
            }
            var j = null;
            try { j = JSON.parse(xhr.responseText); } catch (e) { }
            var list = (j && (j.messages || j.data || j.conversations)) || [];
            list = Array.isArray(list) ? list : [];
            // ★ Q11（批次 D，2026-09-12）：**按通道保序回读** —— `channel=a2a_record` 的记录
            //   由 `loadHistory` 在原位置回调（CollabView 还原 A2A 聚合行，含 from→to/追踪字段），
            //   其余照常渲染为普通消息。
            // ★ 2026-09-13（方案 A）：会话侧只存**引用**（`a2aMessageId`）→ `loadHistory` 再异步拉
            //   协议侧权威态补全 status/error（协议侧无记录则降级「状态未知」）；旧全文格式仍兼容渲染。
            self.messages.loadHistory(list, {
                onA2A: function (rec) { self._onA2aHistoryRecord(rec); },
                // ★ P2：还有更早的消息 → 提供"加载更早的消息"入口（加大窗口重取，避免前端分页拼接）
                hasMore: list.length >= lim,
                onMore: function () { self._loadHistory(convoId, lim + 50); }
            });
            var a2aCount = list.filter(function (m) { return m && m.channel === 'a2a_record'; }).length;
            if (a2aCount) console.info('[ChatNext] A2A 记录回读: ' + a2aCount + ' 条（channel=a2a_record）');
            /**
             * ★★★ 2026-09-23（历史完整性审计 P0-1）：**待决人工门随历史重建卡片**。
             *   缺陷：`human_confirm` 卡片只走 SSE 推送、HumanStore 无持久化 ⇒ 刷新/换端/从对话列表
             *   重进后卡片消失、拿不到 confirmId，引擎门永久 PAUSED（生产实测：历史仅 1 条用户消息，
             *   实例 `PAUSED@*_intent_disambiguate`）。
             *   现口径：后端把未决门落库并随 `/messages` 下发 `pendingHumanGate`，此处交回
             *   `HumanStore.receive` 重建卡片 —— 用户刷新后仍可选分支、流程可继续。
             */
            // ★ 2026-09-27（多 agent 并发门 P1）：pendingHumanGates 全量优先，单数字段兜底兼容
            var pendingGates = (j && j.pendingHumanGates && j.pendingHumanGates.length)
                ? j.pendingHumanGates
                : (j && j.pendingHumanGate ? [j.pendingHumanGate] : []);
            for (var gi = 0; gi < pendingGates.length; gi++) {
                try {
                    var gateSeed = pendingGates[gi] || {};
                    /**
                     * ★ 2026-11-08（H-2 回读口径）：后端把"失效但未确认"的门保留为可回读行
                     *   （status=invalidated + stale=true）。**不得**再用 receive() 重建成可点卡片
                     *   （点了会被 /confirm 以"该门已失效"拒绝）——只做失效标注。
                     */
                    if (gateSeed.stale === true || String(gateSeed.gateStatus || '') === 'invalidated') {
                        self.human.onInvalidated(gateSeed);
                        console.info('[ChatNext] 失效人工门回读标注(不重建卡片): '
                            + (gateSeed.activityId || '') + ' confirmId=' + (gateSeed.confirmId || '(none)'));
                        continue;
                    }
                    self.human.receive(gateSeed);
                    console.info('[ChatNext] 待决人工门回读重建(' + (gi + 1) + '/' + pendingGates.length + '): '
                        + (gateSeed.activityId || '') + ' confirmId=' + (gateSeed.confirmId || '(none)')
                        + (gateSeed.agentId ? ' agent=' + gateSeed.agentId : ''));
                } catch (e) {
                    console.warn('[ChatNext] 待决人工门重建失败', e);
                }
            }
            // ★ T10-6 B4(2026-09-15)：历史加载后的插件通用钩子（内核只转发原始消息数组，
            //   不识别任何载荷字段/信封 —— 用途与解析规则完全由插件决定）
            self._pluginHistory(list);
            /**
             * ★ 2026-11-08（G1 补）：**历史重载会重建消息 DOM**。
             *   实证：一轮结束后 `im_shell_update(process_state)` 触发 600ms 防抖前台重载，
             *   约 2s 后整列消息被重建 —— 刚挂上的失败操作条随之消失。
             *   现口径：重载完成后按 `turnFailure`（本轮事实）幂等重挂，不依赖瞬时 DOM。
             */
            if (self.state.conn.turnFailure) {
                try { self._renderChatFailureActions(self.state.conn.turnFailure); } catch (e) { /* 非致命 */ }
            }
            // ★ 无历史 → 显示欢迎区（空会话仍可用快捷卡入口）
            if (!list.length && !pendingGates.length) self.welcome.show();
            // ★ 2026-11-11（P0-B1）：历史重建会清掉消息 DOM ⇒ 重绘该会话的待发气泡（切回后仍可见/可撤销）
            if (convoId === self.conversationId) self._restoreQueue();
        };
        xhr.send();
    };

    /* ============ ★ 2026-11-11（P0）：执行闸 / 会话级忙碌 / 待发队列 ============ */
    /**
     * 背景：原 `_busy` 是 App 级单值，`send()` 忙时直接 return，而 Composer 已先清空输入框
     * ⇒ 「输入消失且零反馈」。本组方法把"能不能发"拆成三个可判定的事实：
     *   ① `_gateBusy()` 执行闸是否被占用（全局，同一时刻最多一轮）；
     *   ② `_isBusy(cid)` 指定会话是否就是本轮（决定停止按钮/看门狗作用域）；
     *   ③ `_queue[cid]` 忙时入队的待发消息（上屏为待发送气泡，可撤销，本轮结束自动出队）。
     */

    /** 当前占用执行闸的会话 id（无轮次 → ''） */
    App.prototype._turnConvoId = function () {
        return this._turn ? (this._turn.convoId || '') : '';
    };

    /** 执行闸是否被占用（全局） */
    App.prototype._gateBusy = function () { return !!this._turn; };

    /** 指定会话是否正在执行（缺省 = 当前会话） */
    App.prototype._isBusy = function (convoId) {
        if (!this._turn) return false;
        var cid = (convoId === undefined) ? this.conversationId : convoId;
        return this._turn.convoId === (cid || '');
    };

    /** 占用执行闸（幂等：同一会话重复调用不重置开始时间，避免 kb 检索阶段与开流阶段互相覆盖） */
    App.prototype._beginTurn = function (convoId) {
        var cid = convoId || '';
        if (this._turn && this._turn.convoId === cid) return this;
        this._turn = { convoId: cid, startedAt: Date.now() };
        this._syncComposerBusy();
        // ★ 2026-11-11（P1-C2）：任务卡开始计时（首 token 前显示「已等待 Ns」）
        if (this.taskPanel && this.taskPanel.startClock) this.taskPanel.startClock(this._turn.startedAt);
        return this;
    };

    /**
     * 释放执行闸。`convoId` 给定时只有在"该会话就是本轮"时才释放
     * —— 避免别的会话的终态误清新会话的忙碌态。
     */
    App.prototype._endTurn = function (convoId) {
        if (!this._turn) return this;
        if (convoId !== undefined && this._turn.convoId !== (convoId || '')) return this;
        this._turn = null;
        this._syncComposerBusy();
        // ★ 2026-11-11（P1-C2）：本轮结束 → 停止计时并清空（下一轮重新开始）
        if (this.taskPanel && this.taskPanel.stopClock) this.taskPanel.stopClock();
        var self = this;
        // 出队放到下一拍：让本轮收尾（气泡/任务面板）先完成，再开下一轮
        setTimeout(function () { self._drainQueue(); }, 0);
        return this;
    };

    /** 停止按钮只属于"当前会话自己的轮次"；被别的会话占用时不显示停止（避免停错会话） */
    App.prototype._syncComposerBusy = function () {
        if (!this.composer) return this;
        this.composer.busy(this._isBusy(this.conversationId));
        return this;
    };

    /**
     * 忙时入队（不丢输入）。
     * 去重口径：同会话 + 同内容 + 3s 窗口 ⇒ 视为重复（挡"回车+点击"双发），只保留一条。
     * 上限口径：单会话最多 `_queueMax` 条，超出丢最旧、保留最新。
     */
    App.prototype._enqueueTurn = function (item) {
        var key = this.conversationId || '';
        var arr = this._queue[key] = this._queue[key] || [];
        var now = Date.now();
        for (var i = 0; i < arr.length; i++) {
            if (arr[i].content === item.content && now - arr[i].at < 3000) return false;
        }
        item.at = now;
        if (arr.length >= this._queueMax) {
            var drop = arr.shift();
            try { if (drop.el && drop.el.parentNode) drop.el.parentNode.removeChild(drop.el); } catch (e) { /* ignore */ }
            try { if (drop.tipEl && drop.tipEl.parentNode) drop.tipEl.parentNode.removeChild(drop.tipEl); } catch (e) { /* ignore */ }
        }
        arr.push(item);
        item.el = this._renderPendingBubble(item);
        /**
         * ★★★ 2026-11-15（K-01 兜底）：**待发消息不得永久挂起**。
         *   实测：人工门确认后旧轮无终态事件 ⇒ `_endTurn` 不触发 ⇒ 队列永不 `_drainQueue`，
         *   用户看到「待发送 · 当前有任务在执行」一直不消失（30s 后仍 pending=1）。
         *   兜底：入队 20s 仍未出队（仍在队列）⇒ 强制释放执行闸并出队一轮；
         *   出队后 `send()` 会重新开流，旧流由 Transport 以 superseded 关闭。
         */
        var self = this;
        setTimeout(function () {
            var q = self._queue[key] || [];
            if (q.indexOf(item) < 0) return;            // 已出队 / 已撤销
            console.warn('[ChatNext] 待发消息 20s 未出队，强制释放执行闸后出队');
            try { if (self._turn) self._endTurn(self.conversationId); } catch (e) { /* ignore */ }
            self._drainQueue();
        }, 20000);
        return true;
    };

    /** 待发送气泡（灰态 + 撤销）；返回气泡元素，供出队/撤销时移除 */
    App.prototype._renderPendingBubble = function (item) {
        var self = this;
        var el = null;
        try { el = this.messages.append('user', item.display || item.content); } catch (e) { el = null; }
        if (!el) return null;
        try {
            el.classList.add('is-pending');
            el.setAttribute('data-pending', '1');
            var tip = global.document.createElement('div');
            tip.className = 'cn-pending-tip';
            tip.innerHTML = '<span class="cn-pending-text">待发送 · 当前有任务在执行</span>';
            var undo = global.document.createElement('button');
            undo.type = 'button';
            undo.className = 'cn-pending-undo';
            undo.textContent = '撤销';
            undo.addEventListener('click', function () { self._undoPending(item); });
            tip.appendChild(undo);
            if (el.parentNode) el.parentNode.insertBefore(tip, el.nextSibling);
            item.tipEl = tip;
        } catch (e) { /* 纯展示，失败不影响排队 */ }
        return el;
    };

    /** 撤销一条待发送：从队列移除 + 移除气泡与提示 + 文本回填输入框 */
    App.prototype._undoPending = function (item) {
        var arr = this._queue[this.conversationId || ''] || [];
        var idx = arr.indexOf(item);
        if (idx >= 0) arr.splice(idx, 1);
        try { if (item.el && item.el.parentNode) item.el.parentNode.removeChild(item.el); } catch (e) { /* ignore */ }
        try { if (item.tipEl && item.tipEl.parentNode) item.tipEl.parentNode.removeChild(item.tipEl); } catch (e) { /* ignore */ }
        try { if (this.composer) this.composer.value(item.display || item.content); } catch (e) { /* ignore */ }
        var ta = this.shell && this.shell.el && this.shell.el.textarea;
        if (ta) { try { ta.focus(); } catch (e) { /* ignore */ } }
        return this;
    };

    /**
     * 当前会话待发队列出队并发送。
     * 只处理**当前会话**：给别的会话自动开流会把其事件渲染进当前视图（`Bus` 只按会话做前台门控，
     * 而 `complete/error` 是 ALWAYS_DISPATCH），故其他会话的队列留到用户切回去时再出队。
     */
    App.prototype._drainQueue = function () {
        if (this._gateBusy()) return this;
        var arr = this._queue[this.conversationId || ''] || [];
        if (!arr.length) return this;
        var item = arr.shift();
        // 先移除"待发送"气泡，避免真正发送后出现"一条变两条"
        try { if (item.el && item.el.parentNode) item.el.parentNode.removeChild(item.el); } catch (e) { /* ignore */ }
        try { if (item.tipEl && item.tipEl.parentNode) item.tipEl.parentNode.removeChild(item.tipEl); } catch (e) { /* ignore */ }
        console.info('[ChatNext] 待发队列出队: 剩余 ' + arr.length + ' 条');
        return this.send(item.content, item.intensity, item.attachments, item.forcedSceneId,
            item.display, item.mentions);
    };

    /** 切会话/历史重载后：重绘该会话的待发气泡，并尝试出队（幂等） */
    App.prototype._restoreQueue = function () {
        var arr = this._queue[this.conversationId || ''] || [];
        for (var i = 0; i < arr.length; i++) {
            try { if (arr[i].el && arr[i].el.parentNode) arr[i].el.parentNode.removeChild(arr[i].el); } catch (e) { /* ignore */ }
            try { if (arr[i].tipEl && arr[i].tipEl.parentNode) arr[i].tipEl.parentNode.removeChild(arr[i].tipEl); } catch (e) { /* ignore */ }
            arr[i].el = this._renderPendingBubble(arr[i]);
        }
        this._syncComposerBusy();
        this._drainQueue();
        return this;
    };

    /* ============ ★ 2026-11-11（P1-C4）：统一错误卡（原因 / 影响 / 下一步 + 动作） ============ */
    /**
     * 为什么不用 `messages.append('error', ...)`：纯文本只回答"发生了什么"，
     * 不回答"影响多大、我现在能做什么"；同一个失败在流中断 / 看门狗 / 基础设施三处
     * 文案与可操作性各不相同（方案 §C4）。
     *
     * @param {Object} opt {code,title,cause,impact,next,detail,actions:['retry'|'copy'|'handoff']}
     * @returns {Element|null} 卡片元素
     */
    App.prototype._appendErrorCard = function (opt) {
        opt = opt || {};
        var self = this;
        var host = this.messages && this.messages.el;
        if (!host) return null;
        try { if (this.messages.removeWelcome) this.messages.removeWelcome(); } catch (e) { /* 非致命 */ }
        var el = global.document.createElement('div');
        el.className = 'cn-error-card';
        el.setAttribute('role', 'alert');
        el.setAttribute('data-code', opt.code || '');

        var head = global.document.createElement('div');
        head.className = 'cn-error-head';
        head.innerHTML = '<i class="ri-error-warning-line"></i><span></span>';
        head.querySelector('span').textContent = opt.title || '本轮未能完成';
        el.appendChild(head);

        var body = global.document.createElement('div');
        body.className = 'cn-error-body';
        [
            ['原因', opt.cause || '未提供原因'],
            ['影响', opt.impact || '本轮结果可能不完整'],
            ['下一步', opt.next || '可重试上一条，或转交技术智能体排查']
        ].forEach(function (r) {
            var row = global.document.createElement('div');
            row.className = 'cn-error-row';
            var k = global.document.createElement('span'); k.className = 'cn-error-k'; k.textContent = r[0];
            var v = global.document.createElement('span'); v.className = 'cn-error-v'; v.textContent = r[1];
            row.appendChild(k); row.appendChild(v);
            body.appendChild(row);
        });
        el.appendChild(body);

        // 诊断明细默认折叠：技术信息可取证，但不占据业务人员的视线
        if (opt.detail) {
            var det = global.document.createElement('details');
            det.className = 'cn-error-detail';
            var sum = global.document.createElement('summary');
            sum.textContent = '诊断详情';
            var pre = global.document.createElement('pre');
            pre.textContent = String(opt.detail);
            det.appendChild(sum); det.appendChild(pre);
            el.appendChild(det);
        }

        var acts = global.document.createElement('div');
        acts.className = 'cn-error-actions';
        var note = global.document.createElement('span');
        note.className = 'cn-error-note';
        var addBtn = function (label, fn) {
            var b = global.document.createElement('button');
            b.type = 'button';
            b.className = 'cn-error-btn';
            b.textContent = label;
            b.addEventListener('click', fn);
            acts.appendChild(b);
        };
        var list = (opt.actions && opt.actions.length) ? opt.actions : [];
        if (list.indexOf('retry') >= 0) {
            addBtn('重试上一条', function () {
                if (self._retryLastTurn()) note.textContent = '已填回输入框，确认后发送';
                else note.textContent = self._gateBusy() ? '当前轮仍在执行，请先停止' : '没有可重试的上一条';
            });
        }
        if (list.indexOf('copy') >= 0) {
            addBtn('复制诊断', function () {
                var txt = [opt.code || '', opt.cause || '', opt.detail || '', new Date().toISOString()].join(' | ');
                self._copyText(txt, function (ok) {
                    note.textContent = ok ? '诊断信息已复制' : '复制失败，请手动选中';
                });
            });
        }
        if (list.indexOf('handoff') >= 0) {
            addBtn('转交技术智能体', function () {
                var report = ['【故障报告】', '时间：' + new Date().toISOString(),
                    '会话：' + (self.conversationId || '(无)'),
                    '错误码：' + (opt.code || '(无)'),
                    '原因：' + (opt.cause || '(无)')];
                if (opt.detail) report.push('详情：\n' + opt.detail);
                try {
                    global.open('dev-agent.html?prefill=' + encodeURIComponent(report.join('\n')), '_blank');
                } catch (e) { note.textContent = '打开技术智能体失败'; }
            });
        }
        acts.appendChild(note);
        el.appendChild(acts);

        host.appendChild(el);
        try { host.scrollTop = host.scrollHeight; } catch (e) { /* 非致命 */ }
        return el;
    };

    /** 把本轮请求（含 @ 绑定）填回输入框；不自动发送。返回是否成功 */
    App.prototype._retryLastTurn = function () {
        var turn = this._lastTurn;
        var text = turn && turn.display
            ? turn.display
            : (this.messages && this.messages.lastUserText ? this.messages.lastUserText() : '');
        if (!text) return false;
        if (this._gateBusy()) return false;
        try { this.composer.value(text); } catch (e) { return false; }
        try {
            if (turn && turn.mentions && this.composer.setPendingMentions) {
                this.composer.setPendingMentions(turn.mentions);
            }
        } catch (e) { /* 非致命 */ }
        var ta = this.shell && this.shell.el && this.shell.el.textarea;
        if (ta) { try { ta.focus(); } catch (e) { /* 非致命 */ } }
        return true;
    };

    /** 复制文本（clipboard 优先，失败回落到 execCommand） */
    App.prototype._copyText = function (text, cb) {
        var done = function (ok) { try { cb && cb(ok); } catch (e) { /* 非致命 */ } };
        try {
            if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
                global.navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
                return;
            }
        } catch (e) { /* 回落 */ }
        try {
            var ta = global.document.createElement('textarea');
            ta.value = text;
            ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
            global.document.body.appendChild(ta);
            ta.select();
            var ok = global.document.execCommand && global.document.execCommand('copy');
            global.document.body.removeChild(ta);
            done(!!ok);
        } catch (e2) { done(false); }
    };

    /* ============ 发送 ============ */
    /**
     * @param {string} [forcedSceneId] ★ 2026-09-22：本轮**强制直达**的场景（一次性）。
     *        来源：附件上传后后端按"附件→场景槽位"匹配出的 suggestedSceneId
     *        （见 AttachmentFlowAutoLauncher）；置位后本轮以 sceneId+lockedScene=1 直达该场景，
     *        实现"上传即启动对应流程"，不依赖 LLM 路由。仅影响本轮，`_startStream` 读后即清。
     */
    App.prototype.send = function (content, intensity, contextAttachments, forcedSceneId, displayContent, mentions) {
        var self = this;
        if (!content) return this;
        // ★ 2026-11-05（重复派发修复）：上一轮仍在执行时忽略重复发送。
        //   缺陷实测：同一句话触发两条 SSE 流（双击/回车+点击/程序化重复调用）⇒ 两条 FC-Loop 并发，
        //   各自落一条 assistant 消息，出现"一问两答、结论互相矛盾"。服务端无会话级去重，
        //   必须在客户端收口；用户要中断请点「停止」。
        // ★ 2026-11-11（P0-B1）：**改为入队，不再静默丢弃**。
        //   原实现直接 return，而 Composer.send 已先把输入框清空 ⇒ 输入消失且零反馈。
        //   现口径：上屏「待发送」气泡（可撤销），本轮结束后自动出队；同内容 3s 内去重，
        //   仍能挡住"双击/回车+点击"造成的重复派发。
        if (this._gateBusy()) {
            var queued = this._enqueueTurn({
                content: content, intensity: intensity, attachments: contextAttachments,
                forcedSceneId: forcedSceneId, display: displayContent || content, mentions: mentions
            });
            console.info('[ChatNext] 执行闸占用中，消息已入队: ' + (queued ? 'queued' : 'duplicate-dropped'));
            return this;
        }
        if (forcedSceneId) this._forcedSceneId = forcedSceneId;
        /**
         * ★ 2026-11-08（G1 幂等补）：本轮发送快照。
         *   重试入口只恢复「这一轮」，不再点一次就读一次 `lastUserText()`（那会把后续新消息当成失败轮）。
         */
        this._lastTurn = {
            content: content,
            display: displayContent || content,
            mentions: (mentions && mentions.length) ? mentions.slice() : null,
            at: Date.now()
        };
        // 新一轮开始 → 旧失败气泡上的操作条失效（其内容快照不再对应当前轮，避免"重试到别的请求"）
        try {
            if (this.messages && this.messages.el) {
                var staleBars = this.messages.el.querySelectorAll('.cn-a2a-actions');
                for (var sbi = 0; sbi < staleBars.length; sbi++) {
                    if (staleBars[sbi].parentNode) staleBars[sbi].parentNode.removeChild(staleBars[sbi]);
                }
            }
        } catch (e) { /* 非致命 */ }
        // ★ 2026-10-19：`@` 选中的目标智能体（数组，首项生效）；仅本轮，_startStream 读后即清
        this._pendingMentions = (mentions && mentions.length) ? mentions : null;
        // ★ T10-6 B3(2026-09-15)：发送前插件守卫（通用）—— 任一插件 beforeSend 返回 {block:true, message}
        //   即**拦截并立即返回**：此时尚未建会话 / 未追加用户气泡 / 未开流，确保**零网络请求**；
        //   message 以一次可见的 assistant 气泡呈现（见 _pluginNotice，复用既有消息容器）。
        //   sceneId：用户显式锁定的场景（未锁定为空 → 按"通用意图分发"处理）。
        var guardSceneId = (this.scenePicker && typeof this.scenePicker.lockedId === 'function')
            ? (this.scenePicker.lockedId() || '') : '';
        if (this._pluginGuard(content, guardSceneId)) return this;
        // ★ 无会话时自动落地一个（流按会话隔离，需要有稳定 key）
        if (!this.conversationId) {
            this.conversationId = 'local_' + Date.now();
            this.sessionId = this.conversationId;
            // ★ P1-2(2026-09-26)：产出物横幅随会话切换（本会话初始无产物 → 清空）
            if (this.artifactBar) this.artifactBar.setConversation(this.conversationId);
            // ★ 2026-09-12：新会话同样建立订阅（消息可达不因"先发言后建会话"而缺失）
            if (this.convoStream) {
                var nsUser = '';
                try { nsUser = global.localStorage.getItem('ooder.userId') || ''; } catch (e) { /* 隐私模式不可读 */ }
                this.convoStream.open(this.conversationId, nsUser);
            }
        }
        this._intensity = intensity || this._intensity;
        this.human.setIntensity(this._intensity);
        delete this._drafts[this.conversationId];       // ★ R2-6：发送即清该会话草稿
        // ★ R3-3：清理上一轮空闲/已关闭的流通道（防长会话内存单调增长；不触碰并行会话的活跃通道）
        if (this.channels && this.channels.prune) this.channels.prune();

        this.messages.append('user', displayContent || content);
        this.messages.startAssistant();
        // ★ 2026-12-01（任务步骤串台）：这里原用 `state.flow.scene`（上一轮的流程 ID）作标题，
        //   本轮真实流程名要等 flow_start/flow_plan 才下发 ⇒ 页面设计请求会短暂顶着上一轮的
        //   「图表建模(ChartFirst)」等旧标题。改为清空，只显示「任务步骤」，由本轮事件填充。
        this.taskPanel.reset('');
        this.taskPanel.step('thinking', '发送请求...', 'running');
        // ★ 2026-11-08（C-02）：每轮复位流程终态 —— 否则上一轮的 failed/paused 会串到本轮收尾判定
        this.state.flow.status = 'idle';
        this.state.flow.pausedMessage = '';
        // ★ 每轮复位（否则上一轮 complete 会让本轮 error 被"流完成守卫"误吞）
        this.state.conn.completed = false;
        this.state.conn.errors = [];
        // ★ 2026-11-08（G2）：本轮失败态复位 —— 失败回执会置 turnFailure，complete 据此不再宣称"本轮完成"
        this.state.conn.turnFailure = null;
        this._turnStartedAt = Date.now();
        // ★ 2026-11-09：记录本轮开始时的「已失败工具卡」基数 —— 收尾时用差值判断
        //   本轮失败是否由单个工具引起（决定是否显示「重试上一条」）。
        this._toolFailBase = this._failedToolCount();
        // ★ 事件树跨轮累积（seq 只增），不清空 —— 清视图不清 store 会导致模型/视图不一致

        // ★ T11(2026-09-16)：发送前知识检索（kbAutoSearch）—— 与 MiniChat 同形同键，上收内核。
        //   背景：`profile.kbAutoSearch` 原先**只有 MiniChat 消费**（bpmview 抽屉），而改用内核装配的入口页
        //   （kb-agent / bpm-workbench / 任何 App 页）声明了却**不生效**（见 profiles/kb-agent.js 头注释与
        //   profiles/bpm-workbench.js:57-64 的"暂不生效"说明）。此处补齐内核侧消费：
        //   命中以 `context.kbReferences` / `context.kbHitLogId` 随 ChatRequest 下发（服务端消费链：
        //   检索命中日志 → KnowledgeSearchService → FeedbackKbBridge 反馈调分 → 数据飞轮），并在对话内显示引用行。
        //   失败/为空**不阻断发送**，但必须显式反馈（不静默）。
        var kbCfg = this._kbAutoSearchConfig();
        if (kbCfg.enabled) {
            this._beginTurn(this.conversationId);
            this.messages.append('info', '正在检索知识库…');
            // ★ A5/S6(2026-11-16)：先探连通性再检索。
            //   探针失败（服务不可达/索引不可用）⇒ 不发起检索、不白等超时，按"无知识模式"继续，
            //   六卡等快捷入口仍得到确定性回执；冷却 60s 后自动重探，恢复即回到原链路。
            this._kbProbe(kbCfg, function (kbOk, kbNote) {
                if (!kbOk) {
                    self._kbContext = null;
                    self.messages.append('info', '知识检索不可用（' + kbNote + '）：本轮按无知识模式继续，'
                        + '流程与快捷卡操作不受影响；60 秒后自动重试连接。');
                    self._startStream(content, contextAttachments);
                    return;
                }
                self._kbSearchKnowledge(content, kbCfg, function (err, outcome) {
                    self._kbContext = null;
                    if (err) {
                        console.warn('[ChatNext] 知识检索失败（已跳过，不影响本次对话）: ' + err);
                        self.messages.append('info', '知识检索失败：' + err + '（已跳过，不影响本次对话）');
                    } else {
                        if (outcome.available === false) {
                            console.warn('[ChatNext] 知识检索服务不可用: ' + (outcome.note || ''));
                            self.messages.append('info', '知识检索服务不可用' + (outcome.note ? '：' + outcome.note : ''));
                        }
                        if (outcome.refs && outcome.refs.length) {
                            self._kbContext = { kbReferences: outcome.refs };
                            if (outcome.hitLogId) self._kbContext.kbHitLogId = outcome.hitLogId;
                            var lines = [];
                            for (var ri = 0; ri < outcome.refs.length; ri++) {
                                var r = outcome.refs[ri] || {};
                                var sc = (r.score == null || isNaN(r.score)) ? '-' : Number(r.score).toFixed(4);
                                lines.push((ri + 1) + '. ' + (r.title || r.docId || '(无标题)') + '（score ' + sc + '）');
                            }
                            self.messages.append('info', '知识引用 ' + outcome.refs.length + ' 条' +
                                (outcome.hitLogId ? '（hitLog ' + String(outcome.hitLogId).slice(0, 8) + '）' : '') +
                                '：\n' + lines.join('\n'));
                            console.info('[ChatNext] 知识检索命中 ' + outcome.refs.length + ' 条，已注入 context.kbReferences');
                        } else {
                            self.messages.append('info', '未检索到相关知识（query: ' + content.slice(0, 60) + '）');
                        }
                    }
                    self._startStream(content, contextAttachments);
                });
            });
            return this;
        }
        this._kbContext = null;
        return this._startStream(content, contextAttachments);
    };

    /**
     * ★ T11(2026-09-16)：开流（从 `send` 抽出的收尾段）。
     *
     * 抽出的唯一原因：`kbAutoSearch` 是**异步预检索**，检索完成后要与"未开启检索"路径**复用同一条开流代码**
     * （参数组装 → `transport.open` → 总线绑定），避免两份实现漂移。
     * 调用方：`send`（唯一入口；`_startStream` 不应被外部直接调用）。
     *
     * @param {string} content             用户输入（用于 `content=` 参数）
     * @param {string} [contextAttachments] 附件感知发送载荷（G1；原为 `send` 的第三参，随抽取一并传入）
     */
    /**
     * ★ 2026-10-31（D1）：dev-agent 泛入口的“已知问题/口径”优先提示。
     * 仅对已知问题关键词生效；卡片路径已自带 dev.feedback.known 指令，不重复注入。
     */
    App.prototype._knownProblemHint = function (content) {
        if (this.profileEntryProfile() !== 'dev-agent') return '';
        var s = String(content || '');
        if (!s || s.indexOf('dev.feedback.known') >= 0) return '';
        var kws = ['已知问题', '口径', '试算不平', '试算平衡', '资产负债表', '利润表', '进项', '销项',
            '税负', '科目映射', '预算同期', '公司维度', '流水号', '重复入账', '业务数据日报',
            '往来', '挂账', '凭证', '对账'];
        var hit = '';
        for (var i = 0; i < kws.length; i++) {
            if (s.indexOf(kws[i]) >= 0) { hit = kws[i]; break; }
        }
        if (!hit) return '';
        return '【已知问题口径优先】用户的问题可能命中「已知问题与口径」词典。'
            + '必须先调用 tools_load(names=["domain_query"])，再调用 '
            + 'domain_query(action="query", domain="dev", skillId="dev.feedback.known", '
            + 'params={"keyword":"' + hit + '"})；'
            + '命中 KP 后按「症状 / 根因 / 修复 / 状态」回答；未命中再走知识检索。'
            + '禁止未查词典就直接回答“没有查到已知问题”。';
    };

    /**
     * ★ 2026-10-31（租户入口路由）：当前租户 id。
     *
     * 优先级：实例 options.tenantId > URL `?tenant=` > localStorage `ooder.tenant`。
     * 后端据此把模板流程 id 解析为租户流程变体（{flowId}-{tenant}），
     * 使得克隆工程（finance-t1）的流程在对话入口可命中；为空则行为与改造前一致。
     */
    App.prototype.tenantId = function () {
        var t = this.options && this.options.tenantId ? String(this.options.tenantId) : '';
        if (!t) {
            try {
                var m = /[?&]tenant=([^&#]+)/.exec(window.location.search || '');
                if (m) { t = decodeURIComponent(m[1]); }
            } catch (e) { /* ignore */ }
        }
        if (!t) {
            try { t = localStorage.getItem('ooder.tenant') || ''; } catch (e) { /* ignore */ }
        }
        return String(t || '').trim();
    };

    App.prototype._startStream = function (content, contextAttachments) {
        var self = this;
        // ★ P1（2026-09-13）：场景预选锁定 —— 用户显式选择过场景则锁定直达，否则统一 intent-dispatch
        //   （旧架构固定 intent-dispatch 见 NlpChatInlineNetwork#L1566；锁定语义见 ScenePicker.lockedId）
        // ★ 2026-09-22：附件匹配出的场景（_forcedSceneId）优先级最高 —— 上传即直达该流程；
        //   一次性：本轮读后即清，避免污染后续普通对话。
        var forced = this._forcedSceneId || '';
        this._forcedSceneId = '';
        // ★ 2026-10-19：@ 目标智能体（仅本轮；首项作为 targetAgentId 下发）
        var mentions = this._pendingMentions || null;
        this._pendingMentions = null;
        var lockedSceneId = forced || (this.scenePicker && this.scenePicker.lockedId()) || '';
        var sceneId = lockedSceneId || 'intent-dispatch';
        var params = 'content=' + encodeURIComponent(content) +
            '&sceneId=' + encodeURIComponent(sceneId) +
            (lockedSceneId ? '&lockedScene=1' : '') +
            '&sessionId=' + encodeURIComponent(this.sessionId || '') +
            '&conversationId=' + encodeURIComponent(this.conversationId || '') +
            '&workMode=' + encodeURIComponent(this.profileWorkMode()) +
            // ★ T16(2026-09-16)：入口 profile（权威粘性键）—— 与 workMode 并存下发，后端以本值为权威
            '&entryProfile=' + encodeURIComponent(this.profileEntryProfile()) +
            // ★ 2026-10-31（租户入口路由）：租户 id 随请求下发（空=不启用，行为不变）
            '&tenantId=' + encodeURIComponent(this.tenantId()) +
            '&designIntensity=' + encodeURIComponent(this._intensity) +
            (mentions && mentions[0] && mentions[0].agentId
                ? '&targetAgentId=' + encodeURIComponent(mentions[0].agentId) : '');
        // ★ T10-6 B7a(2026-09-16)（内核污染 R7）：页面级参数由 `profile.extraParams(context)` 提供，
        //   内核只做通用合并（核心链路参数不可被覆盖；未提供 → 不追加任何键）
        params = this._mergeExtraParams(params, {
            sceneId: sceneId, workMode: this.profileWorkMode(),
            entryProfile: this.profileEntryProfile(),
            conversationId: this.conversationId || '', sessionId: this.sessionId || ''
        });
        // ★ G1：附件感知发送（后端 IntentDispatchScene 消费；契约与旧 JS 同形）
        if (contextAttachments) {
            params += '&contextAttachments=' + encodeURIComponent(contextAttachments);
        }
        // ★ T10-6 B3(2026-09-15)：插件上下文浅合并（通用；核心链路参数不被覆盖）
        params = this._mergePluginContext(params);
        // ★ M-3(2026-09-16)：结构化业务上下文下发（页面级提供者，API 与 MiniChat 的 options.context 同形）
        params = this._mergeContextParam(params);

        // ★ 2026-10-31（D1）：dev-agent 泛入口的“已知问题/口径”优先提示（后端 appendRequestSystemPrompt 置顶）
        var kpHint = this._knownProblemHint(content);
        if (kpHint) {
            params += (params ? '&' : '') + 'systemPrompt=' + encodeURIComponent(kpHint);
        }

        this._beginTurn(this.conversationId);
        this.ctx.watchdog.start();

        var emitter = this.transport.open(params, {
            onOpen: function () { console.log('[ChatNext] 流已建立'); },
            onError: function (msg) {
                if (!self._gateBusy() && !self._authExpiredHandled) return;
                // ★ 2026-11-05（P0 登录过期不再静默降级）：服务端 401 / AUTH_EXPIRED ⇒ 直接重新登录
                if (self._isAuthExpired(msg)) { self._handleAuthExpired(); return; }
                // EventSource 的 error 事件拿不到状态码 ⇒ 补一次登录态探测，避免把"登录过期"渲染成"流中断"
                if (String(msg) === 'sse-error') {
                    self._probeAuthState(function (authed) {
                        if (!authed && self._hasStoredToken()) { self._handleAuthExpired(); return; }
                        self._finishStreamError(msg);
                    });
                    return;
                }
                self._finishStreamError(msg);
            },
            onClose: function () {
                console.log('[ChatNext] 流已关闭');
                // ★ 2026-10-17（SSE 重放）：正常收尾也补拉一次（补 last-mile 丢帧）
                self.replayDocViews('stream-close');
                // ★ 2026-10-19：流关闭后补拉待决人工门（A2A 委托场景的 HUMAN 门晚于回执产生）
                self._refreshPendingGatesSoon();
            }
        });
        // 同步捕获 sessionId（后端 connected 事件会回填）
        this.bus.bind(emitter, { conversationId: this.conversationId, sessionId: this.sessionId });
        return this;
    };

    /** 流错误收尾（原 onError 主体，抽出以便"登录过期"分支复用）。 */
    App.prototype._finishStreamError = function (msg) {
        var self = this;
        var pendingHuman = self.human.pending().length > 0;
        var st = self.state.flow.status;
        self._endTurn(self._turnConvoId() || self.conversationId); self.ctx.watchdog.stop();
        // ★ 2026-10-17（SSE 重放）：断流后补拉未送达的产物事件（图表等）
        self.replayDocViews('stream-error');
        if (pendingHuman || st === 'waiting' || st === 'paused') {
            console.log('[ChatNext] 流结束（等待人工处理），不视为错误');
            self.messages.finishAssistant();
            return;
        }
        console.warn('[ChatNext] 流错误: ' + msg);
        self.messages.finishAssistant();
        // ★ 2026-11-11（P1-C4）：流中断统一错误卡（原因/影响/下一步 + 重试/复制/转交）
        self._appendErrorCard({
            code: 'STREAM_INTERRUPTED',
            title: '流连接中断',
            cause: String(msg || '未知原因'),
            impact: '本轮回复可能不完整，已输出的内容保留。',
            next: '先点「重试上一条」；若持续中断，请转交技术智能体排查网络/服务。',
            actions: ['retry', 'copy', 'handoff']
        });
    };

    /** 是否是"登录已过期"类错误（服务端 401 / AUTH_EXPIRED / Unauthorized）。 */
    App.prototype._isAuthExpired = function (msg) {
        var m = String(msg || '');
        return m.indexOf('401') >= 0 || m.indexOf('AUTH_EXPIRED') >= 0 || m.indexOf('Unauthorized') >= 0;
    };

    /** 本地是否存有登录令牌（无令牌 = 本来就没登录，不触发重新登录）。 */
    App.prototype._hasStoredToken = function () {
        try { return !!window.localStorage.getItem('ooder.token'); } catch (e) { return false; }
    };

    /** 探测服务端登录态；回调参数 = 是否仍处于认证态（网络异常按"认证正常"处理，避免误跳转）。 */
    App.prototype._probeAuthState = function (cb) {
        try {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', '/api/v1/auth/session?_=' + Date.now(), true);
            xhr.withCredentials = true;
            xhr.timeout = 5000;
            xhr.onload = function () {
                var authed = true;
                try {
                    var j = JSON.parse(xhr.responseText || '{}');
                    authed = !!(j && j.data && j.data.authenticated);
                } catch (e) { /* 非 JSON ⇒ 按已认证处理 */ }
                cb(authed);
            };
            xhr.onerror = function () { cb(true); };
            xhr.ontimeout = function () { cb(true); };
            xhr.send();
        } catch (e) { cb(true); }
    };

    /**
     * ★ 2026-11-05（P0 登录过期不再静默降级）：
     * 服务端 `StudioChatSseController#rejectStaleCredential` 对"凭据失效"返回 401。
     * 此前前端只渲染「流连接中断」，用户不知道要重新登录；服务端则会以 default 身份继续执行。
     * 现在统一提示并重载页面（desktop-chat 首屏 Boot 会自动走钉钉 SSO 重新兑换 cookie）。
     */
    App.prototype._handleAuthExpired = function () {
        if (this._authExpiredHandled) return;
        this._authExpiredHandled = true;
        try {
            this._endTurn();
            if (this.ctx && this.ctx.watchdog) this.ctx.watchdog.stop();
            if (this.messages) {
                this.messages.finishAssistant();
                this.messages.append('info', '登录已过期，正在重新登录…');
            }
        } catch (e) { /* 提示失败不得阻断跳转 */ }
        console.warn('[ChatNext] 登录已过期（服务端 401），即将重新登录');
        setTimeout(function () {
            try { window.location.reload(); } catch (e) { /* ignore */ }
        }, 800);
    };

    App.prototype.stop = function () {
        this.transport.close(this.conversationId, 'user-stop');
        this._endTurn(this.conversationId);
        this.ctx.watchdog.stop();
        this.messages.finishAssistant();
        this.messages.append('info', '已停止生成');
        return this;
    };

    /* ============ ★ 续跑流重附着（2026-09-14） ============ */
    /**
     * 人工关卡暂停时**一次性 SSE 流随即结束**（`Transport` 明确禁止 EventSource 自动重连，防重复执行），
     * 用户提交确认/上传后后端虽 `resumed=true` 并推进流程，但 `SseEventPushService.deliverFlowEvent`
     * 的 4 级路由（sceneGroupId → processInstId → sessionId → 遍历 activeEmitters）**全部落空**
     * → 续跑事件被 `SendResult.dropped("no emitter")` 丢弃。
     *
     * <p>真机表现（银行流水）：上传成功、后端 `模板日报生成 rows=4` 且 `ResumeService` 已推进到
     * `bs_query_records`，但前端零新增事件、`flowSt` 停留 `paused`、`busy` 不收敛、无待确认卡片。</p>
     *
     * 修复：在**提交续跑之前**以相同 `sessionId + conversationId` 重开一条 `attachOnly` 流
     * （后端仅注册 emitter 并回执 `connected`，**不解析 content / 不落库 / 不执行引擎**），
     * 使续跑事件恢复投递；续跑结束时该流同样会收到 `complete`，`busy` 得以收敛。
     *
     * 已有存活流时**不动**：`registerSseEmitter` 会关闭同 emitterId 的旧 emitter，误附着会打断在用流。
     *
     * @param  {string} reason 触发来源（日志用）
     * @return {boolean} 是否执行了重附着（调用方据此留出后端注册时间窗）
     */
    App.prototype.ensureStreamAttached = function (reason) {
        if (!this.conversationId || !this.sessionId) {
            console.warn('[ChatNext] 流重附着跳过：缺少 sessionId/conversationId（' + reason + '）');
            return false;
        }
        if (this.transport.alive(this.conversationId)) return false;      // 在用流 → 不动
        var params = 'attachOnly=true' +
            '&sessionId=' + encodeURIComponent(this.sessionId) +
            '&conversationId=' + encodeURIComponent(this.conversationId);
        var emitter = this.transport.open(params, {
            onOpen: function () { console.info('[ChatNext] 流重附着成功（' + reason + '）→ 续跑事件恢复投递'); },
            onError: function (m) { console.warn('[ChatNext] 流重附着失败（' + reason + '）: ' + m); },
            onClose: function () { console.info('[ChatNext] 重附着流已关闭'); }
        }, this.conversationId);
        // ★ 重附着流同样需总线监听（复用 bind：逐类型注册 + 绑定本会话 scope）
        this.bus.bind(emitter, { conversationId: this.conversationId, sessionId: this.sessionId });
        return true;
    };

    /* ============ 确认提交 ============ */
    App.prototype._submitConfirm = function (node, action, payload) {
        var self = this;
        return new Promise(function (resolve, reject) {
            var confirmId = node.confirmId || '';
            /**
             * ★ 2026-11-14（P0 人工门）：SuperAgent 挂起型确认 → 走 SA 审批端点。
             *
             * <p>与 BPM 人工门（/confirm）分流：SA 的卡点没有流程实例，
             * 只按"会话 + approvalId"续跑绑定的同一执行体。</p>
             */
            if (node && node.saApproval) {
                var saConv = node.conversationId || self.conversationId || '';
                var saUrl = (window.SPA && SPA.contextPath ? SPA.contextPath : '') +
                    '/api/studio/superagent/threads/' + encodeURIComponent(saConv) + '/approval';
                var saBody = {
                    approvalId: confirmId,
                    decision: action,
                    comment: (payload && (payload.comment || payload.reason)) || ''
                };
                console.info('[ChatNext] SA 审批提交: url=' + saUrl + ', approvalId=' + confirmId + ', action=' + action);
                var sxhr = new XMLHttpRequest();
                sxhr.open('POST', saUrl, true);
                sxhr.setRequestHeader('Content-Type', 'application/json');
                sxhr.onreadystatechange = function () {
                    if (sxhr.readyState !== 4) return;
                    if (sxhr.status !== 200) { reject(new Error('HTTP ' + sxhr.status)); return; }
                    try {
                        self.bus.emitLocal('_confirm_response', {
                            confirmId: confirmId, action: action, confirmType: node.type,
                            http: 200, response: sxhr.responseText, auto: false
                        });
                    } catch (e) { /* ignore */ }
                    resolve({});
                };
                sxhr.send(JSON.stringify(saBody));
                return;
            }
            // ★★ 续跑路由修复：FILE_UPLOAD/INPUT/APPROVAL 等带真实 processInstId 的确认必须走 /confirm
            //   （/confirm 才会调用 skillFlowEngine.resumeActivity）；
            //   旧启发式按 `cfm_` 前缀判定 → 银行的 `cfm_bank_<ts>` 被误路由到 /build-confirm，
            //   后者只做构建确认，流程永不续跑（实测：上传成功但事件冻结、无总结）。
            /**
             * ★★ F2 修复（2026-09-20，im.ai 链路独立审计）：
             *   是否走「引擎续跑链 /confirm」**只以"是否存在挂起的引擎实例(processInstId)"为准**，
             *   不再用 confirmId 前缀 / type 启发式。
             *   实测缺陷：`type=CHOICE` + `confirmId=cfm_fin_<scene>__<activity>_<pid>` 被旧规则判为
             *   "非 human agent" → 走 `/build-confirm` → 服务端 `无等待中的确认` → **流程永不续跑**；
             *   而同一挂起实例走 `/confirm`（confirmId=processInstId）返回
             *   `{"success":true,"source":"skill_flow_engine","message":"流程已恢复: RESUME"}`。
             */
            /**
             * ★★ 2026-10-28（用户实测：钉钉推送「确认后不发送 / 没有确认按钮」的续跑侧修复）：
             *   **工具型确认**（LLM 调 `human_confirm` 工具，如推送预览）必须走 `/build-confirm`
             *   —— 它唤醒的是 `BuildConfirmManager.awaitConfirm` 的阻塞线程，而不是流程实例。
             *   旧口径只看 `processInstId`（FC-Loop 会把会话/流程 ID 填进去）→ 工具确认被误送到
             *   `/confirm`（流程续跑），`awaitConfirm` 收不到信号，120s 后 AUTO_REJECT，
             *   推送永远发不出去。流程人工门（事件含 availableOperations/activityId）仍按原口径。
             */
            /**
             * ★ 2026-11-28（P0-02）：表单创建方式引导卡（phase=form_creation_guide）本质是
             *   `human_confirm` 工具的 BuildConfirmManager 阻塞确认，必须走 `/build-confirm`。
             *   旧口径只认 `raw.toolName`，而 ToolDomain 转发时 payload 只带 arguments（不带 raw）
             *   ⇒ isToolConfirm 恒 false；卡片若带 processInstId 就会被误判成"流程人工门"，
             *   走 `/confirm` 去 resume 一条无关流程（实测：dev 域选「模型优先」却进入 SVG 图形建模）。
             */
            var isToolConfirm = !!(node && node.raw && String(node.raw.toolName || '') === 'human_confirm')
                || !!(node && String(node.phase || '') === 'form_creation_guide');
            var hasPid = !!node.processInstId;
            var isHumanAgent = !isToolConfirm && (hasPid ||
                (confirmId && confirmId.indexOf('wf_') !== 0 && confirmId.indexOf('cfm_') !== 0 && confirmId.length > 10));
            var url = (window.SPA && SPA.contextPath ? SPA.contextPath : '') +
                (window.BpmApiUrls ? BpmApiUrls.STUDIO.CHAT_BASE : '/api/studio/chat') +
                (isHumanAgent ? '/confirm' : '/build-confirm');
            var body = { sessionId: self.sessionId, action: action };
            if (self.conversationId) body.conversationId = self.conversationId;
            // /confirm 以「实例 ID」为键 → 有 processInstId 时一律用它
            if (isHumanAgent && hasPid) body.confirmId = node.processInstId;
            else if (confirmId) body.confirmId = confirmId;
            if (payload && Object.keys(payload).length) {
                if (isHumanAgent) {
                    var data = { operation: action === 'REJECT' ? 'REJECT' : 'RESUME', activityId: node.activityId };
                    for (var k in payload) if (Object.prototype.hasOwnProperty.call(payload, k)) data[k] = payload[k];
                    body.data = data;
                } else {
                    body.modifications = payload;
                }
            }
            console.info('[ChatNext] 确认提交: url=' + url + ', hasPid=' + hasPid + ', isHumanAgent=' + isHumanAgent +
                ', confirmId=' + (body.confirmId || '(none)') + ', activityId=' + node.activityId);
            // ★ 2026-09-14 续跑投递修复：走 /confirm 续跑链（isHumanAgent）时，人工关卡后原流已结束，
            //   须先重附着一条流，否则后端 pushFlowEvent 因 "no emitter" 丢弃全部续跑事件。
            var needAttachWindow = isHumanAgent ? self.ensureStreamAttached('pre-confirm') : false;
            var xhr = new XMLHttpRequest();
            xhr.open('POST', url, true);
            xhr.setRequestHeader('Content-Type', 'application/json');
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                if (xhr.status !== 200) { reject(new Error('HTTP ' + xhr.status)); return; }
                var resp = null;
                try { resp = JSON.parse(xhr.responseText); } catch (e) { }
                if (resp && resp.success === false) {
                    var msg = resp.message || '无等待中的确认请求';
                    if (msg.indexOf('无等待') >= 0 || msg.indexOf('已自动') >= 0) {
                        console.info('[ChatNext] 确认已自动完成，流程继续');
                        resolve({ auto: true });
                        return;
                    }
                    reject(new Error(msg));
                    return;
                }
                // ★ 本地回执 `_confirm_response`：经总线 → HumanStore.onResponse 收敛状态（与旧协议同形）
                try {
                    self.bus.emitLocal('_confirm_response', {
                        confirmId: confirmId, action: action, confirmType: node.type,
                        http: 200, response: xhr.responseText, auto: false
                    });
                } catch (e) { /* ignore */ }
                /**
                 * ★ 2026-11-28（TODO-15b）：续跑后的**后续人工门**可能因会话订阅注销而丢实时事件。
                 *   实证：module-build 的 `质量闸门` 在选模式后约 48s 到达（服务端 `sent=1`），
                 *   但客户端订阅已在 11:44:17 注销 ⇒ 卡片时有时无。
                 *   这里启动运行期轮询（15s 一次、命中门或流程终态即停），用 /messages 的
                 *   pendingHumanGates 兜底重建，保证门一定会出现。
                 */
                if (isHumanAgent) {
                    try { self._startGatePoll('post-confirm'); } catch (e) { /* 非主链 */ }
                }
                resolve(resp);
            };
            var doPost = function () { xhr.send(JSON.stringify(body)); };
            // ★ 重附着需先在后端完成 emitter 注册，再触发续跑：留 150ms 注册窗，避免首批事件落在窗口之前
            if (needAttachWindow) setTimeout(doPost, 150); else doPost();
        });
    };

    /* ============ ★ R2 人工作业（/human-op 统一通道） ============ */
    /**
     * 提交**人工操作通道**请求（通用；端点由调用方/注册方给出）。
     * 契约：body {processInstId, activityId, operation, conversationId?, …}（后端要求 activityId 必填）
     * @param body   请求体
     * @param label  日志标签
     * @param onDone (ok, resp)
     * @param url    端点（★ T10-6 B7b：由操作码注册表提供；缺省 = 既有统一通道）
     */
    App.prototype.sendHumanOp = function (body, label, onDone, url) {
        var xhr = new XMLHttpRequest();
        xhr.open('POST', url || '/api/studio/chat/human-op', true);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var resp = null;
            try { resp = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON → 按失败处理 */ }
            var ok = xhr.status === 200 && resp && resp.success !== false;
            console.info('[ChatNext] human-op ' + label + ': http=' + xhr.status + ', success=' + ok +
                (resp && resp.error ? ', error=' + resp.error : ''));
            if (onDone) onDone(ok, resp);
        };
        xhr.send(JSON.stringify(body));
        return this;
    };

    /* ============ ★ T10-6 B7b(2026-09-16)（内核污染 R6）操作码/待办端点**注册表**（通用） ============ */
    /**
     * 注册一个**操作码**的处理器描述（`availableOperations[].code` → 端点/目标选择/回执文案）。
     *
     * <p>改造前：内核硬编码「专项下发/撤回/退回/委托三类/通过/例外介入/路由」这组操作码集合与
     * `/human-op` 分流、
     * 委托目标选择器（人/执行体/待办）、委托回执文案 —— 业务字面量全在 `App.js`。现改为：
     * 内核只保留**通用**能力（查表分流 + POST + 回执落位），业务差异由注册方（插件）自述。</p>
     *
     * @param {string} code 服务端操作码
     * @param {Object} spec
     *   · `endpoint` 必填：POST 目标（内核只按此发请求；如统一人工操作通道）
     *   · `pick`     可选：提交前先选目标 —— `{mode, title, hint, icon, sendLabel, withAgents, withTasks,
     *                context(target, payload) → delegateContext}`（候选来源与文案由注册方给出）
     *   · `receipt`  可选：`receipt(resp, body) → 文本`（返回非空 → 内核落位渲染回执条）
     * @return {Object} this
     */
    App.prototype.registerHumanOp = function (code, spec) {
        if (!code || typeof code !== 'string') {
            console.warn('[ChatNext] registerHumanOp 需要操作码字符串（已忽略）');
            return this;
        }
        if (!spec || typeof spec !== 'object') {
            console.warn('[ChatNext] registerHumanOp 需要处理器描述对象: ' + code + '（已忽略）');
            return this;
        }
        this.humanOps[code] = spec;
        return this;
    };

    /** 取操作码的处理器描述（未注册 → null；内核据此走既有兜底路径） */
    App.prototype.humanOpSpec = function (code) {
        return Object.prototype.hasOwnProperty.call(this.humanOps, code) ? this.humanOps[code] : null;
    };

    /**
     * 注册一个**待办动作**的端点描述（内核只做 POST + 回执渲染；URL/请求体/文案由注册方给出）。
     * @param {string} name 动作名（调用方以该名查表）
     * @param {Object} spec `{url(todoId) → string, body?(todoId, ctx) → Object, receipt(ok, resp, todoId) → 文本}`
     */
    App.prototype.registerTodoAction = function (name, spec) {
        if (!name || typeof name !== 'string' || !spec || typeof spec.url !== 'function') {
            console.warn('[ChatNext] registerTodoAction 需要 {name, spec.url()}（已忽略）: ' + name);
            return this;
        }
        this.todoActions[name] = spec;
        return this;
    };

    /** 取待办动作描述（未注册 → null；内核退回既有兜底语义） */
    App.prototype.todoActionSpec = function (name) {
        return Object.prototype.hasOwnProperty.call(this.todoActions, name) ? this.todoActions[name] : null;
    };

    /* ============ ★ Q1/Q4（批次 A）统一操作提交（端点分流单点） ============ */
    /**
     * 操作码是否走**人工操作通道**（分流判定单一入口）。
     *
     * ★ T10-6 B7b(2026-09-16)（R6）：改造前为内核硬编码集合（需 DESIGNER 定义的 9 个操作码：
     *   专项下发/撤回/退回/委托三类/通过/例外介入/路由）；现由**运行时注册表**给出 ——
     *   注册了带 `endpoint` 的处理器即走该端点，**未注册的码走既有兜底路径**
     *   （有 node → HumanStore 续跑链，否则 `/confirm`）。
     */
    App.prototype._isSpecialOp = function (op) {
        var spec = this.humanOpSpec(op);
        return !!(spec && spec.endpoint);
    };

    /**
     * ★ T10-6 B7b（R6）：按**操作角色**取操作码（注册方在 `spec.role` 中自述角色名）。
     *
     * <p>用途：内核里"某个 UI 动作（如转办）该发哪个操作码"不再写死，改由注册方（插件）声明；
     * 未注册该角色 → 返回 ''（调用方须显式告警，不得静默）。</p>
     */
    App.prototype.humanOpCodeByRole = function (role) {
        var want = String(role == null ? '' : role);
        if (!want) return '';
        for (var code in this.humanOps) {
            if (!Object.prototype.hasOwnProperty.call(this.humanOps, code)) continue;
            if (this.humanOps[code] && this.humanOps[code].role === want) return code;
        }
        return '';
    };

    /**
     * ★ Q1：统一操作提交入口（A2P 操作栏 / 流程控制共用）
     * @param opts    {node?, processInstId, activityId, conversationId?}
     * @param opCode  服务端操作码（`availableOperations[].code`）
     * @param payload {reason?, targetActivityId?, <操作码专属键>?}
     * @returns Promise（失败 reject 带后端 error 文本，供 ConfirmBar 内联提示）
     */
    App.prototype.submitOperation = function (opts, opCode, payload) {
        opts = opts || {}; payload = payload || {};
        if (!opts.processInstId) return Promise.reject(new Error('缺少 processInstId，无法执行操作'));
        var convoId = opts.conversationId || this.conversationId || '';
        var spec = this.humanOpSpec(opCode);
        // ★ T10-6 B7b（R6）：**委托类操作未带目标时先选目标再提交** —— 候选来源（人/执行体/待办）
        //   与文案由注册方 `pick` 自述；目标上下文形状由注册方 `pick.context()` 给出
        if (spec && spec.pick) {
            var dctx = payload.delegateContext;
            if (!dctx || !(dctx.targetId || dctx.targetUserId)) {
                var self0 = this;
                return this._pickTarget(spec.pick, opts.node).then(function (t) {
                    payload.delegateContext = (typeof spec.pick.context === 'function')
                        ? spec.pick.context(t, payload)
                        : { targetId: t.targetId };
                    return self0.submitOperation(opts, opCode, payload);
                });
            }
        }
        if (spec && spec.endpoint) return this._postHumanOp(opts, opCode, payload, convoId, spec);
        // 兜底（未注册码 / 续跑类码）：有 node 时走 HumanStore 状态机（确认条据此收敛），无 node 直接提交
        if (opts.node) {
            var action = (opCode === 'TERMINATE') ? 'REJECT' : 'CONFIRM';
            return this.human.submit(opts.node, action, { operation: opCode, activityId: opts.activityId || '' });
        }
        return this._postConfirm(opts.processInstId, opts.activityId, opCode);
    };

    /** 操作载荷中**内核自有键**（其余键原样透传，键的业务含义由注册方与后端约定，内核不解释） */
    var OP_CORE_KEYS = ['node', 'processInstId', 'activityId', 'conversationId'];

    /** 人工操作通道 → POST 端点（端点在注册表里；回执文案由注册方给出） */
    App.prototype._postHumanOp = function (opts, opCode, payload, convoId, spec) {
        var self = this;
        if (!spec || !spec.endpoint) {
            console.warn('[ChatNext] 操作码未注册端点: ' + opCode + '（已拒绝提交，不静默）');
            return Promise.reject(new Error('操作 ' + opCode + ' 未注册端点'));
        }
        var body = {
            processInstId: opts.processInstId,
            activityId: opts.activityId || '',
            operation: opCode
        };
        if (convoId) body.conversationId = convoId;
        Object.keys(payload).forEach(function (k) {
            if (OP_CORE_KEYS.indexOf(k) >= 0) return;
            if (payload[k] === undefined) return;
            body[k] = payload[k];
        });
        return new Promise(function (resolve, reject) {
            self.sendHumanOp(body, opCode, function (ok, resp) {
                if (ok && resp && resp.success !== false) {
                    // ★ T10-6 B7b（R6）：回执文案由注册方给出（未给出 → 不回执，与改造前非委托类操作一致）
                    if (typeof spec.receipt === 'function') {
                        var text = '';
                        try { text = spec.receipt(resp, body) || ''; }
                        catch (e) { console.warn('[ChatNext] 回执构造异常(' + opCode + '): ' + ((e && e.message) || e)); }
                        if (text) self._receipt(convoId, text);
                    }
                    resolve(resp);
                    return;
                }
                reject(new Error((resp && (resp.error || resp.message)) || ('操作 ' + opCode + ' 被拒绝')));
            }, spec.endpoint);
        });
    };

    /**
     * ★ T10-6 B7b（R6）：**目标选择器**（通用；候选来源/标题/图标/发送按钮文案由注册方 `pick` 给出）
     * @param {Object} pick `{title, hint, icon, sendLabel, withAgents, withTasks}`
     * @param {Object} [node] 事件树节点（用于取 sceneGroupId）
     * @returns Promise<{targetId, targetUserId, name}>；取消 → reject（不静默）
     */
    App.prototype._pickTarget = function (pick, node) {
        if (!(CN.MemberPicker && CN.MemberPicker.open)) {
            return Promise.reject(new Error('人员/执行体/待办选择器未加载'));
        }
        var p = pick || {};
        var exclusive = !!(p.withAgents || p.withTasks);      // 选 Agent / 待办时无"受托人"字段
        return new Promise(function (resolve, reject) {
            var done = false;
            CN.MemberPicker.open({
                mode: 'single',
                icon: p.icon || 'ri-user-shared-line',
                title: p.title || '选择目标',
                sceneGroupId: (node && node.sceneGroupId) || '',
                hint: p.hint || '',
                sendLabel: p.sendLabel || '确定',
                withAgents: !!p.withAgents,
                withTasks: !!p.withTasks,
                onConfirm: function (users) {
                    var u = users && users[0];
                    if (!u) { done = true; reject(new Error('未选择目标')); return; }
                    done = true;
                    resolve({
                        targetId: u.id,
                        targetUserId: exclusive ? '' : u.id,
                        isAgent: !!p.withAgents,
                        isTask: !!p.withTasks,
                        name: u.name
                    });
                },
                onCancel: function () { if (!done) { done = true; reject(new Error('已取消委托')); } }
            });
        });
    };

    /** 回执落位：当前会话 → 会话内决策条（role=system）；其它会话 → 列表行 toast */
    App.prototype._receipt = function (convoId, text) {
        var inThis = !convoId || convoId === this.conversationId;
        if (inThis && this.messages && this.messages.append) {
            this.messages.append('system', text, 'receipt_' + Date.now());
        } else if (this.convoList && this.convoList.toast) {
            this.convoList.toast(convoId, text);
        }
        if (this.convoList && this.convoList.load) this.convoList.load();
        return this;
    };

    /** 通用 JSON POST（兼容 `{success}` 与 `{status:'success'}` 两种响应体；cb(ok, resp, http)） */
    App.prototype._post = function (url, body, cb) {
        var xhr = new XMLHttpRequest();
        xhr.open('POST', url, true);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var resp = null;
            try { resp = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON → 按失败处理 */ }
            var ok = xhr.status === 200 && !!resp && resp.success !== false && resp.status !== 'error';
            if (cb) cb(ok, resp, xhr.status);
        };
        xhr.send(body ? JSON.stringify(body) : null);
        return this;
    };

    /**
     * ★ Q8（批次 C，2026-09-12）：协作邀请「接受」
     *   ① 载荷带 `todoId` → `POST {todoAction('accept').url(todoId)}`（后端既有能力：ASSIGNED→ACCEPTED）
     *   ② 无 `todoId`（当前唯一生产者 `StudioGossipConfig` 的 `collab_request` 不带该字段）→ 确认 + 刷新 + 显式回执
     *
     *   **为何不用 `POST /conversations/{id}/participants`**：该端点显式排除自己
     *   （`StudioChatConversationController.shareConversation` L552/L559「不能分享给自己」），
     *   且分享方已把被邀请人写入参与者表 —— 邀请条是**通知**，不是"待受理的入会申请"。
     *
     *   ★ T10-6 B7b(2026-09-16)（内核污染 R6）：待办动作**端点/请求体/回执文案**由注册方（插件）给出，
     *   内核只做 POST + 回执落位；未注册该动作 → 退回 ② 的既有回执语义（不静默）。
     */
    App.prototype._acceptInvite = function (cr) {
        var self = this;
        var todoId = cr && (cr.todoId || cr.taskId);
        var spec = this.todoActionSpec('accept');
        if (!todoId || !spec) {
            this._receipt(cr && cr.convId, '【协作邀请·已接受】已确认加入「' +
                ((cr && cr.title) || (cr && cr.convId) || '') + '」');
            return this;
        }
        this._post(spec.url(todoId), spec.body ? spec.body(todoId, cr) : null, function (ok, resp) {
            self._receipt(cr.convId, spec.receipt(ok, resp, todoId));
        });
        return this;
    };

    /**
     * ★ Q8：协作邀请「拒绝」—— 带 `todoId` → `POST {todoAction('reject').url(todoId)}`（body `{reason}`）；
     *   否则回落既有语义 = 退出协作（`/conversations/{id}/leave`，R2-3）。
     *   ★ T10-6 B7b（R6）：同 `_acceptInvite`，端点与文案由注册方给出。
     */
    App.prototype._rejectInvite = function (cr) {
        var self = this;
        var todoId = cr && (cr.todoId || cr.taskId);
        var spec = this.todoActionSpec('reject');
        if (todoId && spec) {
            this._post(spec.url(todoId), spec.body ? spec.body(todoId, cr) : null, function (ok, resp) {
                self._receipt(cr.convId, spec.receipt(ok, resp, todoId));
            });
            return this;
        }
        if (cr && cr.convId && this.convoList && this.convoList.leave) this.convoList.leave(cr.convId);
        else if (this.convoList && this.convoList.load) this.convoList.load();
        return this;
    };

    /** SEND/RESUME/PAUSE/TERMINATE → human_confirm 续跑链（/confirm 或 /build-confirm） */
    App.prototype._postConfirm = function (processInstId, activityId, opCode) {
        var action = (opCode === 'TERMINATE') ? 'REJECT' : 'CONFIRM';
        var node = {
            confirmId: processInstId, processInstId: processInstId,
            activityId: activityId || '', type: 'CONFIRM'
        };
        return this._submitConfirm(node, action, { operation: opCode, activityId: activityId || '' });
    };

    /**
     * ★ R2-2 转办（改执行人，不改实例位置）
     * 对齐旧 `_dispatchHumanOperation('…H2H', convo.activityDefId, convo.processInstId, …, {targetId})`
     *
     * ★ Q3（批次 A，2026-09-12）**字段误用修复**：原实现把「受托人 userId」塞进 `targetActivityId`
     *   （与旧面板 D2 同源的字段误用）——转办只改执行人不改实例位置，目标人一律走
     *   `delegateContext.targetId/targetUserId`（后端 `executeDelegate`/`transferActivity` 依此定位受托人）。
     *
     * ★ T10-6 B7b(2026-09-16)（R6）：操作码与目标上下文形状改由**注册表**给出
     *   （`role: 'delegate-transfer'` + `contextForTarget()` 由插件自述）→ 内核不再写死操作码；
     *   未注册该角色（如插件未启用的页面）→ 显式告警 + 回执，不静默失败。
     */
    App.prototype._delegateH2H = function (convoId, data, targetUserId) {
        var self = this;
        var code = this.humanOpCodeByRole('delegate-transfer');
        var spec = code ? this.humanOpSpec(code) : null;
        if (!code || !spec) {
            console.warn('[ChatNext] 未注册「转办」操作角色（插件未启用）→ 委托未提交');
            this._receipt(convoId, '【委托失败】当前页面未启用委托操作');
            return this;
        }
        this.submitOperation({
            processInstId: data.processInstId,
            activityId: data.activityDefId || data.activityId || '',
            conversationId: convoId
        }, code, {
            // 目标上下文（含 scope/permission 等业务键）由注册方给出，与后端默认口径一致
            delegateContext: (typeof spec.contextForTarget === 'function')
                ? spec.contextForTarget(targetUserId)
                : { targetId: targetUserId, targetUserId: targetUserId, comment: '' }
        }).then(function () {
            // ★ Q17：成功回执由注册表的 `receipt` 统一落位（会话内有决策条 / 其它会话行内 toast）
        }).catch(function (e) {
            self._receipt(convoId, '【委托失败】' + ((e && e.message) || '未知错误'));
        });
        return this;
    };

    /* ============ ★ 2026-09-23 对话框（消息区）拖拽落区 ============ */
    /**
     * 把"拖到对话框（消息区）"的文件接住，避免拖拽无声失败。
     *
     * <p>路由口径（与既有两处落区一致，不新增第三条上传链）：</p>
     * <ol>
     *   <li>会话内有**待处理的 FILE_UPLOAD 人工门、且确认横幅正在渲染它** →
     *       投给 `ConfirmBar.acceptFiles`：**立即上传到该门槽位**（横幅列表/角标随之刷新），
     *       但**不提交人工门、不推进流程** —— 与"拖到横幅"完全同行为；</li>
     *   <li>否则 → 走通用附件条 `AttachmentBar.upload`（与输入区拖拽同一链）。</li>
     * </ol>
     *
     * <p>说明：`dragover` 必须 `preventDefault()`，否则浏览器不会派发 `drop`（HTML5 DnD 规范）。</p>
     */
    App.prototype._mountDialogDrop = function () {
        var self = this;
        var host = this.shell.el.messages;
        if (!host) return this;
        ['dragover', 'dragenter'].forEach(function (ev) {
            host.addEventListener(ev, function (e) { e.preventDefault(); });
        });
        host.addEventListener('drop', function (e) {
            var files = e.dataTransfer && e.dataTransfer.files;
            if (!files || !files.length) return;      // 非文件拖拽（文本/选区）保持浏览器默认
            e.preventDefault();
            if (self.confirmBar && typeof self.confirmBar.acceptFiles === 'function'
                && self.confirmBar.acceptFiles(files)) {
                console.info('[ChatNext.App] 对话框拖拽 → 已上传到人工槽位（未推进流程）');
                return;
            }
            console.info('[ChatNext.App] 对话框拖拽 → 走通用附件条上传');
            self.attachments.upload(files);
        });
        return this;
    };

    /* ============ ★ 2026-09-12 场景流程直启（无 LLM 路由入口的场景） ============ */
    /**
     * 直启指定场景的流程实例 —— `POST /api/studio/chat/scene/start`
     *
     * <p>为什么需要：对话 SSE 只能由 LLM 意图路由选场景（实测多次提示词均未命中 `free-flow`），
     * 而"自由流协同"（`ff_collab` 声明了三类委托操作码）没有可点的入口 →
     * P2P 委托链路无法产生待办。本方法补齐该入口（后端走 `SkillFlowEngine.startExecutionAsync` 完整启动链）。</p>
     *
     * <p>失败不静默：启动失败 / 未登录 / 场景未注册为流程定义（被映射到管线）都会落**会话回执**。</p>
     */
    App.prototype.startSceneFlow = function (sceneId, query) {
        var self = this;
        var convId = this.conversationId || '';
        if (!convId) { this._flowNotice('请先选择会话后再启动场景流程'); return this; }
        var url = '/api/studio/chat/scene/start?sceneId=' + encodeURIComponent(sceneId) +
            '&conversationId=' + encodeURIComponent(convId) + '&workMode=' + encodeURIComponent(this.profileWorkMode()) +
            // ★ T16：入口 profile 与 workMode 同点下发（后端以 entryProfile 为权威）
            '&entryProfile=' + encodeURIComponent(this.profileEntryProfile()) +
            // ★ 2026-10-31（租户入口路由）：租户变体直启
            '&tenantId=' + encodeURIComponent(this.tenantId()) +
            (query ? ('&query=' + encodeURIComponent(query)) : '');
        // ★ T10-6 B7a(2026-09-16)（内核污染 R7）：与 send() 同一出口（profile.extraParams 通用合并）
        var _extra = this._mergeExtraParams('', {
            sceneId: sceneId, workMode: this.profileWorkMode(),
            entryProfile: this.profileEntryProfile(), conversationId: convId
        });
        if (_extra) url += '&' + _extra;
        console.info('[ChatNext] 直启场景流程: ' + sceneId);
        this._post(url, null, function (ok, resp) {
            var d = (resp && resp.data) || {};
            if (ok && d.processInstId) {
                self._receipt(convId, '【场景流程已启动】' + sceneId + ' · pid=' + d.processInstId +
                    (d.mappedFromScene
                        ? '（注：' + sceneId + ' 未注册为流程定义，已按 workMode 映射到 ' + d.flowDefId + '）'
                        : ''));
            } else {
                self._receipt(convId, '【场景流程启动失败】' + sceneId + '：' +
                    ((resp && (resp.error || resp.message)) || '未知错误'));
            }
        });
        return this;
    };

    /* ============ ★ T10-6 B7b(2026-09-16) 时间轴扩展动作（R3；通用） ============ */
    /**
     * 注册一个**时间轴头部扩展动作**（通用；内核只渲染按钮并把 id 回调给注册方）。
     *
     * <p>改造前内核直接持有"时间轴上那个跳转按钮"的全部语义（取当前实例 + 拼页面 URL）
     * → 页面前缀/实例参数写死在 `App.js`。现改为：
     * 注册方（插件）自述动作（`id/label/icon/title/handler`），内核只负责渲染与回调。</p>
     *
     * @param {Object} action {id, label, icon?, title?, handler({processInstId, state, conversationId})}
     *                        `id` 必填且唯一；`handler` 必填（无行为按钮无意义，直接告警忽略）
     * @return {Object} this
     */
    App.prototype.registerTimelineAction = function (action) {
        if (!action || !action.id || typeof action.handler !== 'function') {
            console.warn('[ChatNext] registerTimelineAction 需要 {id, handler}（已忽略）');
            return this;
        }
        for (var i = 0; i < this.timelineActions.length; i++) {
            if (this.timelineActions[i].id === action.id) {
                console.warn('[ChatNext] 时间轴动作 id 重复，后者生效: ' + action.id);
                this.timelineActions[i] = action;
                if (this.timeline && this.timeline.setActions) this.timeline.setActions();
                return this;
            }
        }
        this.timelineActions.push(action);
        if (this.timeline && this.timeline.setActions) this.timeline.setActions();
        console.info('[ChatNext] 时间轴扩展动作已注册: ' + action.id);
        return this;
    };

    /**
     * 执行时间轴扩展动作（TimelineTree 点击回调的唯一出口）。
     * 上下文只给**通用**字段（当前实例 / 应用状态 / 会话），具体行为由注册方实现（异常不静默）。
     *
     * @param {string} id 动作 id
     * @param {Object} [ctxInfo] 缺省按当前状态构造 {processInstId, processDefId, state, conversationId}
     */
    App.prototype.runTimelineAction = function (id, ctxInfo) {
        var action = null;
        for (var i = 0; i < this.timelineActions.length; i++) {
            if (this.timelineActions[i].id === id) { action = this.timelineActions[i]; break; }
        }
        if (!action) {
            console.warn('[ChatNext] 未注册的时间轴动作: ' + id);
            return this;
        }
        /**
         * ★ 入口闭环 T2(2026-09-24)：上下文补 `processDefId`。
         * 原因：时间轴「BPM 视图」要打开**独立设计器并按流程定义加载画布**，而画布只认 `processDefId`；
         *   此前只给 `processInstId`，独立页只能拿到实例键 ⇒ 画布空、需二次反查。
         * 取值优先级：① 当前会话已绑定的流程（`conversationProcessDefId`）
         *            ② 会话列表条目上的绑定（`_processDefIdOf`）
         *            ③ 页面注入的"当前打开流程"（`options.processDefId()`，仅工作台类页面）
         * 三者皆空时下发空串 —— 由消费方（BpmViewAction）回退为"按 processInstId 深链 + 页面自解析"。
         */
        var defId = '';
        try {
            defId = this.conversationProcessDefId
                || this._processDefIdOf(this.conversationId)
                || this._currentProcessDefId() || '';
        } catch (e) { defId = ''; }
        var info = ctxInfo || {
            processInstId: (this.state.flow && this.state.flow.processInstId) || '',
            processDefId: defId,
            state: this.state,
            conversationId: this.conversationId
        };
        try {
            action.handler(info);
        } catch (e) {
            console.warn('[ChatNext] 时间轴动作异常(' + id + '): ' + ((e && e.message) || e));
        }
        return this;
    };

    /* ============ ★ R2-7 检查点（会话上下文快照） ============ */
    /**
     * 打开检查点面板：创建 / 列表 / 恢复到某检查点
     * 说明：旧架构**前端**检查点已于 2026-07-25 移除（`RAD.ftl#L228`，用户不可达），
     *       但后端 `StudioChatCheckpointController` + `ChatContext.Checkpoint` 能力完整存在
     *       → 本功能为**后端能力转正**（同 G3-c 性质）；语义 = 回滚服务端会话上下文（消息/变量/附件），
     *       聊天记录留痕不删除。
     */
    App.prototype.openCheckpoints = function () {
        var self = this;
        if (!this.conversationId) { this._flowNotice('请先选择会话后再使用检查点'); return this; }
        if (!(CN.CheckpointPanel && CN.CheckpointPanel.open)) {
            this._flowNotice('检查点面板未加载');
            return this;
        }
        // ★ P4（2026-10-01）：保留已打开面板的句柄 —— 自动落检查点后据此刷新其列表（见 _autoCheckpoint）
        this._checkpointPanel = CN.CheckpointPanel.open({
            conversationId: this.conversationId,
            sessionId: this.sessionId || this.conversationId,
            onNotice: function (msg) { self._flowNotice(msg); },
            onRestored: function (messages) {
                // 恢复后以服务端上下文快照刷新消息列表（该快照即 LLM 实际可见的上下文）
                // ★ Q11：同样按通道保序回读（A2A 记录走聚合行渲染器）
                self.messages.loadHistory(messages || [], {
                    onA2A: function (rec) { self._onA2aHistoryRecord(rec); }
                });
                self._flowNotice('已恢复上下文（' + (messages || []).length + ' 条消息）');
            }
        });
        return this;
    };

    /* ============ ★ P4 上下文检查点：自动生产方（2026-10-01） ============ */
    /**
     * 自动落一个会话上下文检查点（补齐"产生 → 存储 → 列出/恢复"闭环的生产端）。
     *
     * 背景：新架构下检查点**只有手动创建入口**（时间轴「检查点」→ `ui/CheckpointPanel.js`），
     *   没有任何自动生产者 ⇒ 服务端 `POST /api/chat/vfs-person/checkpoints/query` 的 `count` 恒为 0。
     *   本方法在每轮 `complete` / 流程 `flow_paused`（人工关卡=阶段边界）后补上生产者。
     *
     * 语义边界（如实，不伪造字段）：快照由后端 `ChatContext.saveCheckpoint` 生成
     *   （messageSnapshot/variableSnapshot/attachmentSnapshot）；前端只提交
     *   `{sessionId, label, userId}` 触发一次**服务端**快照 —— 与手动创建复用同一条
     *   `POST /api/studio/chat/checkpoint/{conversationId}` 链路（既有可用路径，Controller 双写 VFS person）。
     *
     * 隔离：整段 try/catch；请求失败/非 2xx 仅 console 记录，**绝不影响主对话链路**。
     * 去重：同一会话 2s 内的重复触发（重连 / 重复终态事件）只落一次。
     * checkpointId 由服务端生成（`cp_<millis>_<uuid8>`，天然按时间可排序），列表按 createTime 降序。
     */
    App.prototype._autoCheckpoint = function (trigger) {
        var self = this;
        try {
            if (!this.conversationId) return this;
            var now = Date.now();
            if (this._ckptDedupeConv === this.conversationId && (now - (this._ckptDedupeAt || 0)) < 2000) {
                return this;                     // 同一会话短时间重复触发 → 跳过（防重连/重复终态）
            }
            this._ckptDedupeConv = this.conversationId;
            this._ckptDedupeAt = now;

            var uid = '';
            try { uid = global.localStorage.getItem('ooder.userId') || ''; } catch (e) { /* 隐私模式不可读 */ }
            var p2 = function (x) { return (x < 10 ? '0' : '') + x; };
            var d = new Date(now);
            var label = '自动检查点 · ' + (trigger || 'complete') + ' · ' +
                p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
            var body = { sessionId: this.sessionId || this.conversationId, label: label };
            if (uid) body.userId = uid;          // 兜底：后端优先用 ChatContext.userId

            var xhr = new XMLHttpRequest();
            xhr.open('POST', '/api/studio/chat/checkpoint/' + encodeURIComponent(this.conversationId), true);
            xhr.setRequestHeader('Content-Type', 'application/json');
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                try {
                    var r = null;
                    try { r = JSON.parse(xhr.responseText); } catch (e2) { /* 非 JSON（如 404 空体） */ }
                    if (xhr.status === 200 && r && r.success) {
                        console.info('[ChatNext] 已自动落检查点: cpId=' + r.checkpointId +
                            ', persisted=' + r.persisted);
                        // 检查点面板若正处于打开状态 → 刷新其列表（面板未打开时为 no-op）
                        try {
                            if (self._checkpointPanel && typeof self._checkpointPanel.reload === 'function') {
                                self._checkpointPanel.reload();
                            }
                        } catch (e3) { /* 面板刷新失败不影响主链 */ }
                    } else {
                        console.warn('[ChatNext] 自动落检查点未成功（HTTP ' + xhr.status + '，不影响对话）');
                    }
                } catch (e4) { /* ignore */ }
            };
            xhr.onerror = function () { console.warn('[ChatNext] 自动落检查点请求失败（不影响对话）'); };
            xhr.send(JSON.stringify(body));
        } catch (e) {
            console.warn('[ChatNext] 自动落检查点异常（已忽略）: ' + ((e && e.message) || e));
        }
        return this;
    };

    /* ============ ★ R2-13 流程控制（暂停/恢复/终止） ============ */
    /**
     * 提交流程控制操作（PAUSE / RESUME / TERMINATE）
     * activityId 取事件树**当前活动**（`resolver.current(pid)`）；缺失则明确拒绝并提示（对齐旧实现的前置校验）
     *
     * ★ Q1/Q4（批次 A，2026-09-12）修正：原实现把三者**一律投到 `/human-op`**，而
     *   `HumanOperationTool` 明确拒绝 PAUSE/RESUME/TERMINATE（"不通过本Tool执行"）→ 必然失败。
     *   现统一走 `submitOperation`（按操作码分流：三者均走 human_confirm 续跑链 `/confirm`）。
     */
    App.prototype.flowOp = function (op) {
        var self = this;
        if (['PAUSE', 'RESUME', 'TERMINATE'].indexOf(op) < 0) {
            console.warn('[ChatNext] 未知流程操作: ' + op);
            return this;
        }
        var label = this._opLabel(op);
        var pid = this.state.flow.processInstId;
        if (!pid) { this._flowNotice('当前无进行中的流程，无法' + label); return this; }
        var cur = this.resolver.current(pid);
        var activityId = (cur && (cur.activityId || cur.activityInstId)) || '';
        if (!activityId) { this._flowNotice('缺少当前活动信息，无法' + label); return this; }
        this.submitOperation({ processInstId: pid, activityId: activityId }, op, {}).then(function () {
            self._flowNotice('已提交「' + label + '」');
            if (self.convoList) self.convoList.load();
        }).catch(function (e) {
            self._flowNotice(label + '失败：' + ((e && e.message) || '未知错误'));
        });
        return this;
    };

    App.prototype._opLabel = function (op) {
        return op === 'PAUSE' ? '暂停' : op === 'RESUME' ? '恢复' : op === 'TERMINATE' ? '终止' : op;
    };

    /** 流程操作提示（时间轴头部内联，遵守"禁止原生弹窗"约束） */
    App.prototype._flowNotice = function (msg) {
        console.info('[ChatNext] 流程操作: ' + msg);
        var head = this.shell.el.timeline ? this.shell.el.timeline.querySelector('.cn-tl-head') : null;
        if (!head) return this;
        var old = head.querySelector('.cn-tl-notice');
        if (old) old.remove();
        var d = document.createElement('span');
        d.className = 'cn-tl-notice';
        d.textContent = msg;
        head.appendChild(d);
        setTimeout(function () { if (d.parentElement) d.remove(); }, 3000);
        return this;
    };

    /* ============ ★ T10-6 B7a(2026-09-16) 装配器接线（通用；本段不含任何业务语义） ============ */
    /**
     * 统一装配器实例（`core/PluginResolver.js`）。
     *
     * 为什么懒建：装配器需要页面骨架（槽位）句柄，而 `start()` 之前不存在骨架；同时自检脚本
     * （如 `_deploy/audit/t10-6-b3-verify.js`）会直接 `new App(...)` 后调用 `resolvePlugins()`，
     * 不经 `start()` —— 故此处按需创建，两条路径共用同一判定实现。
     */
    App.prototype._makeResolver = function () {
        var self = this;
        if (this.pluginResolver) return this.pluginResolver;
        this.pluginResolver = new CN.PluginResolver(this.profile, {
            registry: (CN && CN.Plugins) || {},
            env: { shell: this.shell || null },
            // 槽位由页面骨架声明（Shell#slot）；装配链只按槽位名取锚点，不写死 DOM 位置
            slots: function (name) {
                return (self.shell && typeof self.shell.slot === 'function') ? self.shell.slot(name) : null;
            },
            log: {
                info: function (m) { try { console.info(m); } catch (e) { } },
                warn: function (m) { try { console.warn(m); } catch (e) { } },
                error: function (m) { try { console.error(m); } catch (e) { } }
            }
        });
        return this.pluginResolver;
    };

    /**
     * ★ T10-6 B7a(2026-09-16)（内核污染 R2）：注册「AI 回复收尾」回调（通用）。
     *
     * 内核只负责在收尾时**依次调用**已注册回调；"收尾时做什么"由注册方自述
     * （如组件在装配后 `registerAssistantHook(app)` 注册自己的动作）。
     *
     * @param {Function} fn `fn(text)`；抛错 → 告警并继续执行其余回调（单个回调故障不影响消息流水）
     * @return {Function} 注销函数
     */
    App.prototype.registerAssistantFinished = function (fn) {
        var self = this;
        if (typeof fn !== 'function') {
            console.warn('[ChatNext] registerAssistantFinished 需要函数，已忽略');
            return function () { };
        }
        this.assistantFinishedHooks.push(fn);
        return function () {
            var i = self.assistantFinishedHooks.indexOf(fn);
            if (i >= 0) self.assistantFinishedHooks.splice(i, 1);
        };
    };

    /** 收尾分发（依次调用；逐个隔离异常，不静默） */
    App.prototype._emitAssistantFinished = function (text) {
        var list = this.assistantFinishedHooks.slice();
        for (var i = 0; i < list.length; i++) {
            try {
                list[i](text);
            } catch (e) {
                console.warn('[ChatNext] onAssistantFinished 回调异常(' + i + '): ' + ((e && e.message) || e));
            }
        }
        return this;
    };

    /* ============ ★ T10-6 B3(2026-09-15) 插件机制（通用；本段不含任何业务语义） ============ */
    /**
     * 页面对外发送链的**唯一扩展点**：`profile.plugins` × `ChatNext.Plugins` 注册表。
     *
     * 判定规则已收敛到装配器（`core/PluginResolver#resolve`），本方法仅保留对外入口
     * （既有自检脚本与诊断按此调用）：
     *   ① `profile.plugins` 未声明 / 非对象 / 值为 falsy（false · null · 0 · ''）→ **不启用**
     *      （默认不启用的理由：插件是**业务能力**，只能由有该业务语义的入口显式开启，
     *        否则会给其它入口页带来无谓的网络参数与拦截）；
     *   ② 值为 `true` → 启用，无 options；
     *   ③ 值为对象 → 启用，对象即 options（`{enabled:false}` 视为显式关闭，便于灰度回退）；
     *   ④ 实例来源 = `global.ChatNext.Plugins[<id>].create(options)`（约定工厂）；
     *      注册表缺该 id 或工厂缺失 → 告警跳过（不静默、不阻断装配）。
     *
     * 插件实例约定（内核只认这三个通用钩子，具体语义由插件自己决定）：
     *   · `context()`              → 随发送链下发的键值（见 _mergePluginContext）
     *   · `beforeSend(ctx)`        → `{block:true, message}` / `{block:false}`（见 _pluginGuard）
     *   · `onScenePick(sceneId)`   → `{kind,...}`（见 _pluginScenePick）
     */
    App.prototype.resolvePlugins = function () {
        return this._makeResolver().resolve();
    };

    /**
     * ★ T10-6 B7a(2026-09-16)（内核污染 R7）：页面级**通用参数提供者** —— `profile.extraParams(context)`。
     *
     * 内核只做键值合并，**不解释键的业务含义**（未提供 / 非函数 → 不追加任何键）。
     * 抛错 → 告警且本轮不追加参数（不静默、不阻断发送）。
     *
     * @param {Object} context 只读上下文（sceneId / workMode / conversationId / sessionId / kind…）
     * @return {Object|null} 键值对（标量才入 URL，见 _mergeParams）
     */
    App.prototype.extraParams = function (context) {
        var fn = this.profile && this.profile.extraParams;
        if (typeof fn !== 'function') return null;
        var o = null;
        try {
            o = fn(context || {});
        } catch (e) {
            console.warn('[ChatNext] profile.extraParams 异常: ' + ((e && e.message) || e) + '（本轮不追加页面级参数）');
            return null;
        }
        if (!o || typeof o !== 'object') return null;
        return o;
    };

    /** 把 `profile.extraParams(context)` 合并进查询串（与插件上下文同一出口/同一白名单） */
    App.prototype._mergeExtraParams = function (params, context) {
        return _mergeParams(params, this.extraParams(context));
    };

    /* ==================== ★ T11(2026-09-16) 发送前知识检索（kbAutoSearch） ==================== */

    /**
     * kbAutoSearch 配置解析（profile 驱动，默认关闭）。与 `MiniChat.kbAutoSearchConfig` **同形**：
     *   `profile.kbAutoSearch = true`                                          → 开启，topK=5 / threshold=0.0
     *   `profile.kbAutoSearch = {enabled, topK, threshold, endpoint, sceneId}`  → 细粒度
     *
     * threshold 默认 0.0（不过滤、按相似度排序返回 topK）—— 本地嵌入为测试替身、分数绝对值偏低
     * （实测 ≈0.02~0.05），沿用产品默认 0.7 会恒空；**生产接入真实 embedding 后必须上调**（建议 0.3~0.7）。
     * 未声明 / `false` / 非对象 → `{enabled:false}`（不检索、不加任何网络开销）。
     */
    App.prototype._kbAutoSearchConfig = function () {
        var c = this.profile && this.profile.kbAutoSearch;
        if (c === true) {
            return { enabled: true, topK: 5, threshold: 0.0, endpoint: '/api/v1/knowledge/search', sceneId: '', timeoutMs: 12000 };
        }
        if (c && typeof c === 'object') {
            return {
                enabled: c.enabled !== false,
                topK: c.topK || 5,
                threshold: (typeof c.threshold === 'number') ? c.threshold : 0.0,
                endpoint: c.endpoint || '/api/v1/knowledge/search',
                sceneId: c.sceneId || '',
                // ★ A5/S6(2026-11-16)：检索超时可配（实测服务端 7.6–30.8s，8s 固定值必然失败）
                timeoutMs: c.timeoutMs || 12000,
                probeEndpoint: c.probeEndpoint || '/api/v1/knowledge/index/health'
            };
        }
        return { enabled: false };
    };

    /**
     * ★ A5/S6(2026-11-16)：知识服务连通性探针（带缓存 + 冷却）。
     *
     * 背景：`/api/v1/knowledge/search` 实测 7.6–30.8s（嵌入计算慢），前端固定 8s 超时 ⇒ 每轮必失败；
     *   且超时后 `xhr.status=0` 被上面的检索实现写成「HTTP 0」，用户看不出是"慢"还是"断"。
     * 口径：探针只探"服务在不在"（`GET /api/v1/knowledge/index/health`，3s），不探"快不快"。
     *   - up：60s 内复用结论，不再重复探；
     *   - down：60s 冷却期内直接跳过检索（**不再白等超时**），到期自动重探 ⇒ 恢复后自动重连。
     * `cb(available, note)`。
     */
    var KB_PROBE_TTL = 60000;
    App.prototype._kbProbe = function (cfg, cb) {
        var s = this._kbProbeState || (this._kbProbeState = { state: 'unknown', at: 0, note: '', retryAt: 0 });
        var now = Date.now();
        if (s.state === 'down' && now < s.retryAt) { cb(false, s.note || '知识服务不可用'); return; }
        if (s.state === 'up' && (now - s.at) < KB_PROBE_TTL) { cb(true, ''); return; }
        var done = false;
        function fin(ok, note) {
            if (done) return;
            done = true;
            s.state = ok ? 'up' : 'down';
            s.at = Date.now();
            s.note = note || '';
            if (!ok) s.retryAt = Date.now() + KB_PROBE_TTL;
            cb(ok, note || '');
        }
        try {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', cfg.probeEndpoint || '/api/v1/knowledge/index/health', true);
            xhr.timeout = 3000;
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                if (xhr.status === 0) { fin(false, '探针超时/网络不可达'); return; }
                if (xhr.status < 200 || xhr.status >= 300) { fin(false, '探针 HTTP ' + xhr.status); return; }
                var j = null;
                try { j = JSON.parse(xhr.responseText); } catch (e) { fin(false, '探针响应不可解析'); return; }
                var idx = (j && j.index) || {};
                if (j && j.success === false) { fin(false, '探针返回失败'); return; }
                if (idx.available === false) { fin(false, '索引不可用'); return; }
                fin(true, '');
            };
            xhr.ontimeout = function () { fin(false, '探针超时(3s)'); };
            xhr.onerror = function () { fin(false, '探针网络错误'); };
            xhr.send();
        } catch (e) {
            fin(false, (e && e.message) || String(e));
        }
    };

    /**
     * 发送前检索知识库（`POST /api/v1/knowledge/search`，与 `MiniChat` **同端点同载荷**）。
     *
     * 失败/为空都不阻断发送，但调用方必须**显式反馈**（不静默）。超时可配（`cfg.timeoutMs`，
     * 默认 12000ms；★ A5/S6 前固定 8s，而服务端实测 7.6–30.8s ⇒ 恒超时）。
     * `cb(err, outcome)`：`outcome = {refs, hitLogId, note, available}`。
     */
    App.prototype._kbSearchKnowledge = function (query, cfg, cb) {
        var payload = {
            query: query,
            topK: cfg.topK,
            threshold: cfg.threshold,
            conversationId: this.conversationId || '',
            sceneId: cfg.sceneId || ''
        };
        var done = false;
        function finish(err, outcome) { if (done) return; done = true; cb(err, outcome); }
        var timeoutMs = cfg.timeoutMs || 12000;
        var timedOut = false;
        var startedAt = Date.now();
        try {
            var xhr = new XMLHttpRequest();
            xhr.open('POST', cfg.endpoint, true);
            xhr.setRequestHeader('Content-Type', 'application/json');
            xhr.timeout = timeoutMs;
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                // ★ A5/S6(2026-11-16)：status=0 不是 HTTP 状态码 —— 是"超时/被中止/网络不可达"。
                //   旧实现直接拼成「HTTP 0」，用户与日志都无法区分"慢"与"断"。
                //   注：浏览器会先派发 readyState=4/status=0，再派发 ontimeout，故用"已耗时"兜底判定。
                if (xhr.status === 0) {
                    var isTimeout = timedOut || (Date.now() - startedAt) >= (timeoutMs - 200);
                    finish(isTimeout ? ('检索超时(' + Math.round(timeoutMs / 1000) + 's)')
                        : '网络中断/请求被中止', null);
                    return;
                }
                if (xhr.status < 200 || xhr.status >= 300) {
                    finish('HTTP ' + xhr.status, null);
                    return;
                }
                var j = null;
                try { j = JSON.parse(xhr.responseText); } catch (e) {
                    finish('响应解析失败: ' + ((e && e.message) || e), null);
                    return;
                }
                var data = (j && j.data) ? j.data : (j || {});
                // ★ A5/S6(2026-11-16)：服务端 /api/v1/knowledge/search 实际返回 {success,total,items[]}，
                //   旧实现只认 results/refs/hits ⇒ 命中 3 条也会被判成"未检索到相关知识"。
                var refs = data.results || data.refs || data.hits || data.items || [];
                if (!(refs instanceof Array)) refs = [];
                refs = refs.map(function (r) {
                    if (!r || typeof r !== 'object') return r;
                    if (!r.snippet && typeof r.content === 'string') r.snippet = r.content.slice(0, 200);
                    return r;
                });
                finish(null, {
                    refs: refs,
                    hitLogId: data.hitLogId || '',
                    note: data.note || '',
                    available: data.knowledgeServiceAvailable !== false
                });
            };
            xhr.ontimeout = function () { timedOut = true; finish('检索超时(' + Math.round(timeoutMs / 1000) + 's)', null); };
            xhr.onerror = function () { finish('网络错误（知识服务不可达）', null); };
            xhr.send(JSON.stringify(payload));
        } catch (e) {
            finish((e && e.message) || String(e), null);
        }
    };

    /**
     * ★ M-3(2026-09-16)：把页面级「结构化业务上下文提供者」`options.context()` 合并进查询串。
     *
     * 为什么上收内核：该能力原先**只有 MiniChat 具备**（`MiniChat.js:373-379/431-432`，BPM 面板与深链壳
     *   用它下发流程上下文），而 App 侧**明确不下发任何业务上下文键**（见 `_mergePluginContext` 注释）
     *   → 任何"改用内核"的页面都会丢掉流程上下文。此处做成内核唯一实现，API 与 MiniChat **同形同键**
     *   （`options.context` → `context=<JSON>`），后端 `StudioChatSseController` 的 GET/POST 均按
     *   `context` 字符串消费，T10-1 的流程环境亦可由其中的 `bpm*` 标量键绑定 `_flowEnv`。
     *
     * 规则：① 未提供/非函数 → 不追加任何键（不报错）；② 返回非对象或空对象 → 不追加（避免 `context={}` 噪声）；
     *      ③ 串内已有同名 `context` 先摘除再追加（避免同一语义两个取值）；
     *      ④ 抛错/序列化失败 → 告警且本轮不追加（**不阻断发送**，与 `extraParams` 同口径）。
     * 注：每次发送**重新调用**，页面可据此反映"当前选中流程/活动"的实时变化。
     */
    App.prototype._mergeContextParam = function (params) {
        var o = {};
        var fn = this.options && this.options.context;
        if (typeof fn === 'function') {
            var pageCtx = null;
            try {
                pageCtx = fn();
            } catch (e) {
                // 页面提供者异常不阻断发送；仍继续尝试合并内核侧上下文（如 kbAutoSearch 结果）
                console.warn('[ChatNext] options.context 异常: ' + ((e && e.message) || e) + '（本轮不下发页面业务上下文）');
            }
            if (pageCtx && typeof pageCtx === 'object') {
                for (var pk in pageCtx) {
                    if (Object.prototype.hasOwnProperty.call(pageCtx, pk)) o[pk] = pageCtx[pk];
                }
            }
        }
        // ★ T11(2026-09-16)：发送前知识检索结果并入同一 context 信封（键与 MiniChat 同形：
        //   kbReferences / kbHitLogId）。放在页面上下文之后 → 同名键以**内核实测结果**为准。
        if (this._kbContext) {
            for (var kk in this._kbContext) {
                if (Object.prototype.hasOwnProperty.call(this._kbContext, kk)) o[kk] = this._kbContext[kk];
            }
        }
        var has = false;
        for (var k in o) {
            if (Object.prototype.hasOwnProperty.call(o, k)) { has = true; break; }
        }
        if (!has) return params;
        var json = '';
        try {
            json = JSON.stringify(o);
        } catch (e) {
            console.warn('[ChatNext] options.context 序列化失败: ' + ((e && e.message) || e) + '（本轮不下发）');
            return params;
        }
        var base = _dropParam(params, 'context');
        return base + (base ? '&' : '') + 'context=' + encodeURIComponent(json);
    };

    /**
     * 内核自身组装的参数（核心链路）—— 页面级参数提供者（`profile.extraParams`）与插件同名键
     * 一律不得覆盖。
     * ★ T10-6 B7a(2026-09-16)（内核污染 R7）：原白名单中的**业务主体键**已随"参数提供者"泛化移出
     *   （该键现由 `profile.extraParams()` 提供），白名单只保留**内核自有**参数。
     */
    var CORE_PARAMS = ['content', 'sceneId', 'lockedScene', 'sessionId', 'conversationId',
        'workMode', 'designIntensity', 'contextAttachments', 'attachOnly', 'targetAgentId'];

    /** 从查询串中摘除指定键（避免同名参数重复出现导致取值歧义） */
    function _dropParam(qs, key) {
        return String(qs || '').split('&').filter(function (kv) {
            return kv.indexOf(key + '=') !== 0;
        }).join('&');
    }

    /**
     * 把一组键值对**浅合并**进查询串。
     * `profile.extraParams()` 与插件 `context()` 共用本出口（同一套规则，避免两处口径漂移）。
     *
     * 规则：① 核心链路参数（CORE_PARAMS）永不被覆盖；
     *      ② 只接受标量（string/number/boolean）——null/undefined/''/对象/数组一律跳过（URL 放不下结构化数据）；
     *      ③ 其它键若已存在同名参数 → 先摘除旧值再追加（避免同一语义出现两个取值）。
     */
    function _mergeParams(qs, src) {
        var out = String(qs || '');
        if (!src || typeof src !== 'object') return out;
        for (var k in src) {
            if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
            if (CORE_PARAMS.indexOf(k) >= 0) continue;
            var v = src[k];
            if (v === null || v === undefined || v === '') continue;
            var t = typeof v;
            if (t !== 'string' && t !== 'number' && t !== 'boolean') continue;
            var base = _dropParam(out, k);
            out = base + (base ? '&' : '') + k + '=' + encodeURIComponent(String(v));
        }
        return out;
    }

    /**
     * 把各插件 `context()` 的返回**浅合并**进发送参数（与 `profile.extraParams` 同一出口 `_mergeParams`）。
     *
     * 规则：① 核心链路参数（CORE_PARAMS）永不被覆盖；
     *      ② 只接受标量；null/undefined/''/对象/数组一律跳过；
     *      ③ 其它键若已存在同名参数 → 以插件值为准（先摘除旧值再追加）。
     *         现状说明：App 侧发送链目前不下发任何业务上下文键（另一条轻量对话链路走 MiniChat，
     *         其上下文由宿主页面直接提供，不经本方法），故 ③ 是"同名时以插件实测值为准"的兜底口径，
     *         用于避免同一语义出现两个取值；
     *      ④ 插件抛错 → 告警并跳过该插件（不阻断发送，异常不静默）。
     */
    App.prototype._mergePluginContext = function (params) {
        var list = this.plugins || [];
        var out = String(params || '');
        for (var i = 0; i < list.length; i++) {
            var p = list[i];
            if (!p || typeof p.context !== 'function') continue;
            var c = null;
            try {
                c = p.context();
            } catch (e) {
                console.warn('[ChatNext] 插件上下文采集失败(' + ((p && p.id) || i) + '): '
                    + ((e && e.message) || e) + '（跳过该插件）');
                continue;
            }
            if (!c || typeof c !== 'object') continue;
            out = _mergeParams(out, c);
        }
        return out;
    };

    /**
     * 发送前插件守卫：任一插件 `beforeSend({content, workMode, sceneId})` 返回 `{block:true, message}`
     * 即拦截（`send()` 立即 return，**零网络请求**），并以一次可见的 assistant 气泡提示。
     * 插件抛错 → 告警并**放行**（守卫是保护性能力，插件故障不应让用户无法发言）。
     *
     * @return {string} '' = 放行；非空 = 已展示的拦截提示（供调用方与自检断言）
     */
    App.prototype._pluginGuard = function (content, sceneId) {
        var list = this.plugins || [];
        for (var i = 0; i < list.length; i++) {
            var p = list[i];
            if (!p || typeof p.beforeSend !== 'function') continue;
            var r = null;
            try {
                // ★ T16：同时给出 entryProfile（权威）与 workMode（派生兼容），插件勿新增 workMode 依赖
                r = p.beforeSend({ content: content, workMode: this.profileWorkMode(),
                    entryProfile: this.profileEntryProfile(), sceneId: sceneId || '' });
            } catch (e) {
                console.warn('[ChatNext] 插件 beforeSend 异常(' + ((p && p.id) || i) + '): '
                    + ((e && e.message) || e) + '（放行）');
                continue;
            }
            if (r && r.block) {
                var msg = r.message || '当前条件不满足，已阻止发送';
                this._pluginNotice(msg);
                return msg;
            }
        }
        return '';
    };

    /** 插件场景钩子（`ScenePicker.onSelect` 后调用；`unsupported` 以可见提示说明，不伪造能力） */
    App.prototype._pluginScenePick = function (sceneId) {
        var list = this.plugins || [];
        for (var i = 0; i < list.length; i++) {
            var p = list[i];
            if (!p || typeof p.onScenePick !== 'function') continue;
            var r = null;
            try {
                r = p.onScenePick(sceneId);
            } catch (e) {
                console.warn('[ChatNext] 插件 onScenePick 异常(' + ((p && p.id) || i) + '): '
                    + ((e && e.message) || e));
                continue;
            }
            if (r && r.kind === 'unsupported' && r.message) this._pluginNotice(r.message);
        }
        return this;
    };

    /** 插件提示 → 可见气泡（复用既有消息容器；无容器时退回时间轴内联提示，禁止原生弹窗） */
    App.prototype._pluginNotice = function (msg) {
        console.info('[ChatNext] 插件提示: ' + msg);
        if (this.messages && typeof this.messages.append === 'function') {
            this.messages.append('assistant', msg);
            return this;
        }
        if (this.shell && this.shell.el) return this._flowNotice(msg);
        console.warn('[ChatNext] 插件提示无可用展示容器（仅日志留痕）: ' + msg);
        return this;
    };

    /**
     * ★ T10-6 B4(2026-09-15)：插件**通用挂载钩子**（内核只传句柄，不含任何业务语义）。
     *
     * 与 `context()/beforeSend()/onScenePick()` 的区别：这三个是"发送链"钩子，在插件装配期
     * （`store/bus` 尚未建立）即可判定用途；而需要**订阅总线/事件树**或读写会话状态的插件，
     * 必须等到装配完成才能拿到句柄 → 本方法在 `bus.setContext` 之后调用一次。
     *
     * 句柄口径（插件自行决定用哪些）：
     *   · `bus`            —— 事件总线（`subscribe(type, id, fn)`，只读消费者）
     *   · `store`          —— 事件树存储（`on('change', fn)` / `add/update/bump/log/clear`）
     *   · `conversationId` —— 当前会话 ID 读取器（切会话会变，**必须调用取实时值**）
     *   · `profile`        —— 页面 profile（只读）
     *   · `resolver`       —— 统一装配器（插件自述挂载点 → `resolver.mount(name, spec)`）
     *   · `consumers`      —— 声明式订阅注册表（内核按 `subscribes` 登记，见下）
     *   · `send/composer`  —— 通用发送通道（`send(text)`；`composer()` 取输入区实例）
     *   · `views`          —— 文档视图扩展点（`register(format, renderer)`；图表等专业视图插件用）
     *   · `notice(msg)`    —— 可见提示（时间轴内联，禁止原生弹窗）
     *   · `registerTimelineAction / registerHumanOp / registerTodoAction` —— 通用注册入口
     *
     * ★ T10-6 B7b(2026-09-16)：装配后**统一登记插件自述的订阅**（`p.subscribes`），并把插件自述的
     *   槽位实例（`p.slots[key]`）回挂到 App 同名属性（便于自检/诊断按名取用；键重复时告警不覆盖）。
     *   插件未实现 `attach` → 跳过（不是所有插件都需要句柄）；抛错 → 告警并跳过该插件（不阻断装配）。
     */
    App.prototype._attachPlugins = function () {
        var self = this;
        var list = this.plugins || [];
        if (!list.length) return this;
        var handles = {
            bus: this.bus,
            store: this.store,
            conversationId: function () { return self.conversationId; },
            profile: this.profile,
            resolver: this._makeResolver(),
            consumers: this.consumers,
            send: function (text, intensity) { return self.send(text, intensity || self._intensity); },
            composer: function () { return self.composer || null; },
            notice: function (msg) { return self._flowNotice(msg); },
            /**
             * ★ 2026-10-17（通用视图插件）：文档面板的**格式渲染扩展点**。
             * 插件只登记"某 format 怎么渲染"，不依赖 DocPanel 内部结构；宿主不认识具体图形库。
             */
            views: {
                register: function (format, renderer) {
                    if (!self.docPanel || typeof self.docPanel.registerView !== 'function') {
                        console.warn('[ChatNext] 视图扩展点不可用（DocPanel 未装配）: format=' + format);
                        return null;
                    }
                    return self.docPanel.registerView(format, renderer);
                },
                unregister: function (format) {
                    return self.docPanel && self.docPanel.unregisterView
                        ? self.docPanel.unregisterView(format) : null;
                }
            },
            registerTimelineAction: function (a) { return self.registerTimelineAction(a); },
            registerHumanOp: function (code, spec) { return self.registerHumanOp(code, spec); },
            registerTodoAction: function (name, spec) { return self.registerTodoAction(name, spec); }
        };
        for (var i = 0; i < list.length; i++) {
            var p = list[i];
            if (!p) continue;
            var pid = p.id || ('plugin#' + i);
            if (typeof p.attach === 'function') {
                try {
                    p.attach(handles);
                } catch (e) {
                    console.warn('[ChatNext] 插件 attach 异常(' + pid + '): '
                        + ((e && e.message) || e) + '（已跳过该插件）');
                }
            }
            // ★ 声明式订阅：内核只做登记（域按事件名分派；实例由插件自述的 slots 提供）
            if (p.subscribes) {
                var n = this.consumers.register(pid, p, p.subscribes);
                if (n) console.info('[ChatNext] 插件订阅已登记: ' + pid + ' × ' + n);
            }
            // ★ 槽位实例回挂（通用键值汇总；内核不解释用途）
            if (p.slots) {
                for (var k in p.slots) {
                    if (!Object.prototype.hasOwnProperty.call(p.slots, k)) continue;
                    if (k in this) {
                        console.warn('[ChatNext] 插件槽位名与既有成员冲突，未覆盖: ' + pid + '.' + k);
                        continue;
                    }
                    this[k] = p.slots[k];
                }
            }
        }
        return this;
    };

    /**
     * ★ T10-6 B4(2026-09-15)：历史加载后的插件通用钩子（内核只转发**原始消息数组**，
     * 由插件自行识别其中是否含它需要的字段/信封）。
     *
     * 调用点：`_loadHistory` 解析完成、消息渲染之后（此时 store 仍为切会话后的空树）。
     * 语义与异常口径：抛错 → 告警并跳过该插件（不阻断历史渲染）。
     *
     * @param {Array} list /messages 返回的原始消息数组
     */
    App.prototype._pluginHistory = function (list) {
        var list2 = Array.isArray(list) ? list : [];
        var ps = this.plugins || [];
        for (var i = 0; i < ps.length; i++) {
            var p = ps[i];
            if (!p || typeof p.onHistoryLoaded !== 'function') continue;
            try {
                p.onHistoryLoaded(list2);
            } catch (e) {
                console.warn('[ChatNext] 插件 onHistoryLoaded 异常(' + ((p && p.id) || i) + '): '
                    + ((e && e.message) || e) + '（已跳过该插件）');
            }
        }
        return this;
    };

    /* ============ ★ R2-5 消息反馈（/api/studio/chat/feedback） ============ */
    /**
     * 提交点赞/点踩（契约同旧 `NlpChatInlineNetwork._sendFeedback#L201`）
     * body {interactionId, conversationId, feedbackType:'POSITIVE'|'NEGATIVE', userId}
     */
    App.prototype._sendFeedback = function (type, msgEl) {
        var msgId = msgEl ? msgEl.getAttribute('data-msg-id') : '';
        var convoId = (msgEl && msgEl.getAttribute('data-convo-id')) || this.conversationId || '';
        if (!msgId) { console.warn('[ChatNext] feedback 缺少 msgId，已跳过'); return this; }
        var userId = '';
        try { userId = global.localStorage.getItem('ooder.userId') || ''; } catch (e) { /* 隐私模式不可读 */ }
        var xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/studio/chat/feedback', true);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var ok = false;
            try { ok = !!(JSON.parse(xhr.responseText) || {}).success; } catch (e) { /* 非 JSON 响应 */ }
            console.info('[ChatNext] feedback ' + type + ': http=' + xhr.status + ', success=' + ok + ', msgId=' + msgId);
        };
        xhr.send(JSON.stringify({ interactionId: msgId, conversationId: convoId, feedbackType: type, userId: userId }));
        return this;
    };

    /* ============ 诊断 ============ */
    App.prototype.diagnose = function () {
        var s = this.bus.stats();
        return {
            arch: 'chatnext',
            domains: s.domains,
            boundTypes: s.boundTypes,
            aggregate: s.aggregate,
            tree: this.store.stats(),
            human: this.human.stats(),
            stream: this.channels.stat(),
            flow: { scene: this.state.flow.scene, status: this.state.flow.status, processInstId: this.state.flow.processInstId },
            scene: this.scenePicker ? { current: this.scenePicker.current(), group: this.scenePicker.sceneGroupId(), mode: this.scenePicker.options.workMode } : null,
            phase: { current: this.state.phase.current, advanced: this.state.phase.advanced, closed: this.state.phase.closed },
            agent: (CN.agentMetrics ? CN.agentMetrics(this.state) : null),
            wb: (CN.wbMetrics ? CN.wbMetrics(this.state) : null),
            wbStream: this.wbStream ? this.wbStream.stat() : null,
            // ★ 2026-09-12：会话订阅状态（消息可达可观可控：connected/received/lastError/ack）
            convoStream: this.convoStream ? this.convoStream.stat() : null,
            // ★ 2026-09-13：侧栏折叠/宽度（可观测）
            sidebar: {
                collapsed: !!this._sidebarCollapsed,
                width: (this.shell && this.shell.el.sidebar) ? this.shell.el.sidebar.offsetWidth : 0
            },
            transport: this.transport.stat()
        };
    };

    CN.App = App;
})(window);
