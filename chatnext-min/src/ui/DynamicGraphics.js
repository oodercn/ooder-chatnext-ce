/**
 * chatnext/ui/DynamicGraphics.js — **独立动态图形渲染器**（零 ood 依赖，ECharts）
 *
 * 定位：
 *   把 LLM 返回的「图形规格（spec）」**在运行时编译**为 ECharts option 并渲染。
 *   前端**不保存任何业务数据、业务图表定义或固定 option**；只保留与业务无关的
 *   「数据 → 图形」编码规则（维度/指标/类型映射、主题适配、空数据与异常降级）。
 *
 * 支持的输入形态（均来自 `docview_render` 的 content）：
 *   ① 动态规格（推荐）：
 *      {
 *        "chart": "bar|line|area|pie|donut|scatter|radar|gauge|funnel",
 *        "title": "…", "subtitle": "…", "unit": "万元", "source": "…", "asOf": "…",
 *        "categories": ["1月","2月"],
 *        "series": [{ "name": "收入", "type": "bar", "data": [120, 132] }],
 *        // 或表格形态（更适合 LLM 直接产出）：
 *        "rows": [{ "月份": "1月", "收入": 120 }],
 *        "dimension": "月份",
 *        "metrics": [{ "field": "收入", "name": "收入", "type": "bar", "unit": "万元" }]
 *      }
 *   ② ECharts option 原样透传（兼容历史）：`{chartOption|option|xAxis/series…}`
 *
 * 数据来源/口径（source/asOf）与编译告警会渲染在图表下方，便于审计"数据是否真的读到"。
 *
 * @since 2026-10-17（数据决策图集 · 动态图形）
 */
(function (global) {
    'use strict';

    var DEFAULT_HEIGHT = 320;
    var CHART_TYPES = {
        bar: 'bar', column: 'bar', line: 'line', area: 'area', pie: 'pie', donut: 'donut',
        ring: 'donut', scatter: 'scatter', radar: 'radar', gauge: 'gauge', funnel: 'funnel'
    };
    var charts = [];

    /* ==================== 基础工具 ==================== */

    function cssVar(name, fallback) {
        try {
            var v = getComputedStyle(document.documentElement).getPropertyValue(name);
            return v && v.trim() ? v.trim() : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function isDark() {
        var t = '';
        try { t = (document.documentElement.getAttribute('data-theme') || '').toLowerCase(); } catch (e) { }
        return t.indexOf('dark') >= 0;
    }

    function color(name, fallback) { return cssVar('--ood-' + name, fallback); }

    /** 主题调色板（全部来自主题变量，不写死业务色） */
    function palette() {
        return [
            color('primary', '#0078d4'), color('success', '#107c10'), color('warning', '#d83b01'),
            color('error', '#e81123'), color('purple', '#8e44ad'), color('info', '#0078d4'),
            color('green', '#16a34a')
        ];
    }

    function textColor() { return isDark() ? '#e5e7eb' : '#1f2937'; }
    function mutedColor() { return color('text-muted', isDark() ? '#9ca3af' : '#6b7280'); }
    function borderColor() { return color('border', isDark() ? '#30363d' : '#e5e7eb'); }

    function num(v) {
        if (v == null || v === '') return null;
        if (typeof v === 'number') return isFinite(v) ? v : null;
        var n = Number(String(v).replace(/[,，\s%]/g, ''));
        return isFinite(n) ? n : null;
    }

    /** 支持点路径：row["a.b"] 或 row.a.b */
    function valueOf(row, field) {
        if (!row || field == null) return null;
        if (Object.prototype.hasOwnProperty.call(row, field)) return row[field];
        var parts = String(field).split('.');
        var cur = row;
        for (var i = 0; i < parts.length; i++) {
            if (cur == null) return null;
            cur = cur[parts[i]];
        }
        return cur;
    }

    function fmt(v) { return v == null ? '' : String(v); }

    function size(v, dft) {
        if (v == null || v === '') return dft;
        if (typeof v === 'number') return v + 'px';
        var s = String(v).trim();
        return /^\d+$/.test(s) ? (s + 'px') : s;
    }

    function normalizeChart(c) {
        var v = String(c == null ? '' : c).trim().toLowerCase();
        return CHART_TYPES[v] || '';
    }

    /* ==================== 输入解析 ==================== */

    /** JSON 字符串 → 对象；非法 / 非对象 → null（调用方降级，不静默） */
    function parse(content) {
        if (content && typeof content === 'object') return content;
        if (typeof content !== 'string') return null;
        var s = content.replace(/^\uFEFF/, '').trim();
        if (!s || (s.charAt(0) !== '{' && s.charAt(0) !== '[')) return null;
        try { return JSON.parse(s); } catch (e) {
            console.error('[ChatNext.DynamicGraphics] content 不是合法 JSON:', e);
            return null;
        }
    }

    function isDynamicSpec(p) {
        if (!p || typeof p !== 'object') return false;
        return !!(p.chart || p.rows || p.metrics || p.categories
            || (p.type && String(p.type).toLowerCase() === 'chart'));
    }

    function isEChartsOption(p) {
        if (!p || typeof p !== 'object') return false;
        return !!(p.chartOption || p.option || p.xAxis || p.yAxis || p.dataset || p.visualMap || p.polar
            || (Array.isArray(p.series) && p.series.length));
    }

    /* ==================== 动态规格 → ECharts option ==================== */

    function normalizeMetrics(metrics) {
        if (!Array.isArray(metrics)) return [];
        var out = [];
        for (var i = 0; i < metrics.length; i++) {
            var m = metrics[i];
            if (m == null) continue;
            if (typeof m === 'string') {
                out.push({ field: m, name: m });
            } else if (typeof m === 'object' && m.field) {
                out.push({ field: m.field, name: m.name || m.field, type: m.type || '', unit: m.unit || '' });
            }
        }
        return out;
    }

    /** rows 模式缺少 metrics 时：取除维度外的前 3 个数值字段（显式告警，不猜业务含义） */
    function inferMetrics(rows, dimension) {
        var out = [], keys = {}, i, k;
        for (i = 0; i < rows.length && i < 20; i++) {
            for (k in rows[i]) {
                if (!Object.prototype.hasOwnProperty.call(rows[i], k) || k === dimension) continue;
                if (!keys[k] && num(rows[i][k]) != null) keys[k] = 1;
            }
        }
        for (k in keys) { out.push({ field: k, name: k }); if (out.length >= 3) break; }
        return out;
    }

    function seriesFromSpec(p, chart, warnings) {
        var cats = Array.isArray(p.categories) ? p.categories.map(fmt) : [];
        var series = [];

        if (Array.isArray(p.rows) && p.rows.length && p.dimension) {
            var metrics = normalizeMetrics(p.metrics);
            if (!metrics.length) {
                metrics = inferMetrics(p.rows, p.dimension);
                if (metrics.length) warnings.push('rows 模式未提供 metrics，已按数值字段推断：' + metrics.map(function (m) { return m.field; }).join('/'));
            }
            if (!metrics.length) warnings.push('rows 模式未找到可用数值字段');
            cats = p.rows.map(function (r) { return fmt(valueOf(r, p.dimension)); });
            for (var i = 0; i < metrics.length; i++) {
                (function (m) {
                    series.push({
                        name: m.name || m.field,
                        type: normalizeChart(m.type || chart) || chart,
                        unit: m.unit || p.unit || '',
                        data: p.rows.map(function (r) { return num(valueOf(r, m.field)); })
                    });
                })(metrics[i]);
            }
            return { cats: cats, series: series };
        }

        if (Array.isArray(p.series) && p.series.length) {
            for (var j = 0; j < p.series.length; j++) {
                var s = p.series[j] || {};
                var data = Array.isArray(s.data) ? s.data : [];
                // 兼容 [{name,value}] 形态（ECharts 常见）
                var names = [], vals = [];
                for (var d = 0; d < data.length; d++) {
                    var item = data[d];
                    if (item && typeof item === 'object' && !Array.isArray(item)) {
                        names.push(fmt(item.name != null ? item.name : d + 1));
                        vals.push(num(item.value));
                    } else {
                        names.push(fmt(cats[d] != null ? cats[d] : d + 1));
                        vals.push(num(item));
                    }
                }
                if (!cats.length) cats = names;
                series.push({
                    name: s.name || ('系列' + (j + 1)),
                    type: normalizeChart(s.type || chart) || chart,
                    unit: s.unit || p.unit || '',
                    stack: s.stack || '',
                    data: vals
                });
            }
            return { cats: cats, series: series };
        }

        warnings.push('未提供 series 或 rows 数据');
        return { cats: cats, series: [] };
    }

    function hasData(series) {
        for (var i = 0; i < series.length; i++) {
            var d = series[i].data || [];
            for (var j = 0; j < d.length; j++) {
                if (d[j] != null && !(typeof d[j] === 'number' && isNaN(d[j]))) return true;
            }
        }
        return false;
    }

    function titleBlock(p) {
        var t = {};
        if (p.title) t.text = fmt(p.title);
        if (p.subtitle) t.subtext = fmt(p.subtitle);
        if (!t.text && !t.subtext) return null;
        t.left = 'center';
        t.textStyle = { color: textColor(), fontSize: 13, fontWeight: 600 };
        if (t.subtext) t.subtextStyle = { color: mutedColor(), fontSize: 11 };
        return t;
    }

    function baseOption(p) {
        var opt = {
            backgroundColor: 'transparent',
            color: palette(),
            textStyle: { color: textColor() },
            animationDuration: 420
        };
        var title = titleBlock(p);
        if (title) opt.title = title;
        return opt;
    }

    function compileDynamic(p) {
        var warnings = [];
        var chart = normalizeChart(p.chart || (p.type && p.type !== 'chart' ? p.type : '')) || 'bar';
        var built = seriesFromSpec(p, chart, warnings);
        var cats = built.cats, series = built.series;
        var empty = !hasData(series);
        var opt = baseOption(p);
        var textMuted = mutedColor(), border = borderColor();
        var unit = p.unit ? String(p.unit) : '';
        var top = opt.title ? 58 : 24;

        var axisCommon = {
            axisLine: { lineStyle: { color: border } },
            axisLabel: { color: textMuted, fontSize: 11 },
            splitLine: { lineStyle: { color: border, type: 'dashed' } }
        };

        if (chart === 'pie' || chart === 'donut' || chart === 'funnel') {
            var first = series[0] || { data: [] };
            var data = [];
            for (var i = 0; i < first.data.length; i++) {
                data.push({ name: fmt(cats[i] != null ? cats[i] : i + 1), value: first.data[i] });
            }
            opt.tooltip = { trigger: 'item', formatter: '{b}<br/>{c} ({d}%)' };
            if (chart === 'funnel') {
                opt.series = [{ type: 'funnel', left: '8%', right: '8%', top: top, bottom: 20, data: data, label: { color: textColor() } }];
            } else {
                opt.series = [{
                    type: 'pie', radius: chart === 'donut' ? ['42%', '68%'] : '66%',
                    center: ['50%', '56%'], data: data,
                    label: { color: textColor(), fontSize: 11 },
                    itemStyle: { borderColor: isDark() ? '#111827' : '#ffffff', borderWidth: 1 }
                }];
            }
            return { option: opt, meta: { renderer: 'dynamic', chart: chart, seriesCount: 1, pointCount: data.length, categories: cats.length, empty: empty, warnings: warnings } };
        }

        if (chart === 'radar') {
            var indicators = [];
            if (Array.isArray(p.indicators) && p.indicators.length) {
                for (var r = 0; r < p.indicators.length; r++) {
                    var ind = p.indicators[r] || {};
                    indicators.push({ name: fmt(ind.name != null ? ind.name : r + 1), max: num(ind.max) || 100 });
                }
            } else {
                for (var c = 0; c < cats.length; c++) {
                    var maxV = 0;
                    for (var si = 0; si < series.length; si++) {
                        var vv = series[si].data[c];
                        if (vv != null && vv > maxV) maxV = vv;
                    }
                    indicators.push({ name: fmt(cats[c]), max: maxV > 0 ? Math.ceil(maxV * 1.2) : 100 });
                }
            }
            opt.legend = series.length > 1 ? { top: 4, textStyle: { color: textMuted } } : undefined;
            opt.tooltip = { trigger: 'item' };
            opt.radar = {
                indicator: indicators,
                center: ['50%', '56%'], radius: '62%',
                axisName: { color: textMuted, fontSize: 11 },
                splitLine: { lineStyle: { color: border } },
                splitArea: { areaStyle: { color: ['transparent'] } },
                axisLine: { lineStyle: { color: border } }
            };
            opt.series = series.map(function (s) {
                return { type: 'radar', name: s.name, data: [{ value: s.data, name: s.name }] };
            });
            return { option: opt, meta: { renderer: 'dynamic', chart: chart, seriesCount: series.length, pointCount: series.reduce(function (a, s) { return a + s.data.length; }, 0), categories: cats.length, empty: empty, warnings: warnings } };
        }

        if (chart === 'gauge') {
            var firstS = series[0] || { data: [] };
            var val = null;
            for (var g = firstS.data.length - 1; g >= 0; g--) {
                if (firstS.data[g] != null) { val = firstS.data[g]; break; }
            }
            var min = num(p.min); var max = num(p.max);
            if (min == null) min = 0;
            if (max == null) max = Math.max(100, Math.ceil((val || 0) * 1.2));
            opt.tooltip = { trigger: 'item' };
            opt.series = [{
                type: 'gauge', min: min, max: max, progress: { show: true },
                axisLine: { lineStyle: { width: 10, color: [[1, border]] } },
                axisLabel: { color: textMuted, fontSize: 10 },
                detail: { valueAnimation: true, color: textColor(), fontSize: 20, formatter: '{value}' + (unit ? ' ' + unit : '') },
                data: [{ value: val == null ? 0 : val, name: firstS.name || fmt(p.title) }]
            }];
            return { option: opt, meta: { renderer: 'dynamic', chart: chart, seriesCount: 1, pointCount: val == null ? 0 : 1, categories: 0, empty: val == null, warnings: warnings } };
        }

        /* 笛卡尔系：bar / line / area / scatter */
        opt.tooltip = { trigger: 'axis', axisPointer: { type: chart === 'scatter' ? 'cross' : 'shadow' } };
        if (series.length > 1) opt.legend = { top: 4, textStyle: { color: textMuted } };
        opt.grid = { left: 8, right: 16, top: top, bottom: 8, containLabel: true };
        opt.xAxis = {
            type: 'category', data: cats,
            boundaryGap: chart !== 'line' && chart !== 'area',
            axisLine: axisCommon.axisLine, axisLabel: axisCommon.axisLabel,
            axisTick: { show: false }
        };
        opt.yAxis = {
            type: 'value', name: unit,
            nameTextStyle: { color: textMuted, fontSize: 11 },
            axisLine: { show: false }, axisLabel: axisCommon.axisLabel, splitLine: axisCommon.splitLine
        };
        opt.series = series.map(function (s) {
            var t = s.type === 'area' ? 'line' : s.type;
            var one = { name: s.name, type: t, data: s.data, smooth: t === 'line', symbolSize: 6 };
            if (s.stack) one.stack = s.stack;
            if (s.type === 'area') one.areaStyle = { opacity: 0.18 };
            if (t === 'scatter') {
                one.data = s.data.map(function (v, idx) { return [idx, v]; });
            }
            return one;
        });
        return { option: opt, meta: { renderer: 'dynamic', chart: chart, seriesCount: series.length, pointCount: series.reduce(function (a, s) { return a + s.data.length; }, 0), categories: cats.length, empty: empty, warnings: warnings } };
    }

    function compile(payload) {
        var p = payload;
        if (!p || typeof p !== 'object') return null;

        // ① 历史包裹：{chartOption|option} → 原样透传，仅补主题
        if (p.chartOption || p.option) {
            var raw = p.chartOption || p.option;
            if (!raw || typeof raw !== 'object') return null;
            var passthrough = {};
            for (var k in raw) { if (Object.prototype.hasOwnProperty.call(raw, k)) passthrough[k] = raw[k]; }
            if (passthrough.backgroundColor == null) passthrough.backgroundColor = 'transparent';
            return { option: passthrough, meta: { renderer: 'echarts', chart: 'option', seriesCount: (passthrough.series || []).length, pointCount: 0, categories: 0, empty: false, warnings: [] } };
        }

        // ② 动态规格
        if (isDynamicSpec(p)) return compileDynamic(p);

        // ③ 裸 ECharts option（历史）：{xAxis/series…}
        if (isEChartsOption(p)) {
            if (p.backgroundColor == null) p.backgroundColor = 'transparent';
            return { option: p, meta: { renderer: 'echarts', chart: 'option', seriesCount: (p.series || []).length, pointCount: 0, categories: 0, empty: false, warnings: [] } };
        }
        return null;
    }

    /* ==================== 渲染 ==================== */

    function alive(rec) {
        return rec && rec.el && rec.el.isConnected !== false && document.body.contains(rec.el);
    }

    function resizeAll() {
        for (var i = charts.length - 1; i >= 0; i--) {
            var rec = charts[i];
            if (!alive(rec)) {
                try { rec.chart.dispose(); } catch (e) { console.warn('[ChatNext.DynamicGraphics] dispose 失败:', e); }
                charts.splice(i, 1);
                continue;
            }
            try { rec.chart.resize(); } catch (e) { console.warn('[ChatNext.DynamicGraphics] resize 失败:', e); }
        }
    }

    if (typeof window !== 'undefined') window.addEventListener('resize', resizeAll);

    function metaFooter(p, meta) {
        var parts = [];
        if (p && p.source) parts.push('来源：' + p.source);
        if (p && p.asOf) parts.push('口径时间：' + p.asOf);
        if (meta && meta.warnings && meta.warnings.length) parts.push('提示：' + meta.warnings.join('；'));
        if (!parts.length) return null;
        var el = document.createElement('div');
        el.className = 'cn-chart-meta' + (meta && meta.warnings && meta.warnings.length ? ' is-warn' : '');
        el.textContent = parts.join(' · ');
        return el;
    }

    function emptyBox(p, meta) {
        var box = document.createElement('div');
        box.className = 'cn-chart cn-chart-empty';
        var msg = document.createElement('div');
        msg.className = 'cn-chart-empty-msg';
        msg.textContent = '暂无数据' + (p && p.title ? '：' + p.title : '');
        box.appendChild(msg);
        var f = metaFooter(p, meta);
        if (f) box.appendChild(f);
        return box;
    }

    var DynamicGraphics = {
        available: function () { return !!global.echarts && typeof global.echarts.init === 'function'; },
        canRender: function (content) { return !!compile(parse(content)); },
        /** 编译（审计/测试用）：spec → {option, meta} */
        compile: compile,
        parse: parse,

        /**
         * 渲染到宿主容器。
         *
         * @param {HTMLElement} host `.cn-doc-body`
         * @param {string|object} content 后端 content（JSON 字符串或对象）
         * @return {boolean} true=已处理（含"暂无数据"空态）；false=不可识别/图表库缺失（调用方降级文本）
         */
        render: function (host, content) {
            if (!host) return false;
            var payload = parse(content);
            if (!payload) return false;
            var out = compile(payload);
            if (!out) return false;

            if (out.meta.empty) {
                host.innerHTML = '';
                host.appendChild(emptyBox(payload, out.meta));
                return true;
            }
            if (!DynamicGraphics.available()) {
                console.warn('[ChatNext.DynamicGraphics] ECharts 未加载（检查 /plugins/echarts/echarts.min.js），图形降级为文本');
                return false;
            }

            var box = document.createElement('div');
            box.className = 'cn-chart';
            var canvas = document.createElement('div');
            canvas.className = 'cn-chart-canvas';
            canvas.style.width = size(payload.width, '100%');
            canvas.style.height = size(payload.height, DEFAULT_HEIGHT + 'px');
            box.appendChild(canvas);

            var chart = null;
            try {
                chart = global.echarts.init(canvas, isDark() ? 'dark' : null, { renderer: 'canvas' });
                chart.setOption(out.option, true);
            } catch (e) {
                console.error('[ChatNext.DynamicGraphics] 图形渲染失败:', e);
                try { if (chart) chart.dispose(); } catch (de) { console.warn('[ChatNext.DynamicGraphics] dispose 失败:', de); }
                return false;
            }

            host.innerHTML = '';
            host.appendChild(box);
            var footer = metaFooter(payload, out.meta);
            if (footer) box.appendChild(footer);
            try { chart.resize(); } catch (e) { console.warn('[ChatNext.DynamicGraphics] 首次 resize 失败:', e); }

            var rec = { el: box, chart: chart };
            charts.push(rec);
            if (typeof ResizeObserver === 'function') {
                try {
                    var ro = new ResizeObserver(function () {
                        if (!alive(rec)) {
                            try { ro.disconnect(); } catch (e) { }
                            try { chart.dispose(); } catch (e) { }
                            var idx = charts.indexOf(rec);
                            if (idx >= 0) charts.splice(idx, 1);
                            return;
                        }
                        try { chart.resize(); } catch (e) { console.warn('[ChatNext.DynamicGraphics] resize 失败:', e); }
                    });
                    ro.observe(canvas);
                } catch (e) {
                    console.warn('[ChatNext.DynamicGraphics] ResizeObserver 不可用，退回 window.resize:', e);
                }
            }
            return true;
        }
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.DynamicGraphics = DynamicGraphics;
})(window);
