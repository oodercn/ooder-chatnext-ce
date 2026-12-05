/**
 * chatnext/ui/SettingsPanel.js — 设置面板（P0：常用配置持久化）
 *
 * 持久化键：localStorage `cn.settings`（{ intensity, newTodoToast }）。
 *   - intensity：思考强度默认（flash/normal/height）→ 启动与变更时应用给 Composer/HumanStore
 *   - newTodoToast：新待办是否弹出 toast（通知中心始终记录，仅 toast 受此门控）
 * 主题切换复用 RAD.RadThemeToggle（window.RAD.setTheme）。
 * 约束：自建 DOM，禁止原生弹窗；外部点击 / Esc 收起（composedPath 判定来源）。
 */
(function (global) {
    'use strict';

    var SET_KEY = 'cn.settings';
    var DEFAULTS = { intensity: 'flash', newTodoToast: true };
    var INTENSITIES = [['flash', '快速'], ['normal', '标准'], ['height', '深度']];

    function read() {
        var o = {};
        try { o = JSON.parse(global.localStorage.getItem(SET_KEY) || '{}'); } catch (e) { o = {}; }
        var r = {};
        for (var k in DEFAULTS) r[k] = (o[k] === undefined || o[k] === null) ? DEFAULTS[k] : o[k];
        return r;
    }

    function SettingsPanel() {
        this._open = false;
        this._bound = false;
        this._el = null;
        this._panel = null;
        this.onChange = null;   // (key, value, all)
    }

    SettingsPanel.prototype.mount = function (trigger) {
        var self = this;
        if (!trigger) return this;
        this._el = trigger;
        trigger.addEventListener('click', function (e) { e.stopPropagation(); self._toggle(); });

        var p = document.createElement('div');
        p.className = 'cn-settings-panel';
        p.setAttribute('data-open', '0');
        p.addEventListener('click', function (e) {
            var tg = e.target;
            if (!tg || !tg.closest) return;
            if (tg.closest('[data-set="intensity"]')) {
                self._set('intensity', tg.closest('[data-set="intensity"]').getAttribute('data-val'));
                self._render();
                return;
            }
            if (tg.closest('[data-set="newTodoToast"]')) {
                self._set('newTodoToast', !self.get().newTodoToast);
                self._render();
                return;
            }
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
        return this;
    };

    SettingsPanel.prototype.get = function () { return read(); };

    SettingsPanel.prototype._set = function (k, v) {
        var o = read();
        o[k] = v;
        try { global.localStorage.setItem(SET_KEY, JSON.stringify(o)); } catch (e) { /* 隐私模式 */ }
        if (this.onChange) this.onChange(k, v, o);
        return this;
    };

    SettingsPanel.prototype._render = function () {
        if (!this._panel) return this;
        var s = this.get();
        var html = '<div class="cn-settings-head"><span class="cn-settings-title">设置</span></div>';
        // ★ 2026-10-08（用户要求）：**隐藏「思考强度（默认）快速/标准/深度」整行**。
        //   内部仍保留 DEFAULTS.intensity='flash' 并照常下发给 Composer/HumanStore，
        //   仅移除用户可见的选择项（不再暴露 flash/normal/height 三档）。
        html += '<div class="cn-settings-row"><span class="cn-settings-label">新待办通知</span>' +
            '<button class="cn-settings-toggle' + (s.newTodoToast ? ' on' : '') + '" data-set="newTodoToast">' +
            '<span class="cn-settings-toggle-knob"></span></button></div>';
        this._panel.innerHTML = html;
        return this;
    };

    SettingsPanel.prototype._toggle = function () { this._open ? this._close() : this._openPanel(); return this; };

    SettingsPanel.prototype._openPanel = function () {
        this._open = true;
        this._render();
        this._panel.setAttribute('data-open', '1');
        this._el.classList.add('active');
    };

    SettingsPanel.prototype._close = function () {
        this._open = false;
        if (this._panel) this._panel.setAttribute('data-open', '0');
        if (this._el) this._el.classList.remove('active');
        return this;
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.SettingsPanel = SettingsPanel;
})(window);
