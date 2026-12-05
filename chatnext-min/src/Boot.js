/**
 * chatnext/Boot.js — 新架构页面引导（登录 + 启动 + 自检）
 * 不依赖任何旧 nlp-chat 模块。
 */
(function () {
    'use strict';

    var LS = { TOKEN: 'ooder.token', USER_ID: 'ooder.userId', NAME: 'ooder.name', ACCOUNT: 'ooder.account',
               ROLE: 'ooder.role', SYSTEM_CODE: 'ooder.systemCode', MOBILE: 'ooder.mobile' };
    var pending = [];

    window.addEventListener('error', function (e) {
        pending.push((e && (e.message || e.type)) + ' @ ' +
            (e && e.filename ? e.filename.split('/').pop() + ':' + e.lineno : '?'));
        renderErr();
    });
    function renderErr() {
        var bar = document.getElementById('fa-errbar');
        if (!bar || !/[?&]faDebug=1/.test(location.search)) return;
        bar.className = 'show';
        bar.textContent = '【ChatNext 自检】\n' + pending.join('\n');
    }

    function hideLoading() {
        var el = document.getElementById('loading');
        if (el) { el.style.opacity = '0'; setTimeout(function () { el.style.display = 'none'; }, 400); }
    }

    /* ★ 2026-11-17（P0 修复 · 登录跳转）：
       ChatNext 页面此前只认 localStorage['ooder.token']。用户经 console 登录后若 localStorage 被清、
       或通过 cookie 会话（同源 access_token）进入，就会被判“未登录”：
         · 流程编排 → 被甩到外网 login.dingtalk.com（整页第三方，无返回）
         · 代码模板 → 登录门 blocked / 域判定失败（死路）
       现口径：localStorage 优先，回落 access_token cookie；两者皆无才算未登录。
       校验成功后再把 cookie 令牌回填 localStorage，保证后续 hasToken()/syncTokenCookie() 口径一致。 */
    function cookieToken() {
        try {
            var m = document.cookie.match(/(?:^|;\s*)access_token=([^;]+)/);
            return (m && m[1]) ? decodeURIComponent(m[1]) : '';
        } catch (e) { return ''; }
    }

    function currentToken() {
        try { return localStorage.getItem(LS.TOKEN) || cookieToken(); } catch (e) { return cookieToken(); }
    }

    function hasToken() { return !!currentToken(); }

    function gotoLogin() {
        // 保留完整深链（query/hash），登录后可回到原页面/原流程
        var back = encodeURIComponent(window.location.href);
        window.location.href = '/console/pages/login.html?redirect=' + back;
    }

    /* ==================== ★ 2026-09-23 深链免登（钉钉消息链接）====================
     *
     * 缺陷（用户实测）：从钉钉消息（工作通知/待办）里的链接打开，例如
     *   https://im.ai.heb10010.com/finance-agent.html?conversationId=xxx
     * 会直接跳到登录页。根因（已取证）：
     *   ① 消息链接由 FinanceTaskRunner 生成，只带 conversationId，**不带 token/code**；
     *   ② 钉钉内 webview 与 PC 浏览器**不共享 localStorage**，首次打开既无 token 也无 cookie；
     *   ③ 本文件原逻辑「无 token → gotoLogin()」→ 观感就是"点链接跳登录页"。
     *
     * 修复：无 token 时**先自动发起一次钉钉 OAuth 授权**（回跳本页带 ?code，
     *   由 handleOauthCode() 兑换会话并回到同一深链 URL）；仅当本次已尝试过仍失败时，
     *   才落回登录页（sessionStorage 标记防死循环）。
     */
    var DINGTALK_APP_KEY = 'dingeteipphgy7hb8k4e';
    var DINGTALK_AUTH_URL = 'https://login.dingtalk.com/oauth2/auth';
    var AUTO_SSO_FLAG = 'ooder.autoSSO';

    function dingtalkSSO() {
        try {
            if (sessionStorage.getItem(AUTO_SSO_FLAG) === '1') {
                console.info('[ChatNext.Boot] 自动 SSO 已尝试过，回落登录页');
                gotoLogin();
                return;
            }
            sessionStorage.setItem(AUTO_SSO_FLAG, '1');
        } catch (e) { /* 无 sessionStorage：直接尝试一次 */ }
        // 回跳目标 = 当前完整地址（含 conversationId 等深链参数），保证授权后回到同一页
        var back = window.location.origin + window.location.pathname + window.location.search;
        var relay = 'https://im.ai.heb10010.com/api/dingtalk/oauth-relay?back=' + encodeURIComponent(back);
        console.info('[ChatNext.Boot] 无会话 → 自动发起钉钉 SSO 授权');
        window.location.href = DINGTALK_AUTH_URL +
            '?redirect_uri=' + encodeURIComponent(relay) +
            '&response_type=code' +
            '&client_id=' + DINGTALK_APP_KEY +
            '&scope=openid' +
            '&state=ooder_deeplink' +
            '&prompt=consent';
    }

    function clearAutoSsoFlag() {
        try { sessionStorage.removeItem(AUTO_SSO_FLAG); } catch (e) { /* ignore */ }
    }

    /**
     * ★ 2026-09-23 深链会话定位：钉钉消息链接形如
     * {@code /finance-agent.html?conversationId=xxx}，此前登录/免登完成后只回到页面、**不会定位到该会话**。
     * 现于 App 启动后按 URL 参数切到目标会话（复用 {@code App.selectConversation}，含历史/长连接/确认条重建）。
     *
     * @param app ChatNext.App 实例（缺 selectConversation 时静默跳过）
     * @returns {string} 命中的会话ID（未命中返回空串）
     */
    function openDeepLinkConversation(app) {
        var convoId = '';
        try {
            var p = new URLSearchParams(window.location.search);
            convoId = p.get('conversationId') || p.get('convoId') || '';
        } catch (e) { /* 不支持 URLSearchParams 则跳过 */ }
        convoId = String(convoId || '').trim();
        if (!convoId || !app || typeof app.selectConversation !== 'function') return '';
        try {
            app.selectConversation(convoId);
            console.info('[ChatNext.Boot] 深链会话定位: conversationId=' + convoId);
            // ★ 侧栏高亮回填：列表异步渲染，重试至多 ~2.4s；仅同步选中态，不触发再次加载
            var tries = 0;
            var mark = function () {
                tries++;
                var cl = app.convoList;
                if (cl && typeof cl.highlight === 'function') {
                    cl.highlight(convoId);
                    var rows = cl._rows || {};
                    if (rows[convoId]) return;                    // 行已存在且已高亮 → 结束
                }
                if (tries < 12) setTimeout(mark, 200);
                else console.warn('[ChatNext.Boot] 深链会话未出现在当前列表视图（未回填高亮）: ' + convoId);
            };
            setTimeout(mark, 200);
        } catch (e) {
            console.warn('[ChatNext.Boot] 深链会话定位失败: ' + ((e && e.message) || e));
        }
        return convoId;
    }

    /* ==================== ★ 2026-10-24：技术排查预填（A2A 失败转交） ====================
     *
     * 来源：业务入口 A2A 失败气泡的「转交技术智能体排查」→
     *   desktop-chat.html?domain=dev&prefill=<技术报告>。
     * 口径：**只预填、不自动发送** —— 报告含原始错误/ID/节点等专业信息，
     *   由技术智能体（或其操作者）确认后再提交；预填后清理 URL，避免长文本留在地址栏/历史。
     */
    function applyPrefill(app) {
        var text = '';
        try {
            var p = new URLSearchParams(window.location.search);
            text = p.get('prefill') || '';
            if (!text) return false;
            if (!app || !app.composer || typeof app.composer.value !== 'function') return false;
            app.composer.value(text);
            var ta = (app.composer.shell && app.composer.shell.el && app.composer.shell.el.textarea)
                || (app.shell && app.shell.el && app.shell.el.textarea);
            if (ta) {
                // 触发 input → 输入框自动增高 + @ 候选状态复位
                try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { /* 老浏览器 */ }
                try { ta.focus(); ta.setSelectionRange(text.length, text.length); } catch (e) { /* 非致命 */ }
            }
            p.delete('prefill');
            var qs = p.toString();
            history.replaceState({}, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
            console.info('[ChatNext.Boot] 已带入技术排查预填内容（长度=' + text.length + '）');
            return true;
        } catch (e) {
            console.warn('[ChatNext.Boot] prefill 应用失败: ' + ((e && e.message) || e));
            return false;
        }
    }

    /* ==================== 钉钉 SSO 回跳兑换（★ 2026-09-22 修复） ====================
     *
     * 缺陷（线上实测取证）：钉钉扫码授权后，后端 `/api/dingtalk/oauth-relay` 会 302 把
     *   `?code=…&authCode=…&state=…` **原样带回发起页**（`back` = 当前页完整地址，如
     *   `/finance-agent.html`）。而本引导脚本原先**只做**「无 token → 跳登录页」，
     *   **没有** code→token 兑换逻辑 ⇒ code 落在本页却无人消费 ⇒ 无 token ⇒ 立即 gotoLogin()
     *   ⇒ 用户观感「钉钉认证通过，却又回到登录页」（且 code 已被 URL 回跳丢弃，重来一遍还是失败）。
     *
     * 取证：`/var/log/nginx/access.log`
     *   `GET /api/dingtalk/oauth-relay?back=…finance-agent.html&code=…` → 302
     *   `GET /finance-agent.html?code=…&authCode=…&state=ooder_console` → 200（referer=login.dingtalk.com）
     *
     * 说明：等价的兑换实现早已存在于 `RAD/FinanceAgentBoot.js#handleOauthCode`，但现网
     *   `finance-agent.html` / `dev-agent.html` 加载的是**本文件**（`/shared/chatnext-base/Boot.js`；
     *   ★ 2026-09-23 更正：底座已由 `RAD/chatnext/` 迁至 `shared/chatnext-base/`，8 个入口页实测均加载新路径），
     *   该能力在 chatnext 迁移时未被移植 —— 此处补齐，使**任何**落点页都能自完成 SSO。
     */
    function setSessionCookie(token) {
        if (!token) return;
        // ★ 2026-10-02：1 天 → **30 天**，与服务端长期令牌（ct_，ttl-days=30）对齐。
        //   原 86400 造成「30 天令牌 + 1 天 cookie」⇒ 实际 1 天就掉线，长效形同虚设。
        document.cookie = 'access_token=' + encodeURIComponent(token) + '; path=/; max-age=2592000; SameSite=Lax';
    }

    /**
     * ★ 2026-10-19：把 localStorage 里的长效令牌同步成 access_token cookie。
     *
     * <p>缺陷：`/api/v1/auth/session` 只校验 token、不写 cookie；`/api/studio/chat/entries`
     * 等 PEP 端点只认 cookie。返回用户（cookie 过期但 localStorage token 仍在）会出现
     * "会话有效、入口清单却是匿名态" → 域条只剩"通用"。启动时先同步一次，保证口径一致。</p>
     */
    function syncTokenCookie() {
        try {
            var t = localStorage.getItem(LS.TOKEN);
            if (t) { setSessionCookie(t); }
        } catch (e) { /* 隐私模式 */ }
    }

    // ==================== ★ 2026-10-02：长效认证（桌面 agent 30 天+ / 自动登录） ====================

    var ssoProbePromise = null;

    /** 探测服务端认证能力（只探测一次并缓存）。 */
    function authCapabilities() {
        if (!ssoProbePromise) {
            ssoProbePromise = fetch('/api/v1/auth/capabilities', { credentials: 'same-origin' })
                .then(function (r) { return r.ok ? r.json() : null; })
                .then(function (res) { return (res && res.data) || {}; })
                .catch(function () { return {}; });
        }
        return ssoProbePromise;
    }

    /** 回落本地登录页（不跳外网钉钉）。 */
    function gotoLoginPage() {
        window.location.href = '/console/pages/login.html?back=' + encodeURIComponent(window.location.href);
    }

    /**
     * 未认证的统一出口：**先问服务端要不要 SSO**，再决定跳不跳钉钉。
     * 解决「本地/离线/CI 打开桌面端被强制跳 login.dingtalk.com」的回归阻塞（D1）。
     */
    function onUnauthenticated(reason) {
        if (reason !== 'expired' && reason !== 'no-token') { return; }
        var decided = false;
        var decide = function (useSso) {
            if (decided) { return; }
            decided = true;
            if (useSso) { dingtalkSSO(); } else { gotoLoginPage(); }
        };
        /* ★ 2026-11-17（P0 修复）：密码登录可用时**默认走同源登录页**，
           只有「钉钉内置浏览器 / 显式 ?sso=dingtalk / 仅开 SSO」才跳外网钉钉。
           原实现只要 ssoEnabled !== false 就整页替换为 login.dingtalk.com，
           桌面浏览器用户会突然看到第三方登录页（流程编排/代码模板实测）。 */
        setTimeout(function () { decide(false); }, 3000);
        authCapabilities().then(function (d) {
            var ssoOn = !!(d && d.ssoEnabled === true && d.devBypassSso !== true);
            var passwordOn = !!(d && d.passwordLoginEnabled === true);
            var useSso = ssoOn && (!passwordOn || isDingTalkWebView() || wantsDingTalkSso());
            console.info('[ChatNext.Boot] 未认证出口: sso=' + ssoOn + ' password=' + passwordOn
                + ' dingtalkUA=' + isDingTalkWebView() + ' -> ' + (useSso ? '钉钉 SSO' : '本地登录页'));
            decide(useSso);
        });
    }

    /** 钉钉内置浏览器（工作通知/待办深链场景）—— 此时才优先 SSO。 */
    function isDingTalkWebView() {
        try { return /DingTalk/i.test(navigator.userAgent || ''); } catch (e) { return false; }
    }

    /** 显式要求钉钉 SSO：?sso=dingtalk（便于保留旧入口/排障）。 */
    function wantsDingTalkSso() {
        try { return new URLSearchParams(window.location.search).get('sso') === 'dingtalk'; } catch (e) { return false; }
    }

    /** 长期令牌续期：定期访问会话接口 → 触发服务端滑动续期，并把新过期时间回写本地。 */
    function scheduleTokenRenew() {
        var leadMs = 24 * 3600 * 1000;                 // 到期前 1 天开始续
        var expiredAt = Number(localStorage.getItem('ooder.token.expiresAt') || 0);
        var delay = expiredAt ? Math.max(60000, expiredAt - Date.now() - leadMs) : 6 * 3600 * 1000;
        setTimeout(function () {
            var t = localStorage.getItem('ooder.token');
            if (!t) { return; }
            fetch('/api/v1/auth/session?access_token=' + encodeURIComponent(t), { credentials: 'same-origin' })
                .then(function (r) { return r.json(); })
                .then(function (r) {
                    var d = (r && r.data) || {};
                    if (d.authenticated && d.expiresAt) {
                        localStorage.setItem('ooder.token.expiresAt', String(d.expiresAt));
                    }
                    scheduleTokenRenew();              // 成败都排下一次（网络抖动不踢人）
                })
                .catch(function () { scheduleTokenRenew(); });
        }, delay);
    }

    /** 清掉 URL 里的 OAuth 一次性参数（钉钉 code 只能消费一次，防刷新重复兑换） */
    function stripOauthParams() {
        try {
            var p = new URLSearchParams(window.location.search);
            ['code', 'authCode', 'state'].forEach(function (k) { p.delete(k); });
            var qs = p.toString();
            history.replaceState({}, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
        } catch (e) { /* 不支持 URLSearchParams/History 时保持原 URL */ }
    }

    /**
     * 处理钉钉 OAuth 回跳：code → POST /api/dingtalk/sso → 落身份（localStorage + access_token cookie）。
     * @returns {Promise<boolean>} 是否成功建立会话（无 code 时 resolve(false)）
     */
    function handleOauthCode() {
        var params = null;
        try { params = new URLSearchParams(window.location.search); } catch (e) { return Promise.resolve(false); }
        var code = params.get('code') || params.get('authCode');
        if (!code) return Promise.resolve(false);
        // 先清 URL：无论兑换成败都不再重复兑换
        stripOauthParams();
        function exchangeSso() {
        console.info('[ChatNext.Boot] 检测到钉钉 OAuth 回跳，开始兑换会话: code=' + String(code).substring(0, 8) + '…');
        return fetch('/api/dingtalk/sso', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: code, mode: 'oauth', autoCreate: true })
        })
            .then(function (r) { return r.json(); })
            .then(function (result) {
                // 后端 /api/dingtalk/sso 为**扁平**响应 {success, token, personId, account, name, …}，
                // 同时兼容被包一层 data 的形态。
                var data = (result && result.data) ? result.data : result;
                var token = (data && (data.token || data.accessToken)) || (result && result.token);
                if (!token) {
                    console.warn('[ChatNext.Boot] 钉钉 SSO 未返回 token，降级为登录门: ' + JSON.stringify(result));
                    return false;
                }
                var personId = data.personId || data.id || data.userId || '';
                var name = data.name || data.displayName || '钉钉用户';
                var account = data.account || '';
                /**
                 * ★ 2026-09-28（生产缺陷修复）：**准入判定身份改为手机号优先**。
                 *   钉钉扫码（oauth）签发的 personId/account 是 org 的 UUID，而智能体准入门
                 *   （{@code /api/finance/config/agent-access}）以**手机号**为口径查 fc_person_auth
                 *   → 用 UUID 查询恒判"非财务人员" → 用户被跳转到业务单据页。
                 *   后端 SSO 已用 unionId 走企业通讯录补齐手机号（见 DingTalkSsoService），
                 *   此处把它落盘，供 agentGate 以手机号做准入判定。
                 */
                var mobile = data.mobile || (data.dingtalkUser && data.dingtalkUser.mobile) || '';
                try {
                    localStorage.setItem(LS.TOKEN, token);
                    localStorage.setItem(LS.USER_ID, personId);
                    localStorage.setItem(LS.ACCOUNT, account);
                    localStorage.setItem(LS.NAME, name);
                    if (mobile) localStorage.setItem(LS.MOBILE, mobile);
                    localStorage.setItem(LS.ROLE, localStorage.getItem(LS.ROLE) || 'user');
                    localStorage.setItem(LS.SYSTEM_CODE, data.systemCode || 'ooder');
                    // 与 console 登录 seedChatIdentity 对齐：RAD Chat 面板身份
                    if (personId) localStorage.setItem('user', JSON.stringify({ userId: personId, username: name || personId }));
                } catch (e) { /* 隐私模式 */ }
                // Nexus 控制台会话契约：/api/v1/auth/session 以 access_token cookie 识别身份
                setSessionCookie(token);
                console.info('[ChatNext.Boot] 钉钉 SSO 兑换成功: personId=' + personId + ', name=' + name);
                /**
                 * ★ 2026-09-28：**手机号兜底补齐**（智能体准入门必需）。
                 *   oauth 链路后端可能拿不到手机号（钉钉用户 token 不返回 mobile），
                 *   而 SSO 返回体带 `dingtalkUser.unionId` —— 前端用通讯录接口按 unionId
                 *   反查补齐后再返回，确保随后同步执行的 agentGate 以手机号判定准入。
                 *   失败/无 unionId 时静默返回 true（行为回到修复前，不阻断登录）。
                 */
                if (mobile) { return true; }
                var unionId = (data.dingtalkUser && data.dingtalkUser.unionId) || '';
                if (!unionId) { return true; }
                return fetch('/api/dingtalk/contacts/resolve?unionId=' + encodeURIComponent(unionId),
                             { credentials: 'same-origin' })
                    .then(function (r) { return r.json(); })
                    .then(function (res) {
                        var m = (res && (res.mobile || (res.user && res.user.mobile))) || '';
                        if (m) {
                            try { localStorage.setItem(LS.MOBILE, m); } catch (e) { /* 隐私模式 */ }
                            console.info('[ChatNext.Boot] 扫码手机号已补齐（前端兜底）: ' + m);
                        }
                        return true;
                    })
                    .catch(function () { return true; });
            })
            .catch(function (e) {
                console.warn('[ChatNext.Boot] 钉钉 SSO 兑换失败（降级为登录门）: ' + (e && e.message));
                return false;
            });
        }
        // ★ 2026-11-12：教育外网等 ssoEnabled=false 的部署，URL 里残留的 code 不再兑换；
        //    只有 capabilities 明确允许（或不可达回退）才走钉钉 sso，保证教育侧一次钉钉请求都不发。
        return fetch('/api/v1/auth/capabilities', { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (cap) {
                var d = (cap && cap.data) ? cap.data : cap;
                if (d && d.ssoEnabled === false) {
                    console.info('[ChatNext.Boot] capabilities.ssoEnabled=false，跳过钉钉兑换');
                    return false;
                }
                return exchangeSso();
            })
            .catch(function () { return exchangeSso(); });
    }

    /* ==================== ★ 2026-11-30：教育门户工具票据 SSO（方案 A）====================
     *
     * 缺陷：教育外网管理员门户「工具工坊」用 iframe 打开 Studio 设计页（页面设计器/流程设计器/
     *   发布控制台）。门户与 Studio 是两套会话（门户 edu.token / X-Edu-Token，Studio
     *   access_token cookie / ooder.token），iframe 里只有 URL 上的 eduTicket，本文件判
     *   「无 token」→ 整块 iframe 落到 /console/pages/login.html，表现为「登录失效」。
     *
     * 修复：无会话且 URL 带 eduTicket 时，先调用 Studio 的
     *   POST /api/v1/auth/edu-ticket 兑换本地会话（服务端验签 + 写 cookie + 返回 token），
     *   前端落 localStorage 后继续走原有登录门。
     *
     * ★ 2026-11-30 线上实测补充：**不要把 eduTicket 从地址栏移除**。
     *   外网网关对工具页是「每次文档请求都验票」（无票据即 403 Forbidden: tool access
     *   requires an authorized EDU session），一旦清掉参数，刷新/回退就会 403；
     *   票据本就 5 分钟有效，保留成本低于刷新即失效。
     */
    function eduTicketFromUrl() {
        try {
            return (new URLSearchParams(window.location.search)).get('eduTicket') || '';
        } catch (e) {
            return '';
        }
    }

    function urlParam(name) {
        try { return (new URLSearchParams(window.location.search)).get(name) || ''; } catch (e) { return ''; }
    }

    /** 用票据兑换 Studio 本地会话（成功即落 token/cookie；票据参数保留，供网关刷新验票）。 */
    function exchangeEduTicket(ticket) {
        return fetch('/api/v1/auth/edu-ticket', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ ticket: ticket, tenant: urlParam('tenant') })
        })
            .then(function (r) { return r.json(); })
            .then(function (result) {
                var data = (result && result.data) ? result.data : result;
                var token = data && data.token;
                if (!token) {
                    console.warn('[ChatNext.Boot] 教育门户票据兑换未返回 token: '
                        + JSON.stringify(result));
                    return false;
                }
                var personId = data.personId || data.account || '';
                var name = data.name || data.account || personId;
                try {
                    localStorage.setItem(LS.TOKEN, token);
                    localStorage.setItem(LS.USER_ID, personId);
                    localStorage.setItem(LS.ACCOUNT, data.account || '');
                    localStorage.setItem(LS.NAME, name);
                    localStorage.setItem(LS.ROLE, data.role || 'user');
                    localStorage.setItem(LS.SYSTEM_CODE, 'ooder');
                    if (personId) {
                        localStorage.setItem('user', JSON.stringify({ userId: personId, username: name }));
                    }
                } catch (e) { /* 隐私模式 */ }
                setSessionCookie(token);
                console.info('[ChatNext.Boot] 教育门户票据兑换成功: account=' + (data.account || '')
                    + ', role=' + (data.role || ''));
                return true;
            })
            .catch(function (e) {
                console.warn('[ChatNext.Boot] 教育门户票据兑换失败（回落登录门）: ' + (e && e.message));
                return false;
            });
    }

    function handleEduTicket() {
        var ticket = eduTicketFromUrl();
        if (!ticket) { return Promise.resolve(false); }
        var token = currentToken();
        if (!token) { return exchangeEduTicket(ticket); }
        /**
         * 已有令牌：先校验有效性再决定 —— 进程重启 / 会话过期后 localStorage 仍可能残留旧令牌，
         * 若直接跳过兑换，会被登录门清空凭据后落到登录页。
         * 票据参数始终保留（网关每次文档请求都要验票）。
         */
        return fetch('/api/v1/auth/session?access_token=' + encodeURIComponent(token),
                     { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (res) {
                var ok = res && res.data && res.data.authenticated;
                if (ok) { return true; }
                return exchangeEduTicket(ticket);
            })
            .catch(function () { return exchangeEduTicket(ticket); });
    }

    /** SSO 兑换一次性 Promise —— start()/guard() 均先等它，避免"兑换未完成就判无 token 被踢回登录页" */
    var ssoReady = handleOauthCode().then(function () { return handleEduTicket(); });

    /**
     * ★ P4(2026-09-13): org 权威身份回写 —— 会话有效时以 /api/v1/auth/session 返回的
     * org-server 人员数据（PERSON_ID/PERSON_NAME/PERSON_ACCOUNT）刷新本地 ooder.* 身份，
     * 并同步 RAD Chat 面板身份（localStorage 'user'，与 console 登录 seedChatIdentity 对齐）。
     * 消除"org 侧改名/换号而本地残留旧身份"的双口径 —— 登录态真源始终是 org-server。
     */
    function syncIdentity(data) {
        try {
            var userId = data.PERSON_ID || data.personId || data.id || data.userId;
            var name = data.PERSON_NAME || data.name || data.displayName || data.username;
            var account = data.PERSON_ACCOUNT || data.account || '';
            var mobile = data.PERSON_MOBILE || data.mobile || '';
            if (userId) localStorage.setItem(LS.USER_ID, userId);
            if (name) localStorage.setItem(LS.NAME, name);
            if (account) localStorage.setItem(LS.ACCOUNT, account);
            if (mobile) localStorage.setItem(LS.MOBILE, mobile);
            if (userId) {
                localStorage.setItem('user', JSON.stringify({ userId: userId, username: name || userId }));
            }
        } catch (e) { /* 隐私模式 */ }
    }

    function verifySession(cb) {
        // ★ 2026-11-17：localStorage 缺失时回落 access_token cookie（同源会话）
        var token = currentToken();
        if (!token) { cb(false, 'no-token'); return; }
        /**
         * ★ 2026-09-17（浏览器实测修复）：登录门必须有**超时上界**。
         * 根因：本方法用裸 fetch 且无超时，而 `/api/v1/auth/session` 在依赖服务不可用时会**挂住不返回**
         * （实测：studio 重启后该端点 >20s 无响应且不报错）⇒ fetch 既不 resolve 也不 reject ⇒
         * `cb` 永不回调 ⇒ `startApp()` 永不执行 ⇒ **整页空白**（只剩被隐藏的 loading 遮罩，
         * 控制台无任何报错，业务人员完全无从判断）。这里复用既有 catch 的降级口径
         * （`network-degraded` 放行）给一个 8s 上界，避免"后端慢 = 页面白屏"。
         */
        var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        var timer = null;
        if (ctrl) timer = setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, 8000);
        fetch('/api/v1/auth/session?access_token=' + encodeURIComponent(token),
              ctrl ? { credentials: 'same-origin', signal: ctrl.signal } : { credentials: 'same-origin' })
            .then(function (r) { if (timer) clearTimeout(timer); return r.json(); })
            .then(function (result) {
                // ★ 兼容三种响应形态（与 login.js isAuthPayloadOk 口径一致）
                var payloadOk = result && (result.status === 'success' || result.success === true || result.code === 200);
                var ok = payloadOk && result.data && result.data.authenticated;
                if (ok) {
                    clearAutoSsoFlag();
                    syncIdentity(result.data);
                    // ★ 2026-11-17：cookie-only 会话校验通过后回填 localStorage，避免下一次 hasToken() 再判空
                    try {
                        if (!localStorage.getItem(LS.TOKEN)) { localStorage.setItem(LS.TOKEN, token); }
                    } catch (e) { /* 隐私模式 */ }
                }
                cb(!!ok, ok ? '' : 'expired');
            })
            .catch(function () { if (timer) clearTimeout(timer); cb(true, 'network-degraded'); });
    }

    function start() {
        // ★ 2026-09-22：先等钉钉 SSO 兑换落地，再走登录门 —— 否则 code 刚落页就被
        //   verifySession 判为「无 token」而 gotoLogin()，形成"认证通过却回登录页"。
        ssoReady.then(startAfterSso, startAfterSso);
    }

    /**
     * ★ 2026-09-23 智能体准入门（普通人员只有业务单据功能）。
     *
     * <p>规则：在册财务人员（{@code fc_person_auth}，手机号口径 = 钉钉 {@code account}/{@code mobile}）
     * → 放行进入智能体；其余钉钉用户 → 跳 {@code /expense-mobile/index.html}（员工业务单据填报）。</p>
     *
     * <p><b>不锁死</b>：本门只做**页面入口分流**，不参与任何 API 鉴权（{@code /api/**} 仍按 token 验证）；
     * 准入查询失败/超时一律放行，避免因配置或网络问题把在册人员挡在门外。</p>
     */
    /** 原「智能体准入口」实现（重命名，逻辑未改）—— 见 {@link agentGate} 的放行前置。 */
    function runAgentGate(cb) {
        var identity = '';
        // ★ 2026-09-28：**手机号优先** —— 钉钉扫码签发的 account/personId 是 org 的 UUID，
        //   与 fc_person_auth（手机号口径）永远对不上；用后端补齐的手机号做准入判定。
        try { identity = localStorage.getItem(LS.MOBILE) || localStorage.getItem(LS.ACCOUNT) || ''; } catch (e) { /* ignore */ }
        var done = false;
        var pass = function (allowed, reason, entryUrl) {
                if (done) return;
                done = true;
                // ★ 2026-09-30：账号级入口覆盖（fc_kv: finance.entry.override.<手机号>）—— 落到指定系统，如测试系统
                //   同宿主保护：目标与当前页面同源时不再跳（否则若测试实例也配了 override，会自跳成死循环）
                if (entryUrl) {
                    if (entryUrl.indexOf(window.location.origin) === 0) {
                        console.info('[ChatNext.Boot] 入口覆盖与当前站点同源，忽略: ' + entryUrl);
                    } else {
                        console.info('[ChatNext.Boot] 账号级入口覆盖 → ' + entryUrl);
                        window.location.href = entryUrl;
                        return;
                    }
                }
                if (!allowed) {
                    // ★ 2026-10-03（缺陷修复）：**存在显式 back 时优先回 back**。
                    //   原实现无条件硬跳 /expense-mobile/index.html —— 实测「登录页带
                    //   back=/desktop-chat.html → 账号密码登录成功 → 却被送去员工业务单据页」，
                    //   back 被丢弃（用户故事 US-1b 失败）。
                    //   仅对**显式携带 back 参数**（本地登录/深链回跳）生效；钉钉扫码自然进入
                    //   不带 back，行为与原来一致（仍去业务单据页），不影响生产分流口径。
                    var back = '';
                    try {
                        var m = /[?&]back=([^&]+)/.exec(window.location.search);
                        if (m) { back = decodeURIComponent(m[1]); }
                    } catch (e) { /* ignore */ }
                    if (back && back.indexOf('/') === 0) {
                        console.info('[ChatNext.Boot] 非财务人员，但存在 back → 回跳: ' + back);
                        window.location.href = back;
                        return;
                    }
                    console.info('[ChatNext.Boot] 非财务人员 → 跳转业务单据功能: ' + reason);
                    window.location.href = '/expense-mobile/index.html';
                    return;
                }
                if (cb) cb();
            };
        try {
            /**
             * ★ 2026-09-26 修复：**非 2xx 与异常响应形态都必须放行**（与本节注释的
             *   "准入查询失败/超时一律放行"一致）。
             *
             * 缺陷（浏览器实测，本机未装载财务模块时）：端点缺失返回 404 且**响应体是 JSON**
             *   （Spring 默认错误体 `{status:404,error:"Not Found",path:...}`）⇒ 原实现
             *   `r.json()` 成功、`res.allowed` 为 undefined ⇒ `pass(false)` ⇒ 把用户
             *   **误判为"非财务人员"** 并重定向到 `/expense-mobile/index.html`，
             *   整个智能体页（含流程工作台）完全打不开。原 catch 只兜住"解析失败/网络错误"，
             *   对"HTTP 层失败但响应体可解析"这一常见形态是盲区。
             */
            fetch('/api/finance/config/agent-access?mobile=' + encodeURIComponent(identity),
                  { credentials: 'same-origin' })
                .then(function (r) {
                    if (!r.ok) { pass(true, 'gate-http-' + r.status); return null; }
                    return r.json();
                })
                .then(function (res) {
                    if (res === null) return;                       // 已按 HTTP 失败放行
                    if (typeof (res && res.allowed) !== 'boolean') { // 响应形态异常 → 同样放行（不猜业务）
                        pass(true, 'gate-shape');
                        return;
                    }
                    pass(res.allowed, res.reason, res.entryUrl);
                })
                .catch(function () { pass(true, 'gate-error'); });
            setTimeout(function () { pass(true, 'gate-timeout'); }, 3000);
        } catch (e) {
            pass(true, 'gate-exception');
        }
    }

    /**
     * ★ 2026-10-03：**智能体准入门 + 本地放行前置**。
     *
     * <p>缺陷（US-1b 实测）：登录页带 {@code back=/desktop-chat.html} 登录成功后，
     * 仍被硬跳 {@code /expense-mobile/index.html} —— 因为登录页跳回时 back 参数已丢失，
     * 准入门无条件把"非财务人员"送去业务单据页。</p>
     *
     * <p>口径：**本地/联调实例**（{@code passwordLoginEnabled=true} 或 {@code devBypassSso=true}）
     * 直接放行；**生产**（两者皆 false）走原有 {@link runAgentGate} 分流，行为完全不变。</p>
     */
    /**
     * ★ 2026-10-09（剥离业务污染 R-1）：**财务准入门是否启用** —— 由入口 profile 自述。
     *
     * <p>为什么不用"入口是否是 finance"这类判断：入口身份的唯一权威是页面注入的
     * `CHATNEXT_PROFILE`（`desktop-chat.html?domain=` 装配链），内核不该再猜业务名。</p>
     */
    function financeGateEnabled() {
        var p = (typeof window !== 'undefined' && window.CHATNEXT_PROFILE) || null;
        return !!(p && p.agentGate === true);
    }

    function agentGate(cb) {
        // ★ 2026-10-09（剥离业务污染 R-1）：**财务准入门改为按 profile 启用（opt-in）**。
        //
        // 【缺陷】原实现对**全部入口无条件生效**：查 `/api/finance/config/agent-access`，非在册
        //   财务人员一律跳 `/expense-mobile/index.html` ⇒ codeAgent / 知识库 / 研发 / 工作台等入口
        //   对"非财务人员"直接打不开（现象是"被踢到员工业务单据页"，与入口能力毫无关系）。
        //
        // 【口径】只有显式声明 `CHATNEXT_PROFILE.agentGate === true` 的入口才走该分流
        //   （当前 = 财务入口 profiles/finance-agent.js）；其余入口直接放行，不做任何财务判定。
        //   注：`Boot.guard()`（workbench 形态）同样收敛于此，口径一致。
        if (!financeGateEnabled()) {
            console.info('[ChatNext.Boot] 本入口未启用财务准入门（profile.agentGate !== true）→ 直接放行');
            if (cb) cb();
            return;
        }
        authCapabilities().then(function (d) {
            if (d.passwordLoginEnabled === true || d.devBypassSso === true) {
                console.info('[ChatNext.Boot] 本地/联调实例（passwordLogin 可用或开发免登）→ 跳过智能体准入门');
                if (cb) { cb(); }
                return;
            }
            runAgentGate(cb);
        });
    }

    /**
     * ★ 2026-10-19 P0：加载当前主体的有效 Grant，供欢迎区快捷卡按域/操作/数据域过滤。
     *
     * <p>加载失败时把 `__AUTHZ_GRANTS` 置 null（表示"未知"），欢迎区按兼容口径**不隐藏**卡片；
     * 工具级 PEP 仍会在执行时兜底拒绝，避免前端异常导致功能不可用。</p>
     */
    function loadAuthz(done) {
        fetch('/api/studio/authz/me', { credentials: 'same-origin' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (j) {
                var d = (j && j.data) ? j.data : (j || {});
                window.__AUTHZ_SUPER = !!(d && d.superAdmin);
                window.__AUTHZ_GRANTS = (d && d.grants) ? d.grants : null;
                console.log('[ChatNext.Boot] 授权快照已加载: super=' + window.__AUTHZ_SUPER
                    + ', grants=' + (window.__AUTHZ_GRANTS ? window.__AUTHZ_GRANTS.length : 'unknown'));
                done();
            })
            .catch(function (e) {
                window.__AUTHZ_SUPER = false;
                window.__AUTHZ_GRANTS = null;
                console.warn('[ChatNext.Boot] 授权快照加载失败（快捷卡不隐藏）: ' + (e && e.message));
                done();
            });
    }

    function startAfterSso() {
        // ★ 2026-10-19：返回用户先同步 cookie，避免 /entries 仍按匿名态判定
        syncTokenCookie();
        if (typeof ChatNext === 'undefined' || !ChatNext.App) {
            hideLoading();
            var bar = document.getElementById('fa-errbar');
            if (bar) { bar.className = 'show'; bar.textContent = '【ChatNext】新架构资源未加载（请检查 /shared/chatnext-base/ 资源）'; }
            console.error('[ChatNext.Boot] ChatNext 未定义');
            return;
        }
        verifySession(function (ok, reason) {
            if (!ok) {
                hideLoading();
                // ★ 2026-09-23：钉钉深链打开时先自动 SSO（避免"点链接跳登录页"），失败才回登录页
                // ★ 2026-10-02：改走 onUnauthenticated —— 服务端关闭 SSO 时不跳外网
                if (reason === 'expired' || reason === 'no-token') onUnauthenticated(reason);
                return;
            }
            scheduleTokenRenew();
            // ★ 2026-09-23：登录有效后再过「智能体准入门」（非财务人员 → 业务单据页）
            agentGate(function () {
                loadAuthz(function () {
                    var app = new ChatNext.App();
                    try {
                        app.start();
                        // ★ 2026-09-23：深链（钉钉消息）打开时定位到目标会话
                        openDeepLinkConversation(app);
                        // ★ 2026-10-24：A2A 失败「转交技术智能体」→ 技术报告预填入输入框
                        applyPrefill(app);
                        hideLoading();
                        console.log('[ChatNext.Boot] 新架构启动完成');
                    } catch (e) {
                        hideLoading();
                        console.error('[ChatNext.Boot] 启动失败', e);
                        var bar = document.getElementById('fa-errbar');
                        if (bar) { bar.className = 'show'; bar.textContent = '【ChatNext】启动失败：' + (e && e.message); }
                    }
                });
            });
        });
    }

    /**
     * ★ M-2(2026-09-16)：导出「登录门 + 身份同步」供**不走 App.js** 的页面形态复用。
     *
     * 背景：Boot.js 原本只在「完整工作台」链路里工作（自动 `start()` 且强依赖 `ChatNext.App`）。
     *   新形态 `layout:'workbench'`（bpm-workbench.html）不用 App.js，但仍需要同一套
     *   ①未登录跳转 ②会话校验 ③org 权威身份回写（`ooder.*` / `localStorage['user']`）。
     *   这里把这三点作为唯一实现导出，**不在页面里复制一份**（避免登录门口径漂移）。
     *
     * `Boot.guard(cb)`：会话有效 → `cb(true)`；缺 token / 会话失效 → 跳登录并 `cb(false, reason)`。
     */
    window.ChatNext = window.ChatNext || {};
    window.ChatNext.Boot = {
        guard: function (cb) {
            // ★ 2026-10-19：返回用户先同步 cookie（/api/** PEP 端点只认 access_token cookie）
            syncTokenCookie();
            // ★ 2026-09-22：与 start() 同口径 —— 先完成钉钉 SSO 兑换再判会话
            ssoReady.then(function () {
                verifySession(function (ok, reason) {
                    if (ok) {
                        // ★ 2026-09-23：同样过「智能体准入门」（非财务人员 → 业务单据页，不回调 cb）
                        agentGate(function () { if (cb) cb(true); });
                        return;
                    }
                    if (reason === 'expired' || reason === 'no-token') onUnauthenticated(reason);
                    if (cb) cb(false, reason);
                });
            });
        },
        hasToken: hasToken,
        gotoLogin: gotoLogin,
        /** ★ 2026-09-23：深链会话定位（供 workbench 等非 App.js 页面复用） */
        openDeepLinkConversation: openDeepLinkConversation,
        /** 钉钉 SSO 兑换 Promise（供需要等待身份的页面复用；无 code 时已 resolve(false)） */
        ssoReady: ssoReady
    };

    /**
     * ★ M-2/M-3(2026-09-16)：自动启动条件 = 页面**未声明手动引导** 且 完整工作台在场。
     *
     * 背景：自动 `start()` 内部 `new ChatNext.App()` **不传 options** → 页面拿不到
     *   `context()` / `onConversationChange()` 等页面级钩子，也无法在 App 之外挂画布/流程树。
     *   因此非「默认布局 + 无页面级装配需求」的页面（如 `bpm-workbench.html` 的 workbench 布局）
     *   必须显式引导：页面在 `<head>` 里置 `window.CHATNEXT_BOOT_MANUAL = true`，
     *   随后自行 `new ChatNext.App({...}).start()`；登录门仍复用 `ChatNext.Boot.guard`。
     *   ⚠ 若不置该标志，本页会与本自动启动**重复装配两份 App**（表现为对话区/输入框成双、双份 SSE 连接）。
     */
    var manualBoot = !!window.CHATNEXT_BOOT_MANUAL;
    if (!manualBoot && window.ChatNext && window.ChatNext.App) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
        else start();
    }
})();
