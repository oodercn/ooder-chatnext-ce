/**
 * chatnext-shared/plugins/renderers/tool.js — 工具分段渲染器（parts.type=tool）
 *
 * 注册后由 `ChatNext.Renderers.render(parts)` 统一调用；页面壳不再判断具体类型。
 * 事件侧（tool_call/tool_result）可复用 `renderOne('tool', payload)`。
 *
 * @since 1.0.0 (2026-11-17)
 */
(function (global) {
  'use strict';

  var CN = global.ChatNext = global.ChatNext || {};
  if (!CN.Renderers) return;

  var LABELS = {
    course_stats: '课程统计', unsubmitted: '未交名单', grade_distribution: '成绩分布',
    pending_tasks: '待批改', my_assignments: '我的作业', my_grades: '我的成绩',
    my_courses: '我的课程', '(all-facts)': '全量学情'
  };

  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function statusText(status) {
    return status === 'running' ? '运行中' : (status === 'failed' ? '失败' : '完成');
  }

  function render(part) {
    var p = part || {};
    var st = p.status === 'running' ? 'running' : (p.status === 'failed' ? 'failed' : 'done');
    var name = LABELS[p.tool] || p.tool || '工具';
    var summary = st === 'failed' ? (p.error || '执行失败') : (p.summary || '');
    var meta = [p.args ? '参数：' + p.args : '', p.elapsedMs ? p.elapsedMs + 'ms' : '']
      .filter(Boolean).join(' · ');
    return '<details class="tool-card" data-tool="' + esc(p.tool || '') + '" data-status="' + st + '">'
      + '<summary><span class="tool-name">' + esc(name) + '</span>'
      + '<span class="tool-status">' + statusText(st) + '</span>'
      + (meta ? '<span class="tool-meta">' + esc(meta) + '</span>' : '')
      + '</summary>'
      + '<div class="tool-body">' + esc(summary || '暂无输出') + '</div>'
      + '</details>';
  }

  CN.Renderers.register('tool', render, { priority: 20 });
  CN.Plugins && CN.Plugins.register('toolCards', {
    defaultEnabled: true,
    create: function () { return { render: render }; }
  });
})(window);
