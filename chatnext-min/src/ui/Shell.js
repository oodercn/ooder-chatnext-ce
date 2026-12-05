/**
 * chatnext/ui/Shell.js — 页面骨架（只建 DOM，不复用旧 JS）
 * 类名与旧 NlpChatInline.css 对齐，样式直接复用（样式表属"纯资源"，允许复用）。
 */
(function (global) {
    'use strict';

    /**
     * ★ M-3(2026-09-16)：**对话核心区**标记（消息流 / 任务步骤 / 进度 / 事件时间轴 / Agent 面板 /
     *   人工确认条 / 输入区含附件·模型·强度·场景·时间轴开关·发送停止）。
     *
     * 为什么抽成常量：默认布局（`layout:'chat'`）的主区与工作台（`layout:'workbench'`）的右栏
     *   **必须提供完全相同的锚点**，否则 `App.js` 里 20+ 处 `shell.el.X` 在 workbench 下会取到
     *   undefined —— 而组件内部对 null 容器一律判空 → 表现为"对话区静默不可见、不报错"（M-2 已实测）。
     *   抽为同一常量后：① 两种布局零漂移；② App 无需按布局分支。
     * 约束：本常量内的 **class/id 不得改名**（`chatnext.css` / `NlpChatInline.css` 与 App 均按名取用）。
     */
    var CHAT_CORE_HTML =
            // ★★★ UI/UE 审计第二波 U17(2026-09-28)：**动态内容需向辅助技术通告**。
            //   审计实测页面 aria-live 活动区 = 0 ⇒ 流式回复、A2A 协作气泡、人工门出现时
            //   屏幕阅读器**完全静默**（WCAG 4.1.3 Status Messages，AA）。
            //   口径：消息流用 role=log + aria-live=polite（追加式、不打断）；
            //         人工门用 aria-live=assertive（必须打断——它需要用户操作）。
            '<div class="rad-chat-messages" role="log" aria-live="polite" aria-relevant="additions text" aria-label="对话消息流"></div>' +
            '<div class="rad-chat-task-panel"></div>' +
            '<div class="rad-chat-progress"></div>' +
            '<div class="rad-chat-timeline" id="cn-timeline" style="display:none;"></div>' +
            '<div class="rad-chat-agent-panel" id="cn-agent" style="display:none;"></div>' +
            '<div class="rad-chat-confirm-bar" id="cn-confirm-bar" role="region" aria-live="assertive" aria-label="待处理确认" style="display:none;"></div>' +
            // ★ 2026-09-27（用户要求）：**产出物横幅紧贴输入框上方**（原在消息流之前的"对话框顶部"，
            //   下移至 `.rad-chat-input-block` 之前）—— 产物与输入区同屏可见，无需向上滚动找横幅。
            '<div class="rad-chat-artifact-bar" id="cn-artifact-bar" style="display:none;"></div>' +
            '<div class="rad-chat-input-block">' +
              '<div class="rad-chat-input-container">' +
                '<div class="rad-chat-attachments" id="cn-attachments"></div>' +
                '<div class="rad-chat-textarea-wrap">' +
                  '<textarea class="rad-chat-textarea" placeholder="输入消息…（@ 可指派智能体）" rows="1"></textarea>' +
                '</div>' +
                '<div class="rad-chat-action-bar">' +
                  '<div class="rad-chat-actions-left">' +
                    '<button class="rad-chat-action-btn" data-action="attach" title="上传文件"><i class="ri-attachment-2"></i></button>' +
                    '<button class="rad-chat-action-btn rad-chat-model-btn" data-action="model" title="切换模型"><i class="ri-cpu-line"></i><span class="rad-chat-model-name">模型</span></button>' +
                    // ★ 2026-10-09（用户要求）：**隐藏输入区「快速/标准/深度」强度选择器**。
                    //   与设置面板同口径（SettingsPanel 的「思考强度（默认）」行已于 2026-10-08 隐藏）：
                    //   内部仍保留 DOM 与默认 intensity='flash'（Composer/App 照常下发 designIntensity），
                    //   仅对用户隐藏三档入口 —— 用 display:none 而非删除，避免 Composer 取空集合的边界。
                    '<div class="rad-chat-intensity-selector" style="display:none;">' +
                      '<button class="rad-chat-intensity-btn active" data-intensity="flash" title="快速"><i class="ri-flashlight-line"></i><span>快速</span></button>' +
                      '<button class="rad-chat-intensity-btn" data-intensity="normal" title="标准"><i class="ri-equalizer-line"></i><span>标准</span></button>' +
                      '<button class="rad-chat-intensity-btn" data-intensity="height" title="深度"><i class="ri-thermometer-line"></i><span>深度</span></button>' +
                    '</div>' +
                    '<button class="rad-chat-action-btn rad-chat-scene-btn" data-action="scene" title="选择场景/技能">' +
                      '<i class="ri-stack-line"></i><span class="cn-scene-label">场景</span></button>' +
                    '<button class="rad-chat-action-btn" data-action="toggleTimeline" title="事件时间轴"><i class="ri-node-tree"></i></button>' +
                    // ★ P1-3(2026-09-26)：与「事件时间轴」并列的**产出物**按钮（开关上方产出物横幅）
                    '<button class="rad-chat-action-btn" data-action="toggleArtifacts" title="产出物"><i class="ri-archive-2-line"></i>' +
                      '<span class="cn-artifact-badge" id="cn-artifact-badge" style="display:none;">0</span></button>' +
                    // ★ 2026-09-27（多 agent 审计 U2/S3）：**Agent 协同**独立开关（此前仅随「事件时间轴」联动，无独立入口）
                    '<button class="rad-chat-action-btn" data-action="toggleAgents" title="Agent 协同（参与者/关系/消息明细）"><i class="ri-robot-2-line"></i></button>' +
                    // ★ 2026-09-27（多 agent 审计 S2）：**协作 Agent 参与者**统一展示位（人在 👥N，agent 在此）
                    '<span class="cn-agent-parts" id="cn-agent-parts" title="参与协作的 Agent"></span>' +
                  '</div>' +
                  '<div class="rad-chat-actions-right">' +
                    '<button class="rad-chat-action-btn rad-chat-stop-btn" data-action="stop" title="停止" style="display:none;"><i class="ri-stop-circle-line"></i></button>' +
                    '<button class="rad-chat-send-btn" data-action="send" title="发送"><i class="ri-arrow-up-line"></i></button>' +
                  '</div>' +
                '</div>' +
                '<input type="file" id="cn-file-input" multiple style="display:none;">' +
              '</div>' +
            '</div>';

    /**
     * ★ 2026-11-08（右侧内容区改造 · workbench 同批补容器）：**内容抽屉 DOM 段** —— 两布局共用一份常量。
     *
     * 为什么抽常量：`layout:'chat'`（desktop-chat）与 `layout:'workbench'`（bpm-workbench /
     *   page-workbench / code-workbench / codeagent-workbench 四页）必须是**同一个抽屉**。
     *   若各写一份，四个工作台页迟早与主入口漂移（开关在、抽屉没 / 抽屉在、开关没）。
     *
     * 拆两段只因落点不同：
     *   · `WS_TRIGGER_HTML` → 进 `#cn-main-tb` 首位（流内，不压右上固定簇）；
     *   · `WS_ASIDE_HTML`   → 作列容器子项（chat 布局是 `.rad-chat-layout` 第 3 列；
     *                         workbench 是 `.cn-bw-body` 第 4 列，见 TEMPLATE_WORKBENCH）。
     */
    var WS_TRIGGER_HTML =
        '<button type="button" class="cn-ws-trigger" id="cn-ws-trigger" title="内容" ' +
          'aria-label="打开内容区" aria-expanded="false" aria-controls="cn-ws">' +
          '<i class="ri-layout-right-line"></i></button>';

    var WS_ASIDE_HTML =
        // ★ 2026-11-08（右侧内容区改造）：**按需内容抽屉**。
        //   取消常驻页签条与折叠导轨；页签由用户动作生成（tabs=[] 时整条不存在），默认闭合。
        //   头部三键：最近内容 / 控制台 / 闭合；文档、产出物、配置、运行数据、应用、控制台各一视图。
        '<div class="cn-ws-resizer" id="cn-ws-resizer" style="display:none;"></div>' +
        '<aside class="cn-ws" id="cn-ws" style="display:none;" role="complementary" aria-label="内容区" aria-expanded="false" aria-controls="cn-ws-body">' +
          '<header class="cn-ws-head">' +
            '<div class="cn-ws-tabstrip" id="cn-ws-tabstrip" role="tablist" aria-label="已打开的内容" hidden></div>' +
            '<div class="cn-ws-head-actions">' +
              '<button type="button" class="cn-ws-icon-btn" id="cn-ws-recent" title="最近内容" aria-haspopup="menu" aria-label="最近内容"><i class="ri-history-line"></i></button>' +
              '<button type="button" class="cn-ws-icon-btn" id="cn-ws-console-btn" title="控制台" aria-label="控制台"><i class="ri-terminal-box-line"></i></button>' +
              '<button type="button" class="cn-ws-icon-btn" id="cn-ws-close" title="关闭内容区" aria-label="关闭内容区"><i class="ri-close-line"></i></button>' +
            '</div>' +
          '</header>' +
          '<div class="cn-ws-alert" id="cn-ws-alert" role="alert" hidden>' +
            '<i class="ri-error-warning-line"></i>' +
            '<span id="cn-ws-alert-text"></span>' +
            '<span class="cn-ws-alert-actions">' +
              '<button type="button" class="cn-ws-mini-btn" id="cn-ws-alert-open" hidden></button>' +
              '<button type="button" class="cn-ws-mini-btn" id="cn-ws-alert-dl" hidden>下载</button>' +
            '</span>' +
          '</div>' +
          '<div class="cn-ws-body" id="cn-ws-body" role="tabpanel">' +
            '<section class="cn-ws-view" data-view="doc">' +
              '<div class="cn-ws-doc" id="cn-ws-doc"></div>' +
              '<iframe class="cn-ws-media" id="cn-ws-doc-frame" title="页面预览" style="display:none;"></iframe>' +
              '<img class="cn-ws-media" id="cn-ws-doc-img" alt="" style="display:none;" />' +
              '<embed class="cn-ws-media" id="cn-ws-doc-pdf" type="application/pdf" style="display:none;" />' +
              '<div class="cn-ws-file-card" id="cn-ws-doc-fallback" style="display:none;"></div>' +
            '</section>' +
            '<section class="cn-ws-view" data-view="artifacts" hidden>' +
              '<div class="cn-ws-list" id="cn-ws-artifacts"></div>' +
            '</section>' +
            '<section class="cn-ws-view" data-view="config" hidden>' +
              '<div class="cn-ws-embed" id="cn-ws-config"></div>' +
            '</section>' +
            '<section class="cn-ws-view" data-view="runtime" hidden>' +
              '<div class="cn-ws-runtime" id="cn-ws-runtime"></div>' +
            '</section>' +
            '<section class="cn-ws-view" data-view="apps" hidden>' +
              '<div class="cn-ws-apps" id="cn-ws-app-list"></div>' +
              '<iframe class="cn-ws-app-frame" id="cn-ws-app-frame" title="应用" style="display:none;"></iframe>' +
            '</section>' +
            '<section class="cn-ws-view" data-view="console" hidden>' +
              '<div class="cn-ws-console" id="cn-ws-console"></div>' +
            '</section>' +
          '</div>' +
        '</aside>';

    var TEMPLATE =
        '<div class="rad-chat-layout" id="chatnext-root">' +
          '<div class="rad-chat-sidebar">' +
            '<div class="rad-chat-sidebar-toolbar" id="cn-sidebar-tb">' +
              '<div class="cn-sidebar-actions">' +
                '<button class="cn-sidebar-btn" data-action="newConversation" title="新建对话"><i class="ri-add-line"></i> 新建对话</button>' +
                // ★ 2026-09-13 对齐旧实现（NlpChatInline.js#L1494 `_toggleSidebar`）：侧栏折叠/展开
                '<button class="cn-sidebar-btn cn-sidebar-toggle" data-action="toggleSidebar" title="折叠/展开侧栏" aria-label="折叠/展开侧栏"><i class="ri-side-bar-line"></i></button>' +
              '</div>' +
            '</div>' +
            '<div class="rad-chat-sidebar-content rad-chat-sidebar-conversations">' +
              '<div class="rad-chat-conversations"></div>' +
            '</div>' +
          '</div>' +
          // ★ 2026-09-13 对齐旧实现（NlpChatInline.js#L1555 `_initSidebarResize`）：侧栏拖拽调宽分隔条
          //   （样式复用 NlpChatInline.css 的 .rad-chat-sidebar-resizer / .rad-chat-resizing）
          '<div class="rad-chat-sidebar-resizer" id="cn-sidebar-resizer"></div>' +
          '<div class="rad-chat-main">' +
            // ★ 2026-09-14 真机实测缺陷修复：折叠后侧栏内按钮不可点（容器 width:0/overflow:hidden）
            //   → 主区常显「展开侧栏」按钮（对齐旧版 modeBar 的 expandSidebar 入口），保证可逆
            '<button class="cn-sidebar-expand" id="cn-sidebar-expand" title="展开侧栏" aria-label="展开侧栏"><i class="ri-side-bar-line"></i></button>' +
            // ★ 2026-11-08（右侧内容区改造 §9.4）：**唯一常驻入口** —— 流内第一个子项，不绝对定位。
            //   Agent 指标改用独立 chip，避免 AgentView 清空/隐藏整个工具栏时连带隐藏本按钮。
            '<div class="rad-chat-main-toolbar" id="cn-main-tb">' +
              WS_TRIGGER_HTML +
              '<span class="cn-agent-chip" id="cn-agent-chip"></span>' +
            '</div>' +
            CHAT_CORE_HTML +
          '</div>' +
          WS_ASIDE_HTML +
          // ★ G6：主题切换触发按钮（复用 RAD.RadThemeToggle 的 6 主题体系；
          //   data-rad-theme-trigger 用于让 RadThemeToggle 的"点击外部收起"识别本按钮）
          '<button class="cn-theme-trigger" id="cn-theme-trigger" data-rad-theme-trigger title="切换主题">' +
            '<i class="ri-palette-line"></i>' +
          '</button>' +
          // ★ G3-c：工作台待办/协同（独立 SSE 通道）
          '<button class="cn-wb-trigger" id="cn-wb-trigger" title="工作台待办 / 协同">' +
            '<i class="ri-layout-right-line"></i>' +
            '<span class="cn-wb-badge" id="cn-wb-badge" style="display:none;">0</span>' +
          '</button>' +
          '<div class="cn-wb-panel" id="cn-wb" style="display:none;"></div>' +
          // ★ P0（2026-09-13）：顶栏信息层级 —— 设置 / 通知 / 用户区（均自建 DOM，Portal 到 body）
          '<button class="cn-settings-trigger" id="cn-settings-trigger" title="设置">' +
            '<i class="ri-settings-3-line"></i>' +
          '</button>' +
          // ★ 2026-09-14：配置管理（财务专属：公司/日报模板/定时任务/人员授权）—— profile.configPanel 开关
          '<button class="cn-settings-trigger cn-config-trigger" id="cn-config-trigger" title="配置管理" style="display:none;">' +
            '<i class="ri-equalizer-2-line"></i>' +
          '</button>' +
          '<button class="cn-notify-trigger" id="cn-notify-trigger" title="通知">' +
            '<i class="ri-notification-3-line"></i>' +
          '</button>' +
          '<button class="cn-user-trigger" id="cn-user-trigger" title="用户"></button>' +
          // ★ T8-1：KB 管理抽屉（知识库列表 / 文档详情 / 检索）—— profile.kbEntry 开关（默认隐藏，App.js 装配时显隐）
          //   触发按钮复用顶栏设置列样式（.cn-settings-trigger），面板锚点见 chatnext.css 的 .cn-kb-panel
          '<button class="cn-settings-trigger cn-kb-trigger" id="cn-kb-trigger" title="知识库管理" style="display:none;">' +
            '<i class="ri-book-2-line"></i>' +
          '</button>' +
          // ★ 2026-09-30：console.ai 统一管理台入口（默认隐藏；仅 profile.consoleEntry 声明的入口页显示，见 App.js）
          '<a class="cn-settings-trigger cn-console-trigger" id="cn-console-trigger" title="console.ai 控制台" target="_blank" rel="noopener" style="display:none;">' +
            '<i class="ri-dashboard-3-line"></i>' +
          '</a>' +
          '<div class="cn-kb-panel" id="cn-kb" style="display:none;"></div>' +
        '</div>';

    /**
     * ★ M-2(2026-09-16)：`layout:'workbench'` 变体骨架（BPM 流程工作台）。
     *
     * 定位：与默认「对话为主」布局并列的第二种页面形态 —— **画布为主**（对齐设计文档 §3.4.0-A
     *   目标：① 画板为主视图 ② 左侧流程树/TOOLBOX ③ 对话与画板同级）。
     *
     * 只建 DOM，不含任何业务：三个宿主槽位由页面自行填充
     *   · `cn-bw-tree`   → 左侧流程树（页面用 chatnext 自研渲染，**不引 `ood.UI.Tree*`**）
     *   · `cn-bw-canvas` → 画布宿主（页面把 `ood.UI.BPMCanvas` 的 DOM 挂进来）
     *   · `cn-bw-right`  → 对话宿主（页面 `MiniChat.init({mount:…})`；MiniChat 自建 `.cn-mini`）
     *
     * ★ M-3(2026-09-16) 起**参与 App 装配**（不再是"App 不参与的工作台"）：右栏直接内联
     *   `CHAT_CORE_HTML`（与默认布局同一个常量），并把浮层触发按钮按同款同 id 挂到布局根下，
     *   因此 `App.js` 可直接以同一套 `shell.el.X` 键名取到全部锚点 —— **App 无需按布局分支**。
     * ⚠ 与默认布局的唯一差异：**不提供侧栏一组槽位**（`sidebar/sidebarResizer/sidebarToggle/sidebarExpand`），
     *   会话列表改为右栏顶部下拉（`.cn-bw-convo` → `.rad-chat-conversations`）；`App._bindSidebar` 判空即 return。
     * 前缀用 `cn-bw-`：`cn-wb-` 已被 WorkbenchPanel（待办/协同面板）占用，避免语义撞车。
     */
    var TEMPLATE_WORKBENCH =
        '<div class="cn-bw-layout" id="chatnext-root">' +
          '<div class="cn-bw-topbar">' +
            '<span class="cn-bw-title" id="cn-bw-title"></span>' +
            '<span class="cn-bw-proc" id="cn-bw-procname"></span>' +
            '<span class="cn-bw-sel" id="cn-bw-selection"></span>' +
            '<span class="cn-bw-spacer"></span>' +
            // ★ M-3：Agent 指标芯片（AgentView 挂载点；与默认布局同名）
            // ★ 2026-11-08（workbench 同批补容器）：内容抽屉开关与 chat 布局同一常量 → 四个工作台页也有
            //   「唯一的、默认闭合的」入口；开关放在顶栏工具条首位（流内，不压右上固定簇）。
            '<div class="rad-chat-main-toolbar" id="cn-main-tb">' + WS_TRIGGER_HTML + '</div>' +
          '</div>' +
          '<div class="cn-bw-body">' +
            // ── 左栏：4 个面板 Tab（★ M-6 逐字对齐旧页 `BPMView._buildContent:156-192`：
            //    TOOLBOX / 常用场景 / 流程工程 / 我的流程；**id 与 class 沿用旧约定** → `BPMView._switchLeftTab` 可直接复用）──
            '<div class="cn-bw-left">' +
              '<div class="rad-bpmview-left-tabs cn-bw-ltabs" id="rad-bpmview-leftTabs-wb">' +
                '<span class="rad-bpmview-left-tab" data-tab="elements" title="TOOLBOX（可拖拽元素）"><i class="ri-shape-line"></i></span>' +
                '<span class="rad-bpmview-left-tab" data-tab="scenes" title="常用场景"><i class="ri-flow-chart"></i></span>' +
                '<span class="rad-bpmview-left-tab active" data-tab="tree" title="流程工程"><i class="ri-folder-line"></i></span>' +
                '<span class="rad-bpmview-left-tab rad-bpmview-left-tab-myflows" data-tab="myflows" title="我的流程（业务流程+用户流程，子流程归主流程）"><i class="ri-user-star-line"></i></span>' +
              '</div>' +
              '<div class="rad-bpmview-left-body cn-bw-lbody" id="rad-bpmview-leftPanel-wb">' +
                // TOOLBOX：元素库（6 组 8 类型；HTML 由 `BPMView._buildElementGroups()` 提供）
                '<div class="rad-bpmview-left-pane" id="rad-bpmview-elementsPane-wb">' +
                  '<div class="rad-bpmview-left-header" title="TOOLBOX"><i class="ri-shape-line"></i><span>TOOLBOX</span></div>' +
                  '<div class="rad-bpmview-elements" id="rad-bpmview-elements-wb"></div>' +
                '</div>' +
                // 场景库：场景构建库（按域分组）+ 子流程 Gallery（HTML 由 `BPMView._buildSceneGalleryHtml()` 提供）
                '<div class="rad-bpmview-left-pane" id="rad-bpmview-scenesPane-wb">' +
                  '<div class="rad-bpmview-tree-cat-header">' +
                    '<i class="ri-flow-chart"></i><span>场景库</span>' +
                    '<button class="rad-bpmview-tree-add" data-action="newSceneGroup" title="新建场景组"><i class="ri-add-line"></i></button>' +
                    '<button class="rad-bpmview-tree-refresh" data-action="refreshScenes" title="刷新"><i class="ri-refresh-line"></i></button>' +
                  '</div>' +
                  '<div class="rad-bpmview-scene-gallery" id="rad-bpmview-sceneGallery-wb"></div>' +
                '</div>' +
                // 流程工程：流程树（复用 RAD.BPMProcessTree）
                '<div class="rad-bpmview-left-pane active" id="rad-bpmview-treePane-wb">' +
                  '<div class="rad-bpmview-proc-tree" id="rad-bpmview-procTree-wb"></div>' +
                '</div>' +
                // 我的流程：用户流程树（同上）
                '<div class="rad-bpmview-left-pane" id="rad-bpmview-myflowsPane-wb">' +
                  '<div class="rad-bpmview-proc-tree" id="rad-bpmview-myflowsTree-wb"></div>' +
                '</div>' +
              '</div>' +
            '</div>' +
            // ── 主面板：画布（工具栏 + 画布宿主）★ 用户决策（2026-09-16）：对话**归位右栏**，
            //    画布不再与对话同级切 Tab（原 `cn-bw-ctabs/cpane` 结构已移除）──
            '<div class="cn-bw-center">' +
              '<div class="cn-bw-canvas-area" id="cn-bw-canvas">' +
                '<div class="cn-bw-toolbar-host" id="cn-bw-toolbar"></div>' +
                // ★ M-9：多 Tab 页签条（旧页锚点/类名）—— 由复用方法 `BPMView._renderTabBar/_initTabManager` 驱动
                '<div class="rad-bpmview-process-tabs" id="rad-bpmview-procTabs-wb"></div>' +
                // ★ M-9：画布宿主 id 改用旧页约定 `rad-bpmview-canvas-<hostId>` —— 复用方法里
                //   `_loadOrchestrationView`（加载/错误 overlay）、`_initCanvas`、`_openProcessTab`（pane 容器）
                //   都按该 id 取容器，改 id 即可零适配复用（类名仍是工作台的 `.cn-bw-canvas-wrap`）
                '<div class="cn-bw-canvas-wrap" id="rad-bpmview-canvas-wb"></div>' +
              '</div>' +
            '</div>' +
            // ── 右栏：**对话面板**（顶部会话下拉 + 内核对话核心区 `CHAT_CORE_HTML`）──
            '<div class="cn-bw-right" id="cn-bw-right">' +
              '<div class="cn-bw-chat" id="cn-bw-chat">' +
                // 会话列表落位 = 右栏对话面板顶部下拉（内核 ConvoList 挂到 .rad-chat-conversations）
                '<div class="cn-bw-convo">' +
                  '<button class="cn-bw-convo-btn" id="cn-bw-convo-btn" title="会话列表" aria-label="会话列表">' +
                    '<i class="ri-history-line"></i>' +
                    '<span class="cn-bw-convo-name" id="cn-bw-convo-name">当前会话</span>' +
                    '<i class="ri-arrow-down-s-line"></i>' +
                  '</button>' +
                  // data-action="newConversation" 与默认布局一致 → App 的新建会话绑定零改动
                  '<button class="cn-bw-convo-new" data-action="newConversation" title="新建对话" aria-label="新建对话"><i class="ri-add-line"></i></button>' +
                  '<div class="cn-bw-convo-pop" id="cn-bw-convo-pop" style="display:none;">' +
                    '<div class="rad-chat-conversations"></div>' +
                  '</div>' +
                '</div>' +
                CHAT_CORE_HTML +
              '</div>' +
            '</div>' +
            // ★ 2026-11-08（workbench 同批补容器）：内容抽屉作为 `.cn-bw-body` 的**第 4 列**
            //   （左树 | 画布 | 对话 | 内容区），与 chat 布局同一份 DOM 常量 → 行为/样式零漂移。
            WS_ASIDE_HTML +
          '</div>' +
          // 以下浮层触发按钮与默认布局同款同 id（chatnext.css 里为 fixed 定位，故直接挂在布局根下）
          '<button class="cn-theme-trigger" id="cn-theme-trigger" data-rad-theme-trigger title="切换主题">' +
            '<i class="ri-palette-line"></i>' +
          '</button>' +
          '<button class="cn-wb-trigger" id="cn-wb-trigger" title="工作台待办 / 协同">' +
            '<i class="ri-layout-right-line"></i>' +
            '<span class="cn-wb-badge" id="cn-wb-badge" style="display:none;">0</span>' +
          '</button>' +
          '<div class="cn-wb-panel" id="cn-wb" style="display:none;"></div>' +
          '<button class="cn-settings-trigger" id="cn-settings-trigger" title="设置">' +
            '<i class="ri-settings-3-line"></i>' +
          '</button>' +
          '<button class="cn-settings-trigger cn-config-trigger" id="cn-config-trigger" title="配置管理" style="display:none;">' +
            '<i class="ri-equalizer-2-line"></i>' +
          '</button>' +
          '<button class="cn-notify-trigger" id="cn-notify-trigger" title="通知">' +
            '<i class="ri-notification-3-line"></i>' +
          '</button>' +
          '<button class="cn-user-trigger" id="cn-user-trigger" title="用户"></button>' +
          '<button class="cn-settings-trigger cn-kb-trigger" id="cn-kb-trigger" title="知识库管理" style="display:none;">' +
            '<i class="ri-book-2-line"></i>' +
          '</button>' +
          // ★ 2026-09-30：console.ai 统一管理台入口（默认隐藏；仅 profile.consoleEntry 声明的入口页显示，见 App.js）
          '<a class="cn-settings-trigger cn-console-trigger" id="cn-console-trigger" title="console.ai 控制台" target="_blank" rel="noopener" style="display:none;">' +
            '<i class="ri-dashboard-3-line"></i>' +
          '</a>' +
          '<div class="cn-kb-panel" id="cn-kb" style="display:none;"></div>' +
        '</div>';

    function Shell(options) {
        options = options || {};
        this.hostId = options.hostId || 'chatnext';
        /** ★ M-2(2026-09-16)：页面布局变体。'chat'（默认，对话为主）| 'workbench'（画布为主）
         *  取 options.layout → profile.layout → 'chat'，保证既有页面（不传）行为完全不变。 */
        this.layout = options.layout
            || (global.CHATNEXT_PROFILE && global.CHATNEXT_PROFILE.layout)
            || 'chat';
        this.root = null;
        this.el = {};
    }

    Shell.prototype.mount = function (hostEl) {
        // ★ M-2：workbench 变体独立建 DOM（默认分支保持原样，零影响）
        if (this.layout === 'workbench') return this._mountWorkbench(hostEl);

        var host = hostEl || document.getElementById('chatnext-host') || document.body;
        var wrap = document.createElement('div');
        wrap.id = 'chatnext-host';
        wrap.innerHTML = TEMPLATE;
        // 覆盖层：铺满视口，避免与 OODShell 残留布局冲突
        wrap.style.cssText = 'position:fixed;inset:0;z-index:50;display:flex;background:var(--ood-bg,#fff);';
        host.appendChild(wrap);
        this.root = wrap.querySelector('.rad-chat-layout');
        if (this.root) this.root.style.cssText = 'width:100%;height:100%;';

        this.el = {
            wrap: wrap,
            messages: wrap.querySelector('.rad-chat-messages'),
            taskPanel: wrap.querySelector('.rad-chat-task-panel'),
            progress: wrap.querySelector('.rad-chat-progress'),
            timeline: wrap.querySelector('#cn-timeline'),
            agent: wrap.querySelector('#cn-agent'),
            confirmBar: wrap.querySelector('#cn-confirm-bar'),
            // ★ P1-2/3(2026-09-26)：产出物横幅 + 其开关按钮角标
            artifactBar: wrap.querySelector('#cn-artifact-bar'),
            artifactBadge: wrap.querySelector('#cn-artifact-badge'),
            configTrigger: wrap.querySelector('#cn-config-trigger'),
            attachments: wrap.querySelector('#cn-attachments'),
            fileInput: wrap.querySelector('#cn-file-input'),
            modelBtn: wrap.querySelector('[data-action=model]'),
            modelName: wrap.querySelector('.rad-chat-model-name'),
            attachBtn: wrap.querySelector('[data-action=attach]'),
            sceneBtn: wrap.querySelector('[data-action=scene]'),
            sceneLabel: wrap.querySelector('.cn-scene-label'),
            themeTrigger: wrap.querySelector('#cn-theme-trigger'),
            wbTrigger: wrap.querySelector('#cn-wb-trigger'),
            wbBadge: wrap.querySelector('#cn-wb-badge'),
            wb: wrap.querySelector('#cn-wb'),
            // ★ T8-1：KB 管理抽屉（触发按钮 + 面板容器）
            kbTrigger: wrap.querySelector('#cn-kb-trigger'),
            kbPanel: wrap.querySelector('#cn-kb'),
            settingsTrigger: wrap.querySelector('#cn-settings-trigger'),
            notifyTrigger: wrap.querySelector('#cn-notify-trigger'),
            userTrigger: wrap.querySelector('#cn-user-trigger'),
            textarea: wrap.querySelector('.rad-chat-textarea'),
            inputContainer: wrap.querySelector('.rad-chat-input-container'),   // ★ R2-14 拖拽落区
            sendBtn: wrap.querySelector('.rad-chat-send-btn'),
            stopBtn: wrap.querySelector('.rad-chat-stop-btn'),
            conversations: wrap.querySelector('.rad-chat-conversations'),
            sidebarTb: wrap.querySelector('#cn-sidebar-tb'),
            // ★ 2026-09-13：侧栏折叠/拖拽相关节点（App._bindSidebar 消费）
            sidebar: wrap.querySelector('.rad-chat-sidebar'),
            sidebarToggle: wrap.querySelector('[data-action=toggleSidebar]'),
            sidebarExpand: wrap.querySelector('#cn-sidebar-expand'),
            sidebarResizer: wrap.querySelector('#cn-sidebar-resizer'),
            mainTb: wrap.querySelector('#cn-main-tb'),
            // ★ P0-4：右侧按需内容抽屉锚点（2026-11-08 改造：页签由 WorkspacePanel 动态生成）
            ws: wrap.querySelector('#cn-ws'),
            wsTrigger: wrap.querySelector('#cn-ws-trigger'),
            wsResizer: wrap.querySelector('#cn-ws-resizer'),
            wsTabs: wrap.querySelectorAll('#cn-ws [data-tab-id]'),
            wsPanes: wrap.querySelectorAll('[data-view]'),
            wsDocHost: wrap.querySelector('#cn-ws-doc'),
            wsDocFrame: wrap.querySelector('#cn-ws-doc-frame'),
            wsDocImg: wrap.querySelector('#cn-ws-doc-img'),
            wsDocPdf: wrap.querySelector('#cn-ws-doc-pdf'),
            wsAppFrame: wrap.querySelector('#cn-ws-app-frame'),
            wsClose: wrap.querySelector('#cn-ws-close'),
            wsConfig: wrap.querySelector('#cn-ws-config'),
            wsArtifacts: wrap.querySelector('#cn-ws-artifacts'),
            wsRuntime: wrap.querySelector('#cn-ws-runtime'),
            wsAppList: wrap.querySelector('#cn-ws-app-list'),
            wsConsole: wrap.querySelector('#cn-ws-console')
        };
        return this;
    };

    /**
     * ★ M-2(2026-09-16)：`layout:'workbench'` 的挂载实现（见 TEMPLATE_WORKBENCH 注释）。
     * 只暴露三个宿主槽位 + 顶栏文本位，不建任何业务组件。
     */
    Shell.prototype._mountWorkbench = function (hostEl) {
        var host = hostEl || document.getElementById('chatnext-host') || document.body;
        var wrap = document.createElement('div');
        wrap.id = 'chatnext-host';
        wrap.innerHTML = TEMPLATE_WORKBENCH;
        // 与默认布局同样铺满视口（工作台是整页形态）
        wrap.style.cssText = 'position:fixed;inset:0;z-index:50;display:flex;background:var(--ood-bg,#fff);';
        host.appendChild(wrap);

        this.root = wrap.querySelector('.cn-bw-layout');
        if (this.root) this.root.style.cssText = 'width:100%;height:100%;';

        var title = wrap.querySelector('#cn-bw-title');
        var t = null;
        try { t = global.CHATNEXT_PROFILE && global.CHATNEXT_PROFILE.welcomeTitle; } catch (e) { t = null; }
        if (title) title.textContent = t || '流程工作台';

        this.el = {
            // 工作台专有锚点（★ M-7：左栏双面板；★ 用户决策 2026-09-16：右栏 = 对话面板，主面板 = 画布）
            wrap: wrap,
            treeHost: wrap.querySelector('#rad-bpmview-treePane-wb'),
            myflowsHost: wrap.querySelector('#rad-bpmview-myflowsPane-wb'),
            // ★ M-6：左栏 4 面板（TOOLBOX / 常用场景 / 流程工程 / 我的流程）—— id 与旧页一致，
            //    切面板走 `BPMView._switchLeftTab(dataTab)`（复用），故此处只暴露锚点不做切换逻辑
            leftPanel: wrap.querySelector('#rad-bpmview-leftPanel-wb'),
            leftTabs: wrap.querySelectorAll('.rad-bpmview-left-tab'),
            elementsPane: wrap.querySelector('#rad-bpmview-elementsPane-wb'),
            scenesPane: wrap.querySelector('#rad-bpmview-scenesPane-wb'),
            toolboxHost: wrap.querySelector('#rad-bpmview-elements-wb'),
            sceneGalleryHost: wrap.querySelector('#rad-bpmview-sceneGallery-wb'),
            canvasHost: wrap.querySelector('#rad-bpmview-canvas-wb'),
            // ★ M-4：工具栏宿主（页面 `new ChatNext.BpmToolbar().mount(el.toolbar, …)`）
            toolbar: wrap.querySelector('#cn-bw-toolbar'),
            canvasArea: wrap.querySelector('#cn-bw-canvas'),
            // ★ M-9：多 Tab 页签条宿主（内容由 `BPMView._renderTabBar` 渲染）
            procTabs: wrap.querySelector('#rad-bpmview-procTabs-wb'),
            chatPane: wrap.querySelector('#cn-bw-chat'),
            dialogHost: wrap.querySelector('#cn-bw-chat'),
            rightPanel: wrap.querySelector('#cn-bw-right'),
            procName: wrap.querySelector('#cn-bw-procname'),
            selection: wrap.querySelector('#cn-bw-selection'),
            convoBtn: wrap.querySelector('#cn-bw-convo-btn'),
            convoName: wrap.querySelector('#cn-bw-convo-name'),
            convoPop: wrap.querySelector('#cn-bw-convo-pop'),
            // ★ M-3：与默认布局**同名同义**的对话核心锚点（取自共用的 CHAT_CORE_HTML/同款浮层），
            //   使 App.js 的 20+ 处 `shell.el.X` 在两种布局下都能取到元素 → App 无需按布局分支。
            messages: wrap.querySelector('.rad-chat-messages'),
            taskPanel: wrap.querySelector('.rad-chat-task-panel'),
            progress: wrap.querySelector('.rad-chat-progress'),
            timeline: wrap.querySelector('#cn-timeline'),
            agent: wrap.querySelector('#cn-agent'),
            confirmBar: wrap.querySelector('#cn-confirm-bar'),
            // ★ P1-2/3(2026-09-26)：产出物横幅 + 其开关按钮角标
            artifactBar: wrap.querySelector('#cn-artifact-bar'),
            artifactBadge: wrap.querySelector('#cn-artifact-badge'),
            attachments: wrap.querySelector('#cn-attachments'),
            fileInput: wrap.querySelector('#cn-file-input'),
            modelBtn: wrap.querySelector('[data-action=model]'),
            modelName: wrap.querySelector('.rad-chat-model-name'),
            attachBtn: wrap.querySelector('[data-action=attach]'),
            sceneBtn: wrap.querySelector('[data-action=scene]'),
            sceneLabel: wrap.querySelector('.cn-scene-label'),
            themeTrigger: wrap.querySelector('#cn-theme-trigger'),
            wbTrigger: wrap.querySelector('#cn-wb-trigger'),
            wbBadge: wrap.querySelector('#cn-wb-badge'),
            wb: wrap.querySelector('#cn-wb'),
            kbTrigger: wrap.querySelector('#cn-kb-trigger'),
            kbPanel: wrap.querySelector('#cn-kb'),
            configTrigger: wrap.querySelector('#cn-config-trigger'),
            settingsTrigger: wrap.querySelector('#cn-settings-trigger'),
            notifyTrigger: wrap.querySelector('#cn-notify-trigger'),
            userTrigger: wrap.querySelector('#cn-user-trigger'),
            textarea: wrap.querySelector('.rad-chat-textarea'),
            inputContainer: wrap.querySelector('.rad-chat-input-container'),
            sendBtn: wrap.querySelector('.rad-chat-send-btn'),
            stopBtn: wrap.querySelector('.rad-chat-stop-btn'),
            conversations: wrap.querySelector('.rad-chat-conversations'),
            mainTb: wrap.querySelector('#cn-main-tb'),
            // ★ 2026-11-08（workbench 同批补容器）：与默认布局**同名同义**的内容抽屉锚点 ——
            //   App.js 的装配分支（`if (CN.WorkspacePanel && this.shell.el.ws)`）对两布局一视同仁，
            //   因此工作台页无需在 Boot.js 里再装配一次（重复装配会得到两个实例、两份 SSE）。
            ws: wrap.querySelector('#cn-ws'),
            wsTrigger: wrap.querySelector('#cn-ws-trigger'),
            wsResizer: wrap.querySelector('#cn-ws-resizer'),
            wsTabs: wrap.querySelectorAll('#cn-ws [data-tab-id]'),
            wsPanes: wrap.querySelectorAll('[data-view]'),
            wsDocHost: wrap.querySelector('#cn-ws-doc'),
            wsDocFrame: wrap.querySelector('#cn-ws-doc-frame'),
            wsDocImg: wrap.querySelector('#cn-ws-doc-img'),
            wsDocPdf: wrap.querySelector('#cn-ws-doc-pdf'),
            wsAppFrame: wrap.querySelector('#cn-ws-app-frame'),
            wsClose: wrap.querySelector('#cn-ws-close'),
            wsConfig: wrap.querySelector('#cn-ws-config'),
            wsArtifacts: wrap.querySelector('#cn-ws-artifacts'),
            wsRuntime: wrap.querySelector('#cn-ws-runtime'),
            wsAppList: wrap.querySelector('#cn-ws-app-list'),
            wsConsole: wrap.querySelector('#cn-ws-console')
            // 注：workbench 无侧栏 → 不提供 sidebar/sidebarResizer/sidebarToggle/sidebarExpand，
            //     App._bindSidebar 首行判空后直接 return（不报错、不降级为折叠逻辑）
        };
        return this;
    };

    /**
     * ★ T10-6 B7a(2026-09-16)：通用挂载点**槽位**查询（布局归属 Shell，业务归属插件/profile）。
     *
     * 用途：装配链（见 core/PluginResolver.js 的 `mount`）按槽位名取锚点元素，
     *      从而**不写死具体 DOM 位置**；槽位名保持中性（不含业务语义）。
     * 未声明的槽位名 → 返回 null（由装配器统一告警，不在此处重复告警）。
     */
    Shell.prototype.slot = function (name) {
        var el = this.el || {};
        switch (name) {
            case 'messages': return el.messages || null;             // 消息流容器
            case 'sidebar-lead': return el.conversations || null;    // 侧栏会话列表（其上方为扩展位）
            case 'kb-panel': return el.kbPanel || null;              // 抽屉面板容器
            case 'config-trigger': return el.configTrigger || null;  // 顶栏槽位（触发按钮）
            // ★ M-2(2026-09-16)：workbench 布局的三个宿主槽位
            case 'tree-host': return el.treeHost || null;            // 左侧流程树宿主
            case 'canvas-host': return el.canvasHost || null;        // 画布宿主（ood.UI.BPMCanvas 挂载点）
            case 'dialog-host': return el.dialogHost || null;        // 对话宿主（两种布局下均为「对话核心区」父容器）
            // ★ M-3(2026-09-16)：对话核心区其余可用挂载点（两布局同名同义；供插件/页面按名取锚点）
            case 'task-panel': return el.taskPanel || null;
            case 'timeline': return el.timeline || null;
            // ★ P1-2/3(2026-09-26)：产出物横幅容器（2026-09-27 起位于**输入框上方**常驻区）
            case 'artifact-bar': return el.artifactBar || null;
            case 'agent': return el.agent || null;
            case 'confirm-bar': return el.confirmBar || null;
            case 'convo-pop': return el.convoPop || null;            // 会话列表弹层（workbench 专有）
            default: return null;
        }
    };

    Shell.prototype.q = function (sel) { return this.root ? this.root.querySelector(sel) : null; };
    Shell.prototype.qa = function (sel) { return this.root ? Array.prototype.slice.call(this.root.querySelectorAll(sel)) : []; };
    Shell.prototype.show = function () { if (this.el.wrap) this.el.wrap.style.display = 'flex'; };
    Shell.prototype.hide = function () { if (this.el.wrap) this.el.wrap.style.display = 'none'; };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Shell = Shell;
})(window);
