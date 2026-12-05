/**
 * ★ 2026-10-01：右栏设计器页的 A2A 桥（**页面侧**）。
 *
 * <p>职责分离后的形态：左栏 chatnext 是**唯一对话宿主**，右栏设计器页不带对话；
 * 左右只经 A2A 通道交互：
 *   ① 右栏上报上下文（context.record）→ 左栏徽标接收显示；
 *   ② 左栏下发动作（action.apply）→ **壳入队**（ctx.dispatch）→ 右栏**拉取执行**（ctx.latest|take）。</p>
 *
 * <h3>为什么是「两段式」而不是壳直接推页面</h3>
 * 实测在 FX 线程等待页面回调会阻塞 JavaFX 事件循环 ⇒ WebKit 网络回调投递不进来，
 * 请求看起来"发了但永远 pending"。故壳侧只做同步入队（可断言），页面侧定时拉取。
 *
 * <h3>对外 API（门禁读取，字段名不可改）</h3>
 * <pre>
 *   window.ChatNext.DesignerBridge = {
 *     start(), emit(payload), register(type, fn), applyAction(msg), pull(), stats()
 *   }
 *   stats() -> { started, broadcastChannel, emitted, received, errors,
 *                applied, pulled, pullPolls, actions: [type...] }
 * </pre>
 */
(function (global) {
  'use strict';

  var CHANNEL = 'chatnext-a2a';
  var BRIDGE_PATH = '/__desktop/bridge';

  var state = {
    started: false,
    broadcastChannel: false,
    emitted: 0,
    received: 0,
    errors: 0,
    applied: 0,
    pulled: 0,
    pullPolls: 0
  };
  var actions = {};   // type -> handler(args, msg)
  var channel = null;

  /** 桥基址（直连回退时为空 ⇒ 用同源相对路径）。 */
  function base() {
    try {
      return (global.__desktopBridge && global.__desktopBridge.base)
        ? String(global.__desktopBridge.base) : '';
    } catch (e) { return ''; }
  }

  /**
   * 桌面壳是否已装配（判据 = 反代 document-start 注入的 `window.__desktopBridge`）。
   *
   * <h3>为什么必须门控（2026-10-04 线上实证）</h3>
   * <p>本模块**不依赖 `cefQuery`**，`pull()` 直接 `fetch(base()+BRIDGE_PATH)`。当页面被
   * **浏览器直连**打开（非桌面壳承载，如 `bpm-workbench.html` 从 Studio/nginx 直接加载）时
   * `base()` 为空 ⇒ 退化成**同源相对路径** `/__desktop/bridge`，而该端点只存在于桌面本地反代
   * ⇒ **恒 404**，且 `setInterval(pull, 1500)` 会一直空转（实测：单页每分钟 ~40 次 404，
   * 线上 `access.log` 中 652 次 `POST /__desktop/bridge` 全部 404 即此）。</p>
   * <p>口径：壳侧动作队列**只存在于桌面壳**，无壳时"不轮询"是唯一正确语义（而非报错重试）。</p>
   */
  function bridgeReady() {
    try {
      var b = global.__desktopBridge;
      return !!(b && (b.via === 'proxy' || b.base));
    } catch (e) { return false; }
  }

  function stats() {
    return {
      started: state.started === true,
      broadcastChannel: state.broadcastChannel === true,
      emitted: state.emitted,
      received: state.received,
      errors: state.errors,
      applied: state.applied,
      pulled: state.pulled,
      pullPolls: state.pullPolls,
      actions: Object.keys(actions)
    };
  }

  /** 上报上下文（右栏 → 左栏）。 */
  function emit(payload) {
    try {
      var msg = {
        protocol: 'a2a/1',
        messageId: 'db-' + Date.now(),
        ts: Date.now(),
        direction: 'outbound',
        from: 'designer:right',
        to: 'chatnext:left',
        action: 'context.record',
        payload: payload || {}
      };
      if (channel) { channel.postMessage(msg); }
      state.emitted++;
      return true;
    } catch (e) {
      state.errors++;
      return false;
    }
  }

  /** 注册可被左栏下发的动作。 */
  function register(type, fn) {
    if (type && typeof fn === 'function') { actions[type] = fn; }
  }

  /**
   * 应用一条动作（支持两种形状：完整 A2A 消息 / 裸 {type,args}）。
   * @return {boolean} 是否真的执行了（未注册 → false，不虚报成功）
   */
  function applyAction(msg) {
    try {
      var type = null;
      var args = {};
      if (msg && msg.payload) { type = msg.payload.type; args = msg.payload.args || {}; }
      else if (msg) { type = msg.type; args = msg.args || {}; }
      var fn = actions[type];
      if (!fn) { return false; }
      fn(args, msg);
      state.applied++;
      return true;
    } catch (e) {
      state.errors++;
      return false;
    }
  }

  /** 拉取壳侧队列里的一条动作并执行（两段式的"拉"）。 */
  function pull() {
    state.pullPolls++;
    try {
      if (!bridgeReady() || !global.fetch) { return false; }
      global.fetch(base() + BRIDGE_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ request: 'ctx.latest|take' })
      }).then(function (r) { return r.text(); }).then(function (t) {
        try {
          var o = JSON.parse(t);
          if (o && o.ok && o.message) {
            state.pulled++;
            applyAction(o.message);
          }
        } catch (e) { state.errors++; }
      })['catch'](function () { state.errors++; });
      return true;
    } catch (e) {
      state.errors++;
      return false;
    }
  }

  function start() {
    if (state.started) { return; }
    try {
      if (global.BroadcastChannel) {
        channel = new global.BroadcastChannel(CHANNEL);
        state.broadcastChannel = true;
        channel.onmessage = function (ev) {
          try {
            var d = ev && ev.data;
            if (!d) { return; }
            state.received++;
            if (d.action === 'action.apply') { applyAction(d); }
          } catch (e) { state.errors++; }
        };
      }
      state.started = true;

      // 上报一次上下文，使"右栏已发出"可被端到端判据真实观测（不是只判对象存在）
      emit({
        url: global.location ? String(global.location.pathname) : '',
        profile: global.__CN_PROFILE__ || ''
      });

      // 定时拉取壳侧动作队列 —— **仅在桌面壳承载下**（见 bridgeReady 注释）。
      // 非壳承载（浏览器直连 Studio/nginx）时该端点不存在，轮询只会造 404 噪音，故不起表。
      if (bridgeReady()) {
        try { global.setInterval(pull, 1500); } catch (e) { /* 无定时器环境忽略 */ }
      } else {
        console.debug('[DesignerBridge] 非桌面壳承载（无 __desktopBridge），跳过壳动作队列轮询');
      }
    } catch (e) {
      state.errors++;
    }
  }

  global.ChatNext = global.ChatNext || {};
  global.ChatNext.DesignerBridge = {
    start: start,
    stats: stats,
    emit: emit,
    register: register,
    applyAction: applyAction,
    pull: pull
  };

  // 页面侧自动启动（门禁只判 stats，不手工调 start 也要可用）
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})(window);
