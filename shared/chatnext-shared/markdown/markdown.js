/**
 * RadMarkdownRenderer - 统一 Markdown 渲染模块
 *
 * 从 NlpChatInline._renderMarkdown 提取，增加流式 MD 不完整容错。
 * 所有聊天组件（NlpChatInline/NlpChatPanel/StudioChat/llm-chat-float/nlp-chat/designer-Chat）
 * 统一使用此模块，避免渲染能力不一致。
 *
 * 用法:
 *   var html = RAD.RadMarkdownRenderer.render(text);
 *   var html = RAD.RadMarkdownRenderer.render(text, { streaming: true });
 *
 * 依赖: 无外部依赖，纯正则实现
 */
(function (global) {
    'use strict';

    var RadMarkdownRenderer = {};

    // ── 配置 ──
    var CSS_PREFIX = 'rad-chat-';

    // ── HTML 转义 ──
    function escapeHtml(text) {
        return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    // ── A-07: 表格单元格内联 Markdown 渲染 ──
    // 独立函数，只处理行内格式（粗体/斜体/删除线/行内代码/链接），不处理块级元素
    function renderInlineMarkdown(text) {
        if (!text) return '';
        var html = text;
        // 1. 粗体+斜体 ***text***
        html = html.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
        // 2. 粗体 **text**
        html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        // 3. 斜体 *text*
        html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
        // 4. 删除线 ~~text~~
        html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');
        // 5. 行内代码 `text`
        html = html.replace(/`([^`]+)`/g, '<code class="' + CSS_PREFIX + 'inline-code">$1</code>');
        // 6. 链接 [text](url)
	        html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (m, linkText, url) {
	            var openClsMatch = url.match(/^ooder:openCls\/(.+)/);
	            if (openClsMatch) {
	                var clsName = openClsMatch[1];
	                return '<a class="' + CSS_PREFIX + 'link ' + CSS_PREFIX + 'link-opencls" href="javascript:void(0)" data-class-name="' + clsName + '">' + linkText + '</a>';
	            }
	            // ★ ooder:knowledgeDoc/ 协议 — 知识文档引用链接（点击在右侧DocPanel打开）
            var knowledgeDocMatch = url.match(/^ooder:knowledgeDoc\/(.+?)(?:#(L\d+))?$/);
            if (knowledgeDocMatch) {
                var docPath = knowledgeDocMatch[1];
                var lineAnchor = knowledgeDocMatch[2] || '';
                var anchorAttr = lineAnchor ? ' data-doc-line-anchor="' + lineAnchor + '"' : '';
                return '<a class="' + CSS_PREFIX + 'link ' + CSS_PREFIX + 'link-knowledge-doc" href="javascript:void(0)" data-doc-path="' + docPath + '"' + anchorAttr + '>' + linkText + '</a>';
            }
	            return '<a class="' + CSS_PREFIX + 'link" href="' + url + '" target="_blank" rel="noopener">' + linkText + '</a>';
	        });
        return html;
    }

    // ── 流式容错：修复不完整的 Markdown 标记 ──
    function repairStreamingMarkdown(text) {
        if (!text) return text;

        // 1. 未闭合的围栏代码块：```lang\n... 没有闭合的 ```
        //    检测开头的 ``` 但没有匹配的闭合 ```
        var fenceOpenCount = (text.match(/```/g) || []).length;
        if (fenceOpenCount % 2 !== 0) {
            // 有未闭合的代码块，追加闭合标记
            text += '\n```';
        }

        // 2. 未闭合的粗体 **text（没有匹配的 **）
        //    只修复行内未闭合的粗体，避免误修复代码块内的 **
        var outsideCode = text.replace(/```[\s\S]*?```/g, function (m) {
            return m.replace(/./g, ' '); // 用空格替换代码块内容，保持长度
        });
        var boldOpenCount = (outsideCode.match(/\*\*/g) || []).length;
        if (boldOpenCount % 2 !== 0) {
            // 找到最后一个未闭合的 **，在其后追加 **
            var lastBoldIdx = text.lastIndexOf('**');
            if (lastBoldIdx >= 0) {
                // 找到这个 ** 后面到行尾或到下一个 ** 之间的内容
                var afterLastBold = text.substring(lastBoldIdx + 2);
                var nextBoldIdx = afterLastBold.indexOf('**');
                if (nextBoldIdx < 0) {
                    // 没有闭合的 **，追加闭合
                    text += '**';
                }
            }
        }

        // 3. 未闭合的斜体 *text（单星号，排除 ** 的情况）
        //    简化处理：不修复单星号，因为流式场景下误判率高

        // 4. 未闭合的删除线 ~~text
        var strikeOpenCount = (outsideCode.match(/~~/g) || []).length;
        if (strikeOpenCount % 2 !== 0) {
            text += '~~';
        }

        // 5. 未闭合的行内代码 `text
        var inlineCodeOpenCount = (outsideCode.match(/`/g) || []).length;
        if (inlineCodeOpenCount % 2 !== 0) {
            text += '`';
        }

        return text;
    }

    // ── A-08: 代码块复制函数（挂载到全局） ──
    function _copyCodeBlock(button) {
        var pre = button.closest('pre');
        if (!pre) return;
        var code = pre.querySelector('code');
        var text = code ? code.textContent : '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
                button.textContent = '✓ 已复制';
                setTimeout(function () { button.textContent = '复制'; }, 2000);
            });
        } else {
            // 降级复制
            var textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            document.body.appendChild(textarea);
            textarea.select();
            try { document.execCommand('copy'); button.textContent = '✓ 已复制'; }
            catch (e) { button.textContent = '复制失败'; }
            setTimeout(function () { button.textContent = '复制'; }, 2000);
            document.body.removeChild(textarea);
        }
    }

    // ── 段落化：把连续普通行包成 <p>，块级元素 / 代码块原样保留 ──
    //    背景：旧实现把所有 \n 直接换成 <br>，LLM 的 .md 结论没有段落间距，
    //    读起来是一整块文字（2026-11-08 结论展示审计）。
    var BLOCK_LINE_RE = /^\s*<\/?(?:h[1-6]|table|ol|ul|pre|blockquote|hr|div|p|li)\b/i;
    var OPEN_BLOCK_RE = /^\s*<(pre|blockquote|table|ol|ul|div)\b/i;
    function wrapParagraphs(html) {
        if (!html) return html;
        var lines = html.split('\n');
        var out = [], buf = [], inBlock = '';
        function flush() {
            if (!buf.length) return;
            out.push('<p class="' + CSS_PREFIX + 'p">' + buf.join('<br>') + '</p>');
            buf = [];
        }
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            // 多行块（pre / blockquote / 列表 / 表格）内部不段落化
            if (inBlock) {
                out.push(line);
                if (new RegExp('</' + inBlock + '>', 'i').test(line)) inBlock = '';
                continue;
            }
            // 代码块：`<div class="code-header">…</div><pre …><code>` 同行，必须以 <pre 判定
            if (/<pre\b/i.test(line) && !/<\/pre>/i.test(line)) {
                flush();
                inBlock = 'pre';
                out.push(line);
                continue;
            }
            var ob = OPEN_BLOCK_RE.exec(line);
            if (ob) {
                flush();
                var tag = ob[1].toLowerCase();
                if (line.toLowerCase().indexOf('</' + tag + '>') < 0) inBlock = tag;
                out.push(line);
                continue;
            }
            if (!line.trim()) { flush(); continue; }
            if (BLOCK_LINE_RE.test(line)) { flush(); out.push(line); continue; }
            buf.push(line);
        }
        flush();
        return out.join('\n');
    }

    // ── 核心渲染函数 ──
    function renderMarkdown(text, options) {
        options = options || {};
        var streaming = options.streaming || false;

        if (!text) return '';

        // 流式模式：修复不完整的 Markdown 标记
        if (streaming) {
            text = repairStreamingMarkdown(text);
        }

        var html = text;

        // 1. HTML 转义
        html = escapeHtml(html);

        // 2. 围栏代码块 — A-08: 增加语言标签 + 复制按钮 (mermaid 特殊渲染已于 2026-07-24 移除，统一走通用代码块)
        html = html.replace(/```(\w*)\n([\s\S]*?)```/g, function (m, lang, code) {
            var langClass = lang ? ' ' + CSS_PREFIX + 'code-' + lang : '';
            // ★ A-08: 语言标签 + 复制按钮
            var langLabel = lang ? '<span class="' + CSS_PREFIX + 'code-lang">' + lang.toUpperCase() + '</span>' : '';
            var copyBtn = '<button class="' + CSS_PREFIX + 'code-copy" onclick="RAD.RadMarkdownRenderer._copyCodeBlock(this)">复制</button>';
            var header = '<div class="' + CSS_PREFIX + 'code-header">' + langLabel + copyBtn + '</div>';
            return header + '<pre class="' + CSS_PREFIX + 'code' + langClass + '" data-lang="' + lang + '"><code>' + code.replace(/\n$/, '') + '</code></pre>';
        });

        // 3. 行内代码
        html = html.replace(/`([^`]+)`/g, '<code class="' + CSS_PREFIX + 'inline-code">$1</code>');

        // 4. 标题 H1-H6（必须从 H6 到 H1 依次替换）
        html = html.replace(/^###### (.+)$/gm, '<h6 class="' + CSS_PREFIX + 'h ' + CSS_PREFIX + 'h6">$1</h6>');
        html = html.replace(/^##### (.+)$/gm, '<h5 class="' + CSS_PREFIX + 'h ' + CSS_PREFIX + 'h5">$1</h5>');
        html = html.replace(/^#### (.+)$/gm, '<h4 class="' + CSS_PREFIX + 'h ' + CSS_PREFIX + 'h4">$1</h4>');
        html = html.replace(/^### (.+)$/gm, '<h3 class="' + CSS_PREFIX + 'h ' + CSS_PREFIX + 'h3">$1</h3>');
        html = html.replace(/^## (.+)$/gm, '<h2 class="' + CSS_PREFIX + 'h ' + CSS_PREFIX + 'h2">$1</h2>');
        html = html.replace(/^# (.+)$/gm, '<h1 class="' + CSS_PREFIX + 'h ' + CSS_PREFIX + 'h1">$1</h1>');

        // 5. 粗体+斜体 ***text***
        html = html.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
        // 6. 粗体 **text**
        html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        // 7. 斜体 *text*
        html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
        // 8. 删除线 ~~text~~
        html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');

        // 9. 图片 ![alt](url)
        html = html.replace(/^!\[([^\]]*)\]\(([^)]+)\)/gm, '<img class="' + CSS_PREFIX + 'img" alt="$1" src="$2">');
        // 10. 链接 [text](url)
	        html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (m, linkText, url) {
	            // ★ 处理 ooder:openCls/ 协议链接 → 转换为 data-class-name 的内联链接
	            var openClsMatch = url.match(/^ooder:openCls\/(.+)/);
	            if (openClsMatch) {
	                var clsName = openClsMatch[1];
	                return '<a class="' + CSS_PREFIX + 'link ' + CSS_PREFIX + 'link-opencls" href="javascript:void(0)" data-class-name="' + clsName + '">' + linkText + '</a>';
	            }
	            // ★ ooder:knowledgeDoc/ 协议链接 → 知识文档引用（点击在右侧DocPanel打开）
            var knowledgeDocMatch = url.match(/^ooder:knowledgeDoc\/(.+?)(?:#(L\d+))?$/);
            if (knowledgeDocMatch) {
                var docPath = knowledgeDocMatch[1];
                var lineAnchor = knowledgeDocMatch[2] || '';
                var anchorAttr = lineAnchor ? ' data-doc-line-anchor="' + lineAnchor + '"' : '';
                return '<a class="' + CSS_PREFIX + 'link ' + CSS_PREFIX + 'link-knowledge-doc" href="javascript:void(0)" data-doc-path="' + docPath + '"' + anchorAttr + '>' + linkText + '</a>';
            }
	            return '<a class="' + CSS_PREFIX + 'link" href="' + url + '" target="_blank" rel="noopener">' + linkText + '</a>';
	        });

        // 11. 引用 > text
        html = html.replace(/^&gt;\s+(.+)$/gm, '<blockquote class="' + CSS_PREFIX + 'blockquote">$1</blockquote>');
        // 连续引用合并为一个 blockquote（用 <br> 连接，避免嵌套出非法 HTML）
        html = html.replace(
            new RegExp('</blockquote>\\n<blockquote class="' + CSS_PREFIX + 'blockquote">', 'g'), '<br>');

        // 12. 任务列表 - [x] / - [ ]
        html = html.replace(/^[-*]\s+\[x\]\s+(.+)$/gm, '<li class="' + CSS_PREFIX + 'li ' + CSS_PREFIX + 'task"><input type="checkbox" checked disabled> $1</li>');
        html = html.replace(/^[-*]\s+\[ \]\s+(.+)$/gm, '<li class="' + CSS_PREFIX + 'li ' + CSS_PREFIX + 'task"><input type="checkbox" disabled> $1</li>');

        // 13. 分割线 ---
        html = html.replace(/^---$/gm, '<hr class="' + CSS_PREFIX + 'hr">');

        // 14. 有序列表
        html = html.replace(/^(\d+)\.\s+(.+)$/gm, '<li class="' + CSS_PREFIX + 'li ' + CSS_PREFIX + 'oli">$2</li>');
        // 15. 无序列表
        html = html.replace(/^[-*]\s+(.+)$/gm, '<li class="' + CSS_PREFIX + 'li ' + CSS_PREFIX + 'uli">$1</li>');

        // 16. 包裹列表
        //   ★ 2026-11-08：原实现把 CSS_PREFIX 拼进了**正则字面量**（`/(...<li class="' + CSS_PREFIX + 'li.../`），
        //     等于按字面字符 `' + CSS_PREFIX + '` 去匹配 ⇒ 永远不命中，列表一直输出裸 `<li>`。
        //     改为 new RegExp 拼接。
        var OLI_RE = new RegExp('((?:<li class="' + CSS_PREFIX + 'li ' + CSS_PREFIX + 'oli">[\\s\\S]*?<\\/li>\\s*)+)', 'g');
        var ULI_RE = new RegExp('((?:<li class="' + CSS_PREFIX + 'li ' + CSS_PREFIX + 'uli">[\\s\\S]*?<\\/li>\\s*)+)', 'g');
        var TASK_RE = new RegExp('((?:<li class="' + CSS_PREFIX + 'li ' + CSS_PREFIX + 'task">[\\s\\S]*?<\\/li>\\s*)+)', 'g');
        // 保留尾随换行（否则 `</ul>` 与下一行表格/段落粘连，导致后续块级解析失配）
        var wrapList = function (re, open, close) {
            return html.replace(re, function (m, inner) {
                return open + String(inner).replace(/\s+$/, '') + close + '\n';
            });
        };
        html = wrapList(OLI_RE, '<ol class="' + CSS_PREFIX + 'ol">', '</ol>');
        html = wrapList(ULI_RE, '<ul class="' + CSS_PREFIX + 'ul">', '</ul>');
        html = wrapList(TASK_RE, '<ul class="' + CSS_PREFIX + 'ul ' + CSS_PREFIX + 'task-list">', '</ul>');

        // 17. 表格 — A-07: 单元格内容支持内联 MD 渲染
        html = html.replace(/(?:^|\n)((?:\|[^\n]+\|\n?)+)/g, function (match, tableBlock) {
            var rows = tableBlock.trim().split('\n');
            var tableHtml = '<table class="' + CSS_PREFIX + 'table">';
            var isHeader = true;
            for (var r = 0; r < rows.length; r++) {
                var row = rows[r].trim();
                if (row.match(/^\|[\s\-:|]+\|$/)) continue;
                var cells = row.split('|').filter(function (c, i, arr) { return i > 0 && i < arr.length; });
                if (cells.length === 0) continue;
                tableHtml += '<tr>';
                for (var c = 0; c < cells.length; c++) {
                    var cellContent = cells[c].trim();
                    // ★ A-07: 表格单元格内联 MD 渲染（粗体/斜体/删除线/行内代码/链接）
                    var renderedCell = renderInlineMarkdown(cellContent);
                    if (isHeader) {
                        tableHtml += '<th>' + renderedCell + '</th>';
                    } else {
                        tableHtml += '<td>' + renderedCell + '</td>';
                    }
                }
                tableHtml += '</tr>';
                isHeader = false;
            }
            tableHtml += '</table>';
            return tableHtml;
        });

        // 18. 段落化：连续普通行 → <p>（单行换行保留为 <br>；代码块/块级元素不包裹）
        html = wrapParagraphs(html);

        // 19. 残余换行 -> <br>（**跳过 <pre> 内部**：代码换行必须原样保留，否则复制丢换行）
        html = html.replace(/<pre\b[\s\S]*?<\/pre>|\n/g, function (m) {
            return m === '\n' ? '<br>' : m;
        });

        // 20. 清理块级元素前后的多余 <br>（含段落 / 列表项）
        html = html.replace(/<br><(table|h[1-6]|hr|ol|ul|pre|blockquote|p|li)\b/g, '<$1');
        html = html.replace(/<\/(table|h[1-6]|ol|ul|pre|blockquote|p|li)><br>/g, '</$1>');

        // 21. Mermaid <br> 还原逻辑已于 2026-07-24 移除（Mermaid 废弃）

        return html;
    }

    // ── 公开 API ──
    RadMarkdownRenderer.render = renderMarkdown;
    RadMarkdownRenderer.repairStreaming = repairStreamingMarkdown;
    RadMarkdownRenderer.escapeHtml = escapeHtml;
    RadMarkdownRenderer.renderInlineMarkdown = renderInlineMarkdown;
    RadMarkdownRenderer._copyCodeBlock = _copyCodeBlock;

    // ── 注册到全局命名空间 ──
    if (!global.RAD) global.RAD = {};
    global.RAD.RadMarkdownRenderer = RadMarkdownRenderer;

    // chatnext-shared 插件注册（profile.plugins.markdown）
    if (global.ChatNext && global.ChatNext.Plugins) {
        global.ChatNext.Plugins.register('markdown', {
            defaultEnabled: true,
            create: function () { return RadMarkdownRenderer; }
        });
    }

})(typeof window !== 'undefined' ? window : this);
