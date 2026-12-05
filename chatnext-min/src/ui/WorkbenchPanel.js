/**
 * chatnext/ui/WorkbenchPanel.js — 工作台待办 / 协同通知面板（G3-c 扩展）
 *
 * 防闪屏：待办按 `id` **键控复用**（只改文本/属性），通知只**尾部追加**（上限 50）；
 *         不提供 remove/re-parent 路径。
 * 约束：禁止原生弹窗。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';

    function WorkbenchPanel(container, options) {
        this.el = container;
        this.options = options || {};
        this._todos = {};        // id -> el
        this._todoBox = null;
        this._noticeBox = null;
        this._visible = false;
        this._init();
    }

    WorkbenchPanel.prototype._init = function () {
        if (!this.el || this.el.getAttribute('data-init') === '1') return;
        this.el.setAttribute('data-init', '1');
        this.el.innerHTML =
            '<div class="cn-wb-head"><i class="ri-layout-right-line"></i> 工作台待办 / 协同' +
              '<span class="cn-wb-stat"></span>' +
              '<span class="cn-wb-close" title="关闭">×</span></div>' +
            '<div class="cn-wb-todos"></div>' +
            '<div class="cn-wb-notices"></div>';
        this._todoBox = this.el.querySelector('.cn-wb-todos');
        this._noticeBox = this.el.querySelector('.cn-wb-notices');
        var self = this;
        var close = this.el.querySelector('.cn-wb-close');
        if (close) close.addEventListener('click', function () { self.hide(); });
    };

    WorkbenchPanel.prototype._hms = function (ts) {
        if (!ts) return '';
        var d = new Date(ts);
        var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
        return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
    };

    /** 待办键控 upsert（同 id 只改属性/文本，不重建、不重排） */
    WorkbenchPanel.prototype.todo = function (t) {
        if (!t || !t.id) return this;
        var el = this._todos[t.id];
        if (!el) {
            el = document.createElement('div');
            el.className = 'cn-wb-todo';
            el.setAttribute('data-id', t.id);
            el.innerHTML = '<span class="cn-wb-dot"></span>' +
                '<div class="cn-wb-main"><div class="cn-wb-title"></div>' +
                '<div class="cn-wb-meta"><span class="cn-wb-status"></span><span class="cn-wb-extra"></span></div></div>' +
                '<span class="cn-wb-cnt"></span>';
            this._todoBox.appendChild(el);          // 只尾部追加
            this._todos[t.id] = el;
        }
        var st = String(t.status || '').toUpperCase();
        if (el.getAttribute('data-status') !== st) el.setAttribute('data-status', st);
        this._text(el.querySelector('.cn-wb-title'), t.title || t.id);
        this._text(el.querySelector('.cn-wb-status'), st || '—');
        this._text(el.querySelector('.cn-wb-extra'),
            [t.sceneGroupId, t.assigneeId || t.targetAssigneeId, t.lastTitle].filter(Boolean).join(' · '));
        this._text(el.querySelector('.cn-wb-cnt'), t.events > 1 ? ('×' + t.events) : '');
        this._stat();
        return this;
    };

    /** 通知尾部追加（上限 50） */
    WorkbenchPanel.prototype.notice = function (n) {
        if (!this._noticeBox || !n) return this;
        var row = document.createElement('div');
        row.className = 'cn-wb-notice';
        row.setAttribute('data-type', n.type || '');
        row.innerHTML = '<span class="cn-wb-time"></span>' +
            '<span class="cn-wb-ntitle"></span><span class="cn-wb-ntext"></span>';
        var time = row.querySelector('.cn-wb-time');
        if (time) time.textContent = this._hms(n.at);
        var nt = row.querySelector('.cn-wb-ntitle');
        if (nt) nt.textContent = n.title || '';
        var nx = row.querySelector('.cn-wb-ntext');
        if (nx) {
            nx.textContent = [n.text, n.sceneGroupId, n.assignee ? ((n.assigneeType ? n.assigneeType + ':' : '') + n.assignee) : '', n.by]
                .filter(Boolean).join(' · ');
        }
        this._noticeBox.appendChild(row);
        while (this._noticeBox.children.length > 50) this._noticeBox.removeChild(this._noticeBox.firstChild);
        this._stat();
        return this;
    };

    WorkbenchPanel.prototype._text = function (el, v) {
        if (!el) return;
        var s = v == null ? '' : String(v);
        if (el.textContent !== s) el.textContent = s;
    };

    WorkbenchPanel.prototype._stat = function () {
        var ids = Object.keys(this._todos);
        var open = 0;
        for (var i = 0; i < ids.length; i++) {
            var st = String(this._todos[ids[i]].getAttribute('data-status') || '').toUpperCase();
            if (st !== 'COMPLETED' && st !== 'CANCELLED' && st !== 'REJECTED') open++;
        }
        var notices = this._noticeBox ? this._noticeBox.children.length : 0;
        var stat = this.el ? this.el.querySelector('.cn-wb-stat') : null;
        if (stat) stat.textContent = '待办 ' + ids.length + '（进行 ' + open + '）/ 通知 ' + notices;
        if (this.options.onCounts) this.options.onCounts({ todos: ids.length, open: open, notices: notices });
        return this;
    };

    WorkbenchPanel.prototype.show = function () {
        this._visible = true;
        if (this.el) this.el.style.display = 'block';
        return this;
    };
    WorkbenchPanel.prototype.hide = function () {
        this._visible = false;
        if (this.el) this.el.style.display = 'none';
        return this;
    };
    WorkbenchPanel.prototype.toggle = function () {
        return this._visible ? this.hide() : this.show();
    };
    WorkbenchPanel.prototype.visible = function () { return this._visible; };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.WorkbenchPanel = WorkbenchPanel;
})(window);
