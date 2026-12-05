/**
 * chatnext/core/StreamChannel.js — 流数据统一通道（对齐设计 §B4，★ R3-3 字符级背压）
 *
 * 目标：token / thinking / flow_tool_output 等多条并行流，收敛为同一通道：
 *   - **分道**：`channelId = processInstId:activityInstId:kind`
 *     → `kind` 参与分道，故 `thinking` 与 `token` **天然分离**（R3-2 据此渲染到不同容器）；
 *   - **批量**：同一通道的 chunk 合并为**一帧一次 DOM 写**（rAF；无 rAF 时退化为定时器）；
 *   - **背压（★ R3-3 修正）**：缓冲达到**字符上限（默认 32KB）**或**条数软上限**时，
 *     先 **合并冲刷已缓冲内容到 DOM**（不丢内容），再入队新 chunk。
 *     原实现"超过条数上限丢中间保首尾"会造成**静默文本缺失**（用户不可感知），已废弃；
 *     `dropped` 字段保留仅为统计兼容（正常路径恒为 0）。
 *   - **关闭/清理**：`close()` 前强制 flush；`prune()` 清理已关闭或长时间空闲的通道，
 *     防止长会话下 `_ch` 条目单调增长（原实现 close 后不删除条目）。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';

    var DEFAULT_MAX_CHARS = 32 * 1024;   // 单通道字符上限（约 32KB，一帧约 8000 汉字）
    var DEFAULT_SOFT_COUNT = 512;        // 单通道条数软上限（防极多微小 chunk 导致 join 开销）
    var DEFAULT_IDLE_MS = 10 * 60 * 1000; // prune 默认空闲阈值（10 分钟）

    function StreamChannel(options) {
        options = options || {};
        this._ch = {};                 // channelId -> {kind, buf[], chars, dropped, written, lastAt, closed}
        this._sink = options.sink || function () { };   // function(channelId, text, meta)
        this._maxChars = options.maxChars || DEFAULT_MAX_CHARS;
        this._softCount = options.softCount || DEFAULT_SOFT_COUNT;
        this._raf = null;
        this._flushMs = options.flushMs || 0;           // 0 = 纯 rAF
        this._timer = null;
        this._stats = { pushed: 0, flushed: 0, dropped: 0, frames: 0, overflows: 0 };
    }

    StreamChannel.prototype._ensure = function (channelId, kind) {
        return this._ch[channelId] = this._ch[channelId] ||
            { kind: kind || 'token', buf: [], chars: 0, dropped: 0, written: 0, lastAt: 0, closed: false };
    };

    /** 写入一段流数据（★ R3-3：超限先合并冲刷，不丢内容） */
    StreamChannel.prototype.push = function (channelId, text, kind) {
        if (!channelId || text == null) return this;
        var c = this._ensure(channelId, kind);
        if (c.closed) return this;
        var s = String(text);
        // ★ 背压：达字符/条数上限 → 先把已缓冲内容合并落到 DOM（不丢），再收新 chunk
        if (c.chars > 0 && (c.chars + s.length > this._maxChars || c.buf.length >= this._softCount)) {
            this._stats.overflows++;
            this._flushChannel(c, channelId);
        }
        c.buf.push(s);
        c.chars += s.length;
        c.lastAt = Date.now();
        this._stats.pushed++;
        this._schedule();
        return this;
    };

    StreamChannel.prototype._schedule = function () {
        var self = this;
        if (this._timer) return;
        if (typeof global.requestAnimationFrame === 'function') {
            if (this._raf) return;
            this._raf = global.requestAnimationFrame(function () { self._raf = null; self.flush(); });
        } else {
            this._timer = setTimeout(function () { self._timer = null; self.flush(); }, this._flushMs || 16);
        }
    };

    /** 单通道合并冲刷（一帧一次写入） */
    StreamChannel.prototype._flushChannel = function (c, id) {
        if (!c || !c.buf.length) return 0;
        var text = c.buf.join('');
        var n = text.length;
        c.buf.length = 0;
        c.chars = 0;
        c.written += n;
        this._stats.frames++;
        this._stats.flushed++;
        try { this._sink(id, text, { kind: c.kind, dropped: c.dropped }); }
        catch (e) { try { console.error('[ChatNext.StreamChannel] sink error', e); } catch (x) { /* ignore */ } }
        return n;
    };

    /** 立即冲刷所有通道（一帧一次写入） */
    StreamChannel.prototype.flush = function () {
        var self = this;
        Object.keys(this._ch).forEach(function (id) { self._flushChannel(self._ch[id], id); });
        return this;
    };

    /** 关闭通道（先 flush）；purge=true 时同时移除条目（默认 true，避免泄漏） */
    StreamChannel.prototype.close = function (channelId, purge) {
        var c = this._ch[channelId];
        if (!c) return this;
        this._flushChannel(c, channelId);
        c.closed = true;
        if (purge !== false) delete this._ch[channelId];
        return this;
    };

    StreamChannel.prototype.closeAll = function () {
        var self = this;
        Object.keys(this._ch).forEach(function (id) { self.close(id, false); });
        return this;
    };

    /**
     * ★ R3-3：清理通道，防长会话内存单调增长
     * 删除「已关闭」或「空闲超过 idleMs」的通道（活跃通道不受影响 → 与多会话并行流式兼容）
     * @returns {number} 清理数量
     */
    StreamChannel.prototype.prune = function (idleMs) {
        var self = this;
        var t = Date.now() - (idleMs || DEFAULT_IDLE_MS);
        var n = 0;
        Object.keys(this._ch).forEach(function (id) {
            var c = self._ch[id];
            if (c.closed || (c.lastAt && c.lastAt < t)) { delete self._ch[id]; n++; }
        });
        if (n) console.info('[ChatNext.StreamChannel] prune: 清理通道 ' + n + ' 个');
        return n;
    };

    StreamChannel.prototype.stat = function () {
        var out = {
            pushed: this._stats.pushed, dropped: this._stats.dropped,
            frames: this._stats.frames, overflows: this._stats.overflows, channels: {}
        };
        var self = this;
        Object.keys(this._ch).forEach(function (id) {
            out.channels[id] = {
                written: self._ch[id].written, dropped: self._ch[id].dropped,
                chars: self._ch[id].chars, closed: self._ch[id].closed
            };
        });
        return out;
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.StreamChannel = StreamChannel;
})(window);
