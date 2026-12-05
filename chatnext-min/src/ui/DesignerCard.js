/**
 * chatnext/ui/DesignerCard.js — 设计器产出卡（★ T6-3 / L1）
 *
 * 职责：把 `flow_designer_render` 的产出（designerType / entities 数 / artifactPath）
 * 渲染为一条可点击的产出卡，点击后**跳转定位**到对应视图：
 *   - BPM 类（designerType=bpm 或载荷带 processDefId）→ `bpmview.html?processDefId=…&processInstId=…`
 *   - 其余六类 → `/OOD#/view/{designerView}?artifactPath=…`
 *     （designerType→视图名映射与旧链 `NlpChatInlineFlow._handleDesignerRenderEvent` 的
 *      `designerClassMap` 对齐：database/uml/moduleSvg/knowledgeGraph/skillMap/agentNetwork）
 *
 * 数据来源（后端 `DesignerRenderingCapability.pushDesignerEvent`）：
 *   `{processInstId, activityId, artifactType, artifactPath, action, designerType, designerName,
 *     viewId, erDiagram:{entities[], relations[]}, timestamp}`
 *
 * 约定：同一 (designerType, artifactPath) 只保留一张卡（重复渲染 → 原地更新，不刷屏）。
 * 未知 designerType **不静默丢弃**：仍出卡（标题用原始类型名），只是不给跳转按钮。
 *
 * @since T6-3 (2026-09-15)
 */
(function (global) {
    'use strict';

    /** designerType → 中文名（与后端 designerName 的英文类名解耦，面向用户） */
    var NAMES = {
        database: '数据库设计',
        uml: 'UML / 类图',
        moduleSvg: '模块结构图',
        knowledgeGraph: '知识图谱',
        skillMap: '技能地图',
        agentNetwork: 'Agent 网络',
        er: 'ER 图',
        bpm: 'BPM 流程',
        // ★ 2026-09-18（page-workbench 对齐）：页面设计器（`.cls`）产出卡
        page: '页面设计器'
    };

    /** designerType → 图标（remixicon） */
    var ICONS = {
        database: 'ri-database-2-line',
        uml: 'ri-shape-2-line',
        moduleSvg: 'ri-node-tree',
        knowledgeGraph: 'ri-links-line',
        skillMap: 'ri-map-2-line',
        agentNetwork: 'ri-share-line',
        er: 'ri-database-2-line',
        bpm: 'ri-flow-chart',
        page: 'ri-window-2-line'
    };

    /**
     * designerType → OOD 视图名（对齐旧链 designerClassMap 的六类）。
     * `er` 是 `database` 的同义类型（后端校验两者都允许），视图名归一到 database。
     */
    var OOD_VIEWS = {
        database: 'database',
        er: 'database',
        uml: 'uml',
        moduleSvg: 'moduleSvg',
        knowledgeGraph: 'knowledgeGraph',
        skillMap: 'skillMap',
        agentNetwork: 'agentNetwork',
        // ★ 2026-09-18：页面设计器 → `/OOD#/view/oodmain`（与 OODShell 的 viewModules.oodmain 同名）
        page: 'oodmain'
    };

    /** 中文名（未知类型返回原样，不臆造） */
    function nameOf(type) {
        return NAMES[type] || String(type || '设计器');
    }

    function iconOf(type) {
        return ICONS[type] || 'ri-layout-masonry-line';
    }

    /** 实体/关系计数：优先 erDiagram（后端权威载荷），回退顶层的 entityCount/relationCount */
    function countOf(d, key, flatKey) {
        try {
            var dia = d && d.erDiagram;
            if (dia && dia[key] && typeof dia[key].length === 'number') return dia[key].length;
        } catch (e) { /* 载荷异常 → 回退 */ }
        var v = d && d[flatKey];
        return (typeof v === 'number' && v >= 0) ? v : null;
    }

    /**
     * 计算跳转目标（**纯函数**，便于单测/断言；无 DOM 依赖）。
     *
     * @returns {{kind:string, url:string, label:string, designerView:string}|null}
     *          null = 未知设计器类型（不出跳转按钮，仅留痕）
     */
    function resolveTarget(d) {
        d = d || {};
        var type = d.designerType || d.designer || d.viewId || '';
        var artifactPath = d.artifactPath || '';
        var processInstId = d.processInstId || '';
        var processDefId = d.processDefId || d.bpmProcessDefId || '';

        // BPM 类：显式 bpm 类型，或载荷带流程定义（设计器产出的是流程模型）
        if (type === 'bpm' || processDefId) {
            // ★ 入口闭环 T3(2026-09-24)：改指独立工作流设计器（原 bpmview.html 为只读 iframe 壳）
            var u = 'bpm-workbench.html';
            var qs = [];
            if (processDefId) qs.push('processDefId=' + encodeURIComponent(processDefId));
            if (processInstId) qs.push('processInstId=' + encodeURIComponent(processInstId));
            if (artifactPath) qs.push('artifactPath=' + encodeURIComponent(artifactPath));
            return {
                kind: 'bpm',
                url: u + (qs.length ? ('?' + qs.join('&')) : ''),
                label: '在 BPM 视图查看',
                designerView: 'bpm'
            };
        }

        var view = OOD_VIEWS[type];
        if (!view) return null;   // 未知类型：不猜、不给错跳转
        var url2 = '/OOD#/view/' + view;
        if (artifactPath) url2 += '?artifactPath=' + encodeURIComponent(artifactPath);
        return { kind: 'ood', url: url2, label: '在设计器视图查看', designerView: view };
    }

    function DesignerCard(container, options) {
        this.el = container;
        this.options = options || {};
        this._cards = {};       // key -> rec
        this._order = [];
    }

    DesignerCard.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    /** 打开跳转目标（新标签；BPM 视图为独立页，设计器视图为 OOD 深链） */
    DesignerCard.prototype._open = function (url) {
        try {
            var w = global.open(url, '_blank');
            if (w) { try { w.opener = null; } catch (e) { /* 老浏览器忽略 */ } }
            console.log('[ChatNext.DesignerCard] 跳转: ' + url);
        } catch (e) {
            console.warn('[ChatNext.DesignerCard] 跳转失败: ' + e.message + ' url=' + url);
        }
    };

    /**
     * 渲染/更新一张产出卡。
     * @param d    事件载荷（flow_designer_render）
     * @param type 事件名（用于文案区分 render/switch，可空）
     */
    DesignerCard.prototype.render = function (d, type) {
        d = d || {};
        var designerType = d.designerType || d.designer || d.viewId || 'unknown';
        var artifactPath = d.artifactPath || '';
        var key = designerType + '|' + artifactPath;
        var target = resolveTarget(d);
        var entities = countOf(d, 'entities', 'entityCount');
        var relations = countOf(d, 'relations', 'relationCount');

        var rec = this._cards[key];
        if (!rec) {
            var el = document.createElement('div');
            el.className = 'cn-dcard';
            el.setAttribute('data-designer', designerType);
            el.innerHTML =
                '<div class="cn-dcard-head">' +
                  '<i class="' + iconOf(designerType) + '"></i>' +
                  '<span class="cn-dcard-title"></span>' +
                  '<span class="cn-dcard-meta"></span>' +
                '</div>' +
                '<div class="cn-dcard-path" style="display:none;"></div>' +
                '<div class="cn-dcard-ops"></div>';
            if (this.el) this.el.appendChild(el);
            rec = {
                key: key, designerType: designerType, artifactPath: artifactPath,
                designerView: target ? target.designerView : '',
                el: el,
                titleEl: el.querySelector('.cn-dcard-title'),
                metaEl: el.querySelector('.cn-dcard-meta'),
                pathEl: el.querySelector('.cn-dcard-path'),
                opsEl: el.querySelector('.cn-dcard-ops')
            };
            if (d.processInstId) el.setAttribute('data-process', d.processInstId);
            this._cards[key] = rec;
            this._order.push(key);
            if (this._order.length > 50) {           // 上限保护：只保留最近 50 张
                var drop = this._order.shift();
                var old = this._cards[drop];
                if (old && old.el && old.el.parentNode) old.el.parentNode.removeChild(old.el);
                delete this._cards[drop];
            }
        }

        rec.designerView = target ? target.designerView : rec.designerView;
        if (d.processInstId && !rec.el.getAttribute('data-process')) {
            rec.el.setAttribute('data-process', d.processInstId);
        }
        rec.titleEl.textContent = nameOf(designerType) + ' · 产出' +
            (type === 'flow_designer_switch' ? '（切换）' : '');
        var meta = [];
        if (entities != null) meta.push(entities + ' 实体');
        if (relations != null) meta.push(relations + ' 关系');
        if (!meta.length) meta.push('无图数据');
        rec.metaEl.textContent = meta.join(' / ');

        if (artifactPath) {
            rec.pathEl.style.display = '';
            rec.pathEl.textContent = artifactPath;
            rec.pathEl.title = artifactPath;
        } else {
            rec.pathEl.style.display = 'none';
        }

        rec.opsEl.innerHTML = '';
        if (target) {
            var btn = document.createElement('button');
            btn.className = 'rad-human-op-btn';
            btn.setAttribute('data-dcard-open', target.kind);
            btn.innerHTML = '<i class="ri-external-link-line"></i> ' + target.label;
            var self = this;
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                self._open(target.url);
            });
            rec.opsEl.appendChild(btn);
        } else {
            var tip = document.createElement('span');
            tip.className = 'cn-dcard-tip';
            tip.textContent = '未知设计器类型「' + designerType + '」，无可用跳转';
            rec.opsEl.appendChild(tip);
            console.warn('[ChatNext.DesignerCard] 未知 designerType: ' + designerType + '（已出卡，未提供跳转）');
        }

        rec.target = target;
        console.info('[ChatNext.DesignerCard] 产出卡: type=' + designerType
            + ', entities=' + (entities == null ? '-' : entities)
            + ', path=' + (artifactPath || '-')
            + (target ? (', jump=' + target.url) : ''));
        return this;
    };

    /**
     * 流程画布刷新（`bpm_process_refresh`）：在该流程的 BPM 类卡片上提示"可刷新"。
     * 没有对应卡片时仅留痕（不造卡）。
     */
    DesignerCard.prototype.onProcessRefresh = function (d) {
        d = d || {};
        var pid = d.processInstId || '';
        var hit = 0;
        for (var i = this._order.length - 1; i >= 0; i--) {
            var rec = this._cards[this._order[i]];
            if (!rec || !rec.el) continue;
            if (rec.el.getAttribute('data-designer') !== 'bpm') continue;
            if (pid && rec.el.getAttribute('data-process') && rec.el.getAttribute('data-process') !== pid) continue;
            rec.el.classList.add('is-stale');
            hit++;
        }
        console.info('[ChatNext.DesignerCard] 流程画布刷新提示: processInstId=' + (pid || '-') + ', 命中卡片=' + hit);
        return this;
    };

    /** 视图切换（`flow_designer_switch`）：标记对应卡片为当前激活视图 */
    DesignerCard.prototype.markActive = function (d) {
        d = d || {};
        var viewId = d.viewId || d.designerType || '';
        for (var i = 0; i < this._order.length; i++) {
            var rec = this._cards[this._order[i]];
            if (rec && rec.el) {
                rec.el.classList.toggle('is-active', !!viewId && rec.designerView === viewId);
            }
        }
        return this;
    };

    DesignerCard.NAMES = NAMES;
    DesignerCard.OOD_VIEWS = OOD_VIEWS;
    DesignerCard.resolveTarget = resolveTarget;      // ★ 纯函数出口（单测/断言用）
    DesignerCard.nameOf = nameOf;

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.DesignerCard = DesignerCard;
})(window);
