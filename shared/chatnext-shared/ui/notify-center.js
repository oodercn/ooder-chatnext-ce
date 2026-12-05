/**
 * chatnext-shared/ui/notify-center.js — 通知中心（铃铛 + 未读角标 + 下拉面板）
 *
 * 定位：A 层通用组件，不含任何业务语义。数据由宿主注入，跳转/已读由宿主回调。
 *
 * 用法：
 *   var center = new ChatNext.NotifyCenter({
 *     title: '消息通知',
 *     empty: '暂无消息通知',
 *     onOpen: function (item) { ... },          // item.ref 由宿主定义
 *     onMarkAllRead: function () { ... }
 *   });
 *   center.mount(document.getElementById('bell'));
 *   center.setItems([{id, type, title, text, ts, unreadCount, ref}]);
 *
 * 约束：纯 DOM 自建，不使用原生 alert/confirm；面板 Portal 到 body，Esc/外部点击收起。
 *
 * @since 1.0.0 (2026-11-17)
 */
(function (global) {
  'use strict';

  var CN = global.ChatNext = global.ChatNext || {};
  var VERSION = '1.0.0';
  var PANEL_WIDTH = 320;
  var MAX_ITEMS = 100;

  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function pad(n) { return String(n).length < 2 ? '0' + n : String(n); }

  function fmt(ts) {
    if (!ts) return '';
    var d = typeof ts === 'number' ? new Date(ts) : new Date(String(ts).replace(' ', 'T'));
    if (isNaN(d.getTime())) return String(ts);
    var now = new Date();
    var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    return d.toDateString() === now.toDateString() ? hm : (pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + hm);
  }

  function NotifyCenter(opts) {
    opts = opts || {};
    this._items = [];
    this._open = false;
    this._bound = false;
    this._el = null;
    this._badge = null;
    this._panel = null;
    this.title = opts.title || '通知';
    this.empty = opts.empty || '暂无通知';
    this.onOpen = typeof opts.onOpen === 'function' ? opts.onOpen : null;
    this.onMarkAllRead = typeof opts.onMarkAllRead === 'function' ? opts.onMarkAllRead : null;
  }

  /** 绑定触发按钮（铃铛），幂等：重复调用只换 trigger。 */
  NotifyCenter.prototype.mount = function (trigger) {
    var self = this;
    if (!trigger) return this;
    this._el = trigger;
    trigger.setAttribute('aria-haspopup', 'true');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('hidden');
    if (!trigger.dataset.cncBound) {
      trigger.dataset.cncBound = '1';
      trigger.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        self.toggle();
      });
    }
    if (!this._badge) {
      var b = document.createElement('span');
      b.className = 'cnc-badge';
      b.style.display = 'none';
      trigger.appendChild(b);
      this._badge = b;
    }
    if (!this._panel) {
      var p = document.createElement('div');
      p.className = 'cnc-panel';
      p.setAttribute('role', 'dialog');
      p.setAttribute('aria-label', this.title);
      p.setAttribute('data-open', '0');
      p.addEventListener('click', function (e) {
        var t = e.target;
        if (t && t.closest && t.closest('[data-cnc-act="readall"]')) { self.markAllRead(); return; }
        var it = t && t.closest ? t.closest('[data-cnc-idx]') : null;
        if (it) self._activate(parseInt(it.getAttribute('data-cnc-idx'), 10));
      });
      document.body.appendChild(p);
      this._panel = p;
    }
    if (!this._bound) {
      this._bound = true;
      document.addEventListener('click', function (ev) {
        if (!self._open) return;
        var path = ev.composedPath ? ev.composedPath() : [];
        if (path.indexOf(self._el) !== -1 || path.indexOf(self._panel) !== -1) return;
        if (self._el && self._el.contains(ev.target)) return;
        if (self._panel && self._panel.contains(ev.target)) return;
        self.close();
      });
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && self._open) self.close();
      });
      window.addEventListener('resize', function () { if (self._open) self._place(); });
    }
    this.render();
    this._syncBadge();
    return this;
  };

  /** 整体替换列表（轮询/首屏加载用），按 id 去重并截断。 */
  NotifyCenter.prototype.setItems = function (items) {
    var seen = {};
    var out = [];
    (items || []).forEach(function (it) {
      if (!it) return;
      var id = it.id === undefined || it.id === null ? '' : String(it.id);
      if (id && seen[id]) return;
      if (id) seen[id] = 1;
      out.push(it);
      if (out.length >= MAX_ITEMS) return;
    });
    this._items = out;
    if (this._panel) this.render();
    this._syncBadge();
    return this;
  };

  /** 追加一条（SSE/实时事件用），按 id 去重。 */
  NotifyCenter.prototype.push = function (item) {
    if (!item) return this;
    var id = item.id === undefined || item.id === null ? '' : String(item.id);
    if (id) {
      for (var i = 0; i < this._items.length; i++) {
        if (String(this._items[i].id) === id) return this;
      }
    }
    this._items.unshift(item);
    if (this._items.length > MAX_ITEMS) this._items.length = MAX_ITEMS;
    if (this._panel) this.render();
    this._syncBadge();
    return this;
  };

  NotifyCenter.prototype.setEmpty = function (msg) {
    this.empty = msg || '暂无通知';
    if (this._panel) this.render();
    return this;
  };

  NotifyCenter.prototype.unread = function () {
    var n = 0;
    for (var i = 0; i < this._items.length; i++) {
      n += Number(this._items[i].unreadCount || 0) || 0;
    }
    return n;
  };

  NotifyCenter.prototype.markAllRead = function (silent) {
    for (var i = 0; i < this._items.length; i++) this._items[i].unreadCount = 0;
    this.render();
    this._syncBadge();
    if (!silent && this.onMarkAllRead) {
      try { this.onMarkAllRead(this._items.slice()); } catch (e) { /* 业务失败不影响本地已读 */ }
    }
    return this;
  };

  NotifyCenter.prototype._activate = function (idx) {
    var it = this._items[idx];
    if (!it) return this;
    if (Number(it.unreadCount || 0) > 0) {
      it.unreadCount = 0;
      this.render();
      this._syncBadge();
    }
    this.close();
    if (it.ref && this.onOpen) {
      try { this.onOpen(it.ref, it); } catch (e) { /* 跳转失败不影响面板 */ }
    }
    return this;
  };

  NotifyCenter.prototype._syncBadge = function () {
    if (!this._badge) return this;
    var n = this.unread();
    this._badge.textContent = n > 99 ? '99+' : String(n);
    this._badge.style.display = n ? '' : 'none';
    if (this._el) this._el.setAttribute('data-unread', n ? '1' : '0');
    return this;
  };

  NotifyCenter.prototype.render = function () {
    if (!this._panel) return this;
    var self = this;
    var html = '<div class="cnc-head"><span class="cnc-title">' + esc(this.title) + '</span>' +
      '<button type="button" class="cnc-readall" data-cnc-act="readall">全部已读</button></div>';
    if (!this._items.length) {
      html += '<div class="cnc-empty">' + esc(this.empty) + '</div>';
    } else {
      html += '<div class="cnc-list">';
      this._items.forEach(function (it, idx) {
        var unread = Number(it.unreadCount || 0) > 0;
        var title = it.title || '';
        var more = Number(it.total || 0) > 1 ? '（共 ' + it.total + ' 条）' : '';
        html += '<button type="button" class="cnc-item' + (unread ? ' unread' : '') + '"' +
          ' data-cnc-idx="' + idx + '"' +
          ' title="' + esc(title + more) + '">' +
          '<span class="cnc-dot" aria-hidden="true"></span>' +
          '<span class="cnc-body">' +
            '<span class="cnc-line"><span class="cnc-tt">' + esc(title) + esc(more) + '</span>' +
              '<span class="cnc-time">' + esc(fmt(it.ts)) + '</span></span>' +
            (it.text ? '<span class="cnc-text">' + esc(it.text) + '</span>' : '') +
          '</span>' +
          (unread ? '<span class="cnc-count">' + Number(it.unreadCount) + '</span>' : '') +
          '</button>';
      });
      html += '</div>';
    }
    this._panel.innerHTML = html;
    return this;
  };

  NotifyCenter.prototype._place = function () {
    if (!this._el || !this._panel) return this;
    var r = this._el.getBoundingClientRect();
    var w = Math.min(PANEL_WIDTH, window.innerWidth - 16);
    var left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
    var top = Math.round(r.bottom + 6);
    this._panel.style.width = w + 'px';
    this._panel.style.left = Math.round(left) + 'px';
    this._panel.style.top = top + 'px';
    this._panel.style.maxHeight = Math.max(160, window.innerHeight - top - 12) + 'px';
    return this;
  };

  NotifyCenter.prototype.toggle = function () { return this._open ? this.close() : this.open(); };

  NotifyCenter.prototype.open = function () {
    if (!this._panel) return this;
    this._open = true;
    this.render();
    this._place();
    this._panel.setAttribute('data-open', '1');
    if (this._el) {
      this._el.classList.add('active');
      this._el.setAttribute('aria-expanded', 'true');
    }
    return this;
  };

  NotifyCenter.prototype.close = function () {
    this._open = false;
    if (this._panel) this._panel.setAttribute('data-open', '0');
    if (this._el) {
      this._el.classList.remove('active');
      this._el.setAttribute('aria-expanded', 'false');
    }
    return this;
  };

  NotifyCenter.prototype.isOpen = function () { return this._open; };

  CN.NotifyCenter = NotifyCenter;

  if (CN.Plugins) {
    CN.Plugins.register('notify', {
      version: VERSION,
      defaultEnabled: true,
      create: function (opts) { return new NotifyCenter(opts); }
    });
  }
})(window);
