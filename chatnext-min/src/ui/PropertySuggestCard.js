/**
 * chatnext/ui/PropertySuggestCard.js — 属性建议卡（★ T10-4 / C3.2·C3.3）
 *
 * 职责：把工具 `flow_property_suggest`（能力 `flow-property`，域 flow.property）推送的
 * `flow_property_suggest` 事件载荷渲染为一条「属性建议卡」：
 *   - 标题：属性建议 · <activityId>
 *   - 徽标：mode（QUICK_FILL / LLM_SUGGEST / LLM_DESIGN）+ designIntensity（flash/normal/height）
 *   - 逐条建议：field → value（reason 截断、confidence 百分比）
 *   - 每条一个「应用」按钮 → `options.onApply(activityId, field, value)`
 *     （由 App 侧实现为"填入输入框并发送"，即经 LLM 调 `update_activity` 走**单一写通道**，
 *      画布由既有 BPM 通道自动刷新 —— 卡片自身不直接改画布）
 *
 * 数据来源（后端 `FlowPropertyCapability#pushSuggestEvent`，经 StudioChatController#pushFlowEvent）：
 *   `{activityId, panelId, mode, designIntensity, suggestions:[{field,value,reason,confidence}],
 *     producedBy, timestamp}`
 *
 * 约定：同一 (activityId, panelId) 只保留一张卡（重复建议 → 原地更新，不刷屏）；
 * 空建议 **不静默**：明确显示「未生成属性建议（mode=…）」；
 * 未知/异常形状用 JSON 兜底呈现，绝不出现 `[object Object]`。
 *
 * @since T10-4 (2026-09-15)
 */
(function (global) {
    'use strict';

    /** mode → 中文名（未知模式返回原样，不臆造） */
    var MODE_NAMES = {
        QUICK_FILL: '快速填充',
        LLM_SUGGEST: '智能建议',
        LLM_DESIGN: '深度设计'
    };

    /** designIntensity → 中文名 */
    var INTENSITY_NAMES = {
        flash: '快速',
        normal: '标准',
        height: '深度',
        none: '未提供'
    };

    /** 单条 reason 展示上限 */
    var REASON_MAX = 60;

    function nameOfMode(mode) {
        if (mode == null || mode === '') return '未标注模式';
        var key = String(mode).toUpperCase();
        return MODE_NAMES[key] || String(mode);
    }

    function nameOfIntensity(v) {
        if (v == null || v === '') return INTENSITY_NAMES.none;
        var key = String(v).toLowerCase();
        return INTENSITY_NAMES[key] || String(v);
    }

    /** 任意值 → 可读文本（对象/数组走 JSON，避免 [object Object]） */
    function textOf(v) {
        if (v === null) return 'null';
        if (v === undefined) return '';
        if (typeof v === 'object') {
            try { return JSON.stringify(v); } catch (e) { return String(v); }
        }
        return String(v);
    }

    /** 任意载荷 → 文本（不可序列化时退回类型名，仍不出现 [object Object]） */
    function rawTextOf(v) {
        if (typeof v === 'string') return v;
        try {
            var s = JSON.stringify(v);
            return (s === undefined) ? String(v) : s;
        } catch (e) {
            return '（载荷不可序列化: ' + Object.prototype.toString.call(v) + '）';
        }
    }

    /** 标识类字段 → 文本（缺失给空串，避免把 null 显示成 "null"；异常形状仍走 JSON） */
    function idOf(v) {
        if (v === null || v === undefined) return '';
        return textOf(v);
    }

    function truncate(s, max) {
        var t = s == null ? '' : String(s);
        return t.length > max ? (t.slice(0, max) + '…') : t;
    }

    /** confidence → 百分比文本（0-1 视为比例；已是百分数则原样取整） */
    function confidenceText(c) {
        if (typeof c !== 'number' || !isFinite(c)) return '';
        var pct = (c >= 0 && c <= 1) ? Math.round(c * 100) : Math.round(c);
        return pct + '%';
    }

    /**
     * 事件载荷 → 归一形状（**纯函数**，便于断言；无 DOM 依赖）。
     *
     * 容错：载荷可能是 `{type, data:{...}}` 信封（不同链路包装不同）→ 自动解包 data。
     *
     * @returns {{activityId:string, panelId:string, mode:string, designIntensity:string,
     *            producedBy:string, items:Array<{field,value,reason,confidence}>, raw:string, ok:boolean}}
     *          ok=false 表示载荷里没有可识别的 suggestions（items 为空，raw 为原始载荷文本）
     */
    function normalize(d) {
        var payload = d;
        if (payload && typeof payload === 'object' && !Array.isArray(payload)
                && payload.suggestions === undefined && payload.data
                && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
            payload = payload.data;
        }
        payload = (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : {};

        var out = {
            activityId: idOf(payload.activityId),
            panelId: idOf(payload.panelId),
            mode: idOf(payload.mode),
            designIntensity: idOf(payload.designIntensity),
            producedBy: idOf(payload.producedBy),
            items: [],
            raw: rawTextOf(payload),
            ok: false
        };

        var src = payload.suggestions;
        if (Array.isArray(src)) {
            out.ok = true;
            for (var i = 0; i < src.length; i++) {
                var s = src[i];
                if (s && typeof s === 'object' && !Array.isArray(s)) {
                    out.items.push({
                        field: textOf(s.field),
                        value: (s.value === undefined ? '' : s.value),
                        reason: textOf(s.reason),
                        confidence: (typeof s.confidence === 'number' ? s.confidence : null)
                    });
                } else {
                    // 非对象条目（字符串/数字/数组）—— 不丢，按原始值呈现
                    out.items.push({ field: '', value: s, reason: '', confidence: null });
                }
            }
        } else if (src && typeof src === 'object') {
            // 形状异常（非数组对象）：整体作为唯一"原始建议"呈现，不静默
            out.ok = true;
            out.items.push({ field: '', value: src, reason: '', confidence: null });
        }
        return out;
    }

    function PropertySuggestCard(container, options) {
        this.el = container;
        this.options = options || {};
        this._cards = {};   // key -> rec
        this._order = [];
    }

    PropertySuggestCard.prototype._esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    /** 应用一条建议：交给应用层（App）走统一写通道；未装配回调时显式提示，不静默 */
    PropertySuggestCard.prototype._apply = function (rec, item) {
        var fn = this.options.onApply;
        if (typeof fn !== 'function') {
            console.warn('[ChatNext.PropertySuggestCard] 未装配 onApply，无法应用建议: '
                + rec.activityId + '.' + item.field);
            return;
        }
        try {
            fn(rec.activityId || '', item.field || '', item.value);
        } catch (e) {
            console.warn('[ChatNext.PropertySuggestCard] 应用建议失败: ' + e.message);
        }
    };

    /**
     * 渲染/更新一张属性建议卡。
     * @param d    事件载荷（flow_property_suggest）
     * @param type 事件名（可空，用于留痕）
     */
    PropertySuggestCard.prototype.render = function (d, type) {
        var n = normalize(d);
        var key = (n.activityId || '-') + '|' + (n.panelId || '-');

        var rec = this._cards[key];
        if (!rec) {
            var el = document.createElement('div');
            el.className = 'cn-pcard';
            el.setAttribute('data-activity', n.activityId || '');
            el.setAttribute('data-panel', n.panelId || '');
            el.innerHTML =
                '<div class="cn-pcard-head">' +
                  '<i class="ri-magic-line"></i>' +
                  '<span class="cn-pcard-title"></span>' +
                  '<span class="cn-pcard-badges"></span>' +
                '</div>' +
                '<div class="cn-pcard-list"></div>' +
                '<div class="cn-pcard-raw" style="display:none;"></div>';
            if (this.el) this.el.appendChild(el);
            rec = {
                key: key, activityId: n.activityId, panelId: n.panelId, el: el,
                titleEl: el.querySelector('.cn-pcard-title'),
                badgesEl: el.querySelector('.cn-pcard-badges'),
                listEl: el.querySelector('.cn-pcard-list'),
                rawEl: el.querySelector('.cn-pcard-raw')
            };
            this._cards[key] = rec;
            this._order.push(key);
            if (this._order.length > 50) {           // 上限保护：只保留最近 50 张
                var drop = this._order.shift();
                var old = this._cards[drop];
                if (old && old.el && old.el.parentNode) old.el.parentNode.removeChild(old.el);
                delete this._cards[drop];
            }
        }

        rec.activityId = n.activityId;
        rec.panelId = n.panelId;
        rec.titleEl.textContent = '属性建议 · ' + (n.activityId || '（未指定活动）');

        // 徽标：模式 + 设计强度（设计强度缺失时如实标注"未提供"，不猜）
        rec.badgesEl.innerHTML = '';
        rec.badgesEl.appendChild(this._badge('cn-pcard-mode', n.mode || 'unknown',
            nameOfMode(n.mode)));
        rec.badgesEl.appendChild(this._badge('cn-pcard-intensity',
            'is-' + (n.designIntensity || 'none'), nameOfIntensity(n.designIntensity)));

        // 建议行
        rec.listEl.innerHTML = '';
        var self = this;
        if (!n.items.length) {
            var empty = document.createElement('div');
            empty.className = 'cn-pcard-empty';
            empty.textContent = '未生成属性建议（mode=' + (n.mode || 'unknown')
                + (n.producedBy ? '，producedBy=' + n.producedBy : '') + '）';
            rec.listEl.appendChild(empty);
        } else {
            n.items.forEach(function (item) {
                var row = document.createElement('div');
                row.className = 'cn-pcard-row';
                if (item.confidence != null && item.confidence < 0.5) row.className += ' is-low';

                var main = document.createElement('div');
                main.className = 'cn-pcard-main';
                var fld = document.createElement('span');
                fld.className = 'cn-pcard-field';
                fld.textContent = item.field || '（未标注字段）';
                var arrow = document.createElement('span');
                arrow.className = 'cn-pcard-arrow';
                arrow.textContent = '→';
                var val = document.createElement('span');
                val.className = 'cn-pcard-value';
                val.textContent = textOf(item.value);
                main.appendChild(fld);
                main.appendChild(arrow);
                main.appendChild(val);
                row.appendChild(main);

                if (item.reason) {
                    var why = document.createElement('div');
                    why.className = 'cn-pcard-reason';
                    why.textContent = truncate(item.reason, REASON_MAX);
                    why.title = item.reason;
                    row.appendChild(why);
                }

                var conf = confidenceText(item.confidence);
                if (conf) {
                    var c = document.createElement('span');
                    c.className = 'cn-pcard-conf';
                    c.textContent = conf;
                    row.appendChild(c);
                }

                var btn = document.createElement('button');
                btn.className = 'cn-pcard-apply';
                btn.setAttribute('data-pcard-apply', item.field || '');
                btn.innerHTML = '<i class="ri-check-line"></i> 应用';
                if (typeof self.options.onApply !== 'function') {
                    btn.disabled = true;
                    btn.title = '未装配应用回调（onApply）';
                } else {
                    btn.addEventListener('click', function (e) {
                        e.stopPropagation();
                        self._apply(rec, item);
                    });
                }
                row.appendChild(btn);
                rec.listEl.appendChild(row);
            });
        }

        // 原始载荷兜底：无可识别 suggestions 时显示原始文本（避免"看着像成功其实没内容"）
        if (!n.ok) {
            rec.rawEl.style.display = '';
            rec.rawEl.textContent = truncate(n.raw, 500);
            rec.rawEl.title = n.raw;
            rec.el.classList.add('is-unknown');
            console.warn('[ChatNext.PropertySuggestCard] 非预期载荷（无 suggestions）: ' + truncate(n.raw, 200));
        } else {
            rec.rawEl.style.display = 'none';
            rec.rawEl.textContent = '';
            rec.el.classList.remove('is-unknown');
        }

        console.info('[ChatNext.PropertySuggestCard] 属性建议卡: activity=' + (n.activityId || '-')
            + ', panel=' + (n.panelId || '-') + ', mode=' + (n.mode || '-')
            + ', intensity=' + (n.designIntensity || '-') + ', 建议=' + n.items.length + ' 条');
        return this;
    };

    /** 徽标（模式/设计强度共用） */
    PropertySuggestCard.prototype._badge = function (cls, dataVal, label) {
        var b = document.createElement('span');
        b.className = 'cn-pcard-badge ' + cls;
        b.setAttribute('data-value', dataVal || '');
        b.textContent = label;
        return b;
    };

    PropertySuggestCard.MODE_NAMES = MODE_NAMES;
    PropertySuggestCard.INTENSITY_NAMES = INTENSITY_NAMES;
    PropertySuggestCard.normalize = normalize;        // ★ 纯函数出口（单测/断言用）
    PropertySuggestCard.nameOfMode = nameOfMode;      // ★ 纯函数出口（单测/断言用）
    PropertySuggestCard.nameOfIntensity = nameOfIntensity;
    PropertySuggestCard.textOf = textOf;

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.PropertySuggestCard = PropertySuggestCard;
})(window);
