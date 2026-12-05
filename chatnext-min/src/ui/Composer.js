/**
 * chatnext/ui/Composer.js — 输入区（发送/停止/设计强度 + ★R2-6 命令历史）
 *
 * ★ R2-6 命令历史（对齐旧 `NlpChatInline` 的 `_commandHistory` + `_navigateCommandHistory` L5435）：
 *   - ↑ 上翻更早、↓ 下翻更近；越界停在两端；回到最新时恢复"未发送草稿"
 *   - 触发条件：textarea 为空**或**已处于历史导航中（旧实现仅判空，导致连按 ↑ 失效，此处按意图修正）
 *   - 入栈：发送时 push，相邻重复不入栈，上限 50
 */
(function (global) {
    'use strict';

    function Composer(shell, handlers) {
        this.shell = shell;
        this.h = handlers || {};
        this.intensity = 'flash';
        this._history = [];        // 已发送文本（尾部最新）
        this._histIdx = -1;        // -1 = 非导航态（显示未发送草稿）
        this._histDraft = '';
        // ★ 2026-10-19：`@` 智能体索引（候选面板状态；候选含「入口智能体 + 执行体目录」）
        this._mention = { open: false, idx: 0, start: -1, query: '', items: [], all: null, loading: false };
        /**
         * ★ 2026-11-17（共享 @ 组件接入）：优先复用 `/shared/chatnext-shared/composer/mention.js`
         * 的 ChatNextMention；未加载时下面的 _mention* 方法保持原实现作回退。
         * bindKeys:false —— 键盘仍由 Composer 的 keydown → _mentionKey 统一路由，避免双重消费。
         */
        if (global.ChatNextMention && this.shell.el.textarea) {
            var self = this;
            this._mentionShared = global.ChatNextMention.bind(this.shell.el.textarea, {
                classPrefix: 'cn', bindKeys: false,
                items: ENTRY_AGENTS.map(function (a) {
                    return { type: 'agent', id: a.id, name: a.name, sub: a.sub };
                }),
                load: function (cb) {
                    self._mentionLoad(function () {
                        cb((self._mention.all || ENTRY_AGENTS).map(function (a) {
                            return { type: 'agent', id: a.id, name: a.name, sub: a.sub };
                        }));
                    });
                }
            });
        }
        /**
         * ★ 2026-11-08（G1 幂等补）：结构化的"待发送 @ 绑定"。
         *
         * <p>缺陷：失败重试只把文本填回输入框，而 `send()` 靠"文本里是否有 @名称"重新解析；
         * 若候选目录尚未加载（`_mention.all=null`），`mentions()` 返回空 ⇒ 重试会丢失
         * 原执行体寻址，退化成普通请求。这里保存本轮原始绑定，发送时与文本解析结果合并。</p>
         */
        this._pendingMentions = null;
        this._bind();
    }

    /** ★ 2026-10-19：入口智能体（页面壳身份，后端尚未注册为 A2A Agent，先用于 @ 索引与文案） */
    var ENTRY_AGENTS = [
        { name: '财务智能体', id: 'finance-agent', kind: '入口', sub: '财务业务' },
        { name: '技术智能体', id: 'dev-agent', kind: '入口', sub: '软件设计 / 研发' },
        { name: '数据决策智能体', id: 'data-decision-agent', kind: '入口', sub: '数据决策' },
        { name: '数据体智能体', id: 'data-decision-agent', kind: '入口', sub: '数据决策（别名）' },
        { name: '知识智能体', id: 'kb-agent', kind: '入口', sub: '知识库' },
        { name: '专利智能体', id: 'patent-agent', kind: '入口', sub: '专利' },
        { name: '代码智能体', id: 'codeagent-agent', kind: '入口', sub: 'codeAgent' }
    ];

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    /**
     * ★ 2026-11-08（G4）：执行体部署形态标签。
     *
     * <p>缺陷：同一业务的「场景宿主」与「llm 智能体」两个执行体副标题完全一致
     * （都是 `finance-executor · finance` 形态），用户无法判断该选哪个。</p>
     *
     * <p>口径（与 A2A 命名一致）：`fin.*` = 场景宿主（本机场景执行），
     * `llm.*` = 独立智能体（远端进程）。只做展示分层，不改变寻址 ID。</p>
     */
    function deployLabel(id) {
        var s = String(id || '');
        if (/^llm\./i.test(s)) return '独立智能体（远端）';
        if (/^fin\./i.test(s)) return '场景宿主（本机）';
        return '';
    }

    Composer.prototype._bind = function () {
        var self = this;
        var el = this.shell.el;
        if (el.textarea) {
            el.textarea.addEventListener('keydown', function (e) {
                // ★ 2026-10-19：@ 候选面板打开时，↑/↓/Enter/Tab/Esc 优先给面板（不再落命令历史/发送）
                if (self._mentionKey(e)) return;
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); self.send(); return; }
                // ★ R2-6：↑/↓ 命令历史
                if (e.key === 'ArrowUp' && (self._histIdx >= 0 || !el.textarea.value)) {
                    e.preventDefault(); self._historyStep(-1);
                } else if (e.key === 'ArrowDown' && self._histIdx >= 0) {
                    e.preventDefault(); self._historyStep(1);
                }
            });
            el.textarea.addEventListener('input', function () {
                el.textarea.style.height = 'auto';
                el.textarea.style.height = Math.min(160, el.textarea.scrollHeight) + 'px';
                self._mentionInput();
            });
            // 光标移动（点击/方向键）后重新判定 @ 上下文
            el.textarea.addEventListener('click', function () { self._mentionInput(); });
            el.textarea.addEventListener('keyup', function (e) {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
                    self._mentionInput();
                }
            });
        }
        // 面板外部点击关闭
        document.addEventListener('click', function (e) {
            if (!self._mention.open) return;
            var p = self._mentionPop;
            var ta = self.shell.el.textarea;
            if ((p && p.contains(e.target)) || (ta && ta.contains(e.target))) return;
            self._mentionClose();
        });
        window.addEventListener('resize', function () { if (self._mention.open) self._mentionPosition(); });
        window.addEventListener('scroll', function () { if (self._mention.open) self._mentionPosition(); }, true);
        if (el.sendBtn) el.sendBtn.addEventListener('click', function () { self.send(); });
        if (el.stopBtn) el.stopBtn.addEventListener('click', function () { self.h.onStop && self.h.onStop(); });

        this.shell.qa('.rad-chat-intensity-btn').forEach(function (b) {
            b.addEventListener('click', function () {
                self.setIntensity(b.getAttribute('data-intensity') || 'flash');
                self.h.onIntensity && self.h.onIntensity(self.intensity);
            });
        });
        this.shell.qa('[data-action=toggleTimeline]').forEach(function (b) {
            b.addEventListener('click', function () { self.h.onToggleTimeline && self.h.onToggleTimeline(); });
        });
        // ★ P1-3(2026-09-26)：与「事件时间轴」并列的**产出物**按钮（开关上方产出物横幅）
        this.shell.qa('[data-action=toggleArtifacts]').forEach(function (b) {
            b.addEventListener('click', function () { self.h.onToggleArtifacts && self.h.onToggleArtifacts(); });
        });
        // ★ 2026-09-27（多 agent 审计 U2）：**Agent 协同**独立开关
        this.shell.qa('[data-action=toggleAgents]').forEach(function (b) {
            b.addEventListener('click', function () { self.h.onToggleAgents && self.h.onToggleAgents(); });
        });
    };

    /** ★ P0（2026-09-13）：设置面板 / 启动时应用默认强度（含 UI 高亮同步） */
    Composer.prototype.setIntensity = function (v) {
        this.intensity = v || 'flash';
        this.shell.qa('.rad-chat-intensity-btn').forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-intensity') === (v || 'flash'));
        });
        return this;
    };

    /** ★ R2-6：命令历史导航（dir<0 = 更早，dir>0 = 更近） */
    Composer.prototype._historyStep = function (dir) {
        var ta = this.shell.el.textarea;
        if (!ta || !this._history.length) return this;
        if (this._histIdx === -1) this._histDraft = ta.value || '';
        if (dir < 0) {
            if (this._histIdx < this._history.length - 1) this._histIdx++;
        } else if (this._histIdx > -1) {
            this._histIdx--;
        }
        ta.value = this._histIdx === -1 ? this._histDraft : this._history[this._history.length - 1 - this._histIdx];
        ta.style.height = 'auto';
        ta.style.height = Math.min(160, ta.scrollHeight) + 'px';
        return this;
    };

    /** ★ R2-6：发送后入栈（相邻去重 · 上限 50 · 复位导航态） */
    Composer.prototype._pushHistory = function (text) {
        if (!text) return this;
        var H = this._history;
        if (!H.length || H[H.length - 1] !== text) {
            H.push(text);
            if (H.length > 50) H.shift();
        }
        this._histIdx = -1;
        this._histDraft = '';
        return this;
    };

    Composer.prototype.history = function () { return this._history.slice(); };

    /* ---------------- ★ 2026-10-19：@ 智能体索引（自动索引 + 内联候选 + 键盘选择） ---------------- */

    /** 光标处 `@查询词` 检测：仅当 @ 前是行首/空白，且查询词无空白时打开候选 */
    Composer.prototype._mentionInput = function () {
        if (this._mentionShared) { this._mentionShared._input(); return this; }
        var ta = this.shell.el.textarea;
        if (!ta) return this;
        var v = ta.value || '';
        var pos = ta.selectionStart == null ? v.length : ta.selectionStart;
        var at = v.lastIndexOf('@', pos - 1);
        if (at < 0) { this._mentionClose(); return this; }
        var before = at > 0 ? v.charAt(at - 1) : '';
        // 仅排除「邮箱/英文单词内」的 @；中文与标点前允许（如「请@财务智能体」）
        if (before && /[A-Za-z0-9_]/.test(before)) { this._mentionClose(); return this; }
        var q = v.slice(at + 1, pos);
        // 中文标点即视为查询结束（避免「@财务智能体，帮我…」把整句当查询词）
        if (/[\s\n，。！？；：、,.;:!?]/.test(q) || q.length > 24) { this._mentionClose(); return this; }
        this._mention.start = at;
        this._mention.query = q;
        var self = this;
        this._mentionLoad(function () { self._mentionRender(); });
        return this;
    };

    /** 候选目录：入口智能体（本地身份）+ 执行体目录（/api/studio/a2a/agents，失败回落集群名册） */
    Composer.prototype._mentionLoad = function (cb) {
        var m = this._mention;
        if (m.all) { cb(); return this; }
        if (m.loading) { this._mentionWait = cb; return this; }
        m.loading = true;
        var self = this;
        var done = function (agents) {
            m.all = ENTRY_AGENTS.concat(agents || []);
            m.loading = false;
            var w = self._mentionWait; self._mentionWait = null;
            cb();
            if (w) w();
        };
        var mapAgents = function (arr) {
            return (arr || []).map(function (a) {
                var id = a.agentId || a.id || '';
                return {
                    name: a.name || id, id: id, kind: '执行体',
                    // ★ 2026-11-08（G4）：部署形态放在副标题**最前面**（面板会截断尾部，
                    //   放末尾会被裁掉，等于没区分）；sceneGroup 与 role 信息重复，省略。
                    sub: [deployLabel(id), a.role].filter(Boolean).join(' · ')
                };
            }).filter(function (a) { return a.id; });
        };
        var xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/studio/a2a/agents', true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var list = [];
            try {
                var d = JSON.parse(xhr.responseText) || {};
                list = mapAgents(d.viaDirectoryPort || d.agents);
            } catch (e) { list = []; }
            if (list.length) { done(list); return; }
            var x2 = new XMLHttpRequest();
            x2.open('GET', '/api/studio/a2a/roster?scope=all', true);
            x2.onreadystatechange = function () {
                if (x2.readyState !== 4) return;
                var l2 = [];
                try { l2 = mapAgents((JSON.parse(x2.responseText) || {}).agents); } catch (e) { l2 = []; }
                done(l2);
            };
            try { x2.send(); } catch (e) { done([]); }
        };
        try { xhr.send(); } catch (e) { done([]); }
        return this;
    };

    Composer.prototype._mentionPopEnsure = function () {
        if (this._mentionPop) return this._mentionPop;
        var d = document.createElement('div');
        d.className = 'cn-mention-pop';
        d.setAttribute('data-open', '0');
        d.setAttribute('role', 'listbox');
        document.body.appendChild(d);
        var self = this;
        d.addEventListener('mousedown', function (e) { e.preventDefault(); });   // 保持输入框焦点
        d.addEventListener('click', function (e) {
            var b = e.target.closest && e.target.closest('[data-mi]');
            if (b) self._mentionPick(parseInt(b.getAttribute('data-mi'), 10));
        });
        this._mentionPop = d;
        return d;
    };

    Composer.prototype._mentionRender = function () {
        if (this._mention.start < 0) return this;
        var m = this._mention;
        var q = (m.query || '').toLowerCase();
        var seen = {}, items = [];
        // ★ 2026-11-08（G4）：同名候选计数 —— 同名时把 ID 追加到副标题，保证可区分
        var nameCount = {};
        (m.all || ENTRY_AGENTS).forEach(function (c) {
            var n = c.name || '';
            nameCount[n] = (nameCount[n] || 0) + 1;
        });
        (m.all || ENTRY_AGENTS).forEach(function (c) {
            var key = c.name + '|' + c.id;
            if (seen[key]) return;
            var hay = (c.name + ' ' + c.id + ' ' + (c.sub || '')).toLowerCase();
            if (q && hay.indexOf(q) < 0) return;
            seen[key] = 1;
            items.push(c);
        });
        items = items.slice(0, 12);
        m.items = items;
        if (!items.length) m.idx = -1;
        else if (m.idx < 0 || m.idx >= items.length) m.idx = 0;

        var pop = this._mentionPopEnsure();
        var html = '<div class="cn-mention-head"><i class="ri-at-line"></i> 指派智能体'
            + (q ? ' · “' + esc(m.query) + '”' : '') + '</div>';
        if (!items.length) {
            html += '<div class="cn-mention-empty">未匹配到智能体</div>';
        } else {
            items.forEach(function (it, i) {
                var sub = it.sub || '';
                // ★ 2026-11-08（G4）：同名候选 → 副标题补 ID（技术值仅在重名时上屏，避免全量噪声）
                if (nameCount[it.name] > 1 && it.id) sub = (sub ? sub + ' · ' : '') + it.id;
                html += '<button type="button" role="option" aria-selected="' + (i === m.idx ? 'true' : 'false') + '"'
                    + ' class="cn-mention-item' + (i === m.idx ? ' active' : '') + '" data-mi="' + i + '"'
                    + ' title="' + esc(it.name + ' · ' + it.id) + '">'
                    + '<span class="cn-mention-name">@' + esc(it.name) + '</span>'
                    + '<span class="cn-mention-badge">' + esc(it.kind) + '</span>'
                    + (sub ? '<span class="cn-mention-sub">' + esc(sub) + '</span>' : '')
                    + '</button>';
            });
        }
        pop.innerHTML = html;
        m.open = true;
        pop.setAttribute('data-open', '1');
        this._mentionPosition();
        return this;
    };

    Composer.prototype._mentionPosition = function () {
        var ta = this.shell.el.textarea, pop = this._mentionPop;
        if (!ta || !pop) return this;
        var r = ta.getBoundingClientRect();
        var w = Math.min(380, Math.max(240, r.width));
        pop.style.width = w + 'px';
        pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
        pop.style.maxHeight = Math.min(260, Math.max(120, r.top - 16)) + 'px';
        var h = pop.offsetHeight || 0;
        var top = r.top - h - 6;
        if (top < 8) top = Math.min(window.innerHeight - h - 8, r.bottom + 6);
        pop.style.top = Math.max(8, top) + 'px';
        return this;
    };

    /** 候选面板打开时的键盘路由（↑/↓ 选择、Enter/Tab 确认、Esc 关闭） */
    Composer.prototype._mentionKey = function (e) {
        if (this._mentionShared) return this._mentionShared._key(e);
        var m = this._mention;
        if (!m.open) return false;
        if (e.key === 'ArrowDown') {
            if (m.items.length) { m.idx = (m.idx + 1) % m.items.length; this._mentionRender(); }
            e.preventDefault(); return true;
        }
        if (e.key === 'ArrowUp') {
            if (m.items.length) { m.idx = (m.idx - 1 + m.items.length) % m.items.length; this._mentionRender(); }
            e.preventDefault(); return true;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
            if (m.idx >= 0 && m.items[m.idx]) this._mentionPick(m.idx);
            else this._mentionClose();
            e.preventDefault(); return true;
        }
        if (e.key === 'Escape') { this._mentionClose(); e.preventDefault(); return true; }
        return false;
    };

    Composer.prototype._mentionPick = function (i) {
        var m = this._mention, ta = this.shell.el.textarea;
        var it = m.items[i];
        if (!ta || !it) return this;
        var v = ta.value || '';
        var pos = ta.selectionStart == null ? v.length : ta.selectionStart;
        var st = m.start >= 0 ? m.start : pos;
        var token = '@' + it.name + ' ';
        ta.value = v.slice(0, st) + token + v.slice(pos);
        var caret = st + token.length;
        try { ta.setSelectionRange(caret, caret); } catch (e) { /* ignore */ }
        ta.style.height = 'auto';
        ta.style.height = Math.min(160, ta.scrollHeight) + 'px';
        ta.focus();
        this._mentionClose();
        return this;
    };

    Composer.prototype._mentionClose = function () {
        if (this._mentionShared) { this._mentionShared.close(); return this; }
        var m = this._mention;
        m.open = false; m.idx = 0; m.start = -1; m.query = ''; m.items = [];
        if (this._mentionPop) this._mentionPop.setAttribute('data-open', '0');
        return this;
    };

    /**
     * 从文本中回读已插入的 @智能体（供后续结构化寻址使用；未匹配到目录的忽略）
     *
     * ★ 2026-11-08（G1 幂等补）：**最长名称优先 + 边界判定**。
     *   缺陷实测：目录里同时有「执行体A」和「执行体A（llm）」，
     *   旧实现用 `indexOf('@'+name)` 会把前者当成后者的前缀一起命中 ⇒ 一次 @ 产生两个
     *   mention（首项生效），重试时可能把请求发给错的执行体。
     */
    Composer.prototype.mentions = function (text) {
        if (this._mentionShared) {
            // 共享实例产出 {type,id,name}；本仓下游（_mergeMentions / App.js 的 targetAgentId）
            // 按 agentId 取用，故在此做一次字段换算，保持原有返回契约不变。
            return this._mentionShared.mentions(text).map(function (m) {
                return { name: m.name, agentId: m.id, kind: m.type === 'agent' ? '入口' : '执行体' };
            });
        }
        var t = text == null ? this.value() : text;
        var all = this._mention.all || ENTRY_AGENTS;
        var sorted = all.slice().sort(function (a, b) {
            return String((b && b.name) || '').length - String((a && a.name) || '').length;
        });
        var out = [], seen = {};
        for (var i = 0; i < t.length; i++) {
            if (t.charAt(i) !== '@') continue;
            for (var k = 0; k < sorted.length; k++) {
                var c = sorted[k], name = String((c && c.name) || '');
                if (!name) continue;
                if (t.substr(i, name.length + 1) !== '@' + name) continue;
                // 名称后必须是边界（空格 / 标点 / 结束），避免「@A」误吃「@AB」
                var next = t.charAt(i + name.length + 1);
                if (next && /[A-Za-z0-9_\u4e00-\u9fa5]/.test(next)) continue;
                var key = c.id + '|' + name;
                if (!seen[key]) {
                    seen[key] = 1;
                    out.push({ name: name, agentId: c.id, kind: c.kind });
                }
                i += name.length;   // 跳过已匹配名称，避免前缀二次命中
                break;              // 最长优先：同一位置只取第一个命中
            }
        }
        return out;
    };

    /**
     * ★ 2026-11-08（G1 幂等补）：由"失败重试"等程序化入口设置本轮的 @ 绑定。
     * 只对下一次 `send()` 生效；发送后清空，避免污染后续手输消息。
     */
    Composer.prototype.setPendingMentions = function (ms) {
        this._pendingMentions = (ms && ms.length) ? ms.slice() : null;
        return this;
    };

    /** 合并"文本解析出的 @"与"程序化绑定的 @"（同一 agentId+name 去重；文本已不含 @名称的丢弃） */
    Composer.prototype._mergeMentions = function (text, parsed, pending) {
        var out = [], seen = {};
        (parsed || []).concat(pending || []).forEach(function (m) {
            if (!m || !m.agentId || !m.name) return;
            if (String(text).indexOf('@' + m.name) < 0) return;   // 用户已删掉该 @ → 不绑定
            var k = m.agentId + '|' + m.name;
            if (seen[k]) return;
            seen[k] = 1;
            out.push(m);
        });
        return out;
    };

    Composer.prototype.value = function (v) {
        if (v === undefined) return this.shell.el.textarea ? this.shell.el.textarea.value : '';
        if (this.shell.el.textarea) this.shell.el.textarea.value = v;
        this._histIdx = -1;                     // 手工赋值 → 退出历史导航态
        this._histDraft = '';
        return this;
    };

    Composer.prototype.send = function () {
        var text = (this.value() || '').trim();
        if (!text) return;
        // ★ 2026-10-19：@ 智能体 → 结构化寻址参数（文本仍原样保留，供展示/历史）
        // ★ 2026-11-08（G1 幂等补）：合并本轮由重试入口恢复的绑定；发送后立即清空
        var ms = this._mergeMentions(text, this.mentions(text), this._pendingMentions);
        this._pendingMentions = null;
        // ★ 修复(2026-09-11)：不再因 _busy 阻断发送。
        //   根因：流程"暂停"时后端保持 SSE 连接存活（既无 complete 也无 error），_busy 永不复位，
        //   用户上传/确认后无法继续发言 → 闭环断死。发送即由 Transport.open 以 'superseded' 关闭旧流，
        //   与旧架构（旧 EventSource）行为一致。
        this._pushHistory(text);                // ★ R2-6：入历史
        this.value('');
        if (this.shell.el.textarea) this.shell.el.textarea.style.height = 'auto';
        this.h.onSend && this.h.onSend(text, this.intensity, ms);
    };

    /**
     * ★ R2-9：只读协作态（mineRole=reader）——禁用输入并隐藏发送；恢复时还原
     */
    Composer.prototype.readonly = function (flag, hint) {
        this._readonly = !!flag;
        var ta = this.shell.el.textarea;
        if (ta) {
            ta.disabled = this._readonly;
            ta.placeholder = this._readonly ? (hint || '只读协作，无法发言') : '输入消息…（@ 可指派智能体）';
        }
        if (this.shell.el.sendBtn) this.shell.el.sendBtn.style.display = this._readonly ? 'none' : '';
        return this;
    };

    Composer.prototype.busy = function (v) {
        this._busy = !!v;
        // ★ 发送按钮始终可用（暂停后允许继续发言），仅额外显示"停止"按钮；只读态除外
        if (this.shell.el.sendBtn) this.shell.el.sendBtn.style.display = this._readonly ? 'none' : '';
        if (this.shell.el.stopBtn) this.shell.el.stopBtn.style.display = v ? '' : 'none';
        return this;
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Composer = Composer;
})(window);
