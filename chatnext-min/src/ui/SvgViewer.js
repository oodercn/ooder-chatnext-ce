/**
 * chatnext/ui/SvgViewer.js — 零依赖 SVG 图形查看器（i 对齐 /OOD 的 SVGPaper 接入）
 *
 * 旧架构：`ood/js/UI/SVGPaper.js`（128KB 形状库，声明为 oodjs 组件类，绑定 ood 框架）
 *   → **不可复用**，故按"零依赖自建"实现同等的**渲染 + 缩放/平移/下载**能力。
 *
 * 支持的输入（对齐 `DocViewRenderCapability#buildSvgPaperContentFromParams` 与
 * `skills/rad-component-reader/prompts/svg-deep-design.md` 的输出规范）：
 *   1. 原生 SVG 标记：`content` 含 `<svg …>`（阶段1 自由构建产物 / render_document format=svg）；
 *   2. SVGPaper 配置 JSON：
 *      `{diagramType, caption, width, height, connectorStyle, styleHints:{layout}, edges:[…],
 *        children:[{alias, svgTag, attr:{KEY:{x,y,width,height,fill,stroke…}, TEXT:{text,…}}}]}`
 *      （`childrens` / `nodes` 为兼容别名；`{html:'<svg…>|JSON'}` 为 DocView 约定的包裹形态）；
 *   3. 上述 JSON 字符串（LLM 通过 render_svg_paper 的 content 直接传入）。
 *
 * ★ 形状库（对齐旧 SVGPaper 的 svgTag 体系，共 30+ 族）：
 *   `FlowChart:*` 33 种（Process/PredefinedProcess/ProcessISO9000/Decision/Document/PredefinedDocument/
 *   Documents/Data/StoredData/InternalStorage/SequentialData/DirectData/ManualInput/ManualOperation/
 *   Card/PaperType/Display/Preparation/LoopLimit/Termination/Collate/Delay/Extract/Merge/Or/Sort/
 *   SummingJunction/Database/OnPageRefrence/OffPageRefrence/Transport/Callout/Wave）
 *   `Shapes:*` 8 种（Circle/Ellipse/Rect/Triangle/Start5points/Line/Bezier/Text）、`Tips:*`（气泡→圆角）、
 *   `Connectors:Straight|Bezier|flowchart` 与 `Arrow:1..16`（带 `KEY.path` 直接绘制；带 `fromObj/toObj` 转为引用连线）。
 *
 * ★ 自动布局（对齐 svg-deep-design.md 的 diagramType/布局映射）：
 *   `styleHints.layout`（vertical | horizontal | layered | tree | grid）优先，
 *   否则按 `diagramType` 推断（flowchart→vertical · architecture→layered · orgchart|mindmap→tree ·
 *   timeline→horizontal · topology|network|freeform|uml|erd→grid）。层内居中，节点带 x/y 时以配置为准。
 *
 * ★ 连线样式：`connectorStyle` → Straight（默认直线）/ Orthogonal / Flowchart（折线）/ Bezier（曲线），带箭头。
 *
 * 交互对齐 SVGPaper 的 `CustomSVGPaperAction`（ZOOM_IN / ZOOM_OUT / RESET_VIEW / EXPORT_SVG）：
 *   工具条〔缩小 · 比例 · 放大 · 适应 · 下载〕+ 滚轮缩放 + 拖拽平移。
 *
 * 约束：禁止原生弹窗；无第三方依赖。
 * 安全：LLM 产出的标记在注入前去除 `<script>` / `<foreignObject>` / `on*=` / `javascript:`。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';

    var SVG_NS = 'http://www.w3.org/2000/svg';
    var VIEW_H = 340;          // 视口高度（px）
    var ZOOM_MIN = 0.2, ZOOM_MAX = 8;

    /* ---------- 基础工具 ---------- */

    function esc(s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    }

    /** 去除可执行标记（LLM/外部分界输入的安全边界处理） */
    function sanitize(markup) {
        return String(markup == null ? '' : markup)
            .replace(/<\s*script[\s\S]*?<\s*\/\s*script\s*>/gi, '')
            .replace(/<\s*(foreignObject|iframe|use)\b[^>]*>/gi, '')
            .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
            .replace(/javascript\s*:/gi, '');
    }

    /** 内容识别：标记 or 配置 */
    function parseContent(content) {
        var s = String(content == null ? '' : content).trim();
        if (!s) return null;
        if (s.charAt(0) === '{' || s.charAt(0) === '[') {
            var o = null;
            try { o = JSON.parse(s); } catch (e) { o = null; }   // 非 JSON 的 `{…}` 文本 → 交由下游降级
            if (o && typeof o === 'object') {
                if (o.html) return parseContent(o.html);                        // DocView 约定 { html: … }
                if (o.children || o.childrens || o.nodes) return { config: o };
                if (o.svg) return { markup: String(o.svg) };
            }
        }
        if (/<\s*svg[\s>]/i.test(s)) return { markup: s };
        return null;
    }

    function num(v, dft) {
        var n = parseFloat(v);
        return isNaN(n) ? dft : n;
    }

    /**
     * ★ 2026-10-18（SVG 渲染审计）：LLM 可能把 children/nodes/edges 的每个元素传成
     * JSON 字符串（实测 `nodes:["{\"id\":\"nlp\",...}"]`）。此处统一解析，解析失败返回 null。
     */
    function objOf(v) {
        if (typeof v !== 'string') return v;
        var s = v.trim();
        if (!s || (s.charAt(0) !== '{' && s.charAt(0) !== '[')) return null;
        try { return JSON.parse(s); } catch (e) { return null; }
    }

    function pts(arr) {
        var out = [];
        for (var i = 0; i < arr.length; i++) out.push(arr[i][0] + ',' + arr[i][1]);
        return out.join(' ');
    }

    /* ---------- svgTag → 形状族（对齐旧 SVGPaper 全家族） ---------- */

    function familyOf(tag) {
        var t = String(tag || '').toLowerCase();
        // 连接器 / 箭头
        if (t.indexOf('connector') >= 0 || t.indexOf('arrow') >= 0) return 'connector';
        if (t.indexOf('tips:') >= 0) return 'tip';
        if (t.indexOf('shapes:') >= 0) {
            var s = t.split(':')[1];
            if (s === 'line') return 'line';
            if (s === 'bezier') return 'bezier';
            if (s === 'text') return 'text';
            if (s === 'circle') return 'circle';
            if (s === 'ellipse') return 'ellipse';
            if (s === 'triangle') return 'triangle';
            if (s === 'start5points') return 'star';
            return 'rect';
        }
        var kind = t.indexOf(':') >= 0 ? t.split(':')[1] : t;
        switch (kind) {
            case 'process': return 'rect';
            case 'predefinedprocess': return 'predefined';
            case 'processiso9000': return 'iso';
            case 'decision': return 'diamond';
            case 'document': case 'papertype': return 'document';
            case 'predefineddocument': return 'predefined-doc';
            case 'documents': return 'documents';
            case 'data': return 'parallelogram';
            case 'storeddata': case 'sequentialdata': return 'stored-data';
            case 'internalstorage': return 'internal';
            case 'directdata': return 'direct-data';
            case 'manualinput': return 'manual-input';
            case 'manualoperation': return 'manual-op';
            case 'card': return 'card';
            case 'display': return 'display';
            case 'preparation': return 'hexagon';
            case 'looplimit': return 'loop-limit';
            case 'termination': return 'round';
            case 'collate': return 'collate';
            case 'delay': return 'delay';
            case 'extract': return 'triangle';
            case 'merge': return 'triangle-down';
            case 'or': case 'summingjunction': case 'onpagerefrence': return 'circle';
            case 'sort': return 'diamond';
            case 'database': return 'cylinder';
            case 'offpagerefrence': return 'off-page';
            case 'transport': case 'wave': return 'round';
            case 'callout': return 'callout';
            default: return 'rect';
        }
    }

    function shapeSvg(node) {
        var k = node.key, w = node.w, h = node.h, x = node.x, y = node.y;
        var fill = k.fill || 'var(--ood-bg-light,#f7f7f8)';
        var stroke = k.stroke || 'var(--ood-primary,#2563eb)';
        var sw = num(k['stroke-width'], 1.5);
        var rx = num(k.r, 4);
        var a = ' fill="' + esc(fill) + '" stroke="' + esc(stroke) + '" stroke-width="' + sw + '" stroke-linejoin="round"';
        var aN = ' fill="none" stroke="' + esc(stroke) + '" stroke-width="' + sw + '"';
        var x2 = x + w, y2 = y + h, cx = x + w / 2, cy = y + h / 2;
        var f = node.family;

        // 连接器/箭头：优先直接用配置的 path（相对坐标 → 平移）
        if (f === 'connector') {
            if (!k.path) return '';
            return '<path d="' + esc(k.path) + '" transform="translate(' + x + ',' + y + ')"' + aN + '/>';
        }
        if (f === 'line') return '<line x1="' + x + '" y1="' + y + '" x2="' + x2 + '" y2="' + y2 + '"' + aN + '/>';
        if (f === 'bezier') {
            return '<path d="M' + x + ',' + y + 'C' + (x + w * 0.4) + ',' + y + ' ' + (x + w * 0.6) + ',' + y2 +
                ' ' + x2 + ',' + y2 + '"' + aN + '/>';
        }
        if (f === 'text') return '';

        var sk = Math.min(w * 0.2, 18);
        switch (f) {
            case 'diamond': return '<polygon points="' + pts([[cx, y], [x2, cy], [cx, y2], [x, cy]]) + '"' + a + '/>';
            case 'triangle': return '<polygon points="' + pts([[cx, y], [x2, y2], [x, y2]]) + '"' + a + '/>';
            case 'triangle-down': return '<polygon points="' + pts([[x, y], [x2, y], [cx, y2]]) + '"' + a + '/>';
            case 'parallelogram': return '<polygon points="' + pts([[x + sk, y], [x2, y], [x2 - sk, y2], [x, y2]]) + '"' + a + '/>';
            case 'direct-data': return '<polygon points="' + pts([[x, y], [x2, y], [x2 - sk, y2], [x + sk, y2]]) + '"' + a + '/>';
            case 'manual-input': return '<polygon points="' + pts([[x, y + sk], [x2, y], [x2, y2], [x, y2]]) + '"' + a + '/>';
            case 'manual-op': return '<polygon points="' + pts([[x, y], [x2, y], [x2 - sk, y2], [x + sk, y2]]) + '"' + a + '/>';
            case 'hexagon':
                var hx = Math.min(w * 0.18, 20);
                return '<polygon points="' + pts([[x + hx, y], [x2 - hx, y], [x2, cy], [x2 - hx, y2], [x + hx, y2], [x, cy]]) + '"' + a + '/>';
            case 'circle': return '<circle cx="' + cx + '" cy="' + cy + '" r="' + (Math.min(w, h) / 2) + '"' + a + '/>';
            case 'ellipse': return '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + (w / 2) + '" ry="' + (h / 2) + '"' + a + '/>';
            case 'cylinder':
                return '<path d="M' + x + ',' + (y + 6) + 'V' + (y2 - 6) + 'A' + (w / 2) + ',6 0 0,0 ' + x2 + ',' + (y2 - 6) +
                       'V' + (y + 6) + 'A' + (w / 2) + ',6 0 0,1 ' + x + ',' + (y + 6) + 'Z"' + a + '/>' +
                       '<path d="M' + x + ',' + (y + 6) + 'A' + (w / 2) + ',6 0 0,0 ' + x2 + ',' + (y + 6) + '"' + aN + '/>';
            case 'document': case 'predefined-doc':
                var wv = Math.min(h * 0.18, 12);
                var doc = 'M' + x + ',' + y + 'H' + x2 + 'V' + (y2 - wv) + 'C' + (x2 - w * 0.25) + ',' + (y2 - 2 * wv) +
                    ' ' + (x + w * 0.25) + ',' + y2 + ' ' + x + ',' + (y2 - wv) + 'Z';
                return '<path d="' + doc + '"' + a + '/>' +
                    (f === 'predefined-doc' ? '<path d="M' + (x + 12) + ',' + y + 'V' + (y2 - wv) + '"' + aN + '/>' : '');
            case 'documents':
                var off = Math.min(8, w * 0.06), wv3 = Math.min(h * 0.16, 10);
                var docOf = function (ox, oy, ow, oh) {
                    var xb = ox + ow, yb = oy + oh;
                    return 'M' + ox + ',' + oy + 'H' + xb + 'V' + (yb - wv3) + 'C' + (xb - ow * 0.25) + ',' + (yb - 2 * wv3) +
                        ' ' + (ox + ow * 0.25) + ',' + yb + ' ' + ox + ',' + (yb - wv3) + 'Z';
                };
                return '<path d="' + docOf(x + off, y, w - off, h - off) + '"' + a + '/>' +
                       '<path d="' + docOf(x, y + off, w - off, h - off) + '"' + a + '/>';
            case 'stored-data':
                return '<path d="M' + (x + w * 0.15) + ',' + y + 'H' + (x2 - w * 0.15) + 'C' + x2 + ',' + y + ' ' + x2 + ',' + y2 +
                    ' ' + (x2 - w * 0.15) + ',' + y2 + 'H' + (x + w * 0.15) + 'C' + x + ',' + y2 + ' ' + x + ',' + y +
                    ' ' + (x + w * 0.15) + ',' + y + 'Z"' + a + '/>';
            case 'internal':
                return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"' + a + '/>' +
                       '<path d="M' + (x + 12) + ',' + y + 'V' + y2 + 'M' + x + ',' + (y + 10) + 'H' + x2 + '"' + aN + '/>';
            case 'predefined':
                return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"' + a + '/>' +
                       '<path d="M' + (x + 12) + ',' + y + 'V' + y2 + 'M' + (x2 - 12) + ',' + y + 'V' + y2 + '"' + aN + '/>';
            case 'iso':
                return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"' + a + '/>' +
                       '<rect x="' + (x + 5) + '" y="' + (y + 5) + '" width="' + Math.max(1, w - 10) + '" height="' +
                       Math.max(1, h - 10) + '"' + aN + '/>';
            case 'card':
                var ck = Math.min(w * 0.18, h * 0.35, 20);
                return '<path d="M' + x + ',' + y + 'H' + (x2 - ck) + 'L' + x2 + ',' + (y + ck) + 'V' + y2 + 'H' + x + 'Z"' + a + '/>';
            case 'display':
                return '<path d="M' + (x + w * 0.15) + ',' + y + 'H' + x2 + 'V' + y2 + 'H' + (x + w * 0.15) + 'A' + (w * 0.15) +
                    ',' + (h / 2) + ' 0 0,1 ' + (x + w * 0.15) + ',' + y + 'Z"' + a + '/>';
            case 'loop-limit':
                var lk = Math.min(h * 0.22, 14);
                return '<path d="M' + x + ',' + (y + lk) + 'Q' + x + ',' + y + ' ' + (x + 10) + ',' + y + 'H' + (x2 - 10) +
                    'Q' + x2 + ',' + y + ' ' + x2 + ',' + (y + lk) + 'V' + (y2 - lk) + 'Q' + x2 + ',' + y2 + ' ' + (x2 - 10) + ',' + y2 +
                    'H' + (x + 10) + 'Q' + x + ',' + y2 + ' ' + x + ',' + (y2 - lk) + 'Z"' + a + '/>';
            case 'collate':
                return '<path d="M' + x + ',' + y + 'L' + x2 + ',' + y + 'L' + x + ',' + y2 + 'L' + x2 + ',' + y2 + 'Z"' + a + '/>';
            case 'delay':
                return '<path d="M' + x + ',' + y + 'H' + cx + 'A' + (w / 2) + ',' + (h / 2) + ' 0 0,1 ' + cx + ',' + y2 +
                    'H' + x + 'Z"' + a + '/>';
            case 'off-page':
                return '<polygon points="' + pts([[x, y], [x2, y], [x2, y2], [cx, y2 - Math.min(h * 0.3, 18)], [x, y2]]) + '"' + a + '/>';
            case 'callout':
                return '<path d="M' + x + ',' + y + 'H' + x2 + 'V' + (y2 - h * 0.25) + 'H' + (x + w * 0.4) + 'L' + x + ',' + y2 + 'Z"' + a + '/>';
            case 'star':
                var R = Math.min(w, h) / 2, r2 = R * 0.42, sp = [];
                for (var si = 0; si < 10; si++) {
                    var ang = -Math.PI / 2 + si * Math.PI / 5, rad = (si % 2 === 0) ? R : r2;
                    sp.push([cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)]);
                }
                return '<polygon points="' + pts(sp) + '"' + a + '/>';
            case 'tip': case 'round':
                return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' +
                    Math.min(h / 2, 22) + '"' + a + '/>';
            default:
                return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + rx + '"' + a + '/>';
        }
    }

    /** 节点文案按可用宽度换行（最多 2 行，避免长标签溢出节点框）。 */
    function wrapLabel(label, maxW, fs) {
        var maxUnits = Math.max(4, maxW / fs);
        var lines = [], cur = '', curW = 0;
        for (var i = 0; i < label.length; i++) {
            var ch = label.charAt(i);
            var cw = ch.charCodeAt(0) > 255 ? 1 : 0.55;
            if (cur && curW + cw > maxUnits) {
                lines.push(cur);
                cur = ''; curW = 0;
            }
            cur += ch; curW += cw;
        }
        if (cur) lines.push(cur);
        if (lines.length > 2) {
            lines = [lines[0], lines.slice(1).join('')];
        }
        return lines;
    }

    function labelSvg(node) {
        if (!node.label) return '';
        var t = node.txt || {};
        var fs = num(t['font-size'], 13);
        var fill = t.fill || 'var(--ood-text,#1a1a1a)';
        var weight = t['font-weight'] || '500';
        var anchor = 'middle', tx, ty;
        if (node.family === 'text') { tx = node.x; ty = node.y + fs; anchor = 'start'; }
        else { tx = node.x + node.w / 2; ty = node.y + node.h / 2 + fs / 3; }
        var attrs = 'text-anchor="' + anchor + '" font-size="' + fs +
            '" font-weight="' + esc(weight) + '" fill="' + esc(fill) + '" ' +
            'dominant-baseline="middle" style="pointer-events:none"';
        if (node.family === 'text') {
            return '<text x="' + tx + '" y="' + ty + '" ' + attrs + '>' + esc(node.label) + '</text>';
        }
        // ★ 2026-10-18（SVG 渲染审计）：长标签（如 “Repository 层 · DB/CLI双实现”）
        //   会横向溢出节点框。按节点宽度换行（最多 2 行），垂直居中。
        var lines = wrapLabel(node.label, Math.max(20, node.w - 12), fs);
        var lineH = Math.round(fs * 1.25);
        var firstY = node.y + node.h / 2 - ((lines.length - 1) * lineH) / 2 + fs / 3;
        var body = '';
        for (var li = 0; li < lines.length; li++) {
            body += '<tspan x="' + tx + '"' + (li ? ' dy="' + lineH + '"' : '') + '>' + esc(lines[li]) + '</tspan>';
        }
        return '<text x="' + tx + '" y="' + firstY + '" ' + attrs + '>' + body + '</text>';
    }

    /* ---------- ★ 自动布局（对齐 diagramType/布局映射） ---------- */

    function layoutOf(cfg) {
        var l = cfg.styleHints && cfg.styleHints.layout;
        if (l) return String(l).toLowerCase();
        var d = String(cfg.diagramType || '').toLowerCase();
        if (d === 'flowchart') return 'vertical';
        if (d === 'architecture') return 'layered';
        if (d === 'orgchart' || d === 'mindmap') return 'tree';
        if (d === 'timeline') return 'horizontal';
        return 'grid';   // topology/network/freeform/uml/erd/未知
    }

    /**
     * 为**无坐标**节点排布（有 x/y 的节点保持配置值）
     * vertical 单列 · horizontal 单行 · layered/tree 按 edges 分层（层内居中） · grid 网格
     */
    function autoPlace(nodes, layout, edges, defW, defH, gapX, gapY, pad) {
        var n = nodes.length;
        if (!n) return;
        var at = function (col, row) { return { x: pad + col * (defW + gapX), y: pad + row * (defH + gapY) }; };
        var i;
        if (layout === 'horizontal') {
            for (i = 0; i < n; i++) { var p = at(i, 0); nodes[i].x = p.x; nodes[i].y = p.y; }
            return;
        }
        if (layout === 'vertical') {
            for (i = 0; i < n; i++) { var q = at(0, i); nodes[i].x = q.x; nodes[i].y = q.y; }
            return;
        }
        if (layout === 'layered' || layout === 'tree') {
            var aliasOf = {}, level = {};
            for (i = 0; i < n; i++) { aliasOf[nodes[i].alias] = nodes[i]; level[nodes[i].alias] = -1; }
            var es = [], hasIn = {};
            (edges || []).forEach(function (e) {
                var f = e.from != null ? e.from : (e.source != null ? e.source : e.fromObj);
                var t = e.to != null ? e.to : (e.target != null ? e.target : e.toObj);
                if (aliasOf[f] && aliasOf[t]) { es.push({ f: f, t: t }); hasIn[t] = 1; }
            });
            var roots = nodes.filter(function (nd) { return !hasIn[nd.alias]; });
            if (!roots.length) roots = [nodes[0]];
            roots.forEach(function (r) { level[r.alias] = 0; });
            for (var it = 0; it <= n; it++) {
                var changed = false;
                es.forEach(function (e) {
                    var lf = level[e.f], lt = level[e.t];
                    if (lf >= 0 && (lt < 0 || lt < lf + 1)) { level[e.t] = lf + 1; changed = true; }
                });
                if (!changed) break;
            }
            var rows = {}, maxCols = 0;
            for (i = 0; i < n; i++) {
                var L = level[nodes[i].alias]; if (L < 0) L = 0;
                (rows[L] = rows[L] || []).push(nodes[i]);
            }
            Object.keys(rows).forEach(function (kk) { maxCols = Math.max(maxCols, rows[kk].length); });
            Object.keys(rows).forEach(function (kk) {
                var L2 = parseInt(kk, 10), arr = rows[kk];
                var offset = (maxCols - arr.length) * (defW + gapX) / 2;    // 层内居中
                for (var c = 0; c < arr.length; c++) {
                    var pp = at(0, L2);
                    arr[c].x = pp.x + offset + c * (defW + gapX);
                    arr[c].y = pp.y;
                }
            });
            return;
        }
        var cols = Math.max(1, Math.ceil(Math.sqrt(n)));   // grid（默认）
        for (i = 0; i < n; i++) { var g = at(i % cols, Math.floor(i / cols)); nodes[i].x = g.x; nodes[i].y = g.y; }
    }

    /* ---------- ★ 连线（connectorStyle：Straight/Orthogonal/Flowchart/Bezier） ---------- */

    function connectorD(style, x1, y1, x2, y2) {
        var s = String(style || '').toLowerCase();
        if (s === 'bezier') {
            var c1 = x1 + (x2 - x1) * 0.4, c2 = x1 + (x2 - x1) * 0.6;
            return 'M' + x1 + ',' + y1 + 'C' + c1 + ',' + y1 + ' ' + c2 + ',' + y2 + ' ' + x2 + ',' + y2;
        }
        if (s === 'orthogonal' || s === 'flowchart') {
            var my = (y1 + y2) / 2;
            return 'M' + x1 + ',' + y1 + 'V' + my + 'H' + x2 + 'V' + y2;
        }
        return 'M' + x1 + ',' + y1 + 'L' + x2 + ',' + y2;    // straight（默认）
    }

    /* ---------- SVGPaper 配置 → SVG 标记 ---------- */

    function buildSvg(cfg) {
        var rawChildren = cfg.children || cfg.childrens || cfg.nodes || [];
        var children = [];
        for (var rc = 0; rc < rawChildren.length; rc++) {
            var c0 = objOf(rawChildren[rc]);
            if (c0) children.push(c0);
        }
        if (!children.length) return '';
        var pad = 20, gapX = 48, gapY = 46, defW = 148, defH = 46;
        var nodes = [], byAlias = {}, connectors = [], childEdges = [];

        for (var i = 0; i < children.length; i++) {
            var c = children[i] || {};
            var k = (c.attr && c.attr.KEY) || {};
            var t = (c.attr && c.attr.TEXT) || {};
            var family = familyOf(c.svgTag || c.tag);
            var alias = c.alias || c.id || k.alias || ('node_' + (i + 1));

            if (family === 'connector') {
                // 连接器：带 path → 直接绘制；带 fromObj/toObj → 转为引用连线
                var fo = k.fromObj != null ? k.fromObj : c.fromObj;
                var to = k.toObj != null ? k.toObj : c.toObj;
                if (!k.path && fo != null && to != null) {
                    childEdges.push({ from: fo, to: to });
                } else {
                    // ★ 必须带 family（否则 shapeSvg 落入默认 rect 分支 → width="undefined"）
                    connectors.push({ key: k, family: 'connector', x: num(k.x, 0), y: num(k.y, 0) });
                }
                continue;
            }

            var hasXY = k.x != null && k.y != null;
            var node = {
                alias: alias, family: family,
                x: hasXY ? num(k.x, pad) : null, y: hasXY ? num(k.y, pad) : null,
                w: num(k.width, num(t.width, defW)), h: num(k.height, num(t.height, defH)),
                key: k, txt: t,
                label: t.text || c.label || c.text || c.alias || ''
            };
            nodes.push(node);
            byAlias[alias] = node;
        }

        // 边 = cfg.edges + children 内引用式连接器（元素可能是 JSON 字符串：统一解析）
        var rawEdges = (cfg.edges || []).concat(childEdges);
        var edges = [];
        for (var re = 0; re < rawEdges.length; re++) {
            var e0 = objOf(rawEdges[re]);
            if (e0) edges.push(e0);
        }

        // 仅对"无坐标"节点自动排布（有坐标者以配置为准）
        var autoNodes = nodes.filter(function (nd) { return nd.x == null || nd.y == null; });
        if (autoNodes.length === nodes.length) {
            autoPlace(nodes, layoutOf(cfg), edges, defW, defH, gapX, gapY, pad);
        } else if (autoNodes.length) {
            autoPlace(autoNodes, layoutOf(cfg), edges, defW, defH, gapX, gapY, pad);
        }

        var style = cfg.connectorStyle || (cfg.styleHints && cfg.styleHints.connectorStyle) || '';
        var strokeC = 'var(--ood-border,#9ca3af)';
        var edgeSvg = '';
        for (var e = 0; e < edges.length; e++) {
            var ed = edges[e] || {};
            var from = ed.from != null ? ed.from : (ed.source != null ? ed.source : ed.fromObj);
            var to = ed.to != null ? ed.to : (ed.target != null ? ed.target : ed.toObj);
            var na = byAlias[from], nb = byAlias[to];
            if (!na || !nb) { console.warn('[ChatNext.SvgViewer] 忽略无法解析的连线: ' + from + ' → ' + to); continue; }
            var x1 = na.x + na.w / 2, y1 = na.y + na.h / 2, x2 = nb.x + nb.w / 2, y2 = nb.y + nb.h / 2;
            edgeSvg += '<path d="' + connectorD(style, x1, y1, x2, y2) + '" fill="none" stroke="' + strokeC +
                '" stroke-width="1.5" marker-end="url(#cn-svg-arrow)"/>';
            if (ed.label) {
                edgeSvg += '<text x="' + ((x1 + x2) / 2) + '" y="' + ((y1 + y2) / 2 - 4) +
                    '" text-anchor="middle" font-size="11" fill="var(--ood-text-muted,#6b7280)">' + esc(ed.label) + '</text>';
            }
        }

        var connSvg = '';
        for (var ci = 0; ci < connectors.length; ci++) connSvg += shapeSvg(connectors[ci]);

        var maxX = 0, maxY = 0;
        for (var n2 = 0; n2 < nodes.length; n2++) {
            maxX = Math.max(maxX, num(nodes[n2].x, 0) + nodes[n2].w);
            maxY = Math.max(maxY, num(nodes[n2].y, 0) + nodes[n2].h);
        }
        for (var c2 = 0; c2 < connectors.length; c2++) {
            maxX = Math.max(maxX, connectors[c2].x + defW);
            maxY = Math.max(maxY, connectors[c2].y + defH);
        }
        var vw = Math.max(num(cfg.width, 0) || 0, maxX + pad);
        var vh = Math.max(num(cfg.height, 0) || 0, maxY + pad);

        var body = '';
        for (var m = 0; m < nodes.length; m++) body += shapeSvg(nodes[m]) + labelSvg(nodes[m]);

        return '<svg xmlns="' + SVG_NS + '" viewBox="0 0 ' + vw + ' ' + vh + '" ' +
            'preserveAspectRatio="xMidYMid meet" width="100%" height="100%">' +
            '<defs><marker id="cn-svg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
            '<path d="M 0 0 L 10 5 L 0 10 z" fill="' + strokeC + '"/></marker></defs>' +
            (cfg.styleHints && cfg.styleHints.showGrid ? gridSvg(vw, vh) : '') +
            connSvg + edgeSvg + body + '</svg>';
    }

    function gridSvg(vw, vh) {
        var d = '';
        for (var x = 20; x < vw; x += 40) d += 'M' + x + ' 0V' + vh;
        for (var y = 20; y < vh; y += 40) d += 'M0 ' + y + 'H' + vw;
        return '<path d="' + d + '" stroke="var(--ood-border,#e5e7eb)" stroke-width="0.5" opacity="0.5"/>';
    }

    /* ---------- 查看器（缩放 / 平移 / 下载） ---------- */

    function chrome(caption) {
        return '<div class="cn-svg-view">' +
            '<div class="cn-svg-tools">' +
            '<button type="button" data-svg="out" title="缩小"><i class="ri-zoom-out-line"></i></button>' +
            '<span class="cn-svg-zoom">100%</span>' +
            '<button type="button" data-svg="in" title="放大"><i class="ri-zoom-in-line"></i></button>' +
            '<button type="button" data-svg="fit" title="适应窗口"><i class="ri-aspect-ratio-line"></i></button>' +
            '<button type="button" data-svg="dl" title="下载 SVG"><i class="ri-download-2-line"></i></button>' +
            (caption ? '<span class="cn-svg-title">' + esc(caption) + '</span>' : '') +
            '</div>' +
            '<div class="cn-svg-stage"><div class="cn-svg-canvas"></div></div></div>';
    }

    function bind(host, stage, canvas) {
        var z = 1, px = 0, py = 0, dragging = false, lx = 0, ly = 0;
        function apply() {
            canvas.style.transform = 'translate(' + px + 'px,' + py + 'px) scale(' + z + ')';
            var el = host.querySelector('.cn-svg-zoom');
            if (el) el.textContent = Math.round(z * 100) + '%';
        }
        function setZoom(nz) {
            z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, nz));
            apply();
        }
        host.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('[data-svg]') : null;
            if (!b) return;
            var act = b.getAttribute('data-svg');
            if (act === 'in') setZoom(z * 1.2);
            else if (act === 'out') setZoom(z / 1.2);
            else if (act === 'fit') { z = 1; px = 0; py = 0; apply(); }
            else if (act === 'dl') download(canvas, host);
        });
        stage.addEventListener('wheel', function (e) {
            e.preventDefault();
            setZoom(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
        }, { passive: false });
        stage.addEventListener('mousedown', function (e) {
            dragging = true; lx = e.pageX; ly = e.pageY;
            stage.classList.add('is-dragging');
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
            e.preventDefault();
        });
        function onMove(e) {
            if (!dragging) return;
            px += e.pageX - lx; py += e.pageY - ly;
            lx = e.pageX; ly = e.pageY;
            apply();
        }
        function onUp() {
            if (!dragging) return;
            dragging = false;
            stage.classList.remove('is-dragging');
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        }
        apply();
    }

    function download(canvas, host) {
        var svg = canvas.querySelector('svg');
        if (!svg) return;
        var title = host.querySelector('.cn-svg-title');
        var name = (title && title.textContent ? title.textContent : 'diagram').replace(/[\\/:*?"<>|]/g, '_') + '.svg';
        var text = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(svg);
        var url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }));
        var a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }

    /* ---------- 对外入口 ---------- */

    var SvgViewer = {
        /** 是否可渲染为图形（用于上层决定降级到文本） */
        canRender: function (content) { return !!parseContent(content); },

        /** 形状族识别（诊断/测试用） */
        familyOf: familyOf,
        /** 布局策略识别（诊断/测试用） */
        layoutOf: layoutOf,

        /**
         * 渲染到宿主容器
         * @param host     宿主元素（DocPanel 的 .cn-doc-body）
         * @param content  SVG 标记 或 SVGPaper 配置 JSON（字符串）
         * @param fallbackCaption 配置未带 caption 时的兜底标题（文档块标题）
         * @returns {boolean} true=已渲染为图形；false=内容非图形（由调用方降级）
         */
        render: function (host, content, fallbackCaption) {
            if (!host) return false;
            var parsed = parseContent(content);
            if (!parsed) return false;
            var markup = parsed.markup ? sanitize(parsed.markup) : buildSvg(parsed.config);
            if (!markup) return false;
            var caption = parsed.config ? (parsed.config.caption || fallbackCaption || '') : (fallbackCaption || '');
            // ★ 2026-10-18（SVG 渲染审计）：文档块默认 max-height:360px（为长文本设计），
            //   会把架构图裁成“只能看到前 3 层”。图形块取消该上限，由查看器自身高度控制。
            if (host.style) {
                host.style.maxHeight = 'none';
                host.style.overflow = 'visible';
            }
            host.innerHTML = chrome(caption);
            var stage = host.querySelector('.cn-svg-stage');
            var canvas = host.querySelector('.cn-svg-canvas');
            canvas.innerHTML = markup;
            var svg = canvas.querySelector('svg');
            if (svg) {
                if (!svg.getAttribute('width')) svg.setAttribute('width', '100%');
                if (!svg.getAttribute('height')) svg.setAttribute('height', '100%');
                // ★ 2026-10-18（SVG 渲染审计）：固定 340px 视口会把 6 层架构图裁掉一半。
                //   按 viewBox 宽高比自适应画布高度（340–560px），让整图默认可见。
                var vb = svg.viewBox && svg.viewBox.baseVal;
                var stageW = stage.clientWidth || host.clientWidth || 720;
                var h = VIEW_H;
                if (vb && vb.width > 0 && vb.height > 0) {
                    h = Math.min(560, Math.max(VIEW_H, Math.round(stageW * vb.height / vb.width)));
                }
                canvas.style.height = h + 'px';
            } else {
                canvas.style.height = VIEW_H + 'px';
            }
            bind(host, stage, canvas);
            return true;
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.SvgViewer = SvgViewer;
})(window);
