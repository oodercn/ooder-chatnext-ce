/**
 * chatnext/ui/ModelPicker.js — 模型选择器（对齐 /OOD `_showModelPicker` / `_switchModel`）
 *
 * 后端契约（与旧 JS 完全同源，直连不过渡层）：
 *   GET  /api/studio/chat/models          → {success, models:[{id,name,provider,contextLength,available}],
 *                                            currentModel, quota, blocked, source}
 *   POST /api/studio/chat/models/switch   → {success, currentModel, message, quota, blocked}   body: {modelId}
 *
 *   ★ 2026-12-01：列表来自「模型配置中心」的个人/企业配置；切换即激活配置并即时生效。
 *   浮层底部展示 Token 配额与「模型配置」入口。
 *
 * 复用 /OOD 既有样式（纯资源）：.rad-chat-model-btn / .rad-chat-model-name /
 * .rad-model-picker*（见 RAD/css/NlpChatInline.css），保证与旧壳层视觉一致。
 *
 * @since 2026-09-11
 */
(function (global) {
    'use strict';

    var MODELS_URL = '/api/studio/chat/models';
    var SWITCH_URL = '/api/studio/chat/models/switch';
    var PICKER_ID = 'cn-model-picker';

    /** 与后端 ModelDefinition 对齐的回退列表（仅保留当前可用模型） */
    var FALLBACK = [
        { id: 'deepseek-v4-flash', name: 'DeepSeek-V4-Flash', provider: 'deepseek', contextLength: 1000000, available: true },
        { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', provider: 'deepseek', contextLength: 1000000, available: true },
        { id: 'glm-5.2', name: 'GLM-5.2', provider: 'zhipu', contextLength: 1000000, available: true },
        { id: 'qwen3.8-max', name: 'Qwen3.8-Max', provider: 'alibaba', contextLength: 1000000, available: true }
    ];

    function ModelPicker(options) {
        options = options || {};
        this.options = options;
        this._models = [];
        this._current = '';
        this._loaded = false;
        this._el = null;       // 按钮上的 .rad-chat-model-name
        this._btn = null;
        this._picker = null;
    }

    ModelPicker.prototype.mount = function (btnEl, nameEl) {
        var self = this;
        this._btn = btnEl;
        this._el = nameEl;
        if (btnEl) {
            btnEl.addEventListener('click', function (e) {
                e.stopPropagation();
                self.show();
            });
        }
        this._display();
        return this;
    };

    ModelPicker.prototype._display = function () {
        if (!this._el) return this;
        var name = this._current || '模型';
        for (var i = 0; i < this._models.length; i++) {
            if (this._models[i].id === this._current) {
                name = this._models[i].name || this._models[i].id;
                break;
            }
        }
        this._el.textContent = name;
        return this;
    };

    /** 加载模型列表（失败回退内置列表，不阻断对话） */
    ModelPicker.prototype.load = function () {
        var self = this;
        var xhr = new XMLHttpRequest();
        xhr.open('GET', MODELS_URL, true);
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            if (xhr.status === 200) {
                try {
                    var r = JSON.parse(xhr.responseText);
                    if (r && r.success && r.models) {
                        // 只展示当前可用模型：后端仍可能下发历史/下架模型（available=false），
                        // 选择器不再把它们列出来，避免用户看到一堆“不可用”。
                        var list = r.models.filter(function (m) { return m && m.available !== false; });
                        self._models = list.length ? list : r.models;
                        self._current = r.currentModel || '';
                        self._quota = r.quota || null;      // ★ 个人 Token 配额
                        self._blocked = !!r.blocked;        // ★ 是否已达配额
                        self._source = r.source || '';      // ★ PERSONAL / ENTERPRISE
                        var exists = false;
                        for (var i = 0; i < self._models.length; i++) {
                            if (self._models[i].id === self._current) { exists = true; break; }
                        }
                        if (!exists && self._models.length) self._current = self._models[0].id;
                        self._loaded = true;
                        self._display();
                        return;
                    }
                } catch (e) { /* 落到回退分支 */ }
            }
            console.warn('[ChatNext.ModelPicker] 模型列表加载失败（HTTP ' + xhr.status + '），使用内置回退');
            self._models = FALLBACK.slice();
            self._current = 'deepseek-v4-flash';
            self._loaded = true;
            self._display();
        };
        xhr.send();
        return this;
    };

    ModelPicker.prototype._itemHtml = function (m) {
        var active = m.id === this._current;
        return '<div class="rad-model-picker-item' + (active ? ' rad-model-picker-item-active' : '') +
            (m.available === false ? ' rad-model-picker-item-disabled' : '') +
            '" data-model-id="' + this._attr(m.id) + '" data-available="' + (m.available === false ? '0' : '1') + '">' +
              '<div class="rad-model-picker-item-info">' +
                '<span class="rad-model-picker-item-name">' + this._esc(m.name || m.id) +
                  (m.available === false ? '<small class="rad-model-picker-unavail">不可用</small>' : '') +
                '</span>' +
                (m.provider ? '<small class="rad-model-picker-item-desc">' + this._esc(m.provider) +
                    (m.contextLength ? ' · ' + m.contextLength + ' 上下文' : '') + '</small>' : '') +
              '</div>' +
              (active ? '<i class="ri-check-line rad-model-picker-check"></i>' : '') +
            '</div>';
    };

    /** 浮层底部：配额提示 + 模型配置入口（★ 2026-12-01；2026-12-02 改为同窗对话框） */
    ModelPicker.prototype._footerHtml = function () {
        var info = '';
        if (this._blocked) {
            info = '<span style="color:#f87171">已达 Token 配额</span>';
        } else if (this._quota && (this._quota.dailyLimit > 0 || this._quota.monthlyLimit > 0)) {
            var parts = [];
            if (this._quota.dailyLimit > 0) parts.push('今日 ' + this._quota.todayUsed + '/' + this._quota.dailyLimit);
            if (this._quota.monthlyLimit > 0) parts.push('本月 ' + this._quota.monthUsed + '/' + this._quota.monthlyLimit);
            info = this._esc(parts.join(' · '));
        }
        return '<div style="border-top:1px solid rgba(148,163,184,.18);padding:8px 12px;' +
            'display:flex;align-items:center;gap:10px;font-size:12px;">' +
            '<span style="flex:1;opacity:.8">' + info + '</span>' +
            '<a href="#" data-cn-model-config="1" role="button" ' +
            'style="color:var(--ood-primary,#8ab4ff);text-decoration:none;white-space:nowrap">' +
            '<i class="ri-settings-4-line"></i> 模型配置</a></div>';
    };

    /**
     * ★ 2026-12-02：模型配置中心改为**当前窗口浮层对话框**（不再 target="_blank" 另开标签页）。
     * AppDialog.js 按需加载，无需 5 个 chatnext 宿主页逐页加 <script>。
     */
    ModelPicker.prototype._openConfig = function () {
        var self = this;
        var url = '/console/pages/llm-config.html';
        var open = function () {
            if (window.ChatNextAppDialog) {
                window.ChatNextAppDialog.open(url, {
                    title: '模型配置中心',
                    onClose: function () { self.load(); }   // 配置可能变更 → 刷新模型列表
                });
            } else {
                window.location.href = url;                 // 兜底：仍在原窗口内完成
            }
        };
        if (window.ChatNextAppDialog) { open(); return; }
        var loaded = document.getElementById('cn-app-dialog-script');
        if (loaded) { loaded.addEventListener('load', open); return; }
        var script = document.createElement('script');
        script.id = 'cn-app-dialog-script';
        script.src = '/shared/chatnext-base/ui/AppDialog.js?v=20261202dialog';
        script.onload = open;
        script.onerror = function () { window.location.href = url; };
        (document.head || document.documentElement).appendChild(script);
    };

    ModelPicker.prototype.show = function () {
        var self = this;
        var old = document.getElementById(PICKER_ID);
        if (old) { old.remove(); this._picker = null; return this; }   // 再点收起
        if (!this._btn) return this;
        if (!this._loaded) this.load();

        var picker = document.createElement('div');
        picker.id = PICKER_ID;
        picker.className = 'rad-model-picker';
        var items = '';
        for (var i = 0; i < this._models.length; i++) items += this._itemHtml(this._models[i]);
        picker.innerHTML = '<div class="rad-model-picker-header"><i class="ri-cpu-line"></i> 切换模型</div>' +
            '<div class="rad-model-picker-list">' + items + '</div>' + this._footerHtml();
        document.body.appendChild(picker);
        this._picker = picker;
        this._position(picker, this._btn.getBoundingClientRect());

        picker.addEventListener('click', function (e) {
            var cfg = e.target.closest ? e.target.closest('[data-cn-model-config]') : null;
            if (cfg) {
                e.preventDefault();
                picker.remove(); self._picker = null;
                self._openConfig();
                return;
            }
            var item = e.target.closest ? e.target.closest('.rad-model-picker-item') : null;
            if (!item) return;
            var id = item.getAttribute('data-model-id');
            if (item.getAttribute('data-available') === '0') return;
            if (id && id !== self._current) self._switch(id);
            picker.remove(); self._picker = null;
        });

        setTimeout(function () {
            var close = function (e) {
                if (picker.contains(e.target) || self._btn.contains(e.target)) return;
                picker.remove(); self._picker = null;
                document.removeEventListener('click', close);
            };
            document.addEventListener('click', close);
        }, 50);
        return this;
    };

    /** 浮层定位：默认按钮上方（输入区在底部），空间不足则下方 */
    ModelPicker.prototype._position = function (picker, r) {
        var h = picker.offsetHeight || 240;
        var top = r.top - h - 8;
        if (top < 8) top = r.bottom + 8;
        var left = Math.max(8, Math.min(r.left, (global.innerWidth || 1200) - (picker.offsetWidth || 240) - 8));
        picker.style.top = top + 'px';
        picker.style.left = left + 'px';
    };

    ModelPicker.prototype._switch = function (modelId) {
        var self = this;
        this._current = modelId;     // 乐观更新（与旧 JS 一致：先改显示）
        this._display();
        var xhr = new XMLHttpRequest();
        xhr.open('POST', SWITCH_URL, true);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            if (xhr.status !== 200) { console.warn('[ChatNext.ModelPicker] 切换失败 HTTP ' + xhr.status); return; }
            try {
                var r = JSON.parse(xhr.responseText);
                if (r && r.success) {
                    if (r.currentModel) { self._current = r.currentModel; self._display(); }
                    if (r.quota) self._quota = r.quota;
                    self._blocked = !!r.blocked;                    // ★ 切换后同步配额状态
                    if (self.options.onSwitched) self.options.onSwitched(self._current);
                    console.info('[ChatNext.ModelPicker] 模型已切换: ' + self._current +
                        (self._blocked ? '（已达配额）' : ''));
                } else {
                    console.warn('[ChatNext.ModelPicker] 切换被拒: ' + (r && r.error));
                }
            } catch (e) {
                console.warn('[ChatNext.ModelPicker] 切换响应解析失败: ' + e.message);
            }
        };
        xhr.send(JSON.stringify({ modelId: modelId }));
        return this;
    };

    ModelPicker.prototype.current = function () { return this._current; };

    ModelPicker.prototype._esc = function (s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
    ModelPicker.prototype._attr = function (s) { return String(s == null ? '' : s).replace(/"/g, '&quot;'); };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.ModelPicker = ModelPicker;
})(window);
