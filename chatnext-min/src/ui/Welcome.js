/**
 * chatnext/ui/Welcome.js — 欢迎区 + 快捷卡（P0-4，★ T6-1 起由 Agent Profile 驱动）
 *
 * 定位：独立入口页的**业务入口**。卡片与文案取自 `window.CHATNEXT_PROFILE`
 *      （见 `RAD/chatnext/profiles/*.js`，页面在 App.js 之前引入）；
 *      **未注入 profile 时回退为财务卡**，保证 finance-agent 历史行为不变。
 * 防闪屏：整块只在"无消息"时渲染一次；首条消息 append 时由 MessageList.removeWelcome() 移除。
 * 事件委托：监听绑在持久容器（消息区）上，跨多次 show()/remove() 均有效。
 */
(function (global) {
    'use strict';

    /**
     * 默认快捷卡 —— **通用底座不再内置任何业务卡**（★ 2026-10-09 剥离业务污染 R-4）。
     *
     * <p>原实现：底座内置 9 张**财务业务卡**（业务数据日报/业务单据直付/业财对账/往来管家/税务雷达/
     * 凭证引擎 + 流程编排/知识中枢/专利慧眼）作为"未注入 profile 时的回退"。这既把业务清单
     * 埋进了通用内核，也让**任何未注入 profile 的入口页显示财务快捷卡**。</p>
     *
     * <p>现口径：业务卡一律由入口 profile 的 `cards` 声明（财务那份见
     * `RAD/chatnext/profiles/finance-agent.js`）；本数组为空 = 无卡片区（不展示任何业务项）。
     * 保留 `global.ChatNext.WelcomeDefaultCards` 导出仅为**兼容旧引用**（现已为空数组）。</p>
     *
     * <p>`sceneId` 语义未变：点击卡片先把对应场景锁定（见 App._onWelcomePick），使发送链带上
     * `sceneId=<id>&lockedScene=1` 直达该场景；`sceneId` 需命中该入口的可见场景目录
     * （场景同样由 profile 声明，见 ScenePicker.scenes）。</p>
     */
    var DEFAULT_CARDS = [];

    /** 默认文案 —— 通用兜底（业务入口应在 profile 里写自己的 welcomeTitle/welcomeDesc） */
    var DEFAULT_TITLE = '智能体 · 执行交互台';
    var DEFAULT_DESC = '选择下方快捷方式，或直接输入你的任务';

    /**
     * 解析当前生效的 Agent Profile。
     * 优先级：handlers.profile（App 显式传入）> window.CHATNEXT_PROFILE（页面注入）> 空对象。
     */
    function resolveProfile(handlers) {
        if (handlers && handlers.profile) return handlers.profile;
        return global.CHATNEXT_PROFILE || {};
    }

    function Welcome(container, handlers) {
        this.el = container;
        this.h = handlers || {};
        this.profile = resolveProfile(this.h);
        var declared = (this.profile.cards && this.profile.cards.length) ? this.profile.cards : DEFAULT_CARDS;
        // ★ 2026-10-19 P0：按当前主体有效 Grant 过滤域相关快捷卡；无 domain 元数据的卡保持原样。
        this._cards = declared.filter(cardAllowed);
        this._declaredCount = declared.length;
        if (this._cards.length !== declared.length) {
            console.info('[ChatNext.Welcome] 按授权过滤快捷卡: ' + (declared.length - this._cards.length)
                + ' 张不可用（已隐藏）');
        }
        // ★ 2026-10-28（决策域四大模块）：两级卡片 —— kind=module 为一级入口，children 为二级业务卡。
        this._prepareTwoLevel();
        this._bound = false;
    }

    /**
     * ★ 2026-10-28（决策域四大模块改造 P0）：解析两级卡片。
     *
     * <p>口径（方案 §3.2/§9.2）：</p>
     * <ul>
     *   <li>{@code kind="module"} 的卡为**模块入口卡**（点击只展开二级面板，不发送提示词）；</li>
     *   <li>{@code children:[id…]} 指向同一 profile 内的业务卡（{@code kind="card"} 可省略）；
     *       二级卡同样经过授权过滤 —— 无权限的卡不会出现在面板里；</li>
     *   <li>其余卡（技能/研发/技术等旧卡）平铺进「更多入口」，行为与改造前一致。</li>
     * </ul>
     */
    Welcome.prototype._prepareTwoLevel = function () {
        var cards = this._cards;
        var byId = {};
        var i;
        for (i = 0; i < cards.length; i++) {
            cards[i]._index = i;
            if (cards[i].id) byId[cards[i].id] = cards[i];
        }
        var modules = [], rest = [];
        for (i = 0; i < cards.length; i++) {
            var c = cards[i];
            if (c.kind === 'module') {
                var kids = [];
                var ids = c.children || [];
                for (var j = 0; j < ids.length; j++) {
                    if (byId[ids[j]]) kids.push(byId[ids[j]]);
                }
                c._children = kids;
                modules.push(c);
            } else {
                rest.push(c);
            }
        }
        this._modules = modules;
        this._rest = rest;
    };

    /**
     * 卡片是否可用。
     *
     * <p>卡片元数据：{@code domain / agent / operation / dataDomain} 均可选；
     * 未声明 domain 的卡不参与域过滤（知识问答、流程编排、工作台等）。
     * `__AUTHZ_GRANTS` 未加载（null）时不隐藏，避免前端异常导致入口不可用；
     * 工具级 PEP 仍会在执行时兜底。</p>
     */
    function cardAllowed(c) {
        if (!c || !c.domain) return true;
        if (global.__AUTHZ_SUPER) return true;
        var grants = global.__AUTHZ_GRANTS;
        if (!grants) return true;
        for (var i = 0; i < grants.length; i++) {
            var g = grants[i] || {};
            if (g.domain !== '*' && g.domain !== c.domain) continue;
            if (c.operation && g.operations && g.operations.length
                && g.operations.indexOf(c.operation) < 0) continue;
            if (c.dataDomain && g.dataDomains && g.dataDomains.length
                && g.dataDomains.indexOf(c.dataDomain) < 0) continue;
            if (c.agent && g.agents && g.agents.length
                && g.agents.indexOf('*') < 0 && g.agents.indexOf(c.agent) < 0) continue;
            return true;
        }
        return false;
    }

    Welcome.prototype.show = function () {
        if (!this.el) return this;
        if (this.el.querySelector('.cn-welcome')) return this;    // 幂等
        var title = this.profile.welcomeTitle || this.profile.title || DEFAULT_TITLE;
        var desc = this.profile.welcomeDesc || DEFAULT_DESC;
        var modules = this._modules || [];
        var html = '<div class="cn-welcome">' +
            '<div class="cn-welcome-icon"><i class="ri-sparkling-2-fill"></i></div>' +
            '<div class="cn-welcome-title">' + esc(title) + '</div>' +
            '<div class="cn-welcome-desc">' + esc(desc) + '</div>';
        if (!modules.length) {
            // 无模块声明（财务/教育等入口）：保持改造前的单层平铺
            html += '<div class="cn-welcome-grid">' + this._cardsHtml(this._cards) + '</div>';
        } else {
            html += '<div class="cn-welcome-grid cn-welcome-grid-modules">';
            for (var i = 0; i < modules.length; i++) {
                var m = modules[i];
                html += '<div class="cn-welcome-card cn-welcome-module" role="button" tabindex="0"'
                    + ' data-i="' + m._index + '" data-mod="1" aria-expanded="false"'
                    + ' aria-label="' + esc((m.label || '') + ' ' + (m.sub || '')) + '">' +
                    '<i class="' + esc(m.icon || '') + ' cn-welcome-ic"></i>' +
                    '<div class="cn-welcome-body"><div class="cn-welcome-label">' + esc(m.label || '') + '</div>' +
                    '<div class="cn-welcome-sub">' + esc(m.sub || '') + '</div></div>' +
                    '<i class="ri-arrow-down-s-line cn-welcome-more-ic"></i></div>';
            }
            html += '</div><div class="cn-welcome-panel" hidden></div>';
            if (this._rest.length) {
                html += '<div class="cn-welcome-more-wrap">' +
                    '<button type="button" class="cn-welcome-more-toggle" aria-expanded="false">更多入口（'
                    + this._rest.length + '）<i class="ri-arrow-down-s-line"></i></button>' +
                    '<div class="cn-welcome-grid cn-welcome-grid-more" hidden>'
                    + this._cardsHtml(this._rest) + '</div></div>';
            }
        }
        html += '</div>';
        this.el.insertAdjacentHTML('afterbegin', html);
        this._bind();
        this._bindMore();
        return this;
    };

    /**
     * 卡片 HTML（一级模块卡与二级业务卡共用；{@code data-i} 指向 {@link Welcome#_cards} 下标）。
     * 授权被全部过滤时给出可读空态，不静默留白。
     */
    Welcome.prototype._cardsHtml = function (list) {
        var html = '';
        if (!list.length && this._declaredCount > 0) {
            html += '<div class="cn-welcome-empty" role="status">' +
                '<i class="ri-shield-keyhole-line cn-welcome-empty-ic"></i>' +
                '<div class="cn-welcome-empty-body">' +
                '<div class="cn-welcome-empty-title">暂无可用的业务入口</div>' +
                '<div class="cn-welcome-empty-desc">当前账号未获得对应业务域的授权，请联系管理员开通后刷新页面。</div>' +
                '</div></div>';
            return html;
        }
        for (var i = 0; i < list.length; i++) {
            var c = list[i];
            html += '<div class="cn-welcome-card" role="button" tabindex="0" data-i="' + c._index + '"'
                + ' aria-label="' + esc((c.label || '') + ' ' + (c.sub || '')) + '">' +
                '<i class="' + esc(c.icon || '') + ' cn-welcome-ic"></i>' +
                '<div class="cn-welcome-body"><div class="cn-welcome-label">' + esc(c.label || '') + '</div>' +
                '<div class="cn-welcome-sub">' + esc(c.sub || '') + '</div></div></div>';
        }
        return html;
    };

    /**
     * ★ 2026-10-28：展开/收起一级模块的二级面板（不发送提示词）。
     * 无子卡时按 {@code soon} 区分"建设中"与"未授权"，不输出空白面板。
     */
    Welcome.prototype._toggleModule = function (index) {
        var panel = this.el && this.el.querySelector('.cn-welcome-panel');
        if (!panel) return;
        var modEls = this.el.querySelectorAll('.cn-welcome-module');
        var card = null;
        for (var k = 0; k < modEls.length; k++) {
            if (parseInt(modEls[k].getAttribute('data-i'), 10) === index) { card = modEls[k]; break; }
        }
        var isOpen = panel.getAttribute('data-i') === String(index) && !panel.hidden;
        if (isOpen) {
            panel.hidden = true;
            panel.innerHTML = '';
            panel.removeAttribute('data-i');
            if (card) {
                card.setAttribute('aria-expanded', 'false');
                card.classList.remove('is-open');
            }
            return;
        }
        var m = this._cards[index];
        if (!m) return;
        var kids = m._children || [];
        var body;
        if (!kids.length) {
            body = '<div class="cn-welcome-hint">' + (m.soon
                ? '该模块正在建设中（' + esc(m.sub || '') + '），上线后在此展开业务卡。'
                : '当前账号没有该模块的可读业务卡（未授权或暂未配置）。') + '</div>';
        } else {
            body = '<div class="cn-welcome-grid">' + this._cardsHtml(kids) + '</div>';
        }
        panel.innerHTML = '<div class="cn-welcome-panel-head">' +
            '<span class="cn-welcome-panel-title">' + esc(m.label || '') + '</span>' +
            '<button type="button" class="cn-welcome-panel-close" aria-label="收起">收起</button></div>' + body;
        panel.hidden = false;
        panel.setAttribute('data-i', String(index));
        if (card) {
            card.setAttribute('aria-expanded', 'true');
            card.classList.add('is-open');
        }
        var self = this;
        var close = panel.querySelector('.cn-welcome-panel-close');
        if (close) close.addEventListener('click', function () { self._toggleModule(index); });
    };

    /** 「更多入口」折叠开关（技能/研发/技术等非模块卡）。 */
    Welcome.prototype._bindMore = function () {
        var btn = this.el && this.el.querySelector('.cn-welcome-more-toggle');
        if (!btn) return;
        btn.addEventListener('click', function () {
            var wrap = btn.parentElement;
            var grid = wrap && wrap.querySelector('.cn-welcome-grid-more');
            if (!grid) return;
            var open = grid.hidden;
            grid.hidden = !open;
            btn.setAttribute('aria-expanded', open ? 'true' : 'false');
            btn.classList.toggle('is-open', open);
        });
    };

    /**
     * ★ 2026-09-14 真机实测缺陷修复：监听必须绑在**持久容器**（`this.el`）上做事件委托。
     *   原实现绑在 `show()` 每次重建的 `.cn-welcome` 节点上，且 `_bound` 早退 →
     *   "首条消息移除欢迎区 → 新建会话再 show()" 后，新插入的卡片**没有任何监听**（死卡，点击无响应）。
     *   委托到持久容器（消息区）后，跨多次 show()/remove() 均有效；`_bound` 仍防重复绑定。
     */
    Welcome.prototype._bind = function () {
        if (this._bound) return;
        var self = this;
        // ★ U19 续：键盘等价操作 —— 找到卡片后**直接触发其 click**（复用同一套动作分发），
        //   避免"键盘一套逻辑、鼠标一套逻辑"再次漂移。
        this.el.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
            var el = e.target;
            while (el && el !== self.el && !(el.className && String(el.className).indexOf('cn-welcome-card') >= 0)) {
                el = el.parentElement;
            }
            if (!el || el === self.el || !el.className
                || String(el.className).indexOf('cn-welcome-card') < 0) return;
            e.preventDefault();
            el.click();
        });
        this.el.addEventListener('click', function (e) {
            var el = e.target;
            while (el && el !== self.el && !(el.className && String(el.className).indexOf('cn-welcome-card') >= 0)) {
                el = el.parentElement;
            }
            if (!el || el === self.el) return;
            if (!el.className || String(el.className).indexOf('cn-welcome-card') < 0) return;
            var idx = parseInt(el.getAttribute('data-i'), 10);
            var c = self._cards[idx];
            if (!c) return;
            // ★ 2026-10-28（决策域四大模块）：一级模块卡只展开二级面板，**不发送提示词**；
            //   欢迎区保留（可反复切换模块/再点业务卡）。
            if (c.kind === 'module') {
                self._toggleModule(idx);
                return;
            }
            // ★ T11(2026-09-16)：卡片分两类 ——
            //   · 提示词卡（有 `text`）：点击即发消息 → 清理欢迎区（保持原行为）
            //   · 本地动作卡（有 `action`，如 dev-agent 的「知识库检索/维护」→ 打开 KbPanel）：
            //     不产生消息，故**保留欢迎区**，便于反复点击；动作由宿主 onPick 第三参处理（见 App._runCardAction）
            var isLocalAction = !!c.action;
            if (!isLocalAction) self.remove();
            self.h.onPick && self.h.onPick(c.text, c.label, c);
        });
        this._bound = true;
    };

    Welcome.prototype.remove = function () {
        var w = this.el && this.el.querySelector('.cn-welcome');
        if (w) w.remove();
        return this;
    };

    /** 当前生效的卡片清单（profile 注入或默认财务卡）。 */
    Welcome.prototype.cards = function () { return this._cards; };

    /** HTML 转义 —— 卡片/标题文案注入 innerHTML 前统一处理。 */
    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Welcome = Welcome;
    global.ChatNext.WelcomeDefaultCards = DEFAULT_CARDS;
})(window);
