/**
 * chatnext/ui/NotifyCenter.js — 通知中心（P0：全局通知集中入口）
 *
 * 数据源（由 App 注入）：工作台 SSE（workbench.todo.created/updated/completed、scene_event、sg_message）。
 * 能力：铃铛 + 未读角标 + 下拉面板（Portal 到 body + fixed）+ 新待办 toast（受 SettingsPanel.newTodoToast 门控）。
 * 约束：自建 DOM，禁止原生弹窗；外部点击 / Esc 收起（composedPath 判定来源）。
 */
(function (global) {
    'use strict';

    function NotifyCenter() {
        this._items = [];
        this._unread = 0;
        this._open = false;
        this._bound = false;
        this._el = null;
        this._badge = null;
        this._panel = null;
    }

    NotifyCenter.prototype.mount = function (trigger) {
        var self = this;
        if (!trigger) return this;
        this._el = trigger;
        trigger.addEventListener('click', function (e) { e.stopPropagation(); self._toggle(); });

        var b = document.createElement('span');
        b.className = 'cn-notify-badge';
        b.style.display = 'none';
        trigger.appendChild(b);
        this._badge = b;

        var p = document.createElement('div');
        p.className = 'cn-notify-panel';
        p.setAttribute('data-open', '0');
        p.addEventListener('click', function (e) {
            var tg = e.target;
            if (!tg || !tg.closest) return;
            if (tg.closest('[data-act="readall"]')) { self.markAllRead(); return; }
            // ★ 2026-10-08 修复：通知条目此前**无任何点击处理**（用户实测「不可点击」）。
            var it = tg.closest('[data-notify-idx]');
            if (it) { self._openItem(parseInt(it.getAttribute('data-notify-idx'), 10)); return; }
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

    /** 推入一条通知（按 type|title|text 去重；type ∈ todo|invite|notice；ref = 跳转目标，如 conversationId） */
    NotifyCenter.prototype.push = function (type, title, text, ref) {
        var key = type + '|' + title + '|' + text;
        for (var i = 0; i < this._items.length; i++) {
            if (this._items[i].key === key) return this;
        }
        this._items.unshift({ key: key, type: type, title: title || '', text: text || '',
                              ref: ref || '', ts: Date.now(), read: false });
        if (this._items.length > 100) this._items.length = 100;
        this._unread++;
        this._render();
        this._syncBadge();
        return this;
    };

    /**
     * ★ 2026-10-08：点击单条通知 —— 标记已读 + 收起面板；带 ref 时经 {@link NotifyCenter#onOpen} 回调外部跳转。
     * 原实现条目**无点击处理**（用户实测「不可点击」），且 `push` 未携带 conversationId ⇒ 即便想跳转也无目标。
     */
    NotifyCenter.prototype._openItem = function (idx) {
        var it = this._items[idx];
        if (!it) return this;
        if (!it.read) {
            it.read = true;
            if (this._unread > 0) this._unread--;
        }
        this._render();
        this._syncBadge();
        this._close();
        if (it.ref && typeof this.onOpen === 'function') {
            try { this.onOpen(it.ref, it); } catch (e) { /* 跳转失败不影响通知中心 */ }
        }
        return this;
    };

    NotifyCenter.prototype.markAllRead = function () {
        for (var i = 0; i < this._items.length; i++) this._items[i].read = true;
        this._unread = 0;
        this._render();
        this._syncBadge();
        return this;
    };

    NotifyCenter.prototype._syncBadge = function () {
        if (!this._badge) return;
        this._badge.textContent = this._unread > 99 ? '99+' : String(this._unread);
        this._badge.style.display = this._unread ? '' : 'none';
    };

    NotifyCenter.prototype._render = function () {
        if (!this._panel) return this;
        var html = '<div class="cn-notify-head"><span class="cn-notify-title">通知</span>' +
            '<button class="cn-notify-readall" data-act="readall">全部已读</button></div>';
        if (!this._items.length) {
            html += '<div class="cn-notify-empty">暂无通知</div>';
        }
        var self = this;
        this._items.forEach(function (it, idx) {
            var icon = it.type === 'todo' ? 'ri-todo-line'
                : it.type === 'invite' ? 'ri-user-shared-line'
                : 'ri-notification-3-line';
            // ★ 2026-10-08：条目补 data-notify-idx + role/tabindex，使其**可点击/可键盘激活**（原为纯静态 div）
            html += '<div class="cn-notify-item' + (it.read ? ' read' : '') + '" data-notify-idx="' + idx + '"' +
                ' role="button" tabindex="0" title="' + self._esc(it.title + (it.text ? ' — ' + it.text : '')) + '">' +
                '<i class="' + icon + ' cn-notify-ic"></i>' +
                '<div class="cn-notify-body">' +
                    '<div class="cn-notify-line">' + self._esc(it.title) +
                        '<span class="cn-notify-time">' + self._fmt(it.ts) + '</span></div>' +
                    (it.text ? '<div class="cn-notify-text">' + self._esc(it.text) + '</div>' : '') +
                '</div></div>';
        });
        this._panel.innerHTML = html;
        return this;
    };

    NotifyCenter.prototype._fmt = function (ts) {
        var d = new Date(ts);
        var p = function (n) { return String(n).padStart(2, '0'); };
        return p(d.getHours()) + ':' + p(d.getMinutes());
    };

    NotifyCenter.prototype._toggle = function () { this._open ? this._close() : this._openPanel(); return this; };

    NotifyCenter.prototype._openPanel = function () {
        this._open = true;
        this._render();
        this._panel.setAttribute('data-open', '1');
        this._el.classList.add('active');
    };

    NotifyCenter.prototype._close = function () {
        this._open = false;
        if (this._panel) this._panel.setAttribute('data-open', '0');
        if (this._el) this._el.classList.remove('active');
        return this;
    };

    NotifyCenter.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.NotifyCenter = NotifyCenter;
})(window);
