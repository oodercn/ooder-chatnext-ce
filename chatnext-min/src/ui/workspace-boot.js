/**
 * chatnext/ui/workspace-boot.js — 右侧工作区静态注入（P0-4 灰度覆盖用）
 *
 * 背景：p5 现有 Studio.jar 的 Shell/App 不含工作区锚点。为了在不替换整包的前提下
 * 做真实 UI 验证，本脚本在 chatnext 挂载完成后**注入**工作区 DOM 并实例化
 * CN.WorkspacePanel；不修改 Shell/App 源码。
 *
 * 生产正式版仍以 Shell/App 内置锚点为准（本轮已同步改源码）。
 */
(function (global) {
    'use strict';
    var booted = false;

    function html() {
        // ★ 2026-11-08（右侧内容区改造）：与新 Shell 保持同一 DOM —— 无常驻页签、无导轨，
        //   开关是流内按钮（挂载后移入 #cn-main-tb 首位）。旧结构（data-ws-tab/pane/tools）
        //   已不再被 WorkspacePanel 识别，继续注入会得到一个点不动的空壳。
        return '' +
            '<div class="cn-ws-resizer" id="cn-ws-resizer" style="display:none;"></div>' +
            '<aside class="cn-ws" id="cn-ws" style="display:none;" role="complementary" aria-label="内容区" aria-expanded="false" aria-controls="cn-ws-body">' +
              '<header class="cn-ws-head">' +
                '<div class="cn-ws-tabstrip" id="cn-ws-tabstrip" role="tablist" aria-label="已打开的内容" hidden></div>' +
                '<div class="cn-ws-head-actions">' +
                  '<button type="button" class="cn-ws-icon-btn" id="cn-ws-recent" title="最近内容" aria-haspopup="menu" aria-label="最近内容"><i class="ri-history-line"></i></button>' +
                  '<button type="button" class="cn-ws-icon-btn" id="cn-ws-console-btn" title="控制台" aria-label="控制台"><i class="ri-terminal-box-line"></i></button>' +
                  '<button type="button" class="cn-ws-icon-btn" id="cn-ws-close" title="关闭内容区" aria-label="关闭内容区"><i class="ri-close-line"></i></button>' +
                '</div>' +
              '</header>' +
              '<div class="cn-ws-alert" id="cn-ws-alert" role="alert" hidden>' +
                '<i class="ri-error-warning-line"></i>' +
                '<span id="cn-ws-alert-text"></span>' +
                '<span class="cn-ws-alert-actions">' +
                  '<button type="button" class="cn-ws-mini-btn" id="cn-ws-alert-open" hidden></button>' +
                  '<button type="button" class="cn-ws-mini-btn" id="cn-ws-alert-dl" hidden>下载</button>' +
                '</span>' +
              '</div>' +
              '<div class="cn-ws-body" id="cn-ws-body" role="tabpanel">' +
                '<section class="cn-ws-view" data-view="doc">' +
                  '<div class="cn-ws-doc" id="cn-ws-doc"></div>' +
                  '<iframe class="cn-ws-media" id="cn-ws-doc-frame" title="页面预览" style="display:none;"></iframe>' +
                  '<img class="cn-ws-media" id="cn-ws-doc-img" alt="" style="display:none;" />' +
                  '<embed class="cn-ws-media" id="cn-ws-doc-pdf" type="application/pdf" style="display:none;" />' +
                  '<div class="cn-ws-file-card" id="cn-ws-doc-fallback" style="display:none;"></div>' +
                '</section>' +
                '<section class="cn-ws-view" data-view="artifacts" hidden><div class="cn-ws-list" id="cn-ws-artifacts"></div></section>' +
                '<section class="cn-ws-view" data-view="config" hidden><div class="cn-ws-embed" id="cn-ws-config"></div></section>' +
                '<section class="cn-ws-view" data-view="runtime" hidden><div class="cn-ws-runtime" id="cn-ws-runtime"></div></section>' +
                '<section class="cn-ws-view" data-view="apps" hidden>' +
                  '<div class="cn-ws-apps" id="cn-ws-app-list"></div>' +
                  '<iframe class="cn-ws-app-frame" id="cn-ws-app-frame" title="应用" style="display:none;"></iframe>' +
                '</section>' +
                '<section class="cn-ws-view" data-view="console" hidden><div class="cn-ws-console" id="cn-ws-console"></div></section>' +
              '</div>' +
            '</aside>' +
            '<button type="button" class="cn-ws-trigger" id="cn-ws-trigger" title="内容" ' +
              'aria-label="打开内容区" aria-expanded="false" aria-controls="cn-ws">' +
              '<i class="ri-layout-right-line"></i></button>';
    }

    function boot() {
        if (booted) return;
        // ★ 2026-10-23：新壳（shared/chatnext-base/ui/Shell.js:73）根节点是
        //   `<div class="rad-chat-layout" id="chatnext-root">` —— 即 **根节点自身就是 .rad-chat-layout**，
        //   而旧实现找的是 `#chatnext-host` 且用 querySelector 找后代，两者都命不中 ⇒ 右侧第三帧永不挂载。
        //   这里兼容三种形态：旧 host、新 root、以及 root 内部才有 layout 的情况。
        var host = document.getElementById('chatnext-host') || document.getElementById('chatnext-root');
        if (!host) return;
        var layout = (host.classList && (host.classList.contains('rad-chat-layout')
            || host.classList.contains('cn-bw-layout')))
            ? host
            : host.querySelector('.rad-chat-layout, .cn-bw-layout');
        if (!layout) return;
        if (!global.ChatNext || !global.ChatNext.WorkspacePanel) return;
        if (document.getElementById('cn-ws')) { booted = true; return; }

        layout.insertAdjacentHTML('beforeend', html());
        // 开关归位：优先放进消息工具栏首位（与内置壳一致），避免成为布局第 4 列
        var trigger = document.getElementById('cn-ws-trigger');
        var tb = document.getElementById('cn-main-tb');
        if (trigger && tb && trigger.parentNode !== tb) tb.insertBefore(trigger, tb.firstChild);

        var ws = new global.ChatNext.WorkspacePanel({
            el: document.getElementById('cn-ws'),
            trigger: trigger,
            resizer: document.getElementById('cn-ws-resizer'),
            closeBtn: document.getElementById('cn-ws-close'),
            state: function () {
                var st = global.ChatNext && global.ChatNext.app && global.ChatNext.app.state;
                return st || {};
            },
            conversationId: function () {
                var app = global.ChatNext && global.ChatNext.app;
                return (app && app.conversationId) || '';
            }
        }).mount();
        global.ChatNext.workspace = ws;
        booted = true;
        console.info('[CN.Workspace] 静态注入完成');
    }

    function wait() {
        var tries = 0;
        var timer = setInterval(function () {
            tries++;
            boot();
            if (booted || tries > 60) clearInterval(timer);
        }, 500);
        document.addEventListener('DOMContentLoaded', boot);
    }

    wait();
})(window);
