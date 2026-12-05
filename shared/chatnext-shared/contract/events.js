/**
 * chatnext-shared/contract/events.js — 聊天事件契约（自动生成，请勿手改）
 *
 * 来源：contract/events.contract.json（v1.1.0）
 * 生成：node shared/chatnext-shared/tools/gen-contract.cjs
 */
(function (global) {
  'use strict';

  var NAMES = {
    DELTA: 'delta',
    THINKING: 'thinking',
    TOOL_CALL: 'tool_call',
    TOOL_RESULT: 'tool_result',
    ARTIFACT: 'artifact',
    USAGE: 'usage',
    DONE: 'done',
    ERROR: 'error'
  };

  var KNOWN = Object.keys(NAMES).map(function (k) { return NAMES[k]; });

  global.ChatNextEvents = {
    version: '1.1.0',
    names: NAMES,
    known: function () { return KNOWN.slice(); },
    isKnown: function (name) { return KNOWN.indexOf(String(name)) >= 0; },
    /** 与 chatnext 别名口径一致（当前仅 flow 通道需要，保留兜底） */
    alias: function (name) { return name === 'flow_completed' ? 'flow_complete' : name; }
  };
})(window);
