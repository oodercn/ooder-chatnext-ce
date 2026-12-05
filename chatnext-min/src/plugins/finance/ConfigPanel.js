/**
 * chatnext/plugins/finance/ConfigPanel.js — 配置管理弹窗（20 * ★ 2026-10-09（剥离业务污染 R-2）：**本文件是财务业务插件**，已从通用底座 ui/ 移到 plugins/finance/。
 *   装配口径：profile.configPanel === true 才挂载（opt-in，见 App.js 的 PluginResolver.mount），
 *   故非财务入口既不显示入口按钮、也不加载业务数据面（/api/finance/config/**）。
26-09-14 接线）
 *
 * 定位：财务智能体「Agent 工作台 → 配置管理」唯一入口（trigger 顶栏齿轮旁，弹出浮层）。
 * 数据面：/api/finance/config/**（后端 FinanceConfigController，业务真实生效点见其注释）。
 * 分区：
 *   ① 公司维护      —— bs_company（与上传自动注册同源）；CompanyPicker 公司清单同步消费
 *   ② 日报模板维护  —— fc_daily_template（每公司一个模板）；BankStatementConvertService 匹配消费
 *   ③ 定时任务      —— fc_schedule（cron/开关）；FinanceScheduleManager 动态触发器消费（下周期生效）
 *   ④ 人员授权      —— fc_person_auth；上传链授权校验消费（空表不限制）
 *   ⑤ 其他配置      —— fc_kv（挂账推送钉钉开关/接收人）+ 只读项（上传端点等工作模式）
 * 约束：自建 DOM，禁止原生弹窗；外部点击 / Esc 收起；行内提示条替代 alert。
 */
(function (global) {
    'use strict';

    var API = '/api/finance/config';

    /**
     * ★★★ 2026-09-28：文本字段 → 查询串（UTF-8）。
     *   根因：Tomcat 对 multipart 文本 part 固定按 ISO-8859-1 解码（part 声明 charset 与
     *   server.servlet.encoding.force 均实测无效）→ 模板登记时带中文的 `companyKey`
     *   会以乱码入库（「æ²³åä¸°é...」）→ 之后按正确公司名匹配业务数据日报模板必然失败。
     *   查询串按容器 URI 编码（UTF-8）解码 → 正确。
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
    var TABS = [
        { id: 'companies',   label: '公司维护' },
        { id: 'templates',   label: '流程模板' },
        { id: 'schedules',   label: '定时任务' },
        { id: 'integrations',label: '外部接入' },
        { id: 'persons',     label: '人员授权' },
        { id: 'misc',        label: '其他' }
    ];

    /**
     * 操作说明库（检索自 docs/）：[?] 按钮弹出「为什么配置 / 怎么配置 / 依据文档」。
     * 产品口径：每个关键配置项必须可自解释，管理员无需翻代码。
     */
    var HELP = {
        'yc.mock': { title: '有成 mock 开关', why: '有成开放平台未开通/联调前，真实接口不可用；mock 模式按真实数据结构返回本地样例，先打通流程链路。', how: '开通有成账号后：先填 appKey/appSecret 并点「连接测试」通过，再关闭 mock。关闭后所有有成取数走真实接口。',
            doc: 'docs/有成接口替代Excel单据明细同步方案-20260903.md §5.1；docs/有成财务定时抓取与FT独立Agent执行计划-20260903.md' },
        'yc.base-url': { title: '有成 API 网关地址', why: '有成开放平台按开通账号区分网关 host（丰通/翔睿=cwdata，华兰=yiqbdata），配错 host 鉴权必失败。', how: '按有成开通函选择预置 host，或填写自定义完整域名（https:// 开头）。',
            doc: 'docs/有成财务定时抓取与FT独立Agent执行计划-20260903.md' },
        'yc.app-key': { title: '有成 appKey', why: 'getAccessToken 鉴权与应用标识（所有请求 query 带 ?appKey=）。', how: '由有成开通方提供，原样粘贴；保存后点「连接测试」验证。',
            doc: 'docs/有成接口替代Excel单据明细同步方案-20260903.md §5.1' },
        'yc.app-secret': { title: '有成 appSecret', why: 'getAccessToken 鉴权凭据（accessToken 2h 有效，系统自动缓存续取）。', how: '由有成开通方提供；属敏感凭据，仅管理员录入，保存后不再回显。',
            doc: 'docs/有成接口替代Excel单据明细同步方案-20260903.md §5.1' },
        'dt.mock': { title: '钉钉 mock 开关', why: '钉钉应用未创建/权限未开通前，真实接口不可用；mock 先对齐数据结构联调。', how: '按《钉钉OA审批对接》权限清单开通后：填 appKey/appSecret → 连接测试通过 → 关闭 mock。',
            doc: 'docs/钉钉OA审批对接需求与进度文档-20260907.md §3.1/§4' },
        'dt.app-key': { title: '钉钉 appKey', why: '企业内部应用凭证（新版 v1.0 鉴权 + legacy token 共用）。', how: '钉钉开发者后台 → 应用凭证与基础信息 → Client ID。',
            doc: 'docs/钉钉OA审批对接需求与进度文档-20260907.md §4' },
        'dt.app-secret': { title: '钉钉 appSecret', why: '企业内部应用密钥（与 appKey 配对鉴权）。', how: '钉钉开发者后台 → 应用凭证与基础信息 → Client Secret；敏感凭据，保存后不回显。',
            doc: 'docs/钉钉OA审批对接需求与进度文档-20260907.md §4' },
        'dt.process-code': { title: '开票申请 processCode', why: '「开票申请」OA 审批模板唯一码——业财对账场景从钉钉拉审批单据的入口数据。', how: '钉钉审批表单编辑页 → 基础设置 → 页面底部查看 processCode，原样粘贴。',
            doc: 'docs/钉钉OA审批对接需求与进度文档-20260907.md §3.1' },
        'dt.reimburse-process-code': { title: '费用业务单据 processCode', why: '「费用业务单据」OA 审批模板唯一码——业务单据直付钉钉入口（当前钉钉侧唯一待办项）。', how: '同开票申请：审批表单编辑页 → 基础设置 → 页面底部查看。',
            doc: 'docs/钉钉OA审批对接需求与进度文档-20260907.md' },
        'dt.login-mode': { title: '钉钉登录方式', why: '决定财务智能体登录页的身份核身通道。', how: 'micro=钉钉客户端内免登（工作台入口）；oauth=浏览器扫码登录（独立入口页用）。',
            doc: 'docs/钉钉OA审批对接需求与进度文档-20260907.md' },
        'dt.robot-code': { title: '机器人 robotCode（单聊）', why: '个人 1:1 单聊由机器人发送（channel=private），需在钉钉开发者后台为该应用创建机器人并取得 robotCode。', how: '钉钉开发者后台 → 应用 → 机器人 → robotCode，原样粘贴；保存即时生效。',
            doc: 'docs/im-dingtalk-dual-channel-design-20260907.md §C3' },
        'channel.agent-id': { title: '工作通知 AgentId', why: '挂账月度推送等工作通知经企业内部应用下发，必须指定应用 AgentId（需「工作通知」权限 qyapi_sendmessage）。', how: '钉钉开发者后台 → 应用基础信息 → AgentId（生产实测 4955967537）。',
            doc: 'docs/im-dingtalk-dual-channel-design-20260907.md §C3/§5' },
        'ledger-push.dingtalk.enabled': { title: '挂账推送开关', why: '每月定时推送往来管家摘要到钉钉（工作通知）；关闭后仍落盘 data/form/process-inst/ledger-aging-push/。', how: '开启前确认 AgentId 已配置；接收人在下方手机号/通讯录选择中维护。保存即时生效。',
            doc: 'docs/im-dingtalk-dual-channel-design-20260907.md §5' },
        'ledger-push.dingtalk.mobiles': { title: '推送接收手机号', why: '工作通知逐人下发，按手机号解析钉钉 userId。', how: '逗号分隔多个手机号；可用「通讯录快速填入」从钉钉通讯录选人（需通讯录读权限）。',
            doc: 'docs/im-dingtalk-dual-channel-design-20260907.md §5' },
        'ledger-push.dingtalk.userids': { title: '推送接收钉钉用户/姓名', why: '除手机号外，可按钉钉 userId 或姓名配置收件人；推送前经 ORG_PERSON 权威表反查手机号，解析不到的会跳过并记日志。', how: '逗号分隔；支持 userId、姓名、姓名:userId。手机号请填在上一项。保存即时生效。',
            doc: 'docs/im-dingtalk-dual-channel-design-20260907.md §5' },
        'ledger-push.schedule.cron': { title: '推送 cron', why: '月度异常推送的触发时间（6 段：秒 分 时 日 月 周）。写入后同步 fc_schedule，下一触发周期生效，无需重启。', how: '如每月 10 日 09:30 = 0 30 9 10 * ?；留空=不改当前定时。',
            doc: 'docs/财务智能体-配置管理手册-管理员版-20260915.html' },
        'reimburse.approval.mode': { title: '业务单据审批人策略', why: '业务单据单推有成后的审批路由方式。', how: 'deptManager=部门主管（默认）；fixed=固定审批人（需选 fixed-user）；self=提交人自审（仅测试）。变更重启生效。',
            doc: 'docs/有成业务单据写接口字段契约草案-20260909.md' },
        'reimburse.approval.fixed-user': { title: '固定审批人', why: '审批策略=fixed 时的指定审批人（有成用户）。', how: '从有成人员字典下拉选择（需真实接入）；或手工填有成用户标识。',
            doc: 'docs/有成业务单据写接口字段契约草案-20260909.md' },
        'reimburse.push.enabled': { title: '业务单据推单开关', why: '员工业务单据单是否自动推送有成生成业务单据单（写方向 createOrder，2026-09-10 已真实联调验证）。', how: '真实接入通过连接测试后开启；关闭则仅本地落库不外发。',
            doc: 'docs/有成业务单据写接口字段契约草案-20260909.md' },
        'reimburse.template-path': { title: '业务单据支付模板路径', why: '钉钉/有成自动抓取链路默认用内置银行批量支付模板；若需填充自备模板（如 8.21 版），在此指定模板文件路径。', how: '填运行目录下的相对路径（如 templates/finance/银行批量支付模板-8.21.xls）或绝对路径；留空=内置模板。保存即时生效，导出时按此模板填充。',
            doc: 'docs/钉钉OA审批对接需求与进度文档-20260907.md' }
    };

    function ConfigPanel(options) {
        this.o = options || {};
        this._open = false;
        this._tab = 'companies';
        this._panel = null;
        this._bound = false;
        this._loading = false;
    }

    /** mount(trigger)：绑定顶栏触发按钮。
     *  · 浮层模式（默认）：Portal 到 body（对齐 SettingsPanel 范式）
     *  · ★ 2026-11-08 内嵌模式（options.embedded=true，三帧布局）：作为右栏「配置」页签内容，
     *    不再 fixed 浮层、不再抢焦点；点顶栏齿轮 = 打开右栏并切到「配置」页签。 */
    ConfigPanel.prototype.mount = function (triggerEl) {
        var self = this;
        var embedded = !!this.o.embedded;
        if (!triggerEl && !(embedded && this.o.container)) return this;
        this._trigger = triggerEl || null;
        if (triggerEl) {
            triggerEl.addEventListener('click', function (e) {
                e.stopPropagation();
                if (embedded) {
                    self._openPanel();
                    if (typeof self.o.onRequestOpen === 'function') self.o.onRequestOpen();
                } else {
                    self._toggle();
                }
            });
        }

        var p = document.createElement('div');
        p.className = 'cn-config-panel' + (embedded ? ' cn-config-embedded' : '');
        p.setAttribute('data-open', embedded ? '1' : '0');
        p.addEventListener('click', function (e) { e.stopPropagation(); self._onClick(e); });
        this._panel = p;

        if (embedded && this.o.container) {
            this.o.container.appendChild(p);
            this._open = true;
        } else {
            document.body.appendChild(p);
        }

        if (!this._bound && !embedded) {
            this._bound = true;
            document.addEventListener('click', function (ev) {
                if (self._open && !self._fromSelf(ev)) self._close();
            });
            document.addEventListener('keydown', function (ev) {
                if (ev.key === 'Escape' && self._open) self._close();
            });
        }
        this._render('正在加载配置…');
        this._load();
        return this;
    };

    ConfigPanel.prototype._fromSelf = function (ev) {
        var path = ev.composedPath ? ev.composedPath() : null;
        if (path) {
            if (this._trigger && path.indexOf(this._trigger) !== -1) return true;
            if (this._panel && path.indexOf(this._panel) !== -1) return true;
        }
        return !!((this._trigger && this._trigger.contains(ev.target)) ||
            (this._panel && this._panel.contains(ev.target)));
    };

    ConfigPanel.prototype._toggle = function () {
        if (this.o.embedded) return this._openPanel();
        this._open ? this._close() : this._openPanel();
        return this;
    };

    ConfigPanel.prototype._openPanel = function () {
        this._open = true;
        this._panel.setAttribute('data-open', '1');
        this._load();
        return this;
    };

    ConfigPanel.prototype._close = function () {
        // 内嵌模式没有"关闭面板"语义（它就是一个页签）；避免误把右栏内容清空
        if (this.o.embedded) return this;
        this._open = false;
        this._panel.setAttribute('data-open', '0');
        return this;
    };

    // ==================== 数据 ====================

    ConfigPanel.prototype._load = function () {
        var self = this;
        if (this._loading) return;
        this._loading = true;
        Promise.all([
            fetch(API + '/overview', { credentials: 'same-origin' }).then(function (r) { return r.json(); }),
            fetch(API + '/integrations', { credentials: 'same-origin' }).then(function (r) { return r.json(); }),
            // ★ 2026-11-16：账号 → 公司映射（只读展示；company_id 为空 = 映射失效）
            fetch(API + '/companies/accounts', { credentials: 'same-origin' })
                .then(function (r) { return r.json(); })
                .catch(function () { return { success: false }; })
        ]).then(function (rs) {
            self._loading = false;
            if (rs[0] && rs[0].success) {
                self._data = rs[0];
                self._integ = (rs[1] && rs[1].success) ? rs[1] : { kv: {}, runtime: {} };
                self._accounts = (rs[2] && rs[2].success) ? (rs[2].accounts || []) : [];
                self._render();
            } else {
                self._render('配置加载失败：' + ((rs[0] && rs[0].error) || '未知错误'));
            }
        }).catch(function (e) {
            self._loading = false;
            self._render('配置加载失败：' + e.message);
        });
    };

    ConfigPanel.prototype._api = function (method, url, body) {
        var opt = { method: method, credentials: 'same-origin' };
        if (body instanceof FormData) { opt.body = body; }
        else if (body !== undefined) {
            opt.headers = { 'Content-Type': 'application/json' };
            opt.body = JSON.stringify(body);
        }
        return fetch(API + url, opt).then(function (r) { return r.json(); });
    };

    // ==================== 交互分发（事件委托） ====================

    ConfigPanel.prototype._onClick = function (e) {
        var self = this;
        var tg = e.target;
        if (!tg || !tg.closest) return;
        var tab = tg.closest('[data-cfg-tab]');
        if (tab) { this._tab = tab.getAttribute('data-cfg-tab'); this._render(); return; }

        // ★ 2026-09-23 流程模板：左侧「流程类型」列表点击切换（右栏随之刷新）
        var flowItem = tg.closest('[data-cfg-flow]');
        if (flowItem) { this._flowType = flowItem.getAttribute('data-cfg-flow'); this._render(); return; }

        // 操作说明按钮（[?]）→ 独立帮助浮层
        var help = tg.closest('[data-cfg-help]');
        if (help) { this._showHelp(help.getAttribute('data-cfg-help')); return; }

        var btn = tg.closest('[data-cfg-act]');
        if (!btn) return;
        var act = btn.getAttribute('data-cfg-act');
        var id = btn.getAttribute('data-cfg-id') || '';
        var done = function (res) {
            if (res && res.success) { self._notice('已保存', false); self._load(); }
            else self._notice('操作失败：' + ((res && res.error) || '未知错误'), true);
        };
        var fail = function (e2) { self._notice('请求失败：' + e2.message, true); };

        try {
            if (act === 'addCompany') {
                this._api('POST', '/companies', {
                    name: this._val('cfg-c-name'), bankAccount: this._val('cfg-c-bank')
                }).then(done, fail);
            } else if (act === 'saveCompany') {
                this._api('POST', '/companies/update', {
                    id: id, name: this._val('cfg-c-name-' + id), bankAccount: this._val('cfg-c-bank-' + id)
                }).then(done, fail);
            } else if (act === 'mergeCompany') {
                // ★ 2026-09-22 归一：把本行（别名行）合并到所选全称公司，流水随迁
                // ★ 2026-11-16：合并不可逆（迁移流水/账号映射 + 删除源行）⇒ 必须先二次确认
                var msel = this._panel.querySelector('#cfg-c-merge-' + id);
                if (!msel || !msel.value) { this._notice('请先选择要合并到的目标公司', true); return; }
                var srcName = this._companyName(id);
                var tgtName = msel.options[msel.selectedIndex] ? msel.options[msel.selectedIndex].text : msel.value;
                this._ask('确认把「' + srcName + '」合并到「' + tgtName + '」？\n'
                    + '将迁移该公司的流水单、明细与银行账号映射，随后删除源公司行（不可撤销）。', function () {
                    self._api('POST', '/companies/merge', { sourceId: id, targetId: msel.value }).then(function (res) {
                        if (res && res.success) {
                            var m = res.merge || {};
                            self._notice('已合并：' + (m.sourceName || '') + ' → ' + (m.targetName || '')
                                + '（流水单 ' + (m.movedStatements || 0) + '，去重明细 ' + (m.droppedDuplicateItems || 0)
                                + '，账号 ' + (m.movedAccounts || 0) + '）', false);
                            self._load();
                        } else {
                            self._notice('合并失败：' + ((res && res.error) || '未知错误'), true);
                        }
                    }, fail);
                });
            } else if (act === 'deleteCompany') {
                // ★ 2026-09-22 归一：仅无流水的公司可删（后端二次校验）
                // ★ 2026-11-16：删除不可逆 ⇒ 二次确认
                var delName = this._companyName(id);
                this._ask('确认删除公司「' + delName + '」？该操作不可撤销。', function () {
                    self._api('DELETE', '/companies/' + id).then(done, fail);
                });
            } else if (act === 'uploadTemplate') {
                var fileInput = this._panel.querySelector('#cfg-t-file');
                var f = fileInput && fileInput.files ? fileInput.files[0] : null;
                // ★ 2026-09-23 防呆修复（用户反馈"上传报『公司名和流程名不能为空』"）：
                //   ① 文件/公司名前端先校验，不再把空值打到后端换 400；
                //   ② 提示文案明确"填什么、在哪填"，并回显当前流程。
                var flowId = this._flowType || 'bank-statement';
                var flowLabel = (this._flowLabels && this._flowLabels[flowId]) || flowId;
                var company = (this._val('cfg-t-company') || '').trim();
                if (!f) { this._notice('请先选择模板文件（.xls / .xlsx）', true); return; }
                if (!company) {
                    this._notice('请填写「公司/关键词」（必填）—— 当前流程：' + flowLabel
                        + '。填公司名表示按公司精确匹配；填 * 表示该流程默认模板（所有公司共用）。', true);
                    var box = this._panel.querySelector('#cfg-t-company');
                    if (box && box.focus) box.focus();
                    return;
                }
                var fd = new FormData();
                fd.append('file', f);
                // ★ 2026-09-28：companyKey（中文）/flowType 走查询串，避免 multipart 中文乱码入库
                this._api('POST', appendQuery('/templates', { companyKey: company, flowType: flowId }), fd).then(done, fail);
            } else if (act === 'toggleTemplate') {
                this._api('POST', '/templates/toggle', { id: id, enabled: btn.getAttribute('data-cfg-on') !== '1' })
                    .then(done, fail);
            } else if (act === 'deleteTemplate') {
                this._api('DELETE', '/templates/' + id).then(done, fail);
            } else if (act === 'saveSchedule') {
                this._api('POST', '/schedules/' + id, {
                    cron: this._val('cfg-s-cron-' + id),
                    enabled: !!(this._panel.querySelector('#cfg-s-enabled-' + id) || {}).checked
                }).then(done, fail);
            } else if (act === 'addPerson') {
                this._api('POST', '/persons', {
                    personId: this._val('cfg-p-id'), personName: this._val('cfg-p-name'),
                    role: this._val('cfg-p-role'), companyScope: this._val('cfg-p-scope')
                }).then(done, fail);
            } else if (act === 'removePerson') {
                this._api('DELETE', '/persons/' + encodeURIComponent(id)).then(done, fail);
            } else if (act === 'saveKv') {
                var sel = this._panel.querySelector('#cfg-k-enabled');
                var mob = this._val('cfg-k-mobiles');
                Promise.all([
                    this._api('POST', '/kv', { key: 'ledger-push.dingtalk.enabled', value: sel ? sel.value : '' }),
                    this._api('POST', '/kv', { key: 'ledger-push.dingtalk.mobiles', value: mob })
                ]).then(done, fail);
            } else if (act === 'saveInteg') {
                this._saveInteg(btn.getAttribute('data-cfg-group'));
            } else if (act === 'testYc' || act === 'testDt') {
                var url2 = act === 'testYc' ? '/integrations/test-yc' : '/integrations/test-dt';
                this._notice('连接测试中…', false);
                this._api('POST', url2).then(function (res) {
                    var ok = res && (res.success === true);
                    self._notice((ok ? '✔ ' : '✘ ') + ((res && res.message) || (res && res.error) || '未知结果'), !ok);
                    if (ok) self._load();
                }, fail);
            } else if (act === 'saveYcAcct') {
                // ★ 2026-09-15 多帐套：保存单个公司帐套（appSecret 留空/****** = 保持原值；保存即时生效）
                this._saveYcAcct(id);
            } else if (act === 'testYcAcct') {
                // ★ 2026-09-15 多帐套：按公司做连接测试（命中该公司独立帐套）
                this._notice('帐套连接测试中…', false);
                this._api('POST', '/integrations/test-yc?company=' + encodeURIComponent(id)).then(function (res) {
                    var okay = res && (res.success === true);
                    self._notice((okay ? '✔ ' : '✘ ') + id + '：' + ((res && res.message) || (res && res.error) || '未知结果'), !okay);
                }, fail);
            } else if (act === 'delYcAcct') {
                this._api('DELETE', '/yc-accounts/' + encodeURIComponent(id)).then(done, fail);
            } else if (act === 'fillContact') {
                var selUser = this._panel.querySelector('#cfg-contact-pick');
                var mobInput = this._panel.querySelector('#cfg-k-mobiles') || this._panel.querySelector('#cfg-i-mobiles');
                if (selUser && mobInput && selUser.value) {
                    mobInput.value = mobInput.value ? (mobInput.value + ',' + selUser.value) : selUser.value;
                    this._notice('已追加接收人 ' + selUser.value, false);
                }
            } else if (act === 'checkDaily' || act === 'importDaily') {
                // ★ 2026-11-17：日报回传（check = 只校验；import = 落为累积基 + 回写固定模板）
                this._dailyImport(act === 'checkDaily');
            } else if (act === 'closeHelp') {
                var hp = this._panel.querySelector('.cn-config-helpbox');
                if (hp) hp.remove();
            } else if (act === 'resetLoginPwd') {
                var np = this._val('cfg-lu-pwd-' + id);
                if (!np) { this._notice('请先输入新密码', true); return; }
                this._api('POST', '/login-users/reset', { mobile: id, newPassword: np }).then(done, fail);
            } else if (act === 'changePwd') {
                this._api('POST', '/password', { oldPassword: this._val('cfg-pwd-old'), newPassword: this._val('cfg-pwd-new') })
                    .then(done, fail);
            }
        } catch (err) { this._notice('操作异常：' + err.message, true); }
    };

    /** ★ 2026-09-15 多帐套：把公司名转成合法 HTML id 片段（中文保留，其余转下划线） */
    ConfigPanel.prototype._idSafe = function (s) {
        return String(s == null ? '' : s).replace(/[^0-9A-Za-z\u4e00-\u9fa5_-]/g, '_');
    };

    /**
     * ★ 2026-09-15 多帐套：保存单个公司帐套。
     * companyKey 为空时读「新增」行输入；appSecret 留空或 ****** 表示保持原值（不覆盖真实密钥）。
     */
    ConfigPanel.prototype._saveYcAcct = function (companyKey) {
        var self = this;
        var k = companyKey || this._val('cfg-yc-new-company');
        if (!k || !String(k).trim()) { this._notice('请先填写公司名称', true); return; }
        var pfx = companyKey ? ('cfg-yc-' + this._idSafe(k) + '-') : 'cfg-yc-new-';
        this._api('POST', '/yc-accounts', {
            companyKey: String(k).trim(),
            baseUrl: this._val(pfx + 'base'),
            appKey: this._val(pfx + 'key'),
            appSecret: this._val(pfx + 'secret'),
            remark: this._val(pfx + 'remark')
        }).then(function (res) {
            if (res && res.success) { self._notice('帐套已保存（即时生效）：' + k, false); self._load(); }
            else self._notice('帐套保存失败：' + ((res && res.error) || '未知错误'), true);
        }, function (e) { self._notice('请求失败：' + e.message, true); });
    };

    /** 操作说明浮层（为什么配置 / 怎么配置 / 依据文档） */
    ConfigPanel.prototype._showHelp = function (key) {
        var h = HELP[key];
        if (!h) return;
        var old = this._panel.querySelector('.cn-config-helpbox');
        if (old) old.remove();
        var d = document.createElement('div');
        d.className = 'cn-config-helpbox';
        d.innerHTML = '<div class="cn-config-help-head"><b>' + this._esc(h.title) + '</b>' +
            '<button class="cn-config-btn" data-cfg-act="closeHelp">关闭</button></div>' +
            '<div class="cn-config-help-sec"><b>为什么配置：</b>' + this._esc(h.why) + '</div>' +
            '<div class="cn-config-help-sec"><b>怎么配置：</b>' + this._esc(h.how) + '</div>' +
            '<div class="cn-config-help-sec doc"><b>依据文档：</b>' + this._esc(h.doc) + '</div>';
        this._panel.querySelector('.cn-config-body').appendChild(d);
        var self = this;
        setTimeout(function () {
            if (d.parentElement) d.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 30);
    };

    /**
     * 保存外部接入配置（按组收集；密钥为掩码 ****** 时跳过不覆盖；
     * 保存即生效：后端同步刷新 YouCheng/DingTalk/Notice 三个客户端运行时字段）。
     */
    ConfigPanel.prototype._saveInteg = function (group) {
        var self = this;
        var values = {};
        var ids = [];
        if (group === 'yc') ids = ['yc.mock', 'yc.base-url', 'yc.app-key', 'yc.app-secret'];
        else if (group === 'dt') ids = ['dt.mock', 'dt.app-key', 'dt.app-secret', 'dt.process-code', 'dt.reimburse-process-code', 'dt.login-mode', 'dt.default-days', 'dt.robot-code'];
        else if (group === 'channel') ids = ['channel.agent-id', 'ledger-push.dingtalk.enabled', 'ledger-push.dingtalk.mobiles', 'ledger-push.dingtalk.userids', 'ledger-push.schedule.cron'];
        else if (group === 'reimburse') ids = ['reimburse.push.enabled', 'reimburse.approval.mode', 'reimburse.approval.fixed-user', 'reimburse.todo.enabled', 'reimburse.poller.enabled', 'reimburse.poller.interval-ms', 'reimburse.template-path'];
        ids.forEach(function (k) {
            var el = self._panel.querySelector('#cfg-i-' + k.replace(/\./g, '-'));
            if (!el) return;
            var v = String(el.value || '').trim();
            if (v === '******') return;                 // 掩码原值不回写
            if (v === '' && (k === 'yc.app-secret' || k === 'dt.app-secret')) return; // 空密钥不覆盖
            values[k] = v;
        });
        this._api('POST', '/integrations', { values: values }).then(function (res) {
            if (res && res.success) {
                self._notice('外部接入配置已保存并即时生效（保存 ' + res.saved + ' 项' +
                    (res.rejectedKeys && res.rejectedKeys.length ? '，拒绝 ' + res.rejectedKeys.join(',') : '') + '）', false);
                self._load();
            } else {
                self._notice('保存失败：' + ((res && res.error) || '未知错误'), true);
            }
        }, function (e) { self._notice('请求失败：' + e.message, true); });
    };

    ConfigPanel.prototype._val = function (id) {
        var el = this._panel.querySelector('#' + id);
        return el ? String(el.value || '').trim() : '';
    };

    ConfigPanel.prototype._notice = function (msg, isErr) {
        var old = this._panel.querySelector('.cn-config-notice');
        if (old) old.remove();
        var d = document.createElement('div');
        d.className = 'cn-config-notice' + (isErr ? ' err' : '');
        d.textContent = msg;
        this._panel.querySelector('.cn-config-body').appendChild(d);
        var self = this;
        setTimeout(function () { if (d.parentElement) d.remove(); }, 3000);
    };

    /**
     * ★ 2026-11-16：**行内二次确认**（替代原生 confirm —— 项目硬约束禁止原生弹窗）。
     *
     * <p>用于不可逆操作（公司合并 / 删除）：在配置体顶部插入确认条，点「确认执行」才继续。</p>
     */
    ConfigPanel.prototype._ask = function (msg, onOk) {
        var old = this._panel.querySelector('.cn-config-confirm');
        if (old) old.remove();
        var body = this._panel.querySelector('.cn-config-body');
        if (!body) return;
        var d = document.createElement('div');
        d.className = 'cn-config-confirm';
        d.style.cssText = 'margin:8px 0;padding:9px 11px;border:1px solid rgba(229,72,77,.55);'
            + 'border-radius:6px;background:rgba(229,72,77,.10);display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap';
        var span = document.createElement('div');
        span.style.cssText = 'flex:1;min-width:220px;white-space:pre-wrap;line-height:1.5';
        span.textContent = msg;
        var ok = document.createElement('button');
        ok.className = 'cn-config-btn danger';
        ok.textContent = '确认执行';
        ok.onclick = function () { d.remove(); onOk(); };
        var cancel = document.createElement('button');
        cancel.className = 'cn-config-btn';
        cancel.textContent = '取消';
        cancel.onclick = function () { d.remove(); };
        d.appendChild(span); d.appendChild(ok); d.appendChild(cancel);
        body.insertBefore(d, body.firstChild);
        if (body.scrollTo) body.scrollTo(0, 0);
    };

    /**
     * ★ 2026-11-17：**日报回传**（财务在本地补完科目后回传）。
     *
     * <p>dryRun=true 只校验；false 正式回传：文件落为该公司的**累积基**并回写固定模板，
     * 之后上传流水只追加新行，人工补的科目不会被覆盖。</p>
     */
    ConfigPanel.prototype._dailyImport = function (dryRun) {
        var self = this;
        var fEl = this._panel.querySelector('#cfg-daily-file');
        var f = fEl && fEl.files ? fEl.files[0] : null;
        var company = this._val('cfg-daily-company');
        if (!f) { this._notice('请先选择要回传的日报文件（.xlsx / .xls）', true); return; }
        if (!company) { this._notice('请先选择公司主体', true); return; }
        var fd = new FormData();
        fd.append('file', f);
        var url = '/api/bank-statement/db/daily/import'
            + appendQuery('', { accountName: company, dryRun: dryRun ? 'true' : 'false' });
        this._notice(dryRun ? '校验中…' : '回传中…', false);
        fetch(url, { method: 'POST', credentials: 'same-origin', body: fd })
            .then(function (r) { return r.json(); })
            .then(function (res) {
                var box = self._panel.querySelector('#cfg-daily-result');
                var lines = [];
                var ok = !!(res && res.success);
                if (res && res.company) lines.push('公司：' + res.company + '（模板 ' + (res.template || '') + '）');
                if (res && res.rows !== undefined) {
                    lines.push('数据行：' + res.rows + ' 行；收款合计 ' + self._num(res['收款合计'])
                        + '；支付合计 ' + self._num(res['支付合计']));
                }
                if (res && res.emptyProject !== undefined) {
                    lines.push('空科目：' + res.emptyProject + ' 行；清单外科目：' + ((res.badProjects || []).length) + ' 处');
                }
                if (res && res.duplicateSerials) lines.push('重复流水号：' + res.duplicateSerials + ' 行（下次上传自动去重）');
                if (res && res.imported) lines.push('✔ 已回传：' + res.dailyFileName + '（已写回固定模板）');
                var warns = (res && res.warnings) || [];
                var err = res && res.error;
                if (box) {
                    box.innerHTML = (err ? '<div style="color:#e5484d">✘ ' + self._esc(err) + '</div>' : '')
                        + '<div>' + self._esc(lines.join('\n')).replace(/\n/g, '<br/>') + '</div>'
                        + (warns.length
                            ? '<div style="color:#b26a00;margin-top:4px">'
                              + warns.map(function (w) { return '⚠ ' + self._esc(w); }).join('<br/>') + '</div>'
                            : '');
                }
                self._notice(ok ? (dryRun ? '校验通过' : '回传成功') : ('失败：' + (err || '未知错误')), !ok);
                if (ok && !dryRun) self._load();
            })
            .catch(function (e) { self._notice('请求失败：' + e.message, true); });
    };

    /** 金额千分位（回执展示） */
    ConfigPanel.prototype._num = function (v) {
        if (v === null || v === undefined || v === '') return '0.00';
        var n = Number(v);
        if (isNaN(n)) return String(v);
        try {
            return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        } catch (e) {
            return String(v);
        }
    };

    /** 按公司 id 取当前名称（确认文案用） */
    ConfigPanel.prototype._companyName = function (id) {
        var list = (this._data && this._data.companies) || [];
        for (var i = 0; i < list.length; i++) {
            if (String(list[i].id) === String(id)) return String(list[i].name || id);
        }
        return String(id);
    };

    // ==================== 渲染 ====================

    ConfigPanel.prototype._render = function (loadingMsg) {
        if (!this._panel) return this;
        var html = '<div class="cn-config-tabs">';
        for (var i = 0; i < TABS.length; i++) {
            var t = TABS[i];
            html += '<button class="cn-config-tab' + (this._tab === t.id ? ' active' : '') +
                '" data-cfg-tab="' + t.id + '">' + this._esc(t.label) + '</button>';
        }
        html += '</div><div class="cn-config-body">';
        if (loadingMsg) {
            html += '<div class="cn-config-hint">' + this._esc(loadingMsg) + '</div>';
        } else if (this['_render_' + this._tab]) {
            html += this['_render_' + this._tab]();
        } else {
            // ★ 2026-11-08（C2 空桩登记 / §4.4）：缺渲染函数时不再静默空白。
            //   原行为：`_render_xxx` 不存在 → 拼空串 → 用户点到该页签只看到一片白，以为界面坏了。
            //   现行为：明确告知「该页签暂无渲染实现」，并给出缺失的函数名，便于定位补桩。
            var label = '';
            for (var k = 0; k < TABS.length; k++) {
                if (TABS[k].id === this._tab) { label = TABS[k].label; break; }
            }
            html += '<div class="cn-config-hint cn-config-stub">' +
                '「' + this._esc(label || this._tab) + '」暂未提供渲染实现' +
                '（缺少 <code>_render_' + this._esc(this._tab) + '</code>）' +
                '<br/><span class="cn-config-stub-sub">该页签不会显示半成品数据；实现补齐后自动出现。</span>' +
                '</div>';
        }
        html += '</div>';
        this._panel.innerHTML = html;
        return this;
    };

    /** ① 公司维护 */
    ConfigPanel.prototype._render_companies = function () {
        var d = this._data || {};
        var list = d.companies || [];
        var html = '<div class="cn-config-sec-title">公司主体（与上传自动注册同源；同步供公司选择器使用）</div>' +
            '<div class="cn-config-form">' +
            '<input class="cn-config-input" id="cfg-c-name" placeholder="公司名称（如 河北丰通…）"/>' +
            '<input class="cn-config-input" id="cfg-c-bank" placeholder="银行账户（可选）"/>' +
            '<button class="cn-config-btn primary" data-cfg-act="addCompany">新增公司</button></div>';
        html += '<table class="cn-config-table"><tr><th>公司</th><th>银行账户</th><th>流水单</th><th>明细</th><th>操作</th></tr>';
        for (var i = 0; i < list.length; i++) {
            var c = list[i];
            // ★ 2026-09-22 归一：别名行可"合并到"全称行（流水随迁）；无流水的公司可直接删除
            var others = '';
            for (var j = 0; j < list.length; j++) {
                if (list[j].id === c.id) continue;
                others += '<option value="' + this._attr(list[j].id) + '">' + this._esc(list[j].name) + '</option>';
            }
            var empty = !(+c.statement_count) && !(+c.item_count);
            html += '<tr><td><input class="cn-config-input" id="cfg-c-name-' + c.id + '" value="' +
                this._attr(c.name) + '"/></td>' +
                '<td><input class="cn-config-input" id="cfg-c-bank-' + c.id + '" value="' +
                this._attr(c.bank_account) + '"/></td>' +
                '<td>' + this._esc(c.statement_count) + '</td><td>' + this._esc(c.item_count) + '</td>' +
                '<td><button class="cn-config-btn" data-cfg-act="saveCompany" data-cfg-id="' + c.id + '">保存</button> ' +
                (others ? '<select class="cn-config-input" id="cfg-c-merge-' + c.id + '">' + others + '</select>' +
                    '<button class="cn-config-btn" data-cfg-act="mergeCompany" data-cfg-id="' + c.id + '">合并到</button> ' : '') +
                (empty
                    ? '<button class="cn-config-btn danger" data-cfg-act="deleteCompany" data-cfg-id="' + c.id + '">删除</button>'
                    : '<button class="cn-config-btn danger" disabled title="已关联流水，请先合并到正确的公司">删除</button>'
                      + '<div style="font-size:12px;color:#e5484d;margin-top:4px">已关联流水，请用「合并到」</div>') +
                '</td></tr>';
        }
        html += '</table><div class="cn-config-hint">公司名请用工商全称；改名冲突会明确报错。' +
            '同一主体的简称/账户名残留行用「合并到」归并（流水随迁、重复明细自动去重）；' +
            '未关联流水的公司可直接删除。合并/删除都会弹二次确认。</div>';

        // ★ 2026-11-16：**银行账号 → 公司映射（只读）**。
        //   按账号上传时以本表定位公司主体；company_id 为空 = 公司改名/删除后映射失效，
        //   此时上传会拿旧名再建一行（"删了又冒出来"的根因），必须在此可见。
        var accs = this._accounts || [];
        var badAccts = 0;
        html += '<div class="cn-config-sec-title" style="margin-top:16px">银行账号 → 公司映射（只读）</div>';
        html += '<table class="cn-config-table"><tr><th>本方账号</th><th>公司名</th><th>归属</th></tr>';
        for (var k = 0; k < accs.length; k++) {
            var a = accs[k];
            var linked = a.company_id !== null && a.company_id !== undefined && a.company_id !== '';
            if (!linked) badAccts++;
            html += '<tr><td>' + this._esc(a.account_no) + '</td><td>' + this._esc(a.company_name) + '</td><td>'
                + (linked ? '✅ id=' + this._esc(a.company_id)
                    : '<span style="color:#e5484d">⚠ 未关联（公司改名/删除后残留）</span>')
                + '</td></tr>';
        }
        if (!accs.length) html += '<tr><td colspan="3">暂无账号映射</td></tr>';
        html += '</table><div class="cn-config-hint">'
            + (badAccts
                ? ('当前有 <b style="color:#e5484d">' + badAccts + '</b> 条映射失效：按账号上传会重建同名公司行，请先处理。')
                : '当前全部有效。')
            + '</div>';

        // ★ 2026-11-17：**日报回传**（财务在本地补完「项目」科目后回传）。
        //   生成口径是「以上一份日报为基、只追加新行」，但此前没有把本地改动送回服务端的入口 ——
        //   只改下载副本，下次生成必丢。回传后该文件成为累积基 + 回写固定模板。
        var opts = '<option value="">— 选择公司 —</option>';
        for (var m = 0; m < list.length; m++) {
            opts += '<option value="' + this._attr(list[m].name) + '">' + this._esc(list[m].name) + '</option>';
        }
        html += '<div class="cn-config-sec-title" style="margin-top:16px">日报回传（本地补完科目后回传）</div>';
        html += '<div class="cn-config-form">'
            + '<select class="cn-config-input" id="cfg-daily-company">' + opts + '</select>'
            + '<input type="file" class="cn-config-input" id="cfg-daily-file" accept=".xlsx,.xls"/>'
            + '<button class="cn-config-btn" data-cfg-act="checkDaily">校验</button>'
            + '<button class="cn-config-btn primary" data-cfg-act="importDaily">回传并替换</button></div>';
        html += '<div id="cfg-daily-result" class="cn-config-hint">'
            + '把本地改好的日报（补好「项目」科目）回传：先「校验」看行数/金额/科目问题，确认后再「回传并替换」。'
            + '回传后该文件成为该公司<b>累积基</b>并覆盖固定模板；下次上传流水只追加新行，人工补的科目不会再被覆盖。</div>';
        return html;
    };

    /**
     * ② 流程模板维护（★ 2026-09-23 扩展）
     * 左栏：流程类型（6 个财务流程，显示已登记模板数）；右栏：该流程下的「公司/关键词 → 模板文件」清单与上传。
     * 原「仅业务数据日报模板」升级为「流程类型 × 公司主体」二维配置，并已接线到各流程转换链（未配置回落内置模板）。
     */
    var FALLBACK_FLOW_TYPES = [
        { id: 'bank-statement', label: '业务数据日报', desc: '业务数据日报模板（每公司一个）', dir: 'bank-statement' },
        { id: 'reimburse-pay', label: '业务单据直付', desc: '银行批量支付模板', dir: 'templates/reimburse-pay' },
        { id: 'invoice-receipt', label: '业财对账', desc: '开票台账模板', dir: 'templates/invoice-receipt' },
        { id: 'voucher-fill', label: '凭证引擎', desc: '凭证导入模板（按公司/帐套）', dir: 'templates/voucher-fill' },
        { id: 'tax-burden', label: '税务雷达', desc: '税负测算模板', dir: 'templates/tax-burden' },
        { id: 'ledger-aging', label: '往来管家', desc: '挂账异常清单模板', dir: 'templates/ledger-aging' }
    ];

    ConfigPanel.prototype._render_templates = function () {
        var self = this;
        var d = this._data || {};
        var all = d.templates || [];
        var types = (d.flowTypes && d.flowTypes.length) ? d.flowTypes : FALLBACK_FLOW_TYPES;
        var cur = this._flowType || types[0].id;
        var curType = null, i;
        for (i = 0; i < types.length; i++) { if (types[i].id === cur) { curType = types[i]; break; } }
        if (!curType) { curType = types[0]; cur = types[0].id; this._flowType = cur; }
        var list = [];
        for (i = 0; i < all.length; i++) { if (all[i].flow_type === cur) list.push(all[i]); }

        // ★ 2026-09-23：流程显示名映射 + 公司候选（已登记公司全称 / 现有模板键 / *），供上传防呆与下拉提示
        this._flowLabels = this._flowLabels || {};
        for (i = 0; i < types.length; i++) { this._flowLabels[types[i].id] = types[i].label; }
        var cands = ['*'], seen = {};
        (d.companies || []).forEach(function (c) { if (c && c.name) cands.push(String(c.name)); });
        for (i = 0; i < all.length; i++) { if (all[i].company_key) cands.push(String(all[i].company_key)); }
        var options = '';
        for (i = 0; i < cands.length; i++) {
            var v = cands[i];
            if (!v || seen[v]) continue;
            seen[v] = 1;
            options += '<option value="' + this._attr(v) + '"></option>';
        }

        var html = '<div class="cn-config-sec-title">流程模板（左：流程类型 → 右：该流程的模板登记；未登记时流程回落内置模板）</div>';
        html += '<div style="display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap">';

        // ---------- 左栏：流程类型 ----------
        html += '<div style="flex:0 0 210px;min-width:180px;padding-right:10px;border-right:1px solid rgba(127,127,127,.25)">';
        html += '<div style="font-size:12px;opacity:.7;margin-bottom:6px">流程类型（点击切换）</div>';
        for (i = 0; i < types.length; i++) {
            var ft = types[i], cnt = 0, j;
            for (j = 0; j < all.length; j++) { if (all[j].flow_type === ft.id) cnt++; }
            var active = (ft.id === cur);
            html += '<div data-cfg-flow="' + this._attr(ft.id) + '" style="cursor:pointer;padding:7px 9px;margin-bottom:5px;border-radius:6px;'
                + (active ? 'background:rgba(64,158,255,.20);box-shadow:inset 0 0 0 1px rgba(64,158,255,.55);' : 'background:rgba(127,127,127,.08);')
                + '"><div style="font-weight:600">' + this._esc(ft.label) + ' <span style="opacity:.6;font-weight:400">(' + cnt + ')</span></div>'
                + '<div style="font-size:12px;opacity:.7;margin-top:2px">' + this._esc(ft.desc || '') + '</div></div>';
        }
        html += '</div>';

        // ---------- 右栏：该流程的模板 ----------
        html += '<div style="flex:1;min-width:320px">';
        html += '<div class="cn-config-form">' +
            '<input class="cn-config-input" id="cfg-t-company" list="cfg-t-company-list" ' +
            'placeholder="公司/关键词（必填；* = 该流程默认模板）"/>' +
            '<datalist id="cfg-t-company-list">' + options + '</datalist>' +
            '<input type="file" class="cn-config-input" id="cfg-t-file" accept=".xls,.xlsx"/>' +
            '<button class="cn-config-btn primary" data-cfg-act="uploadTemplate">上传并登记</button></div>' +
            '<div class="cn-config-hint" style="margin:-4px 0 8px">将登记到流程：<b>' + this._esc(curType.label) +
            '</b>（' + this._esc(curType.id) + '）；公司/关键词可下拉选择已登记项，或直接输入（公司名 / *）。</div>';
        html += '<table class="cn-config-table"><tr><th>公司/关键词</th><th>模板文件</th><th>状态</th><th>操作</th></tr>';
        for (i = 0; i < list.length; i++) {
            var t = list[i];
            var on = !(t.enabled === 0 || t.enabled === '0' || t.enabled === false);
            html += '<tr><td>' + this._esc(t.company_key) + '</td><td>' + this._esc(t.template_file) + '</td>' +
                '<td>' + (on ? '启用' : '停用') + '</td>' +
                '<td><button class="cn-config-btn" data-cfg-act="toggleTemplate" data-cfg-id="' + t.id +
                '" data-cfg-on="' + (on ? '1' : '0') + '">' + (on ? '停用' : '启用') + '</button> ' +
                '<button class="cn-config-btn danger" data-cfg-act="deleteTemplate" data-cfg-id="' + t.id + '">删除</button></td></tr>';
        }
        if (!list.length) html += '<tr><td colspan="4">该流程暂无登记 → 使用内置模板' +
            (curType.builtin ? '（' + this._esc(curType.builtin) + '）' : '') + '</td></tr>';
        html += '</table>';
        html += '<div class="cn-config-hint">当前流程：<b>' + this._esc(curType.label) + '</b>（' + this._esc(curType.id) +
            '）；模板文件落 data/' + this._esc(curType.dir || curType.id) + '/。' +
            '公司/关键词填 <b>*</b> 表示「该流程默认模板」（所有公司共用）；填公司名则按公司精确匹配（长关键词优先）。' +
            '停用后流程回落内置模板；删除仅清登记不删文件。</div>';
        html += '</div></div>';
        return html;
    };

    /** ③ 定时任务运行配置 */
    ConfigPanel.prototype._render_schedules = function () {
        var d = this._data || {};
        var list = d.schedules || [];
        var html = '<div class="cn-config-sec-title">定时任务（cron 6 段：秒 分 时 日 月 周；修改后下一触发周期生效，无需重启）</div>';
        html += '<table class="cn-config-table"><tr><th>任务</th><th>cron</th><th>启用</th><th>最近更新</th><th>操作</th></tr>';
        for (var i = 0; i < list.length; i++) {
            var s = list[i];
            var on = !(s.enabled === 0 || s.enabled === '0' || s.enabled === false);
            html += '<tr><td>' + this._esc(s.task_key) + '</td>' +
                '<td><input class="cn-config-input" id="cfg-s-cron-' + this._esc(s.task_key) + '" value="' +
                this._attr(s.cron) + '"/></td>' +
                '<td><input type="checkbox" id="cfg-s-enabled-' + this._esc(s.task_key) + '"' + (on ? ' checked' : '') + '/></td>' +
                '<td>' + this._esc(s.updated_at) + '</td>' +
                '<td><button class="cn-config-btn" data-cfg-act="saveSchedule" data-cfg-id="' + this._esc(s.task_key) + '">保存</button></td></tr>';
        }
        html += '</table><div class="cn-config-hint">ledger-aging-push = 往来管家月度推送（默认每月 8 日 09:30）。</div>';
        return html;
    };

    /**
     * ③.5 外部接入（有成 / 钉钉）—— 分组表单 + 字典下拉 + 连接测试 + 操作说明。
     * 密钥已配置时后端回 ******（保存时跳过不覆盖）；空值 = 跟随 application 配置。
     */
    ConfigPanel.prototype._render_integrations = function () {
        var self = this;
        var rt = (this._integ && this._integ.runtime) || {};
        var html = '<div class="cn-config-hint">运行状态：有成 mock=' + (rt.ycMock ? '开' : '关') +
            ' / appKey ' + (rt.ycAppKeyConfigured ? '已配' : '未配') + '；钉钉 mock=' + (rt.dtMock ? '开' : '关') +
            ' / appKey ' + (rt.dtAppKeyConfigured ? '已配' : '未配') +
            ' / 业务单据流程码 ' + (rt.dtReimburseProcessCodeConfigured ? '已配' : '未配（钉钉侧唯一待办）') + '</div>';

        // ① 有成连接
        html += '<div class="cn-config-sec-title">① 有成（YC）连接</div>';
        html += '<div class="cn-config-grid">';
        html += this._i('yc.mock', { label: 'mock 开关', options: [['true', '开（样例数据）'], ['false', '关（真实接口）']] });
        html += this._i('yc.base-url', { label: 'API 网关', placeholder: '默认 https://yiqbdata.superboss.cc',
            datalist: '<datalist id="cfg-dl-yhost"><option value="https://yiqbdata.superboss.cc"></option><option value="https://cwdata.superboss.cc"></option></datalist>',
            list: 'cfg-dl-yhost' });
        html += this._i('yc.app-key', { label: 'appKey', placeholder: '有成开放平台 appKey' });
        html += this._i('yc.app-secret', { label: 'appSecret', type: 'password', placeholder: '已配置则显示 ******' });
        html += '</div>';
        html += '<div class="cn-config-form"><button class="cn-config-btn primary" data-cfg-act="saveInteg" data-cfg-group="yc">保存有成连接</button>' +
            '<button class="cn-config-btn" data-cfg-act="testYc">有成连接测试</button></div>';

        // ★ 2026-09-15 多帐套：按公司维护有成连接（仅翔睿 / 华兰等独立帐套需登记；其余公司共用默认帐套）
        var accts = (this._integ && this._integ.ycAccounts) ? this._integ.ycAccounts : [];
        // 默认帐套信息取自 /integrations 的 runtime（defaultAccount 仅 /yc-accounts 返回）
        var rt = (this._integ && this._integ.runtime) || {};
        var defAcc = (this._integ && this._integ.defaultAccount) ||
            { baseUrl: rt.ycBaseUrl, appKeyConfigured: rt.ycAppKeyConfigured, mock: rt.ycMock };
        html += '<div class="cn-config-sec-title">①-B 按公司帐套（多帐套 · 未登记公司自动共用默认帐套）</div>';
        html += '<div class="cn-config-hint">默认帐套：' + this._esc(defAcc.baseUrl || '（未配置）') +
            '　appKey ' + (defAcc.appKeyConfigured ? '已配' : '未配') +
            '　mock ' + (defAcc.mock ? '开' : '关') +
            '　—　业务约定：<b>翔睿、华兰为独立帐套</b>，其余公司共用丰通帐套，因此只需登记独立帐套。</div>';
        if (accts.length) {
            html += '<table class="cn-config-table"><thead><tr><th>公司</th><th>网关</th><th>appKey</th><th>appSecret</th><th>启用</th><th>操作</th></tr></thead><tbody>';
            for (var ai = 0; ai < accts.length; ai++) {
                var a = accts[ai] || {};
                var ck = String(a.company_key || '');
                var sid = this._idSafe(ck);
                var en = String(a.enabled) === '1' || a.enabled === 1;
                html += '<tr>' +
                    '<td><b>' + this._esc(ck) + '</b>' + (a.remark ? '<div class="cn-config-hint">' + this._esc(a.remark) + '</div>' : '') + '</td>' +
                    '<td><input class="cn-config-input" id="cfg-yc-' + sid + '-base" value="' + this._esc(a.base_url || '') + '" list="cfg-dl-yhost" placeholder="https://…"></td>' +
                    '<td><input class="cn-config-input" id="cfg-yc-' + sid + '-key" value="' + this._esc(a.app_key || '') + '" placeholder="appKey"></td>' +
                    '<td><input class="cn-config-input" type="password" id="cfg-yc-' + sid + '-secret" value="' + (a.app_secret ? '******' : '') + '" placeholder="appSecret"></td>' +
                    '<td>' + (en ? '是' : '<span style="color:#b45309">否（未启用→走默认帐套）</span>') + '</td>' +
                    '<td><button class="cn-config-btn primary" data-cfg-act="saveYcAcct" data-cfg-id="' + this._esc(ck) + '">保存</button> ' +
                        '<button class="cn-config-btn" data-cfg-act="testYcAcct" data-cfg-id="' + this._esc(ck) + '">测试</button> ' +
                        '<button class="cn-config-btn" data-cfg-act="delYcAcct" data-cfg-id="' + this._esc(ck) + '">删除</button></td>' +
                    '</tr>';
            }
            html += '</tbody></table>';
        } else {
            html += '<div class="cn-config-hint">（暂无按公司帐套；可在下方新增）</div>';
        }
        html += '<div class="cn-config-grid">' +
            '<label class="cn-config-label">新增公司帐套</label>' +
            '<input class="cn-config-input" id="cfg-yc-new-company" placeholder="公司名（如 华兰 / 建行银行-华兰）">' +
            '<input class="cn-config-input" id="cfg-yc-new-base" list="cfg-dl-yhost" placeholder="网关 https://…（华兰用 yiqbdata）">' +
            '<input class="cn-config-input" id="cfg-yc-new-key" placeholder="appKey">' +
            '<input class="cn-config-input" type="password" id="cfg-yc-new-secret" placeholder="appSecret">' +
            '<button class="cn-config-btn primary" data-cfg-act="saveYcAcct">新增并保存</button></div>';

        // ② 钉钉连接
        html += '<div class="cn-config-sec-title">② 钉钉连接</div>';
        html += '<div class="cn-config-grid">';
        html += this._i('dt.mock', { label: 'mock 开关', options: [['true', '开（样例数据）'], ['false', '关（真实接口）']] });
        html += this._i('dt.login-mode', { label: '登录方式', options: [['micro', 'micro（工作台免登）'], ['oauth', 'oauth（浏览器扫码）']] });
        html += this._i('dt.app-key', { label: 'appKey', placeholder: '钉钉开发者后台 Client ID' });
        html += this._i('dt.app-secret', { label: 'appSecret', type: 'password', placeholder: '已配置则显示 ******' });
        html += this._i('dt.process-code', { label: '开票申请 processCode', placeholder: '审批表单基础设置页底部' });
        html += this._i('dt.reimburse-process-code', { label: '费用业务单据 processCode', placeholder: '唯一待办项，审批表单同上' });
        html += this._i('dt.default-days', { label: '默认拉取天数', placeholder: '默认 60（≤120 超窗自动切段）' });
        html += this._i('dt.robot-code', { label: '机器人 robotCode（单聊）', placeholder: '钉钉开发者后台 → 机器人 → robotCode；用于个人 1:1 单聊' });
        html += '</div>';
        html += '<div class="cn-config-form"><button class="cn-config-btn primary" data-cfg-act="saveInteg" data-cfg-group="dt">保存钉钉连接</button>' +
            '<button class="cn-config-btn" data-cfg-act="testDt">钉钉连接测试</button></div>';

        // ③ 通知通道
        html += '<div class="cn-config-sec-title">③ 钉钉通知通道（保存即时生效）</div>';
        html += '<div class="cn-config-grid">';
        html += this._i('channel.agent-id', { label: '工作通知 AgentId', placeholder: '如 4955967537' });
        html += this._i('ledger-push.dingtalk.enabled', { label: '挂账推送开关', options: [['true', '开启'], ['false', '关闭'], ['ignore', '跟随配置文件']] });
        html += this._i('ledger-push.dingtalk.mobiles', { label: '推送接收手机号', placeholder: '逗号分隔，如 13800000000,13900000000' });
        html += this._i('ledger-push.dingtalk.userids', { label: '推送接收钉钉用户/姓名', placeholder: '逗号分隔；支持 userId、姓名、姓名:userId（自动反查手机号）' });
        html += this._i('ledger-push.schedule.cron', { label: '推送 cron（6 段）', placeholder: '每月10日09:30 = 0 30 9 10 * ?；留空不改' });
        html += '</div>';
        html += '<div class="cn-config-form"><label class="cn-config-hint">通讯录快速填入</label>' +
            '<select class="cn-config-input" id="cfg-contact-pick" style="flex:1 1 160px;"><option value="">加载通讯录…</option></select>' +
            '<button class="cn-config-btn" data-cfg-act="fillContact">追加到接收人</button>' +
            '<button class="cn-config-btn primary" data-cfg-act="saveInteg" data-cfg-group="channel">保存通知通道</button></div>';

        // ④ 业务单据联动（重启生效项已标注）
        html += '<div class="cn-config-sec-title">④ 业务单据联动（除推单开关外多为重启生效）</div>';
        html += '<div class="cn-config-grid">';
        html += this._i('reimburse.push.enabled', { label: '业务单据推单开关', options: [['true', '开'], ['false', '关']] });
        html += this._i('reimburse.approval.mode', { label: '审批人策略', options: [['deptManager', '部门主管'], ['fixed', '固定审批人'], ['self', '提交人自审']] });
        html += this._i('reimburse.approval.fixed-user', { label: '固定审批人', placeholder: '从有成人员字典选择', datalist: '<datalist id="cfg-dl-ycusers"></datalist>', list: 'cfg-dl-ycusers' });
        html += this._i('reimburse.todo.enabled', { label: '钉钉待办联动', options: [['true', '开'], ['false', '关']] });
        html += this._i('reimburse.poller.enabled', { label: '审批结果轮询', options: [['true', '开'], ['false', '关']] });
        html += this._i('reimburse.poller.interval-ms', { label: '轮询间隔(ms)', placeholder: '默认 60000' });
        html += this._i('reimburse.template-path', { label: '支付模板路径', placeholder: '留空=内置模板；如 templates/finance/银行批量支付模板-8.21.xls' });
        html += '</div>';
        html += '<div class="cn-config-form"><button class="cn-config-btn primary" data-cfg-act="saveInteg" data-cfg-group="reimburse">保存业务单据联动</button></div>';

        // 渲染后异步装载字典（有成人员 / 钉钉通讯录）
        setTimeout(function () {
            self._loadYcUserDict();
            self._loadContactPick();
        }, 50);
        return html;
    };

    /** 字段渲染器：label + [?]说明 + 输入/下拉（值取 KV，空=跟随配置文件） */
    ConfigPanel.prototype._i = function (key, opts) {
        opts = opts || {};
        var id = 'cfg-i-' + key.replace(/\./g, '-');
        var kv = (this._integ && this._integ.kv) || {};
        var cur = kv[key] === undefined ? '' : String(kv[key]);
        if (cur === 'ignore') cur = '';
        var helpBtn = '<span class="cn-config-help" data-cfg-help="' + (opts.help || key) + '" title="为什么/怎么配置">?</span>';
        var input;
        if (opts.options) {
            input = '<select class="cn-config-input" id="' + id + '">' +
                '<option value=""' + (cur === '' ? ' selected' : '') + '>跟随配置文件</option>' +
                opts.options.map(function (o) {
                    return '<option value="' + o[0] + '"' + (cur === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
                }).join('') + '</select>';
        } else {
            input = '<input class="cn-config-input" type="' + (opts.type || 'text') + '" id="' + id + '" value="' +
                this._attr(cur) + '" placeholder="' + this._attr(opts.placeholder || '') + '"' +
                (opts.list ? ' list="' + opts.list + '"' : '') + '/>';
        }
        return '<div class="cn-config-field"><label class="cn-config-label">' + (opts.label || key) + helpBtn + '</label>' +
            input + (opts.datalist || '') + '</div>';
    };

    /** 有成人员字典 → 固定审批人 datalist（真实接口库；mock/失败时保持空并提示） */
    ConfigPanel.prototype._loadYcUserDict = function () {
        var self = this;
        fetch(API + '/dict/yc/users', { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (res) {
                var dl = self._panel && self._panel.querySelector('#cfg-dl-ycusers');
                if (!dl) return;
                var items = (res && res.items) || [];
                var html = '';
                items.forEach(function (u) {
                    if (!u) return;
                    var label = u.name || u.username || u.userName || u.nickname || u.id || u.userId || u.code || '';
                    var val = u.id || u.userId || u.code || u.userName || label;
                    if (label) html += '<option value="' + self._attr(String(val)) + '">' + self._esc(String(label)) + '</option>';
                });
                dl.innerHTML = html;
                if (!items.length && res && res.mock) {
                    var el = self._panel.querySelector('#cfg-i-reimburse-approval-fixed-user');
                    if (el) el.placeholder = '有成 mock 模式无真实人员字典，接入后可选';
                }
            }).catch(function () { /* 静默：保持手工输入 */ });
    };

    /** 钉钉通讯录 → 接收人快速填入下拉（mobile；失败降级提示） */
    ConfigPanel.prototype._loadContactPick = function () {
        var self = this;
        var sel = this._panel && this._panel.querySelector('#cfg-contact-pick');
        if (!sel) return;
        fetch('/api/dingtalk/contacts/departments/1/users', { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (res) {
                var items = (res && (res.users || res.data || res.list)) || [];
                if (!Array.isArray(items)) items = [];
                var html = '<option value="">选择接收人（通讯录）</option>';
                var n = 0;
                items.forEach(function (u) {
                    if (!u) return;
                    var mobile = u.mobile || u.phone || '';
                    var name = u.name || u.username || u.userid || mobile;
                    if (mobile) { html += '<option value="' + self._attr(String(mobile)) + '">' + self._esc(String(name) + ' ' + String(mobile)) + '</option>'; n++; }
                });
                sel.innerHTML = n ? html : '<option value="">通讯录不可用（mock/未授权），请手工填手机号</option>';
            }).catch(function () {
                sel.innerHTML = '<option value="">通讯录不可用（mock/未授权），请手工填手机号</option>';
            });
    };

    /** ④ 人员授权 */
    ConfigPanel.prototype._render_persons = function () {
        var d = this._data || {};
        var list = d.persons || [];
        var enforced = !!d.authEnforced;
        var html = '<div class="cn-config-sec-title">财务操作人员授权（消费点：银行流水等上传操作）</div>' +
            '<div class="cn-config-hint">授权名单<b>' + (enforced ? '非空 → 校验生效' : '为空 → 不限制（登记第一人后即启用校验）') +
            '</b>；在册人员方可上传财务单据，未在册上传将明确报错。</div>' +
            '<div class="cn-config-form">' +
            '<input class="cn-config-input" id="cfg-p-id" placeholder="人员ID（personId）"/>' +
            '<input class="cn-config-input" id="cfg-p-name" placeholder="姓名"/>' +
            '<input class="cn-config-input" id="cfg-p-role" placeholder="角色（默认 operator）"/>' +
            '<input class="cn-config-input" id="cfg-p-scope" placeholder="可操作公司（可选，*为全部）"/>' +
            '<button class="cn-config-btn primary" data-cfg-act="addPerson">登记授权</button></div>';
        html += '<table class="cn-config-table"><tr><th>人员ID</th><th>姓名</th><th>角色</th><th>公司范围</th><th>操作</th></tr>';
        for (var i = 0; i < list.length; i++) {
            var p = list[i];
            html += '<tr><td>' + this._esc(p.person_id) + '</td><td>' + this._esc(p.person_name) + '</td>' +
                '<td>' + this._esc(p.role) + '</td><td>' + this._esc(p.company_scope) + '</td>' +
                '<td><button class="cn-config-btn danger" data-cfg-act="removePerson" data-cfg-id="' +
                this._attr(p.person_id) + '">移除</button></td></tr>';
        }
        if (!list.length) html += '<tr><td colspan="5">暂无登记（当前不限制上传人）</td></tr>';
        html += '</table>';

        // 登录账号（手机号+密码）—— 财务本地通道；自助改密 + 管理员重置
        html += '<div class="cn-config-sec-title">登录账号（手机号 + 密码，财务智能体本地通道）</div>';
        var users = d.loginUsers || [];
        html += '<table class="cn-config-table"><tr><th>手机号</th><th>姓名</th><th>角色</th><th>初始密码未改</th><th>操作</th></tr>';
        for (var u = 0; u < users.length; u++) {
            var lu = users[u];
            var needChg = lu.must_change === 1 || lu.must_change === '1';
            html += '<tr><td>' + this._esc(lu.mobile) + '</td><td>' + this._esc(lu.name) + '</td>' +
                '<td>' + this._esc(lu.role) + '</td>' +
                '<td>' + (needChg ? '<b style="color:#d97706">是（建议修改）</b>' : '否') + '</td>' +
                '<td><input class="cn-config-input" id="cfg-lu-pwd-' + this._esc(lu.mobile) +
                '" placeholder="新密码(≥6位)" style="width:110px;display:inline-block;"/> ' +
                '<button class="cn-config-btn" data-cfg-act="resetLoginPwd" data-cfg-id="' + this._esc(lu.mobile) + '">重置</button></td></tr>';
        }
        html += '</table>';
        html += '<div class="cn-config-sec-title">自助修改密码（当前登录账号）</div>' +
            '<div class="cn-config-form">' +
            '<input type="password" class="cn-config-input" id="cfg-pwd-old" placeholder="旧密码"/>' +
            '<input type="password" class="cn-config-input" id="cfg-pwd-new" placeholder="新密码(≥6位)"/>' +
            '<button class="cn-config-btn primary" data-cfg-act="changePwd">修改密码</button></div>' +
            '<div class="cn-config-hint">账号在系统内预置（初始密码 123456，首登建议修改）；使用登录页输入手机号+密码即可登录财务智能体。</div>';
        return html;
    };

    /** ⑥ 其他（只读项 + 授权自检；推送配置已迁至「外部接入」页签） */
    ConfigPanel.prototype._render_misc = function () {
        var profile = global.CHATNEXT_PROFILE || {};
        // ★ T10-6 B1(2026-09-15)（职责 9 + 内核污染 R1）：**不再回显财务端点兜底**。
        //   原实现在 profile 未配置时回显**财务的银行流水上传端点**，属"假配置"（未配置入口显示财务端点）。
        //   现为空即如实显示「未配置」——与 `App.profileUploadUrl()`/`ConfirmBar._upload()` 的空集语义一致。
        var upUrl = profile.uploadUrl || '';
        var html = '<div class="cn-config-sec-title">只读项</div>' +
            '<table class="cn-config-table">' +
            '<tr><th>附件上传端点</th><td>' + (upUrl ? this._esc(upUrl) : '未配置（本入口不提供附件上传）') + '</td></tr>' +
            '<tr><th>工作模式</th><td>' + this._esc(profile.workMode || 'business') + '</td></tr>' +
            '<tr><th>运行时授权自检</th><td id="cfg-auth-check">检测中…</td></tr>' +
            '</table>' +
            '<div class="cn-config-hint">挂账推送开关/接收人已迁移至「外部接入」页签 ③ 通知通道。</div>';
        // 授权自检
        var self = this;
        fetch(API + '/auth/check', { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (res) {
                var el = self._panel && self._panel.querySelector('#cfg-auth-check');
                if (!el) return;
                el.textContent = (res && res.success)
                    ? (res.authorized ? '已授权' + (res.authEnforced ? '（校验生效）' : '（未启用限制）')
                                       : '未授权（校验生效，无法上传）')
                    : '检测失败';
            })
            .catch(function () {
                // ★ 2026-11-08：原实现空 catch 吞掉网络错误，界面永远停在"检测中…"（空桩）
                var el = self._panel && self._panel.querySelector('#cfg-auth-check');
                if (el) el.textContent = '检测失败（网络异常，可重新打开配置重试）';
            });
        return html;
    };

    ConfigPanel.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    ConfigPanel.prototype._attr = function (s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.ConfigPanel = ConfigPanel;
})(window);
