/**
 * chatnext/ui/MemberPicker.js — 成员选人弹窗（R2-4，R2-1 分享 / R2-2 委托 的前置）
 *
 * 对齐旧 `NlpChatInline._shareConversation`（L929-L1231）与 `_delegateConversation`（L1234-L1382）：
 *   - **双模**：`multi`（分享，多选 + 角色 member/reader） / `single`（委托，单选）
 *   - **候选源**：场景组成员（权威范围，`GET /api/v1/scene-groups/{id}/members`）
 *     → 不可用/为空时**回落**组织人员（`GET /api/v1/auth/users?page&size`，旧实现同此策略 L1040-L1067/L1295-L1335）
 *   - **已加入**：`joined` 中的成员置灰 + 「已加入」徽标且不可选（旧 L970-L1006）
 *   - **姓名去重**：一人一行（后端 `SceneGroupController#listMembers` 亦按姓名去重）
 *   - **★ Q7（批次 B）双候选**：`withAgents:true` 启用「人员 / Agent」Tab —— Agent 候选来自
 *     执行体目录 `GET /api/studio/a2a/agents`（`A2aOpsController.listAgents`，空/失败**显式提示**，
 *     不回落成人员以免把 Agent 委托误当人际委托）；非提交关闭回调 `opts.onCancel`
 *   - **★ B 深挖三候选**：`withTasks:true` 追加「任务」Tab —— 待办候选来自
 *     `GET /api/bpm/workbench/todos?sceneGroupId=`（`WorkbenchApiController.listTodos`），
 *     供 `DELEGATE_H2T` 选择目标（后端取 `delegateContext.targetId`）
 *
 * 复用样式：`NlpChatInline.css` 的 `.rad-chat-share-*`（纯资源复用）；
 *   仅 Q7 的 Tab 与 Agent 徽标在 `chatnext.css` 增补 `.rad-chat-share-tabs/.rad-chat-share-tab/.rad-chat-share-badge-agent`。
 * 约束：**禁止原生弹窗**（项目硬约束）——全部自建 DOM。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';
    var USERS_URL = '/api/v1/auth/users?page=1&size=1000';
    /** ★ Q7（批次 B）：执行体（Agent）目录 —— 与「人员」并列的第二类候选源 */
    var AGENTS_URL = '/api/studio/a2a/agents';
    /** ★ B 深挖（2026-09-12）：待办（Task）候选源 —— DELEGATE_H2T 的目标（`WorkbenchApiController.listTodos`） */
    var TODOS_URL = '/api/bpm/workbench/todos';

    function esc(s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    }

    function get(url, ok, fail) {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            if (xhr.status !== 200) { fail && fail('HTTP ' + xhr.status); return; }
            var r = null;
            try { r = JSON.parse(xhr.responseText); } catch (e) { fail && fail('响应解析失败: ' + e.message); return; }
            ok && ok(r);
        };
        xhr.send();
    }

    /** 场景组成员 → 统一人员结构 */
    function mapMembers(r) {
        var out = [];
        var list = (r && r.members) || [];
        for (var i = 0; i < list.length; i++) {
            var m = list[i] || {};
            var id = m.userId != null ? m.userId : m.id;
            if (!id) continue;
            out.push({ id: String(id), name: m.name || String(id), sub: m.role || '' });
        }
        return out;
    }

    /** 组织人员 → 统一人员结构（personId/account 归一；按 姓名+账号 去重） */
    function mapUsers(r) {
        var out = [], seen = {};
        var list = (r && r.data && r.data.list) || (r && r.list) || [];
        for (var i = 0; i < list.length; i++) {
            var p = list[i] || {};
            var id = p.personId || p.PERSON_ID || p.account;
            if (!id) continue;
            var name = p.name || p.PERSON_NAME || String(id);
            var key = name + '|' + (p.account || '');
            if (!seen[key]) { seen[key] = 1; out.push({ id: String(id), name: name, sub: p.account || '' }); }
        }
        return out;
    }

    /**
     * ★ Q7（批次 B）：执行体目录 → 统一候选结构（与人员同构，额外带 `kind:'agent'` + `online`）。
     * 数据源：`GET /api/studio/a2a/agents` → `{status:'success', data:{viaDirectoryPort:[{agentId,name,role,sceneGroupId,nodeId,online,capabilities}]}}`
     * （见 `A2aOpsController.listAgents`）。
     */
    function mapAgents(r) {
        var out = [], seen = {};
        var d = (r && (r.data || r)) || {};
        var list = d.viaDirectoryPort || d.agents || [];
        for (var i = 0; i < list.length; i++) {
            var a = list[i] || {};
            var id = a.agentId || a.id;
            if (!id || seen[id]) continue;
            seen[id] = 1;
            var role = a.role || '';
            var sg = a.sceneGroupId || '';
            out.push({
                id: String(id),
                name: a.name || String(id),
                sub: [role, sg].filter(Boolean).join(' · '),
                kind: 'agent',
                online: a.online !== false
            });
        }
        // 在线优先，其次按名称
        out.sort(function (x, y) {
            if (x.online !== y.online) return x.online ? -1 : 1;
            return String(x.name).localeCompare(String(y.name));
        });
        return out;
    }

    /**
     * ★ B 深挖（2026-09-12）：待办（Task）→ 统一候选结构（`kind:'task'`）。
     * 数据源：`GET /api/bpm/workbench/todos?sceneGroupId=` → `{status:'success', data:[TodoResponse]}`
     * （`todoId/title/type/status/priority/assigneeId`，见 `WorkbenchApiController.listTodos`）。
     * 用于 `DELEGATE_H2T`（委托 Task）的目标选择 —— 后端 `executeDelegate` 取 `delegateContext.targetId`。
     */
    function mapTodos(r) {
        var out = [], seen = {};
        var list = (r && (r.data || r.list)) || [];
        if (!(list instanceof Array)) list = [];
        for (var i = 0; i < list.length; i++) {
            var t = list[i] || {};
            var id = t.todoId || t.id;
            if (!id || seen[id]) continue;
            seen[id] = 1;
            var sub = [t.type, t.status, t.priority].filter(Boolean).join(' · ');
            out.push({
                id: String(id),
                name: t.title || t.description || String(id),
                sub: sub,
                kind: 'task',
                status: t.status || '',
                assigneeId: t.assigneeId || ''
            });
        }
        return out;
    }

    /**
     * 打开选人弹窗
     * @param opts {mode:'multi'|'single', title, icon, sceneGroupId, joined:[id], hint, sendLabel, onConfirm(users, role)}
     */
    function open(opts) {
        opts = opts || {};
        var multi = opts.mode !== 'single';
        var joined = {};
        (opts.joined || []).forEach(function (x) {
            if (x == null) return;
            if (typeof x === 'string' || typeof x === 'number') joined[String(x)] = 1;
            else joined[String(x.id || x.userId || x.personId || '')] = 1;
        });

        var dlg = document.createElement('div');
        dlg.className = 'rad-chat-share-dialog';
        // ★ Q7 / B 深挖：候选类别 Tab（人员恒有；Agent / 任务按调用方需要出现）
        var tabDefs = [{ id: 'people', icon: 'ri-user-3-line', label: '人员' }];
        if (opts.withAgents) tabDefs.push({ id: 'agent', icon: 'ri-robot-line', label: 'Agent' });
        if (opts.withTasks) tabDefs.push({ id: 'task', icon: 'ri-task-line', label: '任务' });
        var tabs = tabDefs.length > 1
            ? '<div class="rad-chat-share-tabs">' + tabDefs.map(function (t, i) {
                return '<button class="rad-chat-share-tab' + (i === 0 ? ' is-on' : '') + '" data-tab="' + t.id + '">' +
                    '<i class="' + t.icon + '"></i> ' + t.label + '</button>';
              }).join('') + '</div>'
            : '';
        dlg.innerHTML =
            '<div class="rad-chat-share-box">' +
                '<div class="rad-chat-share-head">' +
                    '<span><i class="' + esc(opts.icon || 'ri-share-forward-line') + '"></i> ' + esc(opts.title || '选择成员') + '</span>' +
                    '<button class="rad-chat-share-close" title="关闭"><i class="ri-close-line"></i></button>' +
                '</div>' + tabs +
                '<div class="rad-chat-share-pane">' +
                    '<input class="rad-chat-share-search" type="text" placeholder="搜索姓名/账号…"/>' +
                    '<div class="rad-chat-share-list"><div class="rad-chat-share-empty">加载中…</div></div>' +
                '</div>' +
                '<div class="rad-chat-share-foot">' +
                    (multi
                        ? '<label class="rad-chat-share-role"><input type="radio" name="cnShareRole" value="member" checked/> 可编辑</label>' +
                          '<label class="rad-chat-share-role"><input type="radio" name="cnShareRole" value="reader"/> 只读</label>'
                        : '<span class="rad-chat-share-hint">' + esc(opts.hint || '选择一位受托人') + '</span>') +
                    '<button class="rad-chat-share-send" disabled><i class="' + esc(opts.icon || 'ri-share-forward-line') + '"></i> ' +
                        esc(opts.sendLabel || '确定') + '</button>' +
                '</div>' +
            '</div>';
        document.body.appendChild(dlg);

        var listEl = dlg.querySelector('.rad-chat-share-list');
        var sendBtn = dlg.querySelector('.rad-chat-share-send');
        var searchEl = dlg.querySelector('.rad-chat-share-search');
        var all = [];           // 全量候选
        var selected = {};      // id -> {id,name,sub,kind?}
        var selCount = 0;
        var activeTab = 'people';   // ★ Q7：当前候选类别（people | agent）

        var submitted = false;   // ★ Q7：区分「提交关闭」与「取消关闭」（避免调用方 Promise 悬挂）
        /**
         * 关闭弹窗。★ Q7（批次 B）：非提交关闭（X / Esc / 遮罩）时回调 `opts.onCancel`，
         * 否则 `_pickDelegateTarget` 的 Promise 永不结算。
         */
        function close() {
            if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
            document.removeEventListener('keydown', onKey);
            if (!submitted && opts.onCancel) { try { opts.onCancel(); } catch (e) { /* ignore */ } }
        }
        function onKey(e) { if (e.key === 'Escape') close(); }
        document.addEventListener('keydown', onKey);

        function render(filter) {
            var kw = String(filter || '').trim().toLowerCase();
            var html = '', shown = 0;
            for (var i = 0; i < all.length; i++) {
                var p = all[i];
                if (kw && String(p.name).toLowerCase().indexOf(kw) < 0 &&
                    String(p.sub).toLowerCase().indexOf(kw) < 0 &&
                    String(p.id).toLowerCase().indexOf(kw) < 0) continue;
                shown++;
                // ★ Q7 / B 深挖：非人员候选（Agent / 任务）不套用「已加入」语义，改用类别徽标
                var kind = p.kind || 'person';
                var isJoined = kind === 'person' && !!joined[p.id];
                var off = kind === 'agent' && p.online === false;
                var kindBadge = kind === 'agent'
                    ? '<span class="rad-chat-share-badge rad-chat-share-badge-agent">' + (off ? '离线' : 'Agent') + '</span>'
                    : (kind === 'task' ? '<span class="rad-chat-share-badge rad-chat-share-badge-task">任务</span>' : '');
                var on = !!selected[p.id];
                html += '<div class="rad-chat-share-person' + (on ? ' rad-chat-share-person-on' : '') +
                        (isJoined ? ' rad-chat-share-person-joined' : '') + '" data-id="' + esc(p.id) + '">' +
                    '<span class="rad-chat-share-person-name">' + esc(p.name) +
                        (p.sub ? '<span class="rad-chat-share-person-sub">' + esc(p.sub) + '</span>' : '') + '</span>' +
                    (isJoined ? '<span class="rad-chat-share-badge">已加入</span>' : '') +
                    kindBadge +
                    '<i class="' + (isJoined || on ? 'ri-checkbox-circle-fill' : 'ri-checkbox-blank-circle-line') + '"></i>' +
                '</div>';
            }
            listEl.innerHTML = shown ? html
                : '<div class="rad-chat-share-empty">未检索到' + emptyLabel() + '</div>';
        }

        /** 空列表文案（按当前 Tab 区分，避免"未检索到人员"误导 Agent/任务页签） */
        function emptyLabel() {
            return activeTab === 'agent' ? '执行体（Agent）' : (activeTab === 'task' ? '待办（Task）' : '人员');
        }

        function syncBtn() {
            sendBtn.disabled = selCount === 0;
        }

        /**
         * ★ Q7 竞态防护：异步响应回来时若已切到别的 Tab，**丢弃该响应**。
         * 缺陷现场（2026-09-12 运行时实测）：初始「人员」Tab 的场景组请求失败 → 回落组织人员（808 条）
         * 在途；用户随即切到「Agent」Tab 并已渲染 1 条执行体，**回落响应后到**把 all 覆盖成 808 条人员 →
         * Agent 页签显示人员列表、无 Agent 徽标。
         */
        function stale(tab) { return activeTab !== tab; }

        function loadPeople() {
            var sgId = opts.sceneGroupId;
            var fallback = function (why) {
                if (why) console.info('[ChatNext.MemberPicker] 场景组成员不可用（' + why + '）→ 回落组织人员');
                get(USERS_URL, function (r) {
                    if (stale('people')) return;
                    all = mapUsers(r);
                    if (!all.length) listEl.innerHTML = '<div class="rad-chat-share-empty">未检索到人员</div>';
                    else render('');
                }, function (err) {
                    if (stale('people')) return;
                    listEl.innerHTML = '<div class="rad-chat-share-empty">人员加载失败：' + esc(err) + '</div>';
                });
            };
            if (!sgId) { fallback('会话未关联场景组'); return; }
            get('/api/v1/scene-groups/' + encodeURIComponent(sgId) + '/members', function (r) {
                if (stale('people')) return;
                if (r && r.success !== false && (r.members || []).length) { all = mapMembers(r); render(''); return; }
                fallback((r && r.error) || '成员为空');
            }, function (err) { if (!stale('people')) fallback(err); });
        }

        /**
         * ★ Q7（批次 B）：执行体（Agent）候选 —— `GET /api/studio/a2a/agents`
         * 空列表/服务不可用时**显式提示**（不静默、不回落成人员，避免把 Agent 委托误当人际委托）。
         */
        function loadAgents() {
            get(AGENTS_URL, function (r) {
                if (stale('agent')) return;
                all = mapAgents(r);
                if (!all.length) listEl.innerHTML = '<div class="rad-chat-share-empty">未检索到执行体（Agent）</div>';
                else render('');
            }, function (err) {
                if (stale('agent')) return;
                listEl.innerHTML = '<div class="rad-chat-share-empty">执行体加载失败：' + esc(err) + '</div>';
            });
        }

        /**
         * ★ B 深挖（2026-09-12）：待办（Task）候选 —— `GET /api/bpm/workbench/todos?sceneGroupId=`
         * 用于 `DELEGATE_H2T`。空/失败**显式提示**（不静默、不回落），避免把 Task 委托误当人际委托。
         */
        function loadTasks() {
            var sgId = opts.sceneGroupId;
            var url = TODOS_URL + (sgId ? ('?sceneGroupId=' + encodeURIComponent(sgId)) : '');
            get(url, function (r) {
                if (stale('task')) return;
                all = mapTodos(r);
                if (!all.length) listEl.innerHTML = '<div class="rad-chat-share-empty">未检索到待办（Task）</div>';
                else render('');
            }, function (err) {
                if (stale('task')) return;
                listEl.innerHTML = '<div class="rad-chat-share-empty">待办加载失败：' + esc(err) + '</div>';
            });
        }

        /** 切换候选类别（人员 / Agent / 任务） */
        function switchTab(tab) {
            activeTab = (tab === 'agent' || tab === 'task') ? tab : 'people';
            all = []; selected = {}; selCount = 0; syncBtn();
            searchEl.value = '';
            listEl.innerHTML = '<div class="rad-chat-share-empty">加载中…</div>';
            Array.prototype.forEach.call(dlg.querySelectorAll('.rad-chat-share-tab'), function (b) {
                b.classList.toggle('is-on', b.getAttribute('data-tab') === activeTab);
            });
            if (activeTab === 'agent') loadAgents();
            else if (activeTab === 'task') loadTasks();
            else loadPeople();
        }

        dlg.querySelector('.rad-chat-share-close').addEventListener('click', close);
        dlg.addEventListener('click', function (e) { if (e.target === dlg) close(); });

        var timer = null;
        searchEl.addEventListener('input', function () {
            clearTimeout(timer);
            timer = setTimeout(function () { render(searchEl.value); }, 200);
        });

        listEl.addEventListener('click', function (e) {
            var row = e.target.closest && e.target.closest('.rad-chat-share-person');
            if (!row) return;
            var id = row.getAttribute('data-id');
            if (!id || joined[id]) return;                    // 已加入不可选
            if (multi) {
                if (selected[id]) { delete selected[id]; selCount--; }
                else { selected[id] = findById(id); selCount++; }
            } else {
                selected = {}; var one = findById(id); if (one) selected[id] = one; selCount = 1;
            }
            render(searchEl.value);
            syncBtn();
        });

        function findById(id) {
            for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
            return null;
        }

        sendBtn.addEventListener('click', function () {
            if (selCount === 0) return;
            var users = [];
            for (var k in selected) if (Object.prototype.hasOwnProperty.call(selected, k)) users.push(selected[k]);
            var roleEl = dlg.querySelector('input[name=cnShareRole]:checked');
            var role = roleEl ? roleEl.value : 'member';
            sendBtn.disabled = true;
            sendBtn.innerHTML = '<i class="ri-loader-4-line ri-spin"></i> 提交中';
            submitted = true;      // ★ Q7：标记为提交关闭（close() 不再触发 onCancel）
            close();
            if (opts.onConfirm) opts.onConfirm(users, role);
        });

        // ★ Q7（批次 B）：Tab 切换（仅 withAgents 时存在 tab 节点）
        Array.prototype.forEach.call(dlg.querySelectorAll('.rad-chat-share-tab'), function (b) {
            b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
        });
        switchTab('people');
        setTimeout(function () { try { searchEl.focus(); } catch (e) { /* ignore */ } }, 60);
        return { close: close, switchTab: switchTab };
    }

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.MemberPicker = {
        open: open, mapMembers: mapMembers, mapUsers: mapUsers,
        mapAgents: mapAgents, AGENTS_URL: AGENTS_URL,   // ★ Q7：执行体候选（可单测）
        mapTodos: mapTodos, TODOS_URL: TODOS_URL        // ★ B 深挖：待办候选（H2T 目标源）
    };
})(window);
