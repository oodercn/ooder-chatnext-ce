/**
 * chatnext-shared/composer/mention.js — `@` 提及组件（零依赖，聊天输入框通用）
 *
 * 来源：chatnext `ui/Composer.js` 的 @ 交互（候选检测/键盘/定位/最长匹配）
 *       + EDU 门户的静态回退修复（候选未加载时直接键入 @名称 仍可识别）
 *       + pendingMentions（发送失败重试时不丢已绑定对象）。
 *
 * 用法：
 *   var m = ChatNextMention.bind(textarea, {
 *     classPrefix: 'edu',                 // 样式前缀（默认 edu；chatnext 可传 cn）
 *     items: [{type:'agent', id:'...', name:'学情小助手', sub:'...'}],
 *     load: function (cb) { cb(items); }, // 异步候选（可选）
 *     onSend: function (mentions, inst) {} // Enter 发送（Shift+Enter 换行；IME 组合期不触发）
 *   });
 *   m.mentions();              // 从当前文本回读提及对象（含静态回退）
 *   m.setPending(ms) / m.takePending();  // 发送失败后暂存/取回绑定
 *   m.invalidate();            // 切换会话后清空候选缓存，下次输入重新加载
 *   ChatNextMention.highlight(text, items, 'edu');
 *
 * @since 1.0.0 (2026-11-17)
 */
(function (global) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function Mention(ta, opts) {
    this.ta = ta;
    this.o = opts || {};
    this.prefix = this.o.classPrefix || 'edu';
    this.st = { open: false, idx: 0, start: -1, query: '', items: [], all: null, loading: false, wait: null };
    this.pop = null;
    this._pending = null;
    this._bind();
  }

  Mention.prototype._cls = function (name) {
    return this.prefix + '-mention-' + name;
  };

  Mention.prototype._bind = function () {
    var self = this, ta = this.ta;
    // bindKeys=false：宿主（如 chatnext Composer）自行处理键盘，避免面板按键被双重消费
    if (this.o.bindKeys !== false) {
      ta.addEventListener('keydown', function (e) {
        if (self._key(e)) return;                        // 面板优先吃掉按键
        if (e.key === 'Enter' && !e.shiftKey) {
          if (e.isComposing) return;                     // 中文输入法确认，不误发
          e.preventDefault();
          if (self.o.onSend) self.o.onSend(self.mentions(ta.value), self);
        }
      });
    }
    ta.addEventListener('input', function () { self._autoHeight(); self._input(); });
    ta.addEventListener('click', function () { self._input(); });
    ta.addEventListener('keyup', function (e) {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) >= 0) self._input();
    });
    document.addEventListener('click', function (e) {
      if (!self.st.open) return;
      if ((self.pop && self.pop.contains(e.target)) || ta.contains(e.target)) return;
      self.close();
    });
    window.addEventListener('resize', function () { if (self.st.open) self._position(); });
    window.addEventListener('scroll', function () { if (self.st.open) self._position(); }, true);
  };

  Mention.prototype._autoHeight = function () {
    var ta = this.ta;
    ta.style.height = 'auto';
    ta.style.height = Math.min(120, ta.scrollHeight) + 'px';
  };

  /** 光标处 `@查询词` 检测：@ 前必须是行首/空白；查询词遇空白或中文标点即结束 */
  Mention.prototype._input = function () {
    var v = this.ta.value || '';
    var pos = this.ta.selectionStart == null ? v.length : this.ta.selectionStart;
    var at = v.lastIndexOf('@', pos - 1);
    if (at < 0) return this.close();
    var before = at > 0 ? v.charAt(at - 1) : '';
    if (before && /[A-Za-z0-9_]/.test(before)) return this.close();   // 邮箱/英文词内不触发
    var q = v.slice(at + 1, pos);
    if (/[\s\n，。！？；：、,.;:!?]/.test(q) || q.length > 24) return this.close();
    this.st.start = at;
    this.st.query = q;
    var self = this;
    this._load(function () { self._render(); });
    return this;
  };

  /** 候选源：opts.load(cb) 异步提供；已加载则直接复用（invalidate() 可清缓存） */
  Mention.prototype._load = function (cb) {
    var st = this.st;
    if (st.all) { cb(); return this; }
    if (st.loading) { st.wait = cb; return this; }
    st.loading = true;
    var done = function (items) {
      st.all = items || [];
      st.loading = false;
      var w = st.wait; st.wait = null;
      cb();
      if (w) w();
    };
    if (typeof this.o.load === 'function') {
      try {
        this.o.load(done);
      } catch (e) { done([]); }
    } else {
      done(this.o.items || []);
    }
    return this;
  };

  Mention.prototype._popEnsure = function () {
    if (this.pop) return this.pop;
    var d = document.createElement('div');
    d.className = this._cls('pop');
    d.setAttribute('data-open', '0');
    d.setAttribute('role', 'listbox');
    document.body.appendChild(d);
    var self = this;
    d.addEventListener('mousedown', function (e) { e.preventDefault(); });   // 保持输入框焦点
    d.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-mi]');
      if (b) self._pick(parseInt(b.getAttribute('data-mi'), 10));
    });
    this.pop = d;
    return d;
  };

  Mention.prototype._render = function () {
    if (this.st.start < 0) return this;
    var st = this.st;
    var q = (st.query || '').toLowerCase();
    var seen = {}, items = [];
    (st.all || []).forEach(function (c) {
      var key = c.name + '|' + c.id;
      if (seen[key]) return;
      var hay = (c.name + ' ' + c.id + ' ' + (c.sub || '')).toLowerCase();
      if (q && hay.indexOf(q) < 0) return;
      seen[key] = 1;
      items.push(c);
    });
    items = items.slice(0, 12);
    st.items = items;
    st.idx = items.length ? (st.idx < 0 || st.idx >= items.length ? 0 : st.idx) : -1;

    var html = '<div class="' + this._cls('head') + '">@ 选择对象'
      + (q ? ' · “' + esc(st.query) + '”' : '') + '</div>';
    if (!items.length) {
      html += '<div class="' + this._cls('empty') + '">未匹配到可提及对象</div>';
    } else {
      var self = this;
      items.forEach(function (it, i) {
        html += '<button type="button" role="option" aria-selected="' + (i === st.idx) + '"'
          + ' class="' + self._cls('item') + (i === st.idx ? ' active' : '') + '" data-mi="' + i + '"'
          + ' title="' + esc(it.name + ' · ' + it.id) + '">'
          + '<span class="' + self._cls('name') + '">@' + esc(it.name) + '</span>'
          + '<span class="' + self._cls('badge') + '">' + esc(it.type === 'agent' ? '助手' : '人员') + '</span>'
          + (it.sub ? '<span class="' + self._cls('sub') + '">' + esc(it.sub) + '</span>' : '')
          + '</button>';
      });
    }
    var pop = this._popEnsure();
    pop.innerHTML = html;
    st.open = true;
    pop.setAttribute('data-open', '1');
    this._position();
    return this;
  };

  Mention.prototype._position = function () {
    var ta = this.ta, pop = this.pop;
    if (!ta || !pop) return this;
    var r = ta.getBoundingClientRect();
    var w = Math.min(360, Math.max(240, r.width));
    pop.style.width = w + 'px';
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    pop.style.maxHeight = Math.min(240, Math.max(120, r.top - 16)) + 'px';
    var h = pop.offsetHeight || 0;
    var top = r.top - h - 6;
    if (top < 8) top = Math.min(window.innerHeight - h - 8, r.bottom + 6);
    pop.style.top = Math.max(8, top) + 'px';
    return this;
  };

  Mention.prototype._key = function (e) {
    var st = this.st;
    if (!st.open) return false;
    if (e.key === 'ArrowDown') {
      if (st.items.length) { st.idx = (st.idx + 1) % st.items.length; this._render(); }
      e.preventDefault(); return true;
    }
    if (e.key === 'ArrowUp') {
      if (st.items.length) { st.idx = (st.idx - 1 + st.items.length) % st.items.length; this._render(); }
      e.preventDefault(); return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      if (st.idx >= 0 && st.items[st.idx]) this._pick(st.idx);
      else this.close();
      e.preventDefault(); return true;
    }
    if (e.key === 'Escape') { this.close(); e.preventDefault(); return true; }
    return false;
  };

  Mention.prototype._pick = function (i) {
    var st = this.st, ta = this.ta, it = st.items[i];
    if (!ta || !it) return this;
    var v = ta.value || '';
    var pos = ta.selectionStart == null ? v.length : ta.selectionStart;
    var start = st.start >= 0 ? st.start : pos;
    var token = '@' + it.name + ' ';
    ta.value = v.slice(0, start) + token + v.slice(pos);
    var caret = start + token.length;
    try { ta.setSelectionRange(caret, caret); } catch (e) { /* ignore */ }
    this._autoHeight();
    ta.focus();
    this.close();
    return this;
  };

  Mention.prototype.close = function () {
    var st = this.st;
    st.open = false; st.idx = 0; st.start = -1; st.query = ''; st.items = [];
    if (this.pop) this.pop.setAttribute('data-open', '0');
    return this;
  };

  /** 从文本回读 @ 对象：最长名称优先 + 边界判定（防止 @A 误吃 @AB）；候选未加载时回退静态项 */
  Mention.prototype.mentions = function (text) {
    var t = text == null ? (this.ta.value || '') : text;
    var all = (this.st.all || this.o.items || []).slice().sort(function (a, b) {
      return String(b.name || '').length - String(a.name || '').length;
    });
    var out = [], seen = {};
    for (var i = 0; i < t.length; i++) {
      if (t.charAt(i) !== '@') continue;
      for (var k = 0; k < all.length; k++) {
        var c = all[k], name = String(c.name || '');
        if (!name || t.substr(i, name.length + 1) !== '@' + name) continue;
        var next = t.charAt(i + name.length + 1);
        if (next && /[A-Za-z0-9_\u4e00-\u9fa5]/.test(next)) continue;
        var key = c.type + '|' + c.id + '|' + name;
        if (!seen[key]) {
          seen[key] = 1;
          out.push({ type: c.type || 'user', id: c.id, name: name });
        }
        i += name.length;
        break;
      }
    }
    return out;
  };

  /** 发送失败后暂存已绑定对象；重试时优先取回，避免候选目录未加载导致绑定丢失 */
  Mention.prototype.setPending = function (mentions) {
    this._pending = (mentions && mentions.length) ? mentions.slice() : null;
    return this;
  };

  Mention.prototype.takePending = function () {
    var m = this._pending;
    this._pending = null;
    return m || [];
  };

  /** 切换会话/候选变更后清空缓存，下次输入重新加载 */
  Mention.prototype.invalidate = function () {
    this.st.all = null;
    return this;
  };

  /** 把文本中的 @名称 渲染为高亮 HTML（消息气泡用） */
  Mention.highlight = function (text, items, classPrefix) {
    var cls = classPrefix || 'edu';
    var html = esc(text);
    (items || []).slice().sort(function (a, b) {
      return String(b.name || '').length - String(a.name || '').length;
    }).forEach(function (it) {
      if (!it || !it.name) return;
      html = html.split('@' + esc(it.name))
        .join('<span class="' + cls + '-at">@' + esc(it.name) + '</span>');
    });
    return html;
  };

  Mention.bind = function (el, opts) { return el ? new Mention(el, opts) : null; };

  global.ChatNextMention = Mention;
  global.EduMention = Mention;   // 兼容存量页面命名，后续统一后移除

  if (global.ChatNext && global.ChatNext.Plugins) {
    global.ChatNext.Plugins.register('mention', {
      defaultEnabled: true,
      create: function () { return Mention; }
    });
  }
})(window);
