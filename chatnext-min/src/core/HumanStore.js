/**
 * chatnext/core/HumanStore.js — HUMAN 终端节点独立管理（对齐设计 §B2）
 *
 * 唯一职责：把散落在多处的"人工关卡"收敛为**单一状态机**：
 *   来源：tool_call(toolName=human_confirm) / human_confirm / human_auto_passed / _confirm_response
 *   出口：ConfirmBar 渲染 + /confirm 或 /build-confirm 提交
 *
 * 硬约束：
 *   - 去重键 = confirmId|activityId（一级去重，不做时间窗补丁）；
 *   - type ∈ {FILE_UPLOAD, INPUT, APPROVAL} 或 critical → **永不自动通过**；
 *   - 状态单向：PENDING → (AUTO_PASSING→AUTO_PASSED) | (SUBMITTING→RESOLVED|FAILED) | EXPIRED；
 *   - ★ Q1/Q2（2026-09-12）：**操作栏单源** —— 可渲染操作一律来自服务端
 *     `availableOperations` + `operationPermissions`（`operationsOf()` 归一），前端不做本地兜底默认。
 *
 * @since 2026-09-11
 * @updated 2026-09-12 批次 A（Q1 操作单源 / Q2 字段白名单+raw）
 */
(function (global) {
    'use strict';

    var STATE = {
        PENDING: 'PENDING', AUTO_PASSING: 'AUTO_PASSING', AUTO_PASSED: 'AUTO_PASSED',
        SUBMITTING: 'SUBMITTING', RESOLVED: 'RESOLVED', FAILED: 'FAILED', EXPIRED: 'EXPIRED'
    };
    var NEVER_AUTO = ['FILE_UPLOAD', 'INPUT', 'APPROVAL', 'CHOICE'];
    /**
     * ★ Q16（批次 B）：**永不自动通过**的 humanMode。
     *   `EXCEPTION_INTERVENTION`（例外介入，`guard_escalation`）是错误恢复场景：
     *   其 `type` 归一为 CONFIRM、不在 `NEVER_AUTO` 里，若不显式拦截会被 flash 强度自动放行
     *   （≈ 用户还没决策，流程就被"自动继续"），与后端"例外介入必须用户决策"语义冲突。
     */
    var NEVER_AUTO_MODE = ['APPROVAL', 'EXCEPTION_INTERVENTION'];

    function HumanStore(options) {
        options = options || {};
        this._byKey = {};
        this._order = [];
        this._listeners = [];
        this._submitter = options.submitter || null;   // function(node, action, payload) -> Promise
        this._autoPassEnabled = options.autoPass !== false;
        this._designIntensity = options.designIntensity || 'flash';
        // ★ 2026-09-23：人工门默认超时由 120s 改为 30 分钟（与后端 HumanGateStore.DEFAULT_TIMEOUT_MS 同口径）。
        //   服务端随事件下发 `timeout` 时仍以服务端为准（见 timeoutOf）。
        this._timeoutMs = options.timeoutMs || 1800000;
        this._timers = {};
    }

    HumanStore.prototype.on = function (fn) { this._listeners.push(fn); return this; };
    HumanStore.prototype._emit = function (node, op) {
        this._listeners.forEach(function (fn) { try { fn(node, op); } catch (e) { console.error('[ChatNext.HumanStore] listener error', e); } });
    };

    HumanStore.prototype.setIntensity = function (v) { this._designIntensity = v || 'flash'; return this; };

    /**
     * 生成去重键
     *
     * ★ F3 修复（2026-09-20，im.ai 链路独立审计）：**同一人工节点的多事件必须归一为同一节点**。
     *   实测缺陷：引擎对同一人工门连发两条 `human_confirm`——
     *     ① `uiType=confirm_panel` 无 confirmId（`normalize` 回落到 processInstId）
     *     ② 带 `confirmId=cfm_fin_<scene>__<activity>_<processInstId>`
     *   旧实现对二者算出**不同 key** → 建**两个节点** → 各自 auto-pass → **同一人工门被提交两次**
     *   （实测：一次 `/confirm`（有效）+ 一次 `/build-confirm`（无效，「无等待中的确认请求」））。
     *   现口径：**忽略 confirmId 的前缀差异，以「活动实例 + 进程实例」作为归一键**——
     *   `cfm_*` 尾段即 processInstId（`cfm_fin_<scene>__<activity>_<pid>`），故两者归一。
     */
    HumanStore.keyOf = function (d) {
        d = d || {};
        var cid = d.confirmId || d.processInstId || d.processInstanceId || '';
        if (cid.indexOf('cfm_') === 0) {
            // cfm_fin_<scene>__<activity>_<pid>：取最后一段 processInstId（无下划线的 UUID）
            var tail = cid.split('_').pop();
            if (tail && tail.length > 10) cid = tail;
        }
        var activityId = d.activityId || d.activityInstId || d.processInstanceId || d.processInstId || '';
        return (activityId || cid) + '|' + cid;
    };

    /**
     * 归一化入参（兼容 tool_call 的 arguments 载荷）
     *
     * ★ Q2（批次 A，2026-09-12）：白名单扩容 + `raw` 保留。
     *   原实现只留 14 个字段，服务端已下发的 `operationPermissions / pendingOperation / uiType /
     *   formSchema / delegateTargets / delegateOptions / delegateMode / h2aConfig / approvers /
     *   approvalActions / timeoutSeconds` 在 **store 边界即被丢弃**（R1 单源能力未消费）。
     *   现全量保留（缺省安全值），并保留 `raw` 供后续字段演进免改 store。
     */
    HumanStore.normalize = function (d) {
        d = d || {};
        /**
         * ★★★ 2026-09-28（生产缺陷修复）：**CHOICE 门缺 options 时，用 routeOptions 合成可点选项**。
         *
         * 实测（8014 业务单据直付）：引擎下发的门载荷是 `type=CONFIRM` + `confirmType=CHOICE`
         *   + `routeOptions[]`（6 项，含「从有成导入单据」→ `selectedBranch == 'youcheng_sync'`），
         *   但 **`options` 为空**（options 的唯一生产者是服务端「CHOICE 卡」，该卡在
         *   「启动时已预置 selectedBranch+confirmed」的场景下被抑制）→ 前端只认 `type`，
         *   于是渲染成通用操作栏（发送/暂停/终止/认可/恢复），用户**点不到业务选项**。
         * 现口径：`confirmType=CHOICE` 时以 CHOICE 渲染，并用 routeOptions 里带
         *   `selectedBranch == 'x'` 的项合成 `options`（label=displayName、value=分支值）；
         *   点击沿用既有 CHOICE 提交链（`/confirm` 的 operation/selected → 服务端覆盖 selectedBranch）。
         */
        /**
         * ★ 2026-11-05（可用性测试缺陷修复）：`options` 归一为**数组**。
         *
         * <p>实测（丰通外网 finance-agent）：授权/确认门在 `options` 非数组时（对象/字符串/键值映射），
         * `ConfirmBar` 的 `opts.map(...)` 抛 `TypeError: opts.map is not a function`，
         * 被 HumanStore listener 兜底吞掉 ⇒ 卡片静默降级、用户看不到可点项。</p>
         *
         * <p>兼容形态：数组原样；JSON 字符串（`[{"label":…}]` / `{"options":[…]}`）先解析再归一；
         * `{options|items|choices:[...]}` 取内层；键值对象按 `key→value` 转成 `{label,value}`；
         * 普通字符串按逗号/竖线切分。</p>
         *
         * <p>★ 2026-11-05 二次修复：模型把选项**序列化成 JSON 字符串**下发时，旧逻辑按逗号切分，
         * 页面上出现 `[{"label":"仅本次"`、`"value":"once"` 等 13 个碎片按钮（实测）。</p>
         */
        function toOptionArray(v) {
            if (!v) return [];
            if (Array.isArray(v)) return v;
            if (typeof v === 'string') {
                var s = v.trim();
                if (s.charAt(0) === '[' || s.charAt(0) === '{') {
                    try { return toOptionArray(JSON.parse(s)); } catch (e) { /* 非合法 JSON → 按分隔符切分 */ }
                }
                return s.split(/[,，|]/).map(function (x) { return String(x).trim(); })
                    .filter(function (x) { return !!x; })
                    .map(function (x) { return { label: x, value: x }; });
            }
            if (typeof v === 'object') {
                var inner = v.options || v.items || v.choices;
                if (Array.isArray(inner)) return inner;
                var out = [];
                for (var k in v) {
                    if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
                    var item = v[k];
                    if (item && typeof item === 'object') out.push(item);
                    else out.push({ label: String(item), value: k });
                }
                return out;
            }
            return [];
        }

        function deriveChoiceOptions() {
            var direct = toOptionArray(d.options);
            if (direct.length) return direct;
            if (String(d.confirmType || '').toUpperCase() !== 'CHOICE') return direct;
            var ro = d.routeOptions;
            if (!ro || !ro.length) return direct;
            var out = [];
            for (var i = 0; i < ro.length; i++) {
                var r = ro[i] || {};
                var m = /selectedBranch\s*==\s*'([^']+)'/.exec(String(r.condition || ''));
                if (!m) continue;                       // 无分支条件的兜底边（防 no_route_matched）不作为可选项
                var v = m[1];
                var dup = false;
                for (var k = 0; k < out.length; k++) { if (out[k].value === v) { dup = true; break; } }
                if (dup) continue;
                out.push({ label: r.displayName || v, value: v });
            }
            return out.length ? out : direct;
        }
        var normalizedType = (d.type || d.confirmType || 'CONFIRM').toUpperCase();
        var choiceOptions = deriveChoiceOptions();
        // CHOICE 门若已有可点选项 → 一律按 CHOICE 渲染（桥接层会把 type 强制写成 CONFIRM，
        // 若以 type 优先，业务选项会退化为通用操作栏 —— 生产已复现）
        if (String(d.confirmType || '').toUpperCase() === 'CHOICE' && choiceOptions && choiceOptions.length) {
            normalizedType = 'CHOICE';
        }
        var n = {
            confirmId: d.confirmId || d.processInstId || d.processInstanceId || '',
            activityId: d.activityId || '',
            activityInstId: d.activityInstId || '',
            processInstId: d.processInstId || d.processInstanceId || '',
            type: normalizedType,
            humanMode: (d.humanMode || 'CONFIRM').toUpperCase(),
            uiType: d.uiType || '',
            critical: d.critical === true || d.isCritical === true,
            redlineReason: d.redlineReason || '',
            message: d.message || '',
            displayName: d.activityDisplayName || d.activityName || d.displayName || '',
            phase: d.phase || '',
            operations: d.availableOperations || d.operations || [],
            operationPermissions: d.operationPermissions || null,
            pendingOperation: d.pendingOperation || '',
            // ★ B 深挖（2026-09-12）：**结构化超时** —— 后端 `timeout`(=config.timeoutMs，毫秒) 与
            //   `fallbackStrategy`(=config.timeoutPolicy) 随 human_confirm 下发
            //   （HumanBehaviorAssembler 的 GENERIC_CONFIRM_KEYS + CONFIG_TO_EVENT_ALIAS）。
            //   此前只读 `timeoutSeconds`（后端从不发该键）→ 超时配置永远取不到，只能吃 120s 构造默认值。
            timeoutMs: (function () {
                var v = (d.timeout != null) ? d.timeout : d.timeoutMs;
                var ms = parseInt(v, 10);
                return (isFinite(ms) && ms > 0) ? ms : 0;
            })(),
            /**
             * ★ 2026-11-21（倒计时口径修复）：服务端是否**显式下发**了超时。
             *   false ⇒ 前端不再用 30 分钟默认值渲染具体秒数（实测卡片显示“1781 秒后超时”，
             *   与流程定义/事件不一致，用户会按错误时间点做决策）。
             */
            timeoutDeclared: (function () {
                var v = (d.timeout != null) ? d.timeout : d.timeoutMs;
                var ms = parseInt(v, 10);
                return isFinite(ms) && ms > 0;
            })(),
            fallbackStrategy: d.fallbackStrategy || d.timeoutPolicy || '',
            // ★ B 深挖：路由候选（前进 FORWARD + 回退 BACKWARD 合一，direction 区分）——
            //   ROUTE_TO/RETURN 的目标来源（`HumanBehaviorKeys.ROUTE_OPTIONS`）
            routeOptions: d.routeOptions || null,
            formSchema: d.formSchema || null,
            delegateTargets: d.delegateTargets || null,
            delegateOptions: d.delegateOptions || null,
            delegateMode: d.delegateMode || '',
            h2aConfig: d.h2aConfig || null,
            withdrawEnabled: d.withdrawEnabled === true,
            approvers: d.approvers || null,
            approvalActions: d.approvalActions || null,
            timeoutSeconds: d.timeoutSeconds || 0,
            options: choiceOptions,
            /**
             * ★★★ 2026-09-22：**附件进度**（服务端随 FILE_UPLOAD 槽位下发）
             *   形如 `{required:2, received:1}` → 卡片渲染「附件 1/2（还缺 1 个）」角标。
             */
            attachmentsProgress: d.attachmentsProgress || null,
            /**
             * ★ 2026-11-05（HUMAN 上传槽位字段丢失修复）：
             * 服务端 `human_confirm` 已随 FILE_UPLOAD 槽位下发 `uploadUrl/acceptTypes/multiFile/maxFileSize`，
             * 但此处归一化时**只保留了 raw**，`ConfirmBar` 读 `n.uploadUrl` 恒为空 ⇒
             *   ① 场景按端点判定"免上传"分支时恒不命中，按钮不渲染（业务文案却告诉用户可以不传）；
             *   ② 上传框提示退化为「支持 常见文档」，且上传端点回落到入口级默认端点（可能与场景不符）。
             * 现按原样透传（缺省为空/默认值，不影响只有 confirmId 的旧载荷）。
             */
            uploadUrl: d.uploadUrl || '',
            acceptTypes: d.acceptTypes || '',
            multiFile: d.multiFile === true,
            maxFileSize: d.maxFileSize || 0,
            /**
             * ★★★ 2026-09-23（用户要求）：**无超时的选择卡**（如任务完成后的"下一步操作"）。
             *   `true` → 不设失效定时器（`receive`）+ 不渲染倒计时（ConfirmBar）——
             *   该类卡不是流程门，卡在 120 秒"已超时未处理"会误导用户以为任务失败。
             */
            noTimeout: d.noTimeout === true,
            meta: d.meta || null,
            raw: d
        };
        return n;
    };

    /**
     * ★ Q1（批次 A）：操作元信息兜底表（图标/中文名）。
     * 服务端富对象形态（`{code,label,icon}`，见 `HumanBehaviorAssembler`）优先；
     * 仅在服务端未携带 label/icon 时按本表兜底，**不再由前端凭空造操作**。
     */
    HumanStore.OP_META = {
        SEND:                 { icon: 'ri-send-plane-line',     label: '发送' },
        SPECIAL_SEND:         { icon: 'ri-skip-forward-line',   label: '特送' },
        WITHDRAW:             { icon: 'ri-arrow-go-back-line',  label: '收回' },
        RETURN:               { icon: 'ri-arrow-left-line',     label: '退回' },
        PAUSE:                { icon: 'ri-pause-line',          label: '暂停' },
        RESUME:               { icon: 'ri-play-line',           label: '恢复' },
        TERMINATE:            { icon: 'ri-stop-line',           label: '终止' },
        DELEGATE_H2A:         { icon: 'ri-robot-line',          label: '委托Agent' },
        DELEGATE_H2H:         { icon: 'ri-user-add-line',       label: '委托他人' },
        DELEGATE_H2T:         { icon: 'ri-flashlight-line',     label: '委托任务' },
        INTERVENE_EXCEPTION:  { icon: 'ri-error-warning-line',  label: '例外介入' },
        APPROVE:              { icon: 'ri-check-double-line',   label: '认可' },
        ROUTE_TO:             { icon: 'ri-direction-line',      label: '路由到' }
    };

    /** ★ Q1：需要「处理意见」的操作（意见随 /human-op 的 reason 落决策记录，见 Q5） */
    HumanStore.REASON_OPS = ['APPROVE', 'RETURN', 'INTERVENE_EXCEPTION'];

    /**
     * ★ Q1（批次 A）：操作栏**单源归一** —— 把服务端 `availableOperations` 与
     * `operationPermissions` 合成可直接渲染的列表。
     *   - 形态兼容：字符串数组（旧）与富对象数组（`{code,label,icon,requiresDesignerDefinition}`）
     *   - 权限门控：`operationPermissions[code].available === false` → 禁用并带原因
     *   - 无数据即返回空数组（**禁止本地兜底默认按钮**，§11.7 验收口径 3）
     * @returns {Array<{code:String,label:String,icon:String,available:Boolean,reason:String}>}
     */
    HumanStore.prototype.operationsOf = function (node) {
        if (!node || !node.operations || !node.operations.length) return [];
        var perms = node.operationPermissions || {};
        var out = [];
        for (var i = 0; i < node.operations.length; i++) {
            var op = node.operations[i];
            var code = (typeof op === 'string') ? op : (op && (op.code || op.operation || op.name));
            if (!code) continue;
            var meta = HumanStore.OP_META[code] || {};
            var perm = perms[code] || {};
            var rich = (op && typeof op === 'object') ? op : {};
            out.push({
                code: code,
                label: rich.label || rich.displayName || meta.label || code,
                icon: rich.icon || meta.icon || 'ri-checkbox-blank-line',
                available: perm.available !== false && rich.available !== false,
                reason: perm.reason || rich.reason || rich.disabledReason || '',
                requiresDesignerDefinition: rich.requiresDesignerDefinition === true
            });
        }
        return out;
    };

    /**
     * ★ B 深挖（2026-09-12）：**节点级超时时长**（毫秒）
     *   优先服务端 `timeout`（结构化下发）；缺省回落 `timeoutSeconds`；再缺省回落构造参数（30 分钟）。
     */
    HumanStore.prototype.timeoutOf = function (node) {
        var t = node ? (node.timeoutMs || (node.timeoutSeconds ? node.timeoutSeconds * 1000 : 0)) : 0;
        return (t && t > 0) ? t : this._timeoutMs;
    };

    /**
     * ★ B 深挖（2026-09-12）：**路由目标候选**（ROUTE_TO 取 FORWARD / RETURN 取 BACKWARD）
     *   来源：服务端 `routeOptions`（`HumanBehaviorKeys.ROUTE_OPTIONS`，前进与回退合一、以 direction 区分）。
     *   无候选 → 返回空数组（**不臆测目标**）。
     * @returns {Array<{activityId:String, displayName:String, isDefault:Boolean}>}
     */
    HumanStore.prototype.routeTargets = function (node, opCode) {
        var want = (opCode === 'RETURN') ? 'BACKWARD' : (opCode === 'ROUTE_TO' ? 'FORWARD' : '');
        if (!want || !node || !node.routeOptions || !node.routeOptions.length) return [];
        var out = [];
        for (var i = 0; i < node.routeOptions.length; i++) {
            var t = node.routeOptions[i] || {};
            var dir = String(t.direction || 'FORWARD').toUpperCase();
            if (dir !== want) continue;
            if (!t.activityId) continue;
            out.push({
                activityId: String(t.activityId),
                displayName: t.displayName || t.activityId,
                isDefault: t.isDefault === true
            });
        }
        return out;
    };

    /** 是否可以自动通过（单一判定点，杜绝各处散落判断） */
    HumanStore.prototype.canAutoPass = function (n) {
        if (!this._autoPassEnabled) return false;
        if (this._designIntensity !== 'flash') return false;
        if (n.critical) return false;
        if (NEVER_AUTO.indexOf(n.type) >= 0) return false;
        if (NEVER_AUTO_MODE.indexOf(n.humanMode) >= 0) return false;
        /**
         * ★ F3 修复（2026-09-20）：**需要用户"选分支"的人工门不得自动通过**。
         *   实测缺陷：意图歧义消解下发的是 `uiType=confirm_panel` + `options[]`（上传/查询/重述三选一），
         *   但 flash 强度把它 auto-pass 掉 → 系统**替用户选了分支**，用户在界面上从未看到确认控件
         *   （DOM 实测 `#cn-confirm-bar` 始终 `display:none`、innerHTML=0，而控制台却出现
         *   「确认已自动完成，流程继续」+ 双提交）。带 options 的确认必须由人选择。
         */
        if (n.uiType === 'confirm_panel' && n.options && n.options.length) return false;
        /**
         * ★★★ 2026-09-22（用户报"CHOICE 卡只活 1~2 秒就被自动确认"）：**凡带选项的人工门一律不得自动通过**。
         *   实测缺陷：`rp_intent_disambiguate` 的 CHOICE 卡只带 `type/confirmType='CHOICE'` + `options[]`、
         *   **没有** `uiType='confirm_panel'` ⇒ 上面那条守卫不命中 → flash 强度下 `canAutoPass` 返回 true →
         *   前端毫秒级 `submit(node,'CONFIRM')`（无 payload）⇒ 系统替用户选了分支（走 Router 预置的
         *   upload_doc），真实用户几乎看不到卡片（消息流出现「✅ 已确认」两条），流程被"直接跳过"。
         *   口径：选项即选择权，必须由人点选；`CHOICE` 已加入 NEVER_AUTO，此处再按"有 options 即拦"兜底。
         */
        if (n.options && n.options.length) return false;
        /**
         * ★★★ 2026-09-23（生产复测：修复 A 仍失效，根因坐实）：歧义消解门**任何形态都不得自动通过**。
         *
         * <p>实测时序：引擎对同一人工门先发**无 options 的普通 CONFIRM**（`confirmId`=实例ID，节点 key 不同），
         * 约 0.1s 后才发带 `options` 的 CHOICE 卡（`confirmId=cfm_fin_*`）。前者在 flash 强度下被
         * `receive()` 判定 `canAutoPass=true` → 立即 `submit(CONFIRM)` ⇒ **系统替用户选了分支**
         * （卡片从未渲染，消息流出现「✅ 已确认」，流程被"直接跳过"）。
         * 另外归一化 `type=(d.type||d.confirmType||'CONFIRM')` 会把 `CHOICE` 变成 `CONFIRM`，
         * 故 NEVER_AUTO 里的 'CHOICE' 打不中 —— 这里同时看 `raw.type/raw.confirmType` 兜底。</p>
         */
        var rawType = String((n.raw && (n.raw.type || n.raw.confirmType)) || '').toUpperCase();
        if (rawType === 'CHOICE') return false;
        /**
         * ★ 2026-10-24（钉钉推送"有人工确认却没有确认框"）：**超时不确认（AUTO_REJECT）的门一律不得自动通过**。
         *   实测缺陷：钉钉推送/写配置的 human_confirm 只带 CONFIRM + message，flash 强度下被
         *   canAutoPass 自动提交（卡片从未渲染，消息却直接发出）；现由服务端对该类门强制 critical，
         *   前端再按 timeoutBehavior 兜底，双保险。
         */
        var tb = String((n.raw && n.raw.timeoutBehavior) || '').toUpperCase();
        if (tb === 'AUTO_REJECT') return false;
        var actId = String(n.activityId || (n.raw && n.raw.activityId) || '');
        if (actId.indexOf('_intent_disambiguate') >= 0) return false;
        if (!n.confirmId) return false;
        return true;
    };

    /**
     * 入口：接收一条确认（幂等）
     * @returns node（已存在则返回既有节点，状态不动）
     */
    HumanStore.prototype.receive = function (raw) {
        var n = HumanStore.normalize(raw);
        var key = HumanStore.keyOf(raw);
        if (this._byKey[key]) {
            var exist = this._byKey[key];
            // 同键仅补全信息，不改状态（避免重复事件把已处理节点打回 PENDING）
            // ★ Q2：补齐范围由 2 个字段扩到**全字段**（服务端可能在 tool_call 之后才补
            //   operationPermissions/delegateTargets/formSchema，原实现只在建节点时取一次 → 永久缺失）
            /**
             * ★★★ 2026-09-23：**补齐后必须触发一次重渲染**。
             *   原实现补齐字段后直接 `return exist`，**不发 emit** ⇒ ConfirmBar 仍显示首次渲染的旧形态
             *   （生产实测：卡片先渲染成通用操作栏「发送/暂停/终止/认可/恢复」，直到数十秒后才被
             *   别的 emit 顺带刷成 CHOICE 4 选项卡）。凡有字段变化即 emit('update')。
             */
            var changed = false;
            for (var f in n) {
                if (!Object.prototype.hasOwnProperty.call(n, f)) continue;
                var v = n[f];
                if (v == null || v === '' || (Object.prototype.toString.call(v) === '[object Array]' && !v.length)) continue;
                if (f === 'critical') { if (v === true && exist.critical !== true) { exist.critical = true; changed = true; } continue; }
                if (f === 'raw') { exist.raw = v; continue; }
                /**
                 * ★★★ 2026-09-23（生产复测：CHOICE 卡被渲染成通用审批卡，选项点不动）：
                 *   引擎对同一人工门先发**无 `type`/`options` 的通用 CONFIRM**（`uiType=confirm_panel`，
                 *   建节点时 `type` 归一为 'CONFIRM'），约 2s 后才发 `type='CHOICE'` + `options[4]`
                 *   （同一 dedup key → 只走"补空缺"）。原策略"非空不覆盖" ⇒ `type` 永远停在 CONFIRM
                 *   ⇒ `ConfirmBar._html` 走通用操作栏分支，**4 个分支选项从不渲染**
                 *   （生产 DOM 实测 `.rad-interact-option` = 0，用户只能手打文字选分支）。
                 *   口径：**CHOICE 比 CONFIRM 更具体** —— 带选项的事件到达即升级类型，并采用其文案
                 *   （含"推荐「☁️ 从有成导入单据」"），选择权交回用户点选。
                 */
                if (f === 'type' && String(v).toUpperCase() === 'CHOICE'
                        && String(exist.type || '').toUpperCase() !== 'CHOICE') {
                    exist.type = 'CHOICE';
                    if (n.message) exist.message = n.message;
                    changed = true;
                    continue;
                }
                var cur = exist[f];
                if (cur == null || cur === '' || (Object.prototype.toString.call(cur) === '[object Array]' && !cur.length)) { exist[f] = v; changed = true; }
            }
            if (changed) this._emit(exist, 'update');
            return exist;
        }
        // ★ Q2：节点字段 = 归一结果**全量**（不再逐字段列举 —— 原列举方式使新增字段在建节点时又被丢一次）
        var node = {};
        for (var k in n) if (Object.prototype.hasOwnProperty.call(n, k)) node[k] = n[k];
        node.key = key; node.state = STATE.PENDING; node.arriveAt = Date.now(); node.resolveAt = 0;
        node.error = ''; node.autoReason = '';
        this._byKey[key] = node;
        this._order.push(key);
        this._emit(node, 'receive');

        var self = this;
        if (this.canAutoPass(node)) {
            node.state = STATE.AUTO_PASSING;
            this._emit(node, 'transition');
            this.submit(node, 'CONFIRM').then(function () {
                node.state = STATE.AUTO_PASSED; node.resolveAt = Date.now(); node.autoReason = 'flash';
                self._emit(node, 'transition');
            }).catch(function (e) {
                node.state = STATE.FAILED; node.error = e && e.message || String(e);
                self._emit(node, 'transition');
            });
        } else {
            // ★ 2026-09-23：`noTimeout`（任务完成后的"下一步操作"卡）→ **不设失效定时器**（卡片常驻等用户点选）
            if (node.noTimeout) return node;
            this._timers[key] = setTimeout(function () {
                if (node.noTimeout) return;                    // 兜底：同键补字段时被置为 noTimeout
                if (node.state === STATE.PENDING) { node.state = STATE.EXPIRED; node.resolveAt = Date.now(); self._emit(node, 'transition'); }
            }, this.timeoutOf(node));   // ★ B 深挖：按节点超时（服务端 timeout 优先）
        }
        return node;
    };

    /** 用户提交 */
    HumanStore.prototype.submit = function (node, action, payload) {
        var self = this;
        node = typeof node === 'string' ? this._byKey[node] : node;
        if (!node) return Promise.reject(new Error('unknown human node'));
        node.state = STATE.SUBMITTING;
        this._emit(node, 'transition');
        var p = this._submitter ? this._submitter(node, action, payload) : Promise.reject(new Error('no submitter wired'));
        return p.then(function () {
            node.state = STATE.RESOLVED; node.resolveAt = Date.now();
            if (self._timers[node.key]) { clearTimeout(self._timers[node.key]); delete self._timers[node.key]; }
            self._emit(node, 'transition');
            return node;
        }).catch(function (e) {
            node.state = STATE.FAILED; node.error = (e && e.message) || String(e);
            self._emit(node, 'transition');
            throw e;
        });
    };

    /** 后端回执（_confirm_response）→ 收敛状态 */
    HumanStore.prototype.onResponse = function (d) {
        d = d || {};
        var node = this.find(d);
        if (!node) return null;
        if (node.state === STATE.SUBMITTING || node.state === STATE.PENDING) {
            node.state = STATE.RESOLVED; node.resolveAt = Date.now();
            this._emit(node, 'transition');
        }
        return node;
    };

    /** 自动通过（后端 human_auto_passed） */
    HumanStore.prototype.onAutoPassed = function (d) {
        d = d || {};
        var node = this.find(d);
        if (node) { node.state = STATE.AUTO_PASSED; node.resolveAt = Date.now(); this._emit(node, 'transition'); }
        return node;
    };

    HumanStore.prototype.get = function (key) { return this._byKey[key]; };

    /**
     * ★ 回执定位：`_confirm_response` 只带 confirmId（无 activityId/processInstId），
     * 按 keyOf 拼不出接收时的键 → 先精确匹配，再按 confirmId 兜底扫描。
     * 否则回执永远收敛不到节点，确认条会卡在"提交中"。
     */
    HumanStore.prototype.find = function (d) {
        d = d || {};
        var hit = this._byKey[HumanStore.keyOf(d)];
        if (hit) return hit;
        if (d.confirmId) {
            for (var i = this._order.length - 1; i >= 0; i--) {
                var n = this._byKey[this._order[i]];
                if (n && n.confirmId === d.confirmId) return n;
            }
        }
        return null;
    };

    HumanStore.prototype.pending = function () {
        var self = this;
        return this._order.map(function (k) { return self._byKey[k]; })
            .filter(function (n) { return n.state === STATE.PENDING || n.state === STATE.SUBMITTING; });
    };

    /* ---------------- ★ R2-8 超时倒计时（只读查询，不改状态机） ---------------- */

    /** 超时总时长（ms）；传 node 则取该节点超时（★ B 深挖：节点级优先） */
    HumanStore.prototype.timeoutMs = function (node) { return node ? this.timeoutOf(node) : this._timeoutMs; };

    /**
     * 剩余毫秒（仅 PENDING 有意义；SUBMITTING/终态返回 0）
     * 到期行为由 `receive()` 的定时器负责：**可自动通过者**已在 receive 时立即提交，
     * 其余（FILE_UPLOAD/INPUT/APPROVAL/critical）到期只置 EXPIRED —— 遵守"永不自动通过"硬约束。
     */
    HumanStore.prototype.remainMs = function (node) {
        if (!node || node.state !== STATE.PENDING) return 0;
        return Math.max(0, (node.arriveAt + this.timeoutOf(node)) - Date.now());
    };

    /** ★ R2-8：最近一次超时未处理的确认（供 ConfirmBar 展示"已失效"提示，避免用户无感知） */
    HumanStore.prototype.lastExpired = function (sinceMs) {
        var self = this, best = null;
        this._order.forEach(function (k) {
            var n = self._byKey[k];
            if (!n || n.state !== STATE.EXPIRED) return;
            if (sinceMs && (!n.resolveAt || n.resolveAt < sinceMs)) return;
            if (!best || n.resolveAt > best.resolveAt) best = n;
        });
        return best;
    };
    HumanStore.prototype.current = function () {
        var p = this.pending();
        return p.length ? p[p.length - 1] : null;
    };

    /**
     * ★ P0-3：按会话取当前待处理确认（避免多会话串扰）
     * 优先返回该会话的最后一个 pending；未标注会话（conversationId 为空）视为通用，兼容单会话旧行为。
     */
    HumanStore.prototype.currentFor = function (convoId) {
        var p = this.pending();
        var hit = null;
        for (var i = 0; i < p.length; i++) {
            var n = p[i];
            if (!n.conversationId || !convoId || n.conversationId === convoId) hit = n;
        }
        return hit;
    };
    HumanStore.prototype.all = function () {
        var self = this;
        return this._order.map(function (k) { return self._byKey[k]; });
    };
    HumanStore.prototype.stats = function () {
        var byState = {};
        this.all().forEach(function (n) { byState[n.state] = (byState[n.state] || 0) + 1; });
        return { total: this._order.length, pending: this.pending().length, byState: byState, intensity: this._designIntensity };
    };

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.HumanStore = HumanStore;
    global.ChatNext.HumanState = STATE;
})(window);
