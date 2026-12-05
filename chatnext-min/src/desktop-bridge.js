/**
 * chatnext/desktop-bridge.js — 桌面端（JavaFX + JCEF）桥接脚本
 *
 * ★ 2026-09-19 新增。仅在**桌面端内嵌浏览器**中生效（feature-detect `window.cefQuery`）：
 * 把页面内的 `window.open(url, ...)`（含 chatnext 产出物卡 `DesignerCard._open` 的
 * "伪 URL / 打开文档"语义）改为经 **cefQuery** 上报给桌面端，由桌面端在**右栏工作区**真实打开。
 *
 * 为什么不用"拦截 window.open"：Chromium 对无用户手势的弹出有策略限制，自动化验证不稳定；
 * cefQuery 是 JCEF 官方 JS↔Java 通道，**确定性且可自动化**。
 *
 * 浏览器中打开同一页面时 `cefQuery` 不存在 → 本脚本直接返回，行为完全不变。
 */
(function (global) {
    'use strict';

    // ★ 2026-09-26 修正（桥挂载时机）：
    //   旧实现是**一次性判定** —— 脚本解析时若无 window.cefQuery 就直接 return。
    //   但桌面端**默认承载是 JavaFX WebView**，其 cefQuery shim 由 Java 侧在
    //   loadEnd（Worker.State.SUCCEEDED）才注入 ⇒ 本脚本必然先于 shim 执行 ⇒
    //   旧实现在默认承载下 **100% 提前退出**，__fs/__auth/__theme/__sandbox 全部不会挂载。
    //   （JCEF 承载天然有 cefQuery，故问题只在默认承载暴露 —— 属"看起来有、用起来没有"。）
    //   现改为等待式：先等 shim/桥出现（最多约 6s），出现即挂载；真正的浏览器（两者都无）才放弃。
    function hasBridge() {
        return typeof global.cefQuery === 'function' || !!global.__desktopBridge;
    }

    var installed = false;

    /** 幂等挂载（等待式与立即式共用同一入口，避免重复挂 window.open）。 */
    function install() {
        if (installed) {
            return;
        }
        installed = true;

    var rawOpen = global.open;

    /** 经桥上报（返回 true 表示已由桌面端接管）。 */
    function bridgeOpen(url) {
        if (typeof url !== 'string' || !url) {
            return false;
        }
        try {
            global.cefQuery({ request: 'openUrl|' + url });
            return true;
        } catch (e) {
            console.warn('[DesktopBridge] cefQuery 失败，回退原生 window.open', e);
            return false;
        }
    }

    global.open = function (url, name, features) {
        if (bridgeOpen(url)) {
            return null;   // 由桌面端右栏工作区承载，不开系统窗口
        }
        return rawOpen.apply(global, arguments);
    };

    /** 供页面显式调用（如产出物按钮）：window.__desktopOpen(url) */
    global.__desktopOpen = function (url) {
        if (!bridgeOpen(url)) {
            global.open(url, '_blank');
        }
    };

    // ==================== ★ D2：本地文件桥（只读） ====================
    //   口径：仅在**桌面端**（有 cefQuery）时挂载；浏览器直接打开本页面时上面已 return，行为完全不变。
    //   通道约定（Java 侧 SwingNodeBrowserHost.handleLocalFs）：
    //     fs.roots|            → { ok, roots:[...], readonly }
    //     fs.list|<dir>        → { ok, dir, count, truncated, entries:[{name,dir,size,lastModified,time,path}] }
    //     fs.read|<path>       → { ok, path, size, bytes, truncated, content }
    //   **失败也走 success 通道**（{ ok:false, error }），故此处只需一种返回形状。
    function query(request) {
        return new Promise(function (resolve, reject) {
            try {
                global.cefQuery({
                    request: request,
                    onSuccess: function (response) {
                        try {
                            resolve(JSON.parse(response));
                        } catch (e) {
                            resolve({ ok: false, error: '响应不是 JSON: ' + response });
                        }
                    },
                    onFailure: function (code, message) {
                        reject(new Error('cefQuery 失败 ' + code + ': ' + message));
                    }
                });
            } catch (e) {
                reject(e);
            }
        });
    }

    /** window.__fs.roots() / list(dir) / read(path) —— 均返回 Promise（解析为上述 JSON 对象）。 */
    global.__fs = {
        roots: function () {
            return query('fs.roots|');
        },
        list: function (dir) {
            return query('fs.list|' + (dir || ''));
        },
        read: function (path) {
            return query('fs.read|' + (path || ''));
        }
    };

    // ==================== ★ FIX（任务2）：鉴权桥（登录 / 切换用户 / 退出登录） ====================
    //   通道约定（Java 侧 SwingNodeBrowserHost.handleAuth，日志前缀 [BRIDGE] auth.xxx）：
    //     auth.status|             → { ok, authenticated, account, name, role, tokenDigest, cookieName }
    //     auth.login|<user>|<pass> → 登录；**已登录时按"切换用户"处理**（先登出再登录，不产生双身份）
    //     auth.logout|             → 退出登录（服务端登出 + 清 cookie + 清页面 localStorage）
    //   页面侧用法（例如"切换用户"按钮）：
    //     window.__auth.switchUser(u, p).then(function (r) { if (!r.ok) alert(r.error); });
    global.__auth = {
        status: function () {
            return query('auth.status|');
        },
        login: function (username, password) {
            return query('auth.login|' + (username || '') + '|' + (password || ''));
        },
        switchUser: function (username, password) {
            return query('auth.login|' + (username || '') + '|' + (password || ''));
        },
        logout: function () {
            return query('auth.logout|');
        }
    };

    // ==================== ★ 2026-09-30（T4）：codeAgent 工程面桥（ca.*） ====================
    //   通道约定（Java 侧 CaBridgeRouter —— JCEF 与 WebView 两种承载**共用同一份**分派）：
    //     ca.project|                  当前工程绑定
    //     ca.project.bind|<json>       绑定工程（projectName / projectRoot / projectVfsRoot）
    //     ca.fs.tree|<path>|<depth>    实时源码树
    //     ca.fs.read|<path>            读文件（越界 → FS_PATH_OUT_OF_SCOPE）
    //     ca.fs.write|<json>           覆盖写（默认 .oodbak 备份）
    //     ca.fs.search|<q>|<path>      工程内检索
    //     ca.run.logs|<lines>          运行日志
    //     ca.release.list|             发布台账
    //     ca.baseline.status|/list|    工程基线
    //     ca.sandbox.status|           沙箱（服务端视角）
    //     ca.knowledge.status|<proj>   工程知识状态
    //
    //   ★ **慢动作刻意不走桥**：compile / package / deploy / run.start / release.prepare|activate|rollback
    //     / baseline.snapshot|restore / sandbox.provision 是分钟级，而 cefQuery 是**同步阻塞**通道 ——
    //     经桥调用会把内嵌页面卡死几分钟。这类动作：页面侧走 fetch（异步），壳侧（顶部菜单）
    //     走后台线程 + 状态栏进度 + 完成通知。两者打到**同一个执行体**（codeAgent 服务端），
    //     只是"谁等"不同 —— 这是取舍，不是断链。
    global.__ca = {
        /** 通用直通（便于新分支先验证再补快捷方法）。 */
        raw: function (req) { return query(req); },
        project: function () { return query('ca.project|'); },
        bindProject: function (body) { return query('ca.project.bind|' + JSON.stringify(body || {})); },
        fsTree: function (path, depth) { return query('ca.fs.tree|' + (path || '') + '|' + (depth == null ? '' : depth)); },
        fsRead: function (path) { return query('ca.fs.read|' + (path || '')); },
        fsWrite: function (body) { return query('ca.fs.write|' + JSON.stringify(body || {})); },
        fsSearch: function (q, path) { return query('ca.fs.search|' + (q || '') + '|' + (path || '')); },
        runLogs: function (lines) { return query('ca.run.logs|' + (lines || 200)); },
        runStatus: function (runId) { return query('ca.run.status|' + (runId || '')); },
        releaseList: function () { return query('ca.release.list|'); },
        baselineStatus: function () { return query('ca.baseline.status|'); },
        baselineList: function () { return query('ca.baseline.list|'); },
        sandboxStatus: function () { return query('ca.sandbox.status|'); },
        knowledgeStatus: function (projectName) { return query('ca.knowledge.status|' + (projectName || '')); }
    };

    // ==================== ★ FIX（2026-09-22）：主题同步桥（壳 → 页面） ====================
    //   缺陷背景：壳（JavaFX ThemeManager：SYSTEM/LIGHT/DARK，改 root 样式类）与页面
    //   （RAD.RadThemeToggle：6 主题，写 documentElement[data-theme] + localStorage['ood-theme']，
    //     **默认 dark**）是两套完全独立的系统，且**此前无任何通信通道**
    //   ⇒ 壳切浅色时页面仍是深色，"壳/页面主题不一致"是结构性必然而非偶发。
    //   本模块把壳的**实际明暗**下推到页面：壳 dark → data-theme='dark'，壳 light → 'light'。
    //   边界：页面若已被用户显式选成非明/暗主题（high-contrast/blue/green/purple），
    //         则**不夺权**（尊重页面显式选择），避免把多主题能力压成二值。
    //   Java 侧调用点：browser.executeJavaScript("window.__theme && window.__theme.apply(<bool>)")
    // ==================== ★ 2026-09-30（T6）：页面日志回灌（壳 ↔ 页面 打通日志） ====================
    //   背景：页面里 console.error 报的错只活在 DevTools 里，壳的"运行日志"抽屉一片空白
    //   ⇒ 排障要两边对照（两层皮 L6）。这里把 **error 级**日志经桥回灌到壳日志抽屉
    //   （Java 侧 payload `log|<text>` → UiState.appendLog，前缀 [PAGE]）。
    //   口径：只回灌 error（warn/info 不回灌，否则壳日志被页面噪音淹没）；
    //         桥不可用时静默回退原生 console.error（绝不因为上报失败而吞掉页面错误）。
    (function () {
        var rawError = global.console ? global.console.error : null;
        function report(level, text) {
            try {
                if (typeof global.cefQuery === 'function') {
                    global.cefQuery({ request: 'log|' + level + ' ' + String(text).slice(0, 800) });
                }
            } catch (e) { /* 上报失败不影响页面 */ }
        }
        if (global.console && typeof rawError === 'function') {
            global.console.error = function () {
                try {
                    report('ERROR', Array.prototype.map.call(arguments, function (a) {
                        return (a && a.stack) ? a.stack : String(a);
                    }).join(' '));
                } catch (e) { }
                return rawError.apply(global.console, arguments);
            };
        }
    })();

    global.__theme = {
        apply: function (dark) {
            try {
                var cur = localStorage.getItem('ood-theme') || 'dark';
                if (cur !== 'dark' && cur !== 'light') {
                    console.debug('[DesktopBridge] 页面主题=' + cur + '（非明/暗），壳主题不覆盖');
                    return false;
                }
                var want = dark ? 'dark' : 'light';
                document.documentElement.setAttribute('data-theme', want);
                localStorage.setItem('ood-theme', want);
                // 若主题组件已加载，重挂一次以同步其按钮/面板态
                if (global.RAD && typeof global.RAD.addThemeToggle === 'function') {
                    try { global.RAD.addThemeToggle(); } catch (e) { /* 忽略 */ }
                }
                console.log('[DesktopBridge] 主题已跟随壳: ' + want);
                return true;
            } catch (e) {
                console.warn('[DesktopBridge] 主题同步失败', e);
                return false;
            }
        },
        /** 供页面查询当前壳主题（true=暗） */
        isDark: function () {
            return document.documentElement.getAttribute('data-theme') === 'dark';
        }
    };

    // ==================== ★ 2026-09-26：沙箱桥（status / start / stop / logs） ====================
    //   背景：Java 侧早有 sandbox.*（SwingNodeBrowserHost.handleSandbox / WebViewBrowserHost.handleSandbox），
    //   但**页面侧从未暴露入口** —— "沙箱绑定与启动日志在 chatnext 里看不到"缺的不是后端能力，而是这一层。
    //   通道约定（与 Java 侧逐字对齐）：
    //     sandbox.status|  → { ok, up, state, port, pid, managed, healthCode, home, tokenFile, readyMs, uptimeMs }
    //     sandbox.start|   → { ok, state: starting|already-running, pid, port, healthUrl, log, message }
    //     sandbox.stop|    → { ok, state, pid, ... }
    //     sandbox.logs|<n> → { ok, path, port, totalLines, tailLines, lines:[...] }
    //   ★ 脱敏：沙箱启动日志首行会打印令牌前缀（start-sandbox.sh），面板化后会进入会话界面、且可能被
    //     Agent 读到 ⇒ 在**桥出口**统一掩码一次（消费方不必各自实现；只掩 hex 值，不动 token-file 路径）。
    var TOKEN_HEX = /(token[^:：]*[:：]\s*)([0-9a-fA-F]{6,})/g;

    function redactLine(line) {
        try {
            return String(line == null ? '' : line).replace(TOKEN_HEX, '$1***');
        } catch (e) {
            return '';
        }
    }

    /** logs 响应就地脱敏（失败不阻断取日志：宁可展示未脱敏也不静默丢数据，但会在控制台告警）。 */
    function redactLogs(res) {
        try {
            if (res && typeof res === 'object' && Object.prototype.toString.call(res.lines) === '[object Array]') {
                res.lines = res.lines.map(redactLine);
            }
        } catch (e) {
            console.warn('[DesktopBridge] 日志脱敏失败（原样返回）', e);
        }
        return res;
    }

    global.__sandbox = {
        status: function () {
            return query('sandbox.status|');
        },
        start: function () {
            return query('sandbox.start|');
        },
        stop: function () {
            return query('sandbox.stop|');
        },
        logs: function (tailLines) {
            return query('sandbox.logs|' + (tailLines || 100)).then(redactLogs);
        },
        /** 脱敏规则外露（供面板自检/单测断言用，避免"规则只写不读"）。 */
        redact: redactLine
    };

    console.log('[DesktopBridge] window.open 已桥接到桌面端右栏工作区');
    console.log('[DesktopBridge] window.__fs 已挂载（本地文件，默认只读）');
    console.log('[DesktopBridge] window.__auth 已挂载（鉴权：status/login/switchUser/logout）');
    console.log('[DesktopBridge] window.__ca 已挂载（codeAgent 工程面：读/状态类走桥，慢动作走 fetch）');
    console.log('[DesktopBridge] window.__theme 已挂载（壳↔页面主题同步）');
    console.log('[DesktopBridge] window.__sandbox 已挂载（沙箱：status/start/stop/logs，日志已脱敏）');
    }

    // ==================== 挂载时机（立即 / 等待 shim） ====================
    if (hasBridge()) {
        install();
        return;
    }
    var _tries = 0;
    var _timer = setInterval(function () {
        _tries++;
        if (hasBridge()) {
            clearInterval(_timer);
            install();
            return;
        }
        if (_tries >= 20) {                     // 20 × 300ms ≈ 6s
            clearInterval(_timer);
            console.debug('[DesktopBridge] 非桌面端环境（无 cefQuery / __desktopBridge），跳过桥接');
        }
    }, 300);
})(window);
