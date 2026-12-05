/**
 * chatnext/ui/AppDialog.js — 应用内配置对话框（当前窗口 iframe 承载，替代 window.open / target="_blank"）
 *
 * 用途：模型配置中心、常用业务组件库等独立配置页，在**原窗口**以浮层对话框打开，
 *       不再另弹浏览器窗口或新标签页。
 *
 * 主题：容器全部使用 --ood-* 设计令牌（缺失时回落暗色），自动跟随宿主页主题；
 *       被嵌入页面自身也接入 theme-boot（localStorage['ood-theme'] 同源共享），保证内外一致。
 *
 * API：
 *   ChatNextAppDialog.open(url, { title, onClose });
 *   ChatNextAppDialog.close();
 */
(function (global) {
    'use strict';

    var MASK_ID = 'cn-app-dialog';
    var STYLE_ID = 'cn-app-dialog-style';

    var CSS = ''
        + '.cn-app-dialog-mask{position:fixed;inset:0;z-index:20000;display:flex;align-items:center;'
        + 'justify-content:center;padding:24px;background:rgba(0,0,0,.55);}'
        + '.cn-app-dialog{display:flex;flex-direction:column;width:min(1240px,96vw);height:min(900px,92vh);'
        + 'background:var(--ood-bg-light,#161b22);color:var(--ood-text,#e6edf3);'
        + 'border:1px solid var(--ood-border,#30363d);border-radius:12px;overflow:hidden;'
        + 'box-shadow:0 24px 64px rgba(0,0,0,.5);}'
        + '.cn-app-dialog__head{display:flex;align-items:center;gap:8px;flex:0 0 auto;'
        + 'padding:9px 12px 9px 16px;border-bottom:1px solid var(--ood-border,#30363d);'
        + 'background:var(--ood-bg-alt,#1c2128);}'
        + '.cn-app-dialog__title{flex:1;min-width:0;font-size:14px;font-weight:600;'
        + 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}'
        + '.cn-app-dialog__btn{width:26px;height:26px;padding:0;border:1px solid transparent;border-radius:6px;'
        + 'background:transparent;color:var(--ood-text-muted,#8b949e);font-size:14px;line-height:24px;'
        + 'text-align:center;cursor:pointer;}'
        + '.cn-app-dialog__btn:hover{background:var(--ood-bg-hover,#21262d);color:var(--ood-text,#e6edf3);'
        + 'border-color:var(--ood-border,#30363d);}'
        + '.cn-app-dialog__body{flex:1;min-height:0;background:var(--ood-bg,#0d1117);}'
        + '.cn-app-dialog__frame{display:block;width:100%;height:100%;border:0;'
        + 'background:var(--ood-bg,#0d1117);}';

    function injectStyle() {
        if (document.getElementById(STYLE_ID)) return;
        var style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = CSS;
        (document.head || document.documentElement).appendChild(style);
    }

    function escAttr(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
            return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];
        });
    }

    function onKeydown(e) {
        if (e.key === 'Escape') close();
    }

    function close() {
        var mask = document.getElementById(MASK_ID);
        if (!mask) return;
        var cb = mask.__onClose;
        var prevOverflow = mask.__prevOverflow;
        mask.remove();
        document.removeEventListener('keydown', onKeydown);
        document.body.style.overflow = prevOverflow || '';
        if (typeof cb === 'function') {
            try { cb(); } catch (e) { console.warn('[ChatNextAppDialog] onClose 回调异常', e); }
        }
    }

    function open(url, options) {
        options = options || {};
        close();
        injectStyle();

        var title = options.title || '配置';
        var mask = document.createElement('div');
        mask.id = MASK_ID;
        mask.className = 'cn-app-dialog-mask';
        mask.innerHTML =
            '<div class="cn-app-dialog" role="dialog" aria-modal="true">'
            + '  <div class="cn-app-dialog__head">'
            + '    <span class="cn-app-dialog__title"></span>'
            + '    <button type="button" class="cn-app-dialog__btn" data-act="reload" title="重新加载">⟳</button>'
            + '    <button type="button" class="cn-app-dialog__btn" data-act="close" title="关闭（Esc）">✕</button>'
            + '  </div>'
            + '  <div class="cn-app-dialog__body">'
            + '    <iframe class="cn-app-dialog__frame" title="' + escAttr(title) + '" src="about:blank"></iframe>'
            + '  </div>'
            + '</div>';

        mask.querySelector('.cn-app-dialog__title').textContent = title;
        mask.__onClose = options.onClose;
        mask.__prevOverflow = document.body.style.overflow;

        mask.addEventListener('click', function (e) {
            if (e.target === mask) { close(); return; }
            var btn = e.target.closest ? e.target.closest('[data-act]') : null;
            if (!btn) return;
            if (btn.getAttribute('data-act') === 'close') {
                close();
            } else if (btn.getAttribute('data-act') === 'reload') {
                var frame = mask.querySelector('.cn-app-dialog__frame');
                if (frame) frame.src = frame.src;
            }
        });

        document.body.appendChild(mask);
        document.body.style.overflow = 'hidden';
        document.addEventListener('keydown', onKeydown);
        mask.querySelector('.cn-app-dialog__frame').src = url;
    }

    global.ChatNextAppDialog = { open: open, close: close };
})(window);
