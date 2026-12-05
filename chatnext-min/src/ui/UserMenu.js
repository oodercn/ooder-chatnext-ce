/**
 * chatnext/ui/UserMenu.js — 顶栏用户区（P0 信息层级：切换用户 / 退出登录）
 *
 * 身份来源：localStorage ooder.*（由 /console/pages/login.html 登录后写入，Boot 启动校验一次）。
 * 约束：自建 DOM，禁止原生弹窗；Portal 到 body + fixed；外部点击 / Esc 收起（composedPath 判定来源）。
 */
(function (global) {
    'use strict';

    var LS = { TOKEN: 'ooder.token', USER_ID: 'ooder.userId', NAME: 'ooder.name', ACCOUNT: 'ooder.account', ROLE: 'ooder.role' };
    function read(k) { try { return global.localStorage.getItem(k) || ''; } catch (e) { return ''; } }

    function UserMenu() {
        this._open = false;
        this._bound = false;
        this._el = null;
        this._panel = null;
    }

    UserMenu.prototype.identity = function () {
        return {
            name: read(LS.NAME) || read(LS.ACCOUNT) || '未登录',
            account: read(LS.ACCOUNT),
            role: read(LS.ROLE),
            userId: read(LS.USER_ID)
        };
    };

    UserMenu.prototype.mount = function (trigger) {
        var self = this;
        if (!trigger) return this;
        this._el = trigger;
        trigger.addEventListener('click', function (e) { e.stopPropagation(); self._toggle(); });

        var p = document.createElement('div');
        p.className = 'cn-user-menu';
        p.setAttribute('data-open', '0');
        p.addEventListener('click', function (e) {
            var tg = e.target;
            if (!tg || !tg.closest) return;
            if (tg.closest('[data-act="switch"]')) { self._gotoLogin(); return; }
            if (tg.closest('[data-act="logout"]')) { self._logout(); }
        });
        document.body.appendChild(p);
        this._panel = p;

        if (!this._bound) {
            this._bound = true;
            var fromSelf = function (ev) {
                var path = ev.composedPath ? ev.composedPath() : null;
                if (path) {
                    if (path.indexOf(trigger) !== -1) return true;
                    if (path.indexOf(self._panel) !== -1) return true;
                }
                return !!(trigger.contains(ev.target) || self._panel.contains(ev.target));
            };
            document.addEventListener('click', function (ev) { if (self._open && !fromSelf(ev)) self._close(); });
            document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && self._open) self._close(); });
        }
        this._render();
        return this;
    };

    UserMenu.prototype._render = function () {
        if (!this._el || !this._panel) return this;
        var u = this.identity();
        var initial = u.name ? u.name.charAt(0).toUpperCase() : '?';
        var role = u.role === 'user' ? '' : u.role;
        this._el.innerHTML = '<span class="cn-user-avatar">' + this._esc(initial) + '</span>' +
            '<span class="cn-user-name">' + this._esc(u.name) + '</span>';
        this._panel.innerHTML =
            '<div class="cn-user-menu-head">' +
                '<span class="cn-user-avatar">' + this._esc(initial) + '</span>' +
                '<div class="cn-user-meta">' +
                    '<div class="cn-user-name">' + this._esc(u.name) + '</div>' +
                    '<div class="cn-user-sub">' + this._esc(u.account || '') +
                        (role ? ' · ' + this._esc(role) : '') + '</div>' +
                '</div>' +
            '</div>' +
            '<button class="cn-user-item" data-act="switch"><i class="ri-switch-user-line"></i>切换用户</button>' +
            '<button class="cn-user-item danger" data-act="logout"><i class="ri-logout-box-line"></i>退出登录</button>';
        return this;
    };

    UserMenu.prototype._toggle = function () { this._open ? this._close() : this._openPanel(); return this; };

    UserMenu.prototype._openPanel = function () {
        this._open = true;
        this._render();
        this._panel.setAttribute('data-open', '1');
        this._el.classList.add('active');
    };

    UserMenu.prototype._close = function () {
        this._open = false;
        if (this._panel) this._panel.setAttribute('data-open', '0');
        if (this._el) this._el.classList.remove('active');
        return this;
    };

    UserMenu.prototype._gotoLogin = function () {
        var back = encodeURIComponent(global.location.origin + global.location.pathname);
        global.location.href = '/console/pages/login.html?redirect=' + back;
    };

    UserMenu.prototype._logout = function () {
        // ★ P4(2026-09-13): 退出闭环 —— ① 调 /api/v1/auth/logout 注销 org 会话（权威源，
        //   X-Auth-Token 双载避免 cookie 先清导致后端无从定位会话）② 清 ooder.* 本地身份
        //   ③ 清 RAD Chat 身份（'user'）④ 清 access_token cookie ⑤ 跳登录页。
        //   此前仅清本地存储，org 会话仍有效 = "登出后 token 仍可用"。
        try {
            var token = global.localStorage.getItem(LS.TOKEN) || '';
            global.fetch('/api/v1/auth/logout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Auth-Token': token },
                body: '{}',
                credentials: 'same-origin'
            }).catch(function (e) {
                console.warn('[UserMenu] 登出 API 调用失败:', e);
            });
        } catch (e) {
            console.warn('[UserMenu] 登出请求构造失败:', e);
        }
        try {
            Object.keys(LS).forEach(function (k) { global.localStorage.removeItem(LS[k]); });
            global.localStorage.removeItem('ooder.systemCode');
            global.localStorage.removeItem('user'); // RAD Chat 面板身份
            document.cookie = 'access_token=; path=/; max-age=0';
        } catch (e) { /* 隐私模式 */ }
        this._gotoLogin();
    };

    UserMenu.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.UserMenu = UserMenu;
})(window);
