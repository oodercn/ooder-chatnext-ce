/**
 * chatnext/plugins/console/ConsolePlugin.js — chatnext CLI 独立调试面板（插件）
 *
 * 形态：**右下角悬浮启动按钮 + 右侧抽屉面板**（自挂 body，不依赖页面布局槽位，不改 Shell 模板）。
 *
 * 面板三区（简单 tab 切换）：
 *   ① 绑定：`GET /api/studio/sandbox/console/instance` → baseUrl / port / reachable / tokenConfigured；
 *   ② 日志：打开即拉 `GET /api/studio/sandbox/console/recent?count=200` 回填，并以
 *      `EventSource('/api/studio/sandbox/console/stream')` 增量（事件名 studio-proxy / connected /
 *      log / heartbeat）；环形缓冲上限 2000 行；ERROR/WARN 着色；自动滚动、暂停/继续、清空、复制全部；
 *   ③ 命令：同步 `POST /exec`（展示 exitCode / 耗时 / 是否截断）+ 后台 `POST /jobs`（轮询
 *      `GET /jobs` 与 `GET /jobs/{id}/output?offset=`，支持取消与查看输出）。
 *
 * 安全：前端做与后端同口径的风险分级（high / medium / low）。**high = 执行侧拦截**
 *   （Studio `CommandRiskPolicy` / 沙箱 deny-patterns 同一份规则），因此 high 时需显式勾选
 *   「我已知悉：该命令会被执行侧拦截」才允许提交（用于核对服务端 403 原因），面板顶部常驻风险徽标。
 *   所有请求都显式处理非 2xx（尤其 403 denied 显示后端 message）与网络异常，不静默、不假装成功。
 *   禁止原生 alert/confirm/prompt；命令不写 localStorage（抽屉开合状态亦仅存内存）。
 *
 * 约束：IIFE + 挂 `ChatNext.Plugins.*`（非 ES module）；无第三方依赖。
 */
(function (global) {
    'use strict';

    var ID = 'console';
    var API = '/api/studio/sandbox/console';
    var LOG_LIMIT = 2000;              // 环形缓冲上限（行）
    var POLL_MS = 2000;                // 后台作业轮询间隔

    var JOB_STATUS_TEXT = {
        RUNNING: '运行中',
        SUCCEEDED: '成功',
        FAILED: '失败',
        CANCELLED: '已取消',
        TIMEOUT: '超时',
        TRUNCATED: '输出截断'
    };

    /* ==================== 通用小工具（全部走 textContent，避免注入） ==================== */

    function make(tag, cls, text) {
        var d = global.document.createElement(tag);
        if (cls) d.className = cls;
        if (text !== undefined && text !== null) d.textContent = String(text);
        return d;
    }

    function clearNode(n) {
        while (n && n.firstChild) n.removeChild(n.firstChild);
    }

    function safeText(v) { return (v === undefined || v === null) ? '' : String(v); }

    function pad2(n) { return n < 10 ? ('0' + n) : String(n); }

    function fmtTime(v) {
        if (v === undefined || v === null || v === '') return '';
        if (typeof v === 'string' && /^\d{1,2}:\d{2}:\d{2}/.test(v)) return v;
        var d = (typeof v === 'number') ? new Date(v) : new Date(String(v));
        if (isNaN(d.getTime())) return safeText(v);
        return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
    }

    function msgOf(res) {
        var b = (res && res.body) || {};
        var m = b.message || b.error || b.msg || (b.data && (b.data.message || b.data.error)) || '';
        if (!m && res && res.text && res.text.length <= 500) m = res.text;
        if (!m) m = 'HTTP ' + ((res && res.status) || 0);
        return safeText(m);
    }

    /* ==================== 日志归一化 ==================== */

    function detectLevel(text) {
        var t = safeText(text);
        if (/\b(ERROR|FATAL|SEVERE|EXCEPTION)\b/i.test(t)) return 'ERROR';
        if (/\b(WARN|WARNING)\b/i.test(t)) return 'WARN';
        return 'INFO';
    }

    function normalizeLogItem(raw) {
        var level = '';
        var text = '';
        var ts = '';
        if (raw && typeof raw === 'object') {
            level = safeText(raw.level || raw.severity || raw.lvl).toUpperCase();
            if (raw.message !== undefined) text = raw.message;
            else if (raw.text !== undefined) text = raw.text;
            else if (raw.line !== undefined) text = raw.line;
            else if (raw.raw !== undefined) text = raw.raw;
            else text = JSON.stringify(raw);
            ts = raw.ts || raw.time || raw.timestamp || '';
        } else {
            text = safeText(raw);
        }
        text = safeText(text);
        if (level.indexOf('ERR') !== 0 && level.indexOf('WARN') !== 0) level = detectLevel(text);
        else level = (level.indexOf('ERR') === 0) ? 'ERROR' : 'WARN';
        return { level: level, text: text, ts: fmtTime(ts) };
    }

    /** SSE / recent 载荷 → 日志条目数组（兼容纯文本多行、JSON 对象/数组） */
    function payloadItems(data) {
        var s = safeText(data);
        if (!s) return [];
        var trimmed = s.trim();
        if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
            try {
                var v = JSON.parse(trimmed);
                if (Array.isArray(v)) return v;
                if (v && typeof v === 'object') {
                    if (v.data && typeof v.data === 'object') return [v.data];
                    return [v];
                }
            } catch (e) { /* 非 JSON → 按纯文本处理 */ }
        }
        return s.split(/\r?\n/);
    }

    /* ==================== 风险分级（与后端同口径） ==================== */

    /*
     * ★ 2026-10-31（P1 安全口径收口）：本表与后端**唯一判定源**逐条对齐 ——
     *   Studio `net.ooder.studio.chat.tool.CommandRiskPolicy`（HIGH/MEDIUM）、
     *   沙箱 `SandboxDevOpsController.DEFAULT_DENY_PATTERNS`。
     * 口径：**high = 执行侧拦截**（不是"勾选后就能执行"）；medium = 仅提示。
     * 三处无依赖关系，改一处必须同步另两处。
     */
    var HIGH_RULES = [
        { label: 'rm -rf', re: /\brm\s+-(?:rf|fr)\b/i },
        { label: 'mkfs', re: /\bmkfs(?:\.\w+)?\b/i },
        { label: 'dd if=', re: /\bdd\s+if=/i },
        { label: 'shutdown', re: /\bshutdown\b/i },
        { label: 'reboot', re: /\breboot\b/i },
        { label: 'fork bomb', re: /:\s*\(\s*\)\s*\{/ },
        { label: '写盘设备', re: />\s*\/dev\/sd/i },
        { label: 'chmod 777', re: /\bchmod\s+(?:-R\s+)?777\b/i },
        { label: 'curl | sh', re: /\bcurl\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba)?sh\b/i },
        { label: 'git push --force', re: /\bgit\s+push\b[^\n]*--force\b/i },
        { label: 'git reset --hard', re: /\bgit\s+reset\b[^\n]*--hard\b/i },
        { label: 'systemctl stop/disable', re: /\bsystemctl\s+(?:stop|disable)\b/i },
        { label: 'kill -9', re: /\bkill\s+-9\b/i },
        { label: 'sudo', re: /\bsudo\s+/i },
        { label: 'del /s /q', re: /\bdel\s+\/[sq]\s+\/q\b/i },
        { label: 'rd /s /q', re: /\b(?:rd|rmdir)\s+\/s\s+\/q\b/i },
        { label: 'format', re: /\bformat\s+[a-z]:\s*$/i }
    ];

    var MEDIUM_RULES = [
        { label: 'rm', re: /\brm\s+/i },
        { label: 'mv', re: /\bmv\s+/i },
        { label: 'cp', re: /\bcp\s+/i },
        { label: 'mkdir', re: /\bmkdir\b/i },
        { label: 'touch', re: /\btouch\b/i },
        { label: 'npm publish', re: /\bnpm\s+publish\b/i },
        { label: 'mvn deploy', re: /\bmvn\s+deploy\b/i },
        { label: 'docker', re: /\bdocker\s+/i },
        { label: '重定向', re: />/ }
    ];

    function matchRules(command, rules) {
        var matched = [];
        var text = safeText(command);
        if (!text) return matched;
        for (var i = 0; i < rules.length; i++) {
            if (rules[i].re.test(text) && matched.indexOf(rules[i].label) < 0) matched.push(rules[i].label);
        }
        return matched;
    }

    function evaluateRisk(command) {
        var high = matchRules(command, HIGH_RULES);
        if (high.length) return { level: 'high', matched: high };
        var medium = matchRules(command, MEDIUM_RULES);
        if (medium.length) return { level: 'medium', matched: medium };
        return { level: 'low', matched: [] };
    }

    /* ==================== 面板实例 ==================== */

    function ConsolePanel(options) {
        this.opt = options || {};
        this.id = ID;
        // ★ 2026-11-08（右侧内容区改造 §9.9）：内嵌模式 —— 只建抽屉本体，不建右下角悬浮按钮
        this._embedded = !!this.opt.embedded;
        this._active = false;

        this.launcher = null;
        this.drawer = null;
        this.tabBtns = [];
        this.panes = {};
        this.riskBadge = null;

        this.bindBase = null;
        this.bindPort = null;
        this.bindReach = null;
        this.bindToken = null;
        this.bindMeta = null;
        this.bindAlert = null;

        this.logList = null;
        this.logCount = null;
        this.logStatusEl = null;
        this.logPauseBtn = null;

        this.cmdEl = null;
        this.cwdEl = null;
        this.timeoutEl = null;
        this.btnRunSync = null;
        this.btnRunJob = null;
        this.riskHint = null;
        this.riskConfirm = null;
        this.riskCheck = null;
        this.cmdAlert = null;
        this.cmdMeta = null;
        this.outEl = null;
        this.jobsList = null;
        this.jobsCount = null;

        this.openState = false;
        this.tab = 'bind';
        this.paused = false;
        this.autoScroll = true;

        this.instance = null;
        this.logs = [];
        this.logStarted = false;
        this.es = null;
        this._lastLogStatus = '';

        this.risk = { level: 'low', matched: [] };
        this.riskConfirmed = false;
        this._riskedCommand = '';

        this.syncRunning = false;
        this.jobSubmitting = false;

        this.jobs = [];
        this.jobBuf = {};          // jobId → {text, offset, eof, truncated}
        this.activeJobId = '';
        this.jobTimer = null;
        this._lastJobError = '';

        this._mounted = false;
        this._onDocKeydown = null;
    }

    /* ---------- 挂载 / 卸载 ---------- */

    ConsolePanel.prototype.attach = function () {
        if (!global.document) {
            console.warn('[ChatNext.Plugins.console] 无 document，跳过面板挂载');
            return this;
        }
        return this.mount(null);
    };

    ConsolePanel.prototype.mount = function (host) {
        if (this._mounted) return this;
        if (!global.document) {
            console.warn('[ChatNext.Plugins.console] 无 document，无法挂载面板');
            return this;
        }
        var parent = host || global.document.body;
        if (!parent) {
            console.warn('[ChatNext.Plugins.console] 挂载点不可用（body 尚未就绪）');
            return this;
        }
        /**
         * ★ 2026-11-09（用户口径）：右侧内容抽屉已提供「控制台」入口（#cn-ws-console-btn），
         *   再挂右下角悬浮按钮就是重复入口 → 非内嵌模式直接不挂载。
         *   内嵌模式（WorkspacePanel.openConsole）不受影响。
         */
        if (!this._embedded && global.document && global.document.getElementById('cn-ws')) {
            this._mounted = false;
            return this;
        }
        this._mounted = true;
        this._build();
        if (this._embedded) {
            // ★ 2026-11-08（§9.9）：内嵌只放抽屉本体，不挂右下角悬浮按钮；Esc 由外层内容抽屉统一处理
            if (this.drawer) {
                this.drawer.classList.add('cn-console-embedded');
                parent.appendChild(this.drawer);
            }
            this._loadInstance();
            return this;
        }
        parent.appendChild(this.launcher);
        parent.appendChild(this.drawer);

        var self = this;
        this._onDocKeydown = function (e) {
            if (e && e.key === 'Escape' && self.openState) self.close();
        };
        global.document.addEventListener('keydown', this._onDocKeydown);

        this._loadInstance();
        return this;
    };

    /**
     * ★ 2026-11-08（§9.9）：内嵌模式的激活/停用。
     * 激活 = 加载实例 + 启动日志流与轮询；停用 = 断开 SSE 与轮询（不留后台连接）。
     */
    ConsolePanel.prototype.setActive = function (on) {
        if (on) {
            this._active = true;
            if (!this._mounted) return this;
            this.openState = true;
            this._loadInstance();
            this._ensureLogStarted();
            if (this.jobs.length) this._startPolling();
            this._updateRisk();
            return this;
        }
        this._active = false;
        this.openState = false;
        if (this.es) {
            try { this.es.close(); } catch (e) { /* 已关闭 */ }
            this.es = null;
        }
        this.logStarted = false;
        this._stopPolling();
        return this;
    };

    /** ★ 2026-11-08（§9.9）：打开指定页（bind/log/cmd）。 */
    ConsolePanel.prototype.openPane = function (name) {
        if (!name || !this.panes || !this.panes[name]) return this;
        this._setTab(name);
        return this;
    };

    ConsolePanel.prototype.unmount = function () {
        if (this.es) {
            try { this.es.close(); } catch (e) { /* 已关闭 */ }
            this.es = null;
        }
        this._stopPolling();
        if (this._onDocKeydown && global.document) {
            global.document.removeEventListener('keydown', this._onDocKeydown);
            this._onDocKeydown = null;
        }
        [this.launcher, this.drawer].forEach(function (n) {
            if (n && n.parentNode) n.parentNode.removeChild(n);
        });
        this.launcher = null;
        this.drawer = null;
        this.logList = null;
        this.jobsList = null;
        this.outEl = null;
        this._mounted = false;
        return this;
    };

    /* ---------- 开合 ---------- */

    ConsolePanel.prototype.open = function () {
        if (this._embedded) return this.setActive(true);
        if (!this._mounted) this.mount(null);
        if (!this.drawer) return this;
        this.openState = true;
        this.drawer.classList.add('cn-console-drawer-open');
        this.launcher.classList.add('cn-console-launcher-open');
        this.launcher.setAttribute('aria-expanded', 'true');
        this._loadInstance();
        this._ensureLogStarted();
        if (this.jobs.length) this._startPolling();
        this._updateRisk();
        return this;
    };

    ConsolePanel.prototype.close = function () {
        if (this._embedded) return this.setActive(false);
        this.openState = false;
        if (this.drawer) this.drawer.classList.remove('cn-console-drawer-open');
        if (this.launcher) {
            this.launcher.classList.remove('cn-console-launcher-open');
            this.launcher.setAttribute('aria-expanded', 'false');
        }
        return this;
    };

    ConsolePanel.prototype.toggle = function () {
        return this.openState ? this.close() : this.open();
    };

    /* ---------- DOM 构建 ---------- */

    ConsolePanel.prototype._build = function () {
        var self = this;

        /* 悬浮启动按钮 */
        var launcher = make('button', 'cn-console-launcher');
        launcher.type = 'button';
        launcher.title = '打开 chatnext CLI 调试面板';
        launcher.setAttribute('aria-label', '打开 chatnext CLI 调试面板');
        launcher.setAttribute('aria-expanded', 'false');
        launcher.appendChild(make('i', 'ri-terminal-box-line'));
        launcher.appendChild(make('span', 'cn-console-launcher-label', '控制台'));
        launcher.addEventListener('click', function () { self.toggle(); });
        this.launcher = launcher;

        /* 抽屉 */
        var drawer = make('aside', 'cn-console-drawer');
        drawer.setAttribute('role', 'dialog');
        drawer.setAttribute('aria-label', 'chatnext CLI 调试面板');

        /* 头部（含常驻风险徽标）——内嵌到右侧内容抽屉时省掉：外层页签已给出“控制台”标题，
           再放一个标题 + 关闭按钮属于重复入口，且会与二级页签争抢垂直空间。 */
        this.riskBadge = make('span', 'cn-console-risk cn-console-risk-low', '风险：低');
        if (!this._embedded) {
            var header = make('div', 'cn-console-header');
            header.appendChild(make('span', 'cn-console-title', 'CLI 调试台'));
            header.appendChild(this.riskBadge);
            var closeBtn = make('button', 'cn-console-close', '×');
            closeBtn.type = 'button';
            closeBtn.title = '关闭';
            closeBtn.setAttribute('aria-label', '关闭调试面板');
            closeBtn.addEventListener('click', function () { self.close(); });
            header.appendChild(closeBtn);
            drawer.appendChild(header);
        }

        /* 二级 tab 栏（绑定 / 日志 / 命令）：内嵌模式下与主抽屉页签形成两级，不再重复标题 */
        var tabs = make('div', 'cn-console-tabs');
        var tabDefs = [['bind', '绑定'], ['log', '日志'], ['cmd', '命令']];
        tabDefs.forEach(function (def) {
            var b = make('button', 'cn-console-tab', def[1]);
            b.type = 'button';
            b.setAttribute('data-tab', def[0]);
            if (def[0] === 'bind') b.classList.add('cn-console-tab-active');
            b.addEventListener('click', function () { self._setTab(def[0]); });
            tabs.appendChild(b);
            self.tabBtns.push(b);
        });
        if (this._embedded) tabs.appendChild(this.riskBadge);
        drawer.appendChild(tabs);

        var body = make('div', 'cn-console-body');
        body.appendChild(this._buildBindPane());
        body.appendChild(this._buildLogPane());
        body.appendChild(this._buildCmdPane());
        drawer.appendChild(body);

        this.drawer = drawer;
        this._setTab('bind', true);
    };

    ConsolePanel.prototype._buildBindPane = function () {
        var self = this;
        var pane = make('div', 'cn-console-pane cn-console-pane-active');
        pane.setAttribute('data-pane', 'bind');
        this.panes.bind = pane;

        var bar = make('div', 'cn-console-toolbar');
        var refresh = make('button', 'cn-console-btn', '刷新绑定');
        refresh.type = 'button';
        refresh.addEventListener('click', function () { self._loadInstance(); });
        bar.appendChild(refresh);
        this.bindMeta = make('span', 'cn-console-meta', '');
        bar.appendChild(this.bindMeta);
        pane.appendChild(bar);

        var kv = make('dl', 'cn-console-kv');
        function row(label) {
            kv.appendChild(make('dt', '', label));
            var dd = make('dd', '');
            kv.appendChild(dd);
            return dd;
        }
        this.bindBase = row('沙箱地址');
        this.bindPort = row('端口');
        this.bindReach = row('可达性');
        this.bindToken = row('令牌');
        pane.appendChild(kv);

        this.bindAlert = make('div', 'cn-console-alert');
        this.bindAlert.hidden = true;
        pane.appendChild(this.bindAlert);

        var hint = make('div', 'cn-console-meta cn-console-hint',
            '令牌由 Studio 代持（页面不接触），日志出口统一脱敏。');
        pane.appendChild(hint);
        return pane;
    };

    ConsolePanel.prototype._buildLogPane = function () {
        var self = this;
        var pane = make('div', 'cn-console-pane');
        pane.setAttribute('data-pane', 'log');
        this.panes.log = pane;

        var bar = make('div', 'cn-console-toolbar');
        var auto = make('label', 'cn-console-check');
        var autoCb = make('input', '');
        autoCb.type = 'checkbox';
        autoCb.checked = true;
        autoCb.addEventListener('change', function () {
            self.autoScroll = !!autoCb.checked;
            if (self.autoScroll) self._scrollLog();
        });
        auto.appendChild(autoCb);
        auto.appendChild(make('span', '', '自动滚动'));
        bar.appendChild(auto);

        this.logPauseBtn = make('button', 'cn-console-btn', '暂停');
        this.logPauseBtn.type = 'button';
        this.logPauseBtn.addEventListener('click', function () { self._togglePause(); });
        bar.appendChild(this.logPauseBtn);

        var clr = make('button', 'cn-console-btn', '清空');
        clr.type = 'button';
        clr.addEventListener('click', function () { self._clearLogs(); });
        bar.appendChild(clr);

        var copy = make('button', 'cn-console-btn', '复制全部');
        copy.type = 'button';
        copy.addEventListener('click', function () { self._copyLogs(); });
        bar.appendChild(copy);

        this.logCount = make('span', 'cn-console-meta', '0 行');
        bar.appendChild(this.logCount);
        pane.appendChild(bar);

        this.logStatusEl = make('div', 'cn-console-log-status', '');
        pane.appendChild(this.logStatusEl);

        this.logList = make('div', 'cn-console-log');
        this.logList.setAttribute('role', 'log');
        pane.appendChild(this.logList);
        return pane;
    };

    ConsolePanel.prototype._buildCmdPane = function () {
        var self = this;
        var pane = make('div', 'cn-console-pane');
        pane.setAttribute('data-pane', 'cmd');
        this.panes.cmd = pane;

        var form = make('div', 'cn-console-cmdform');
        this.cmdEl = make('textarea', 'cn-console-cmd');
        this.cmdEl.rows = 3;
        this.cmdEl.spellcheck = false;
        this.cmdEl.placeholder = '输入命令，例如：ls -la /opt/app';
        this.cmdEl.addEventListener('input', function () { self._onCmdInput(); });
        form.appendChild(this.cmdEl);

        var row1 = make('div', 'cn-console-cmdrow');
        var f1 = make('label', 'cn-console-field');
        f1.appendChild(make('span', '', '工作目录'));
        this.cwdEl = make('input', 'cn-console-input');
        this.cwdEl.type = 'text';
        this.cwdEl.placeholder = '可选，如 /opt/app';
        f1.appendChild(this.cwdEl);
        row1.appendChild(f1);

        var f2 = make('label', 'cn-console-field');
        f2.appendChild(make('span', '', '超时(秒)'));
        this.timeoutEl = make('input', 'cn-console-input cn-console-input-num');
        this.timeoutEl.type = 'number';
        this.timeoutEl.min = '1';
        this.timeoutEl.max = '1800';
        // 留空 = 用后端默认（同步 /exec 30s、后台作业 600s）；避免前端固定 30s 误杀长任务
        this.timeoutEl.placeholder = '默认 30(同步)/600(作业)';
        this.timeoutEl.value = '';
        f2.appendChild(this.timeoutEl);
        row1.appendChild(f2);
        form.appendChild(row1);

        var row2 = make('div', 'cn-console-cmdrow');
        this.btnRunSync = make('button', 'cn-console-btn cn-console-btn-primary', '运行');
        this.btnRunSync.type = 'button';
        this.btnRunSync.addEventListener('click', function () { self._runSync(); });
        row2.appendChild(this.btnRunSync);

        this.btnRunJob = make('button', 'cn-console-btn', '后台运行');
        this.btnRunJob.type = 'button';
        this.btnRunJob.addEventListener('click', function () { self._runJob(); });
        row2.appendChild(this.btnRunJob);

        this.riskHint = make('span', 'cn-console-risk-hint', '');
        row2.appendChild(this.riskHint);
        form.appendChild(row2);

        this.riskConfirm = make('label', 'cn-console-check cn-console-confirm');
        this.riskCheck = make('input', '');
        this.riskCheck.type = 'checkbox';
        this.riskCheck.addEventListener('change', function () {
            self.riskConfirmed = !!self.riskCheck.checked;
            self._riskedCommand = self.riskConfirmed ? self.cmdEl.value : '';
            self._updateButtons();
        });
        this.riskConfirm.appendChild(this.riskCheck);
        this.riskConfirm.appendChild(make('span', '', '我已知悉：该命令会被执行侧拦截'));
        this.riskConfirm.hidden = true;
        form.appendChild(this.riskConfirm);

        this.cmdAlert = make('div', 'cn-console-alert');
        this.cmdAlert.hidden = true;
        form.appendChild(this.cmdAlert);

        this.cmdMeta = make('div', 'cn-console-cmdmeta', '');
        form.appendChild(this.cmdMeta);

        this.outEl = make('pre', 'cn-console-output', '');
        form.appendChild(this.outEl);

        var jobsHead = make('div', 'cn-console-jobshead');
        jobsHead.appendChild(make('span', '', '后台作业'));
        this.jobsCount = make('span', 'cn-console-meta', '0 个作业');
        jobsHead.appendChild(this.jobsCount);
        form.appendChild(jobsHead);

        this.jobsList = make('div', 'cn-console-jobs');
        this.jobsList.addEventListener('click', function (e) {
            var btn = (e.target && e.target.closest) ? e.target.closest('[data-job-action]') : null;
            if (!btn) return;
            var id = btn.getAttribute('data-job-id') || '';
            var act = btn.getAttribute('data-job-action');
            if (!id) return;
            if (act === 'view') self._viewJob(id);
            else if (act === 'cancel') self._cancelJob(id);
        });
        form.appendChild(this.jobsList);

        pane.appendChild(form);
        return pane;
    };

    /* ---------- tab ---------- */

    ConsolePanel.prototype._setTab = function (tab, silent) {
        this.tab = tab;
        this.tabBtns.forEach(function (b) {
            b.classList.toggle('cn-console-tab-active', b.getAttribute('data-tab') === tab);
        });
        var self = this;
        Object.keys(this.panes).forEach(function (k) {
            self.panes[k].classList.toggle('cn-console-pane-active', k === tab);
        });
        if (tab === 'log') {
            this._ensureLogStarted();
            if (!silent) this._scrollLog();
        } else if (tab === 'cmd' && !silent && this.cmdEl) {
            this.cmdEl.focus();
        }
        if (!silent) this._updateRisk();
    };

    /* ---------- 绑定 ---------- */

    ConsolePanel.prototype._loadInstance = function () {
        var self = this;
        this._setAlert(this.bindAlert, '');
        this._request(API + '/instance').then(function (res) {
            if (res.networkError) {
                self._setAlert(self.bindAlert, '读取绑定失败：网络异常（' + res.networkError + '）');
                return;
            }
            var b = res.body || {};
            var data = b.data || b;
            self.instance = data;
            self._fillBind(data);
            if (!res.httpOk || b.ok === false) {
                self._setAlert(self.bindAlert, '读取绑定失败（HTTP ' + res.status + '）：' + msgOf(res));
                return;
            }
            if (data && data.reachable === false) {
                self._setAlert(self.bindAlert, '沙箱不可达：' + (data.error || b.message || '未知原因'));
            }
        });
    };

    ConsolePanel.prototype._fillBind = function (data) {
        var d = data || {};
        if (this.bindBase) this.bindBase.textContent = d.baseUrl || '—';
        if (this.bindPort) this.bindPort.textContent = (d.port === undefined || d.port === null) ? '—' : String(d.port);
        if (this.bindReach && d.reachable !== undefined) {
            this.bindReach.textContent = d.reachable === true ? '可达' : (d.reachable === false ? '不可达' : '未知');
            this.bindReach.className = 'cn-console-badge ' + (d.reachable === true
                ? 'cn-console-badge-ok' : (d.reachable === false ? 'cn-console-badge-bad' : ''));
        }
        if (this.bindToken && d.tokenConfigured !== undefined) {
            this.bindToken.textContent = d.tokenConfigured === true ? '已配置'
                : (d.tokenConfigured === false ? '未配置' : '未知');
            this.bindToken.className = 'cn-console-badge ' + (d.tokenConfigured === true
                ? 'cn-console-badge-ok' : (d.tokenConfigured === false ? 'cn-console-badge-warn' : ''));
        }
        if (this.bindMeta) this.bindMeta.textContent = d.baseUrl ? ('已读取：' + d.baseUrl) : '';
    };

    /* ---------- 日志 ---------- */

    ConsolePanel.prototype._ensureLogStarted = function () {
        if (this.logStarted) return;
        this.logStarted = true;
        this._loadRecent();
        if (typeof global.EventSource !== 'function') {
            this._setLogStatus('当前浏览器不支持 EventSource，无法订阅增量日志', 'warn');
            return;
        }
        var self = this;
        var es;
        try {
            es = new global.EventSource(API + '/stream');
        } catch (e) {
            this._setLogStatus('日志流创建失败：' + ((e && e.message) || e), 'err');
            return;
        }
        this.es = es;

        es.addEventListener('studio-proxy', function (e) {
            try {
                var o = JSON.parse(e.data);
                if (o && typeof o === 'object') {
                    self.instance = o;
                    self._fillBind(o);
                }
            } catch (err) { /* 首帧非 JSON → 忽略，不静默丢日志 */ }
            self._setLogStatus('已连接 Studio 代理，正在订阅增量日志…');
        });

        es.addEventListener('connected', function () {
            self._setLogStatus('日志流已连接');
        });

        es.addEventListener('heartbeat', function () { /* 保活帧，忽略 */ });

        es.addEventListener('proxy-error', function (e) {
            var items = payloadItems(e.data);
            var text = items.length ? safeText(items[0].message || items[0].error || items[0]) : '未知错误';
            self._setLogStatus('日志流错误：' + text, 'err');
        });

        es.addEventListener('log', function (e) {
            self._appendLogs(payloadItems(e.data));
        });

        es.onmessage = function (e) {
            if (e && e.data) self._appendLogs(payloadItems(e.data));
        };

        es.onerror = function () {
            self._setLogStatus('日志流中断，浏览器将自动重连…', 'err');
        };
    };

    ConsolePanel.prototype._loadRecent = function () {
        var self = this;
        this._request(API + '/recent?count=200').then(function (res) {
            if (res.networkError) {
                self._setLogStatus('拉取历史日志失败：网络异常（' + res.networkError + '）', 'err');
                return;
            }
            var b = res.body || {};
            if (!res.httpOk || b.ok === false) {
                self._setLogStatus('拉取历史日志失败（HTTP ' + res.status + '）：' + msgOf(res), 'err');
                return;
            }
            var data = (b.data !== undefined) ? b.data : b;
            var items;
            // Studio 代理信封：{ok, message, data:{baseUrl, port, count, data:[...]}}（日志数组在 data.data）
            if (Array.isArray(data)) items = data;
            else if (typeof data === 'string') items = data.split(/\r?\n/);
            else if (data && Array.isArray(data.data)) items = data.data;
            else if (data && Array.isArray(data.lines)) items = data.lines;
            else items = [];
            if (!items.length) {
                self._setLogStatus('暂无历史日志（等待增量…）');
                return;
            }
            self._appendLogs(items);
            self._setLogStatus('已回填 ' + items.length + ' 行历史日志');
        });
    };

    ConsolePanel.prototype._appendLogs = function (items) {
        if (!items || !items.length) return;
        var added = [];
        for (var i = 0; i < items.length; i++) added.push(normalizeLogItem(items[i]));
        for (var j = 0; j < added.length; j++) this.logs.push(added[j]);
        if (this.logs.length > LOG_LIMIT) this.logs.splice(0, this.logs.length - LOG_LIMIT);

        if (!this.paused && this.logList) {
            for (var k = 0; k < added.length; k++) this.logList.appendChild(this._lineEl(added[k]));
            while (this.logList.childNodes.length > this.logs.length) {
                this.logList.removeChild(this.logList.firstChild);
            }
            this._scrollLog();
        }
        this._updateLogMeta();
    };

    ConsolePanel.prototype._lineEl = function (item) {
        var cls = 'cn-console-logline';
        if (item.level === 'ERROR') cls += ' cn-console-log-error';
        else if (item.level === 'WARN') cls += ' cn-console-log-warn';
        var d = make('div', cls);
        if (item.ts) d.appendChild(make('span', 'cn-console-logts', item.ts));
        d.appendChild(make('span', 'cn-console-loglevel', item.level));
        d.appendChild(make('span', 'cn-console-logmsg', item.text));
        return d;
    };

    ConsolePanel.prototype._renderLogAll = function () {
        if (!this.logList) return;
        clearNode(this.logList);
        for (var i = 0; i < this.logs.length; i++) this.logList.appendChild(this._lineEl(this.logs[i]));
        this._scrollLog();
        this._updateLogMeta();
    };

    ConsolePanel.prototype._scrollLog = function () {
        if (this.autoScroll && this.logList) {
            this.logList.scrollTop = this.logList.scrollHeight;
        }
    };

    ConsolePanel.prototype._updateLogMeta = function () {
        if (!this.logCount) return;
        this.logCount.textContent = this.paused
            ? ('已暂停（缓存 ' + this.logs.length + ' 行）')
            : (this.logs.length + ' 行');
    };

    ConsolePanel.prototype._togglePause = function () {
        this.paused = !this.paused;
        if (this.logPauseBtn) this.logPauseBtn.textContent = this.paused ? '继续' : '暂停';
        if (!this.paused) this._renderLogAll();
        this._updateLogMeta();
    };

    ConsolePanel.prototype._clearLogs = function () {
        this.logs = [];
        if (this.logList) clearNode(this.logList);
        this._updateLogMeta();
        this._setLogStatus('日志已清空');
    };

    ConsolePanel.prototype._copyLogs = function () {
        var text = this.logs.map(function (l) {
            return (l.ts ? (l.ts + ' ') : '') + '[' + l.level + '] ' + l.text;
        }).join('\n');
        if (!text) {
            this._setLogStatus('没有可复制的日志', 'warn');
            return;
        }
        var self = this;
        function ok() { self._setLogStatus('已复制 ' + self.logs.length + ' 行到剪贴板'); }
        function fallback() {
            try {
                var doc = global.document;
                var ta = doc.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                doc.body.appendChild(ta);
                ta.select();
                var done = doc.execCommand && doc.execCommand('copy');
                doc.body.removeChild(ta);
                if (done) ok();
                else self._setLogStatus('复制失败：请手动选择日志内容复制', 'warn');
            } catch (e) {
                self._setLogStatus('复制失败：' + ((e && e.message) || e), 'err');
            }
        }
        if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
            global.navigator.clipboard.writeText(text).then(ok, fallback);
        } else {
            fallback();
        }
    };

    ConsolePanel.prototype._setLogStatus = function (text, level) {
        if (!this.logStatusEl) return;
        if (this._lastLogStatus === text) return;
        this._lastLogStatus = text;
        this.logStatusEl.textContent = text || '';
        this.logStatusEl.className = 'cn-console-log-status'
            + (level === 'err' ? ' cn-console-log-status-err' : '')
            + (level === 'warn' ? ' cn-console-log-status-warn' : '');
    };

    /* ---------- 命令：风险 ---------- */

    ConsolePanel.prototype._onCmdInput = function () {
        // 命令内容变化 → 之前的高危确认作废（避免"确认的是另一条命令"）
        if (this.riskCheck && this.cmdEl && this._riskedCommand !== this.cmdEl.value) {
            if (this.riskCheck.checked) this.riskCheck.checked = false;
            this.riskConfirmed = false;
            this._riskedCommand = '';
        }
        this._updateRisk();
    };

    ConsolePanel.prototype._updateRisk = function () {
        var command = this.cmdEl ? this.cmdEl.value : '';
        this.risk = evaluateRisk(command);
        var level = this.risk.level;
        if (this.riskBadge) {
            this.riskBadge.className = 'cn-console-risk cn-console-risk-' + level;
            this.riskBadge.textContent = '风险：' + (level === 'high' ? '高' : (level === 'medium' ? '中' : '低'));
            this.riskBadge.title = this.risk.matched.length
                ? ('命中规则：' + this.risk.matched.join('、'))
                : '未命中风险规则';
        }
        if (this.riskConfirm) this.riskConfirm.hidden = (level !== 'high');
        if (level !== 'high') {
            this.riskConfirmed = false;
            if (this.riskCheck && this.riskCheck.checked) this.riskCheck.checked = false;
            this._riskedCommand = '';
        }
        if (this.riskHint) {
            this.riskHint.textContent = level === 'high'
                ? ('命中高危规则：' + this.risk.matched.join('、')
                    + ' —— 执行侧按 fail-close 拦截（如需放行请调整 deny 规则并留痕）')
                : (level === 'medium' ? ('中风险：' + this.risk.matched.join('、')) : '');
        }
        this._updateButtons();
    };

    ConsolePanel.prototype._updateButtons = function () {
        var high = this.risk.level === 'high';
        var confirmed = !high || (this.riskCheck && this.riskCheck.checked
            && this._riskedCommand === this.cmdEl.value);
        if (this.btnRunSync) this.btnRunSync.disabled = !confirmed || this.syncRunning;
        if (this.btnRunJob) this.btnRunJob.disabled = !confirmed || this.jobSubmitting;
    };

    /* ---------- 命令：请求 ---------- */

    ConsolePanel.prototype._request = function (url, opts) {
        if (typeof global.fetch !== 'function') {
            return Promise.resolve({
                httpOk: false, status: 0, body: null, text: '',
                networkError: '当前浏览器不支持 fetch'
            });
        }
        return global.fetch(url, opts || {}).then(function (resp) {
            return resp.text().then(function (text) {
                var body = null;
                try { body = text ? JSON.parse(text) : null; } catch (e) { body = null; }
                return { httpOk: resp.ok, status: resp.status, body: body, text: text };
            });
        }, function (err) {
            return {
                httpOk: false, status: 0, body: null, text: '',
                networkError: (err && err.message) || '网络异常'
            };
        });
    };

    ConsolePanel.prototype._payload = function () {
        var payload = { command: this.cmdEl.value.trim() };
        var cwd = this.cwdEl ? this.cwdEl.value.trim() : '';
        if (cwd) payload.cwd = cwd;
        var t = parseInt(this.timeoutEl ? this.timeoutEl.value : '', 10);
        if (!isNaN(t) && t > 0) payload.timeoutSeconds = Math.min(t, 1800);
        return payload;
    };

    ConsolePanel.prototype._canRun = function () {
        var cmd = this.cmdEl ? this.cmdEl.value.trim() : '';
        if (!cmd) {
            this._setCmdAlert('请输入要执行的命令');
            return false;
        }
        var risk = evaluateRisk(cmd);
        if (risk.level === 'high') {
            var ack = !!(this.riskCheck && this.riskCheck.checked && this._riskedCommand === this.cmdEl.value);
            if (!ack) {
                this._setCmdAlert('该命令命中高危规则（' + risk.matched.join('、')
                    + '），执行侧会拦截；请先勾选「我已知悉：该命令会被执行侧拦截」');
                return false;
            }
        }
        this._setCmdAlert('');
        return true;
    };

    ConsolePanel.prototype._setCmdBusy = function (busy) {
        this.syncRunning = !!busy;
        if (this.btnRunSync) this.btnRunSync.textContent = busy ? '执行中…' : '运行';
        this._updateButtons();
    };

    ConsolePanel.prototype._runSync = function () {
        var self = this;
        if (this.syncRunning) return;
        if (!this._canRun()) return;
        this.activeJobId = '';               // 同步输出独占 <pre>，避免被后台作业轮询覆盖（输出仍继续缓存）
        this._setCmdBusy(true);
        this.cmdMeta.textContent = '正在同步执行…';
        this.outEl.textContent = '';

        this._request(API + '/exec', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(this._payload())
        }).then(function (res) {
            self._setCmdBusy(false);
            if (res.networkError) {
                self.cmdMeta.textContent = '执行失败（网络异常）';
                self._setCmdAlert('网络异常，命令结果未知：' + res.networkError);
                return;
            }
            var b = res.body || {};
            if (!res.httpOk || b.ok === false) {
                var msg = msgOf(res);
                if (res.status === 403 || b.denied) {
                    self._setCmdAlert('命令被拒绝（403）：' + msg);
                    self.cmdMeta.textContent = '未执行';
                    var deniedOut = b.data && b.data.output ? String(b.data.output) : '';
                    self.outEl.textContent = (deniedOut ? (deniedOut + '\n') : '') + '[未执行] ' + msg;
                    return;
                }
                self._setCmdAlert('执行失败（HTTP ' + res.status + '）：' + msg);
                var part = b.data && b.data.output ? String(b.data.output) : '';
                self.outEl.textContent = part || ('[失败] ' + msg);
                self.cmdMeta.textContent = '执行失败';
                return;
            }
            var d = b.data || b;
            self.outEl.textContent = (d.output === undefined || d.output === null || d.output === '')
                ? '(无输出)' : String(d.output);
            var flags = [];
            if (d.exitCode !== undefined && d.exitCode !== null) flags.push('exitCode=' + d.exitCode);
            flags.push(d.success === false ? '失败' : '成功');
            if (d.durationMs !== undefined && d.durationMs !== null) flags.push('耗时 ' + d.durationMs + ' ms');
            flags.push(d.truncated ? '输出已截断' : '未截断');
            if (d.timedOut) flags.push('已超时');
            self.cmdMeta.textContent = flags.join(' · ');
            self._setCmdAlert('');
        });
    };

    ConsolePanel.prototype._runJob = function () {
        var self = this;
        if (this.jobSubmitting) return;
        if (!this._canRun()) return;
        this.jobSubmitting = true;
        this._updateButtons();
        this._setCmdAlert('');
        this.cmdMeta.textContent = '正在提交后台作业…';

        this._request(API + '/jobs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(this._payload())
        }).then(function (res) {
            self.jobSubmitting = false;
            self._updateButtons();
            if (res.networkError) {
                self._setCmdAlert('提交后台作业失败：网络异常（' + res.networkError + '）');
                self.cmdMeta.textContent = '';
                return;
            }
            var b = res.body || {};
            if (!res.httpOk || b.ok === false) {
                var msg = msgOf(res);
                if (res.status === 403 || b.denied) {
                    self._setCmdAlert('命令被拒绝（403）：' + msg);
                } else {
                    self._setCmdAlert('提交后台作业失败（HTTP ' + res.status + '）：' + msg);
                }
                self.cmdMeta.textContent = '未提交';
                return;
            }
            var data = b.data || b;
            var jobId = b.jobId || data.jobId || '';
            if (!jobId) {
                self._setCmdAlert('后端未返回 jobId，无法跟踪作业');
                self.cmdMeta.textContent = '';
                return;
            }
            self.jobBuf[jobId] = { text: '', offset: 0, eof: false, truncated: false };
            self.activeJobId = jobId;
            self.outEl.textContent = '';
            self.cmdMeta.textContent = '已提交后台作业：' + jobId;
            self._refreshJobs();
            self._startPolling();
        });
    };

    /* ---------- 后台作业 ---------- */

    ConsolePanel.prototype._refreshJobs = function (silent) {
        var self = this;
        return this._request(API + '/jobs').then(function (res) {
            if (res.networkError) {
                // 轮询期也上报（按文案去重），不静默吞掉网络异常
                if (silent) self._reportJobError('获取作业列表失败：网络异常（' + res.networkError + '）');
                else self._setCmdAlert('获取作业列表失败：网络异常（' + res.networkError + '）');
                return;
            }
            var b = res.body || {};
            if (!res.httpOk || b.ok === false) {
                var jm = '获取作业列表失败（HTTP ' + res.status + '）：' + msgOf(res);
                if (silent) self._reportJobError(jm);
                else self._setCmdAlert(jm);
                return;
            }
            var list = b.jobs || (b.data && (b.data.jobs || b.data)) || [];
            if (!Array.isArray(list)) list = [];
            self.jobs = list;
            if (self.jobsCount) self.jobsCount.textContent = list.length + ' 个作业';
            self._renderJobs();
        });
    };

    ConsolePanel.prototype._renderJobs = function () {
        var self = this;
        if (!this.jobsList) return;
        clearNode(this.jobsList);
        if (!this.jobs.length) {
            this.jobsList.appendChild(make('div', 'cn-console-empty', '暂无后台作业'));
            return;
        }
        this.jobs.forEach(function (job) {
            var id = job.jobId || '';
            var row = make('div', 'cn-console-job');
            var top = make('div', 'cn-console-job-top');
            var st = make('span', 'cn-console-job-status ' + statusClass(job.status), statusText(job.status));
            top.appendChild(st);
            top.appendChild(make('code', 'cn-console-job-cmd', job.command || '(无命令)'));
            row.appendChild(top);

            var metaParts = [];
            if (job.startedAt) metaParts.push('开始 ' + fmtTime(job.startedAt));
            if (job.finishedAt) metaParts.push('结束 ' + fmtTime(job.finishedAt));
            if (job.durationMs !== undefined && job.durationMs !== null) metaParts.push(job.durationMs + ' ms');
            if (job.exitCode !== undefined && job.exitCode !== null) metaParts.push('exitCode=' + job.exitCode);
            if (job.truncated) metaParts.push('输出截断');
            row.appendChild(make('div', 'cn-console-job-meta', metaParts.join(' · ') || '—'));

            var acts = make('div', 'cn-console-job-acts');
            var view = make('button', 'cn-console-btn cn-console-btn-xs', '查看输出');
            view.type = 'button';
            view.setAttribute('data-job-action', 'view');
            view.setAttribute('data-job-id', id);
            acts.appendChild(view);

            if (job.status === 'RUNNING') {
                var cancel = make('button', 'cn-console-btn cn-console-btn-xs', '取消');
                cancel.type = 'button';
                cancel.setAttribute('data-job-action', 'cancel');
                cancel.setAttribute('data-job-id', id);
                acts.appendChild(cancel);
            }
            row.appendChild(acts);
            self.jobsList.appendChild(row);
        });
    };

    ConsolePanel.prototype._viewJob = function (id) {
        this.activeJobId = id;
        var buf = this.jobBuf[id];
        if (!buf) buf = this.jobBuf[id] = { text: '', offset: 0, eof: false, truncated: false };
        this._renderJobOutput();
        this._loadJobOutput(id, !buf.text);
    };

    ConsolePanel.prototype._loadJobOutput = function (id, reset) {
        var self = this;
        var buf = this.jobBuf[id];
        if (!buf) buf = this.jobBuf[id] = { text: '', offset: 0, eof: false, truncated: false };
        if (reset) {
            buf.text = '';
            buf.offset = 0;
            buf.eof = false;
            buf.truncated = false;
        }
        // Studio 代理信封：{ok, data:{ok, jobId, status, offset, nextOffset, eof, truncated, output}}
        var q = API + '/jobs/' + encodeURIComponent(id) + '/output?offset=' + (buf.offset || 0);
        return this._request(q).then(function (res) {
            if (res.networkError) {
                self._reportJobError('读取作业输出失败：网络异常（' + res.networkError + '）');
                return;
            }
            var b = res.body || {};
            if (!res.httpOk || b.ok === false) {
                if (res.status === 404) buf.eof = true;
                self._reportJobError('读取作业输出失败（HTTP ' + res.status + '）：' + msgOf(res));
                return;
            }
            var d = b.data || b;
            var out = safeText(d.output);
            if (out) buf.text += out;
            var next = (typeof d.nextOffset === 'number') ? d.nextOffset : (buf.offset + out.length);
            buf.offset = next;
            buf.eof = !!d.eof;
            buf.truncated = !!(d.truncated || (d.job && d.job.truncated));
            if (d.status) self._mergeJobStatus({ jobId: id, status: d.status });
            self._clearJobError();
            if (self.activeJobId === id) self._renderJobOutput();
        });
    };

    ConsolePanel.prototype._renderJobOutput = function () {
        var id = this.activeJobId;
        if (!id || !this.outEl) return;
        var buf = this.jobBuf[id] || { text: '', eof: false, truncated: false };
        this.outEl.textContent = buf.text || '(暂无输出)';
        var job = null;
        for (var i = 0; i < this.jobs.length; i++) {
            if (this.jobs[i].jobId === id) { job = this.jobs[i]; break; }
        }
        var meta = '作业 ' + id;
        if (job) meta += ' · ' + statusText(job.status);
        if (buf.truncated) meta += ' · 输出已截断';
        meta += buf.eof ? ' · 已读完' : ' · 读取中…';
        this.cmdMeta.textContent = meta;
    };

    ConsolePanel.prototype._mergeJobStatus = function (job) {
        if (!job || !job.jobId) return;
        for (var i = 0; i < this.jobs.length; i++) {
            if (this.jobs[i].jobId === job.jobId) {
                // 字段级合并：output 端点只回 status，不能因此抹掉 command/startedAt 等
                for (var k in job) {
                    if (Object.prototype.hasOwnProperty.call(job, k)) this.jobs[i][k] = job[k];
                }
                return;
            }
        }
        this.jobs.unshift(job);
    };

    ConsolePanel.prototype._cancelJob = function (id) {
        var self = this;
        this._request(API + '/jobs/' + encodeURIComponent(id) + '/cancel', { method: 'POST' })
            .then(function (res) {
                if (res.networkError) {
                    self._setCmdAlert('取消作业失败：网络异常（' + res.networkError + '）');
                    return;
                }
                var b = res.body || {};
                if (!res.httpOk || b.ok === false) {
                    self._setCmdAlert('取消作业失败（HTTP ' + res.status + '）：' + msgOf(res));
                    return;
                }
                self._setCmdAlert('');
                var cd = b.data || b;
                self.cmdMeta.textContent = '作业 ' + id + ' 已' + (cd.status === 'CANCELLED' ? '取消' : ('请求：' + cd.status));
                self._refreshJobs();
            });
    };

    ConsolePanel.prototype._reportJobError = function (msg) {
        if (this._lastJobError === msg) return;
        this._lastJobError = msg;
        this._setCmdAlert(msg);
    };

    ConsolePanel.prototype._clearJobError = function () {
        if (this._lastJobError) {
            this._lastJobError = '';
            this._setCmdAlert('');
        }
    };

    ConsolePanel.prototype._startPolling = function () {
        if (this.jobTimer) return;
        var self = this;
        this.jobTimer = global.setInterval(function () { self._pollTick(); }, POLL_MS);
        this._pollTick();
    };

    ConsolePanel.prototype._stopPolling = function () {
        if (this.jobTimer) {
            global.clearInterval(this.jobTimer);
            this.jobTimer = null;
        }
    };

    ConsolePanel.prototype._pollTick = function () {
        var self = this;
        this._refreshJobs(true).then(function () {
            var keep = false;
            (self.jobs || []).forEach(function (job) {
                var id = job.jobId;
                if (!id) return;
                var buf = self.jobBuf[id];
                if (job.status === 'RUNNING') {
                    if (!buf) buf = self.jobBuf[id] = { text: '', offset: 0, eof: false, truncated: false };
                    keep = true;
                    self._loadJobOutput(id, false);
                } else if (buf && !buf.eof) {
                    keep = true;
                    self._loadJobOutput(id, false);
                }
            });
            if (!keep) self._stopPolling();
        });
    };

    /* ---------- 提示 ---------- */

    ConsolePanel.prototype._setAlert = function (node, msg) {
        if (!node) return;
        if (msg) {
            node.textContent = msg;
            node.hidden = false;
        } else {
            node.textContent = '';
            node.hidden = true;
        }
    };

    ConsolePanel.prototype._setCmdAlert = function (msg) {
        this._setAlert(this.cmdAlert, msg);
    };

    function statusText(s) {
        return JOB_STATUS_TEXT[s] || safeText(s) || '未知';
    }

    function statusClass(s) {
        if (s === 'RUNNING') return 'cn-console-status-running';
        if (s === 'SUCCEEDED') return 'cn-console-status-ok';
        if (s === 'FAILED' || s === 'TIMEOUT') return 'cn-console-status-bad';
        if (s === 'TRUNCATED') return 'cn-console-status-warn';
        return 'cn-console-status-muted';
    }

    /* ==================== 注册（插件工厂） ==================== */

    var ConsolePlugin = {
        id: ID,
        create: function (options) {
            return new ConsolePanel(options || {});
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Plugins = global.ChatNext.Plugins || {};
    global.ChatNext.Plugins[ID] = ConsolePlugin;
    global.ChatNext.Plugins.ConsolePlugin = ConsolePlugin;

    console.log('[ChatNext.Plugins] ConsolePlugin 已加载（id=' + ID + '）');
})(window);
