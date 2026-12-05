/**
 * chatnext/ui/CheckpointPanel.js — 检查点面板（R2-7 上下文快照的创建 / 列表 / 恢复）
 *
 * 背景（重要）：
 *   旧架构的**前端**检查点功能已于 2026-07-25 移除（`RAD.ftl#L228`：
 *   「NlpChatInlineTimeline.js 已移除（执行时间线功能无业务价值，且 _bindCheckpointContextMenus 存在 TypeError）」，
 *   残留文件 `RAD/NlpChatInlineTimeline.js` 零调用点）→ 旧前端**用户不可达**。
 *   但**后端 API 一直完整存在**（`StudioChatCheckpointController` + `ChatContext.Checkpoint`）：
 *     POST /api/studio/chat/checkpoint/{conversationId}            body {sessionId?, label}      → {success, checkpointId, label, createTime}
 *     GET  /api/studio/chat/checkpoint/{conversationId}?sessionId= → [{checkpointId, label, createTime, messageCount}]
 *     POST /api/studio/chat/checkpoint/{checkpointId}/restore      body {conversationId, sessionId?} → {success, restored, checkpointId, messages:[{role,content}]}
 *   故本面板属"**后端已有能力的转正**"（与 G3-c 同性质），语义 = 回滚服务端 `ChatContext`
 *   的上下文快照（messageHistory / variables / attachments），**不改动**聊天记录留痕。
 *
 * 约束：禁止原生弹窗（二次确认与提示全部自建 DOM）；无第三方依赖。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';
    var BASE = '/api/studio/chat';

    function esc(s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    }

    function fmtTime(ts) {
        var n = parseInt(ts, 10);
        if (!n || isNaN(n)) return '';
        var d = new Date(n);
        if (isNaN(d.getTime())) return '';
        var p2 = function (x) { return (x < 10 ? '0' : '') + x; };
        return p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
    }

    function req(method, url, body, cb) {
        var xhr = new XMLHttpRequest();
        xhr.open(method, url, true);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var r = null;
            try { r = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON（如 404 空体） */ }
            cb(r, xhr.status);
        };
        xhr.send(body ? JSON.stringify(body) : null);
    }

    /**
     * 打开检查点面板
     * @param opts {conversationId, sessionId, onRestored(messages), onNotice(msg)}
     */
    function open(opts) {
        opts = opts || {};
        var convId = opts.conversationId || '';
        var sessionId = opts.sessionId || convId;
        if (!convId) return null;

        var dlg = document.createElement('div');
        dlg.className = 'cn-cp-dialog';
        dlg.innerHTML =
            '<div class="cn-cp-box">' +
              '<div class="cn-cp-head"><i class="ri-history-line"></i> 检查点 · 会话上下文快照' +
                '<button class="cn-cp-close" title="关闭"><i class="ri-close-line"></i></button></div>' +
              '<div class="cn-cp-create">' +
                '<input class="cn-cp-label" type="text" placeholder="检查点标签（默认：手动检查点）"/>' +
                '<button class="cn-cp-save"><i class="ri-add-line"></i> 创建检查点</button>' +
              '</div>' +
              '<div class="cn-cp-list"><div class="cn-cp-empty">加载中…</div></div>' +
              '<div class="cn-cp-foot">恢复 = 把服务端会话上下文（消息 / 变量 / 附件）回滚到该检查点，用于纠正上下文漂移；' +
                '聊天记录留痕不删除。</div>' +
            '</div>';
        document.body.appendChild(dlg);

        var listEl = dlg.querySelector('.cn-cp-list');
        var labelEl = dlg.querySelector('.cn-cp-label');
        var saveBtn = dlg.querySelector('.cn-cp-save');
        var items = [];

        function close() {
            if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
            document.removeEventListener('keydown', onKey);
        }
        function onKey(e) { if (e.key === 'Escape') close(); }
        document.addEventListener('keydown', onKey);
        function notice(msg) {
            console.info('[ChatNext.CheckpointPanel] ' + msg);
            if (opts.onNotice) opts.onNotice(msg);
        }

        function render() {
            if (!items.length) {
                listEl.innerHTML = '<div class="cn-cp-empty">暂无检查点（可先创建，再用于上下文回滚）</div>';
                return;
            }
            var html = '';
            for (var i = 0; i < items.length; i++) {
                var it = items[i];
                html += '<div class="cn-cp-item" data-id="' + esc(it.checkpointId) + '">' +
                    '<div class="cn-cp-main">' +
                      '<div class="cn-cp-item-label">' + esc(it.label || it.checkpointId) + '</div>' +
                      '<div class="cn-cp-item-meta">' + esc(fmtTime(it.createTime)) + ' · ' +
                        esc(it.messageCount == null ? 0 : it.messageCount) + ' 条上下文消息</div>' +
                    '</div>' +
                    '<button class="cn-cp-restore" data-act="restore">恢复</button>' +
                  '</div>';
            }
            listEl.innerHTML = html;
        }

        function load() {
            req('GET', BASE + '/checkpoint/' + encodeURIComponent(convId) + '?sessionId=' + encodeURIComponent(sessionId), null, function (r, st) {
                if (st === 200 && r && r.length != null) { items = r; render(); return; }
                if (st === 404) {
                    // 会话尚无服务端 ChatContext（未产生过上下文）→ 给可操作提示，而非裸 HTTP 状态
                    items = [];
                    listEl.innerHTML = '<div class="cn-cp-empty">该会话暂无服务端上下文（先发送一条消息，即可创建检查点）</div>';
                    return;
                }
                listEl.innerHTML = '<div class="cn-cp-empty">检查点加载失败（HTTP ' + st + '）</div>';
            });
        }

        function create() {
            var label = (labelEl.value || '').trim() || '手动检查点';
            saveBtn.disabled = true;
            req('POST', BASE + '/checkpoint/' + encodeURIComponent(convId), { sessionId: sessionId, label: label }, function (r, st) {
                saveBtn.disabled = false;
                if (r && r.success) {
                    labelEl.value = '';
                    notice('已创建检查点「' + label + '」');
                    load();
                } else if (st === 404) {
                    notice('该会话暂无服务端上下文，请先发送一条消息后再创建检查点');
                } else {
                    notice('创建检查点失败（HTTP ' + st + '）');
                }
            });
        }

        function restore(cpId, rowEl) {
            if (rowEl.querySelector('.cn-cp-confirm')) return;
            var conf = document.createElement('div');
            conf.className = 'cn-cp-confirm';
            conf.innerHTML = '<span>确认把上下文回滚到该检查点？</span>' +
                '<button data-act="ok">确认恢复</button><button data-act="cancel">取消</button>';
            conf.addEventListener('click', function (e) {
                var b = e.target.closest && e.target.closest('[data-act]');
                if (!b) return;
                e.stopPropagation();
                var act = b.getAttribute('data-act');
                conf.remove();
                if (act !== 'ok') return;
                req('POST', BASE + '/checkpoint/' + encodeURIComponent(cpId) + '/restore',
                    { conversationId: convId, sessionId: sessionId }, function (r, st) {
                        if (r && r.success) {
                            notice('已恢复到检查点（上下文消息 ' + ((r.messages || []).length) + ' 条）');
                            close();
                            if (opts.onRestored) opts.onRestored(r.messages || []);
                        } else if (st === 404) {
                            notice('检查点或会话上下文不存在（可能已过期），请重新创建后再恢复');
                        } else {
                            notice('恢复失败：' + ((r && r.error) || ('HTTP ' + st)));
                        }
                    });
            });
            rowEl.appendChild(conf);
        }

        dlg.querySelector('.cn-cp-close').addEventListener('click', close);
        dlg.addEventListener('click', function (e) { if (e.target === dlg) close(); });
        saveBtn.addEventListener('click', create);
        labelEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); create(); } });
        listEl.addEventListener('click', function (e) {
            var row = e.target.closest && e.target.closest('.cn-cp-item');
            if (!row) return;
            var rb = e.target.closest && e.target.closest('[data-act="restore"]');
            if (rb) { restore(row.getAttribute('data-id'), row); return; }
        });

        load();
        setTimeout(function () { try { labelEl.focus(); } catch (e) { /* ignore */ } }, 60);
        return { close: close, reload: load };
    }

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.CheckpointPanel = { open: open };
})(window);
