/**
 * chatnext/core/Copy.js — **用户面文案与枚举映射（前端唯一映射源）**
 *
 * 背景（审计文档 docs/sse-copy-id-english-audit-and-conversion-plan-20260927.md §3/§5/§6）：
 *   用户面（消息流 / A2A 台账行 / 任务步骤 / 确认卡 / 产出物 / 会话列表行）**禁止**出现
 *   —— 英文枚举原值（TASK_REQUEST/PUBLISHED/RECV/SHARE/member…）
 *   —— 裸 ID（UUID、32hex、local_/ai-/bs- 前缀、nodeId、messageId、epoch 时间戳）
 *   —— 手机号、Java 集合 toString（`[x]`）
 *
 * 口径：
 *   - **ID 只做 key 不做内容**：`data-msg-id` 等属性保留原值用于幂等/查找；禁止写进 innerText。
 *   - 必须展示 ID 时 → `shortId()`（前 8 位），全值放 `title`（技术面可复制）。
 *   - 映射缺失时**不得回落原值**，一律给通用中文（宁可模糊，不可泄漏）。
 *
 * 单一真源约定（docs/…§6 R5）：前端映射只在本文件；后端对应
 *   `FlowDefId.displayName()` / `ACTIVITY_LABELS` / `EVENT_LABELS`；
 *   `events.contract.json#labels.enums` 只登记"必须中文的枚举值清单"（供回归做覆盖率断言，不重复映射数据）。
 *
 * @since 2026-09-27
 */
(function (global) {
    'use strict';

    // ---- A2A 消息类型 ----
    var A2A_TYPE = {
        TASK_REQUEST: '委托任务', TASK_RESPONSE: '任务回执', DATA_REQUEST: '数据请求',
        AGENT_RECORD: '执行体登记', AGENT_REGISTERED: '执行体登记',
        PARALLEL_AGGREGATED: '多智能体协同', COLLABORATION_REQUEST: '协作邀请',
        COLLABORATION_ACCEPT: '协作已接受', COLLABORATION_REJECT: '协作已拒绝',
        HEARTBEAT: ''
    };
    // ---- A2A 状态（含失败态原因提示位） ----
    // ★ 2026-11-07（SA 交互契约 v1）：用户面只保留 4 个状态 —— 已转交 / 执行中 / 已完成 / 失败。
    //   协议层的 9 个中间态不再区分（SENT/PUBLISHED/DELIVERED/LOCAL_CONSUMED 对用户都是"已转交"）。
    var A2A_STATUS = {
        SENT: '已转交', LOCAL_CONSUMED: '已转交', PUBLISHED: '已转交', DELIVERED: '已转交',
        UNDELIVERABLE: '未送达', FAILED: '失败', ERROR: '失败', TIMEOUT: '已超时',
        RECV: '已完成', RECV_OK: '已完成', QUEUED: '执行中', RUNNING: '执行中'
    };
    // ---- 方向 ----
    var DIRECTION = { SEND: '发出', RECV: '收到' };
    // ---- 协同动作 / 角色 ----
    var COLLAB_ACTION = {
        SHARE: '分享', DELEGATE: '委托', DELEGATE_H2H: '转办', DELEGATE_H2A: '委托智能体',
        WITHDRAW: '撤回', RETURN: '退回', TERMINATE: '终止', RESUME: '恢复',
        ACCEPT: '接受', REJECT: '拒绝', LEAVE: '退出协作', ADD: '新增', REMOVE: '移除'
    };
    var COLLAB_ROLE = { member: '协作成员', reader: '只读协作', owner: '发起人', delegate: '受托办理', admin: '管理员' };
    // ---- agent 能力段 → 中文名 ----
    // ★ 2026-10-09（剥离业务污染 R-6）：**底座只保留平台通用词条**。
    //   原先这里内联了财务业务执行体名（业务数据日报/税务雷达/业务单据直付/业财对账/往来管家/凭证执行体）
    //   ⇒ 任何入口渲染这些能力段都会显示财务名（业务词条住在通用内核里）。现业务词条由入口
    //   profile 声明（`CHATNEXT_PROFILE.copy.agentName`，见 profiles/finance-agent.js），查找时 profile 优先。
    var AGENT_NAME = {
        'p2a-route': '任务编排',
        // ★ 2026-11-07：能力段显示名（此前 form.* / codeagent.* 全部回落「业务智能体」）
        'modeling': '表单建模执行体',
        'convert': '表单转换执行体',
        'build': '构建执行体',
        'deploy': '部署执行体',
        'generate': '生成执行体',
        'governance': '发布治理执行体',
        'template': '模板清单执行体',
        'knowledge': '知识检索执行体',
        'server': '服务状态执行体'
    };
    // ---- 内部编排管道（用户面不出气泡；与 App.A2A_INTERNAL_SENDERS 同口径） ----
    var INTERNAL_SENDERS = { 'studio': 1, 'collaboration-service': 1, 'p2a-route': 1, 'sa-router': 1 };

    function isInternalSender(id) {
        if (id == null) return true;
        var s = String(id).trim();
        return s === '' || INTERNAL_SENDERS[s] === 1;
    }

    // ---- 身份信任徽章（唯一文案源，MessageList 与 App 共用） ----
    var TRUST_LABEL = { claimed: '未验证', verified: '已验证' };
    var TRUST_TITLE = {
        claimed: '该智能体经跨节点中继转发，身份为声称级（未验签）',
        verified: '该智能体身份已验签'
    };

    function trustLabel(t) {
        return TRUST_LABEL[String(t == null ? '' : t).toLowerCase()] || '';
    }

    function trustTitle(t) {
        return TRUST_TITLE[String(t == null ? '' : t).toLowerCase()] || '';
    }

    // ---- 流程/场景 ID → 中文（后端 FlowDefId.displayName() 的同源镜像） ----
    // ★ 同上：财务场景中文名已移出（见 profile 的 `copy.sceneName`）；这里只留平台通用项。
    var SCENE_NAME = {
        'intent-dispatch': '意图分发', 'general-chat': '通用问答', 'chat': '通用问答'
    };

    /**
     * ★ 2026-10-09（剥离业务污染 R-6）：**profile 词条覆盖查询**（业务名单一真源在入口 profile）。
     * @param kind 'agentName' | 'sceneName'
     */
    function profileDict(kind, key) {
        if (!key) return '';
        var p = global.CHATNEXT_PROFILE;
        var d = p && p.copy && p.copy[kind];
        return (d && Object.prototype.hasOwnProperty.call(d, key)) ? d[key] : '';
    }

    /** ★ R-6：把底座通用词条与 profile 词条合并（profile 优先），供 labels() 断言/调试使用 */
    function mergeDict(base, kind) {
        var out = {};
        var k;
        for (k in base) { if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k]; }
        var p = global.CHATNEXT_PROFILE;
        var d = p && p.copy && p.copy[kind];
        for (k in d) { if (Object.prototype.hasOwnProperty.call(d, k)) out[k] = d[k]; }
        return out;
    }

    /** 是否含中日韩文字（判断"这串是不是已经是给人看的"） */
    function hasCJK(s) {
        return /[\u4e00-\u9fa5]/.test(String(s == null ? '' : s));
    }

    /** 短码：前 8 位（禁止整串 UUID/32hex 入正文；全值请放 title） */
    function shortId(id) {
        var s = String(id == null ? '' : id);
        if (!s) return '';
        return s.length > 8 ? (s.slice(0, 8) + '…') : s;
    }

    /** 手机号脱敏：189****5296（11 位）；非手机号原样返回 */
    function maskPhone(v) {
        var s = String(v == null ? '' : v).trim();
        if (/^1[3-9]\d{9}$/.test(s)) return s.slice(0, 3) + '****' + s.slice(7);
        return s;
    }

    /** 单值脱敏：手机号 → 姓名未知时脱敏；Java 集合/数组 toString → 逐项处理 */
    function maskValue(v) {
        if (v == null) return '';
        if (Object.prototype.toString.call(v) === '[object Array]') {
            var out = [];
            for (var i = 0; i < v.length; i++) out.push(maskValue(v[i]));
            return out.join('、');
        }
        var s = String(v);
        // Java List.toString(): "[15231108320, 15231108321]" → 去括号后逐项脱敏
        if (/^\[.*\]$/.test(s.trim())) {
            var inner = s.trim().slice(1, -1).trim();
            if (!inner) return '';
            return inner.split(',').map(function (x) { return maskValue(x.trim()); }).join('、');
        }
        return maskPhone(s);
    }

    /** A2A 类型（未知值 → 通用中文，绝不回落原值） */
    function a2aType(t) {
        var k = String(t == null ? '' : t).toUpperCase();
        if (Object.prototype.hasOwnProperty.call(A2A_TYPE, k)) return A2A_TYPE[k];
        return k ? '协同消息' : '';
    }

    /** A2A 状态（未知值 → 通用中文） */
    function a2aStatus(s) {
        var k = String(s == null ? '' : s).toUpperCase();
        if (Object.prototype.hasOwnProperty.call(A2A_STATUS, k)) return A2A_STATUS[k];
        return k ? '处理中' : '';
    }

    /** 状态是否失败态（用于红色徽标） */
    function isFailStatus(s) {
        return /UNDELIVERABLE|FAILED|ERROR|TIMEOUT/i.test(String(s == null ? '' : s));
    }

    function direction(d) {
        var k = String(d == null ? '' : d).toUpperCase();
        return Object.prototype.hasOwnProperty.call(DIRECTION, k) ? DIRECTION[k] : '';
    }

    function collabAction(a) {
        var k = String(a == null ? '' : a).toUpperCase();
        if (Object.prototype.hasOwnProperty.call(COLLAB_ACTION, k)) return COLLAB_ACTION[k];
        return hasCJK(a) ? String(a) : '协同变更';
    }

    function collabRole(r) {
        var k = String(r == null ? '' : r).trim();
        if (Object.prototype.hasOwnProperty.call(COLLAB_ROLE, k)) return COLLAB_ROLE[k];
        return hasCJK(k) ? k : '协作成员';
    }

    /** agentId → 中文名（去掉命名空间前缀；未知能力段 → 业务智能体） */
    function agentName(agentId) {
        if (!agentId) return '智能体';
        var s = String(agentId);
        if (hasCJK(s)) return s;
        var seg = s.split('.').pop();
        var ov = profileDict('agentName', seg);           // ★ R-6：入口 profile 词条优先
        if (ov) return ov;
        if (Object.prototype.hasOwnProperty.call(AGENT_NAME, seg)) return AGENT_NAME[seg];
        return '业务智能体';
    }

    /**
     * ★ 2026-09-28（审计 P1-5）：agentId → **能力段 key**（去掉命名空间前缀）。
     *
     * <p>发言人头像/名字的色环索引必须用它而非 agentId 全串：同一能力的
     * `fin.tax`（场景宿主）与 `llm.tax`（独立智能体）**显示名相同**，若按全串 hash
     * 会得到两种颜色（实测 c0 蓝 vs c2 橙）——用户看到"同名不同色"，是身份识别的直接反例。</p>
     */
    function agentKey(agentId) {
        if (!agentId) return '';
        var s = String(agentId).trim();
        if (!s) return '';
        var seg = s.split('.').pop();
        return seg || s;
    }

    /**
     * ★★★ 2026-09-28（审计 P0-1）：**内部中继消息判定** —— 不得进入用户面。
     *
     * <p>FLOW-RELAY 的流事件批次（{@code FlowEventA2aRelay}）承载的是"某个远端执行体
     * 那台机器上没有浏览器、所以把 SSE 事件转投过来"的**传输层**数据：
     * {@code messageType=NOTIFICATION} + {@code headers[x-flow-relay]=FLOW_BATCH} +
     * {@code messageId="fr_"+UUID} + {@code payload={conversationId, events:[{seq,type,data}]}}。</p>
     *
     * <p>它不是"协作语义"，而是"协作内容的载体"；把它渲染成气泡会让对话框被原始 JSON 淹没
     * （实测 8 条/会话）。判定依据取三重冗余（任一命中即内部）：messageId 前缀 {@code fr_}、
     * payload 含 {@code events} 数组、消息类型 NOTIFICATION 且 from 为内部管道。</p>
     */
    function isRelayInternal(d, payload) {
        if (d) {
            var mid = String(d.messageId == null ? '' : d.messageId);
            //   `fr_` = FlowEventA2aRelay 的 FLOW_BATCH；`gd_` = FlowRelayInboundHandler 的
            //   GATE_DECISION（人工决策从编排节点回投执行体节点）—— 二者都是**传输层信封**，
            //   其用户可见形态是"流事件被还原后的正常输出"与 channel=human_decision 的决策记录，
            //   信封本身不应再出气泡/台账行。
            if (mid.indexOf('fr_') === 0 || mid.indexOf('gd_') === 0) return true;
            var sg = String(d.sceneGroupId == null ? '' : d.sceneGroupId);
            if (sg.toUpperCase() === 'FLOW-RELAY') return true;
        }
        if (payload && typeof payload === 'object') {
            if (Object.prototype.toString.call(payload.events) === '[object Array]') return true;
            // 中继批次特征：会话号 + 事件数组（keys 兜底，防止序列化差异）
            var hasConv = payload.conversationId !== undefined || payload.conversation_id !== undefined;
            if (hasConv && payload.events !== undefined) return true;
        }
        return false;
    }

    /** 文本是否形如 JSON 对象/数组字面量（用户面禁止直接展示） */
    function looksLikeJson(s) {
        var t = String(s == null ? '' : s).trim();
        if (!t) return false;
        if (!/^[\[{]/.test(t)) return false;
        return /["'][^"']+["']\s*:/.test(t) || /^\[\s*["{[]/.test(t);
    }

    /**
     * ★ 2026-10-01（工具结果 TEXT 泄漏审计，`_deploy/audit/toolresult-leak/20261001-162712`）：
     * 结构化数据识别 + 用户面文本统一闸门。
     *
     * <p>为什么旧闸门拦不住：{@link looksLikeJson} 要求"带引号键 + 冒号"，对实测泄漏串
     * `{mode=hybrid, query=从有成导入单据…, count=5, results=[{charOffset=1440, …}]}`
     * 恒返回 false（无引号无冒号）⇒ 形同虚设；且它只在历史回读路径被调用一次。</p>
     *
     * <p>本组函数覆盖两种真实形态：
     * ① **整体即结构体**（首字符 `{` / `[`）；
     * ② **正文内嵌的宽松围栏**（```` ```text ````/```` ```log ````/无语种）块体为结构体
     *    —— 实测泄漏的真实形态（后端以 `"```text\n" + Map.toString() + "\n```"` 拼装）。</p>
     *
     * <p><b>误伤护栏</b>：① 只认首字符为 `{`/`[` 的块体（正文中段花括号不判）；
     * ② `k=v` 要求键值间无空格且等号后紧跟非空白非等号（`Map.toString` 真实形态），
     * 故「数组长度 = 5」这类正文不误判；③ 带语种围栏（```java/```json/```js…）不判，
     * 业务代码示例不受影响；④ 命中只替换**该块**为占位，正文其余部分完整保留。</p>
     */
    var STRUCT_PLACEHOLDER = '（检测到未解析的结构化数据，已隐藏原文；完整结果见工具调用卡片。）';

    /** 块体是否结构化（Java Map/List.toString 的 `{k=v}` 形态，或合法 JSON 字面量） */
    function isStructuralBody(body) {
        var b = String(body == null ? '' : body).trim();
        if (!b) return false;
        var c = b.charAt(0);
        if ((c === '{' || c === '[') && (looksLikeJson(b) || /[\w.\-$]+=[^\s=]/.test(b.slice(0, 200)))) {
            return true;
        }
        // ★ 2026-10-01（同类通道实测）：带短前缀的结构体 —— 如工具卡字幕 `✅ {status=ok,
        //   newlyLoaded=[…], alreadyLoadedCount=1, activeTotal=10}`（首字符是 emoji 不是 `{`）。
        //   判据收紧为「`{`/`[` 出现在前 8 字符内」+「其后 300 字符内**含逗号**且至少 2 组
        //   `k=v`」—— 逗号限定把 URL 查询串（`?a=b&c=d`）排除在外，2 组限定把正文单个等号排除。
        var i = b.search(/[\{\[]/);
        if (i >= 0 && i <= 8) {
            var win = b.slice(i, i + 300);
            if (/[,，]/.test(win)) {
                var pairs = win.match(/[\w.\-$]+=[^\s=,，;；\]]/g);
                if (pairs && pairs.length >= 2) return true;
            }
        }
        return false;
    }

    /** 宽松围栏：无语种 / ```text / ```txt / ```log（业务代码示例常带 java/js/json 语种） */
    function isLooseFence(lang) {
        var l = String(lang || '').toLowerCase();
        return l === '' || l === 'text' || l === 'txt' || l === 'log';
    }

    var FENCE_RE = /```[ \t]*([A-Za-z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;

    /** 文本是否含未解析的结构化数据（用户面禁止直接展示） */
    function looksLikeStructural(s) {
        var t = String(s == null ? '' : s).trim();
        if (!t) return false;
        if (isStructuralBody(t)) return true;
        var re = new RegExp(FENCE_RE.source, 'g'), m;
        while ((m = re.exec(t)) !== null) {
            if (isLooseFence(m[1]) && isStructuralBody(m[2])) return true;
        }
        var open = t.lastIndexOf('```');
        if (open > 0) {   // 流式途中未闭合的尾部围栏
            var mm = /^```[ \t]*([A-Za-z0-9_+-]*)[ \t]*\r?\n([\s\S]*)$/.exec(t.slice(open));
            if (mm && isLooseFence(mm[1]) && isStructuralBody(mm[2])) return true;
        }
        return false;
    }

    /**
     * 用户面文本统一闸门：命中结构化形态时**不上屏**原文，替换为占位串，原文写 console
     * 供技术面取证 —— 与 `MessageList.loadHistory` 对存量脏数据的既有口径一致。
     *
     * <p>纵深防御定位：后端已治本（`FunctionCallingLoopExecutor.userFacingToolResult`），
     * 本函数负责"即使产生也不上屏"，覆盖正文（token/complete/flow_step/flow_paused_summary）
     * 与工具卡等全部用户面出口。</p>
     */
    function sanitizeUserText(s, fallback) {
        var t = String(s == null ? '' : s);
        if (!t) return t;
        var ph = (fallback != null) ? String(fallback) : STRUCT_PLACEHOLDER;
        var hit = false;
        var out = t.replace(new RegExp(FENCE_RE.source, 'g'), function (whole, lang, body) {
            if (isLooseFence(lang) && isStructuralBody(body)) { hit = true; return ph; }
            return whole;
        });
        if (!hit && isStructuralBody(out)) { hit = true; out = ph; }
        if (!hit) {   // 流式途中未闭合的尾部围栏
            var open = out.lastIndexOf('```');
            if (open > 0) {
                var mm = /^```[ \t]*([A-Za-z0-9_+-]*)[ \t]*\r?\n([\s\S]*)$/.exec(out.slice(open));
                if (mm && isLooseFence(mm[1]) && isStructuralBody(mm[2])) {
                    hit = true; out = out.slice(0, open) + ph;
                }
            }
        }
        if (!hit) return t;
        try {
            if (global.console && console.info) {
                console.info('[Copy] 结构化文本已拦截，不上屏（原文如下）:', t.slice(0, 500));
            }
        } catch (e) { /* 不阻断渲染 */ }
        return out;
    }

    /**
     * 场景/流程名 → 用户面文案。
     * @param rawName 载荷里的中文名（flowName/displayName/targetSceneName）——**优先**
     * @param fallbackId 载荷里的 ID —— 字典命中给中文，否则给 `#短码`（绝不显示裸 ID）
     */
    function sceneName(rawName, fallbackId) {
        if (rawName && hasCJK(rawName)) return String(rawName);
        var id = String(fallbackId == null ? '' : fallbackId);
        if (!id && rawName) id = String(rawName);
        if (!id) return '';
        var ov = profileDict('sceneName', id);            // ★ R-6：入口 profile 词条优先
        if (ov) return ov;
        if (Object.prototype.hasOwnProperty.call(SCENE_NAME, id)) return SCENE_NAME[id];
        var tail = id.split(':').pop();
        var ovTail = profileDict('sceneName', tail);
        if (ovTail) return ovTail;
        if (Object.prototype.hasOwnProperty.call(SCENE_NAME, tail)) return SCENE_NAME[tail];
        return '流程 #' + shortId(id);
    }

    /**
     * 活动/步骤名。
     * @param rawName 优先：displayAnnotation.stepLabel / activityName / displayName
     * @param activityId 活动定义 ID（`scene__act`）——仅用于兜底短码
     */
    function activityName(rawName, activityId) {
        if (rawName && hasCJK(rawName)) return String(rawName);
        var id = String(activityId == null ? '' : activityId);
        if (!id) return rawName ? String(rawName) : '处理步骤';
        var seg = id.indexOf('__') >= 0 ? id.split('__').pop() : id;
        return '步骤 #' + shortId(seg);
    }

    /**
     * ★★★ 2026-10-24（A2A 失败话术分级）：**业务翻译 + 处理方法 + 系统错误判定**。
     *
     * <p>前身（2026-09-28 U14）只做了"原始 error 不得直通用户面"的清洗；本版在其上补齐
     * 「具体原因 + 处理方法 + 系统错误标记」，并明确技术细节只转发技术智能体。</p>
     *
     * <p><b>为什么重构</b>：原映射只把少量协议错误换成模糊短句（如「请稍后重试」），
     * 既没有告诉业务人员"具体发生了什么"，也没有说明"下一步该做什么"；未被映射的技术错误
     * （如 `场景实例启动失败: agentId=…, sceneId=…`）经清洗后仍会把内部字段带上用户面。</p>
     *
     * <p><b>现口径</b>：</p>
     * <ol>
     *   <li>{@code cause}：业务人员能看懂的具体原因；</li>
     *   <li>{@code action}：必须展示的处理方法（用户能自行处理，或明确该找谁）；</li>
     *   <li>{@code system}：是否为系统/技术类错误 —— 仅这类错误在失败气泡上提供
     *       「转交技术智能体排查」选项（见 {@code App._renderA2aHandoff}）；</li>
     *   <li>原始技术信息（error 原文、ID、字段名）<b>不进入用户面</b>，由
     *       {@link a2aTechnicalReport} 汇总后转发技术智能体（devAgent）。</li>
     * </ol>
     */
    var A2A_ERR_RULES = [
        // ==================== 业务 / 权限 / 前置条件（用户或业务管理员可自行处理） ====================
        { re: /AUTHZ_OPERATION_DENIED|OPERATION_DENIED|基线白名单|DOMAIN_FORBIDDEN/i, system: false,
          cause: '当前入口没有这项业务的办理权限',
          action: '请切换到对应的业务入口（如财务智能体）后重试，或联系管理员开通权限' },
        { re: /缺少调用方域|运行域.{0,6}专业域.{0,6}为空/, system: false,
          cause: '当前入口还没有绑定这项业务的办理范围',
          action: '请从对应的业务入口（如财务智能体）发起这项请求' },
        { re: /缺少目标专业域|缺少目标专业域\/执行体/, system: false,
          cause: '目标智能体还没有开通这项业务能力',
          action: '请联系管理员开通该智能体的业务能力后重试' },
        { re: /SUBJECT_MISSING|未认证主体|调用方身份缺失|未登录|缺少用户身份|用户身份.*(缺失|为空)/, system: false,
          cause: '登录身份缺失或已过期',
          action: '请重新登录后再试' },
        { re: /目标执行体.*(为空|缺失)|未指定目标|缺少目标执行体|toAgentId\s*为空|agentId\s*为空|agentId\s*必填|缺少\s*agentId|请传\s*agentId|无法定向投递/i, system: false,
          cause: '没有指定要委派的智能体',
          action: '请明确要办理的业务，或重新选择当前可用的业务智能体' },
        { re: /租户.*(不匹配|不一致|缺失|为空)|tenant.*(mismatch|missing|empty)|TENANT_MISMATCH/i, system: false,
          cause: '当前账号与这笔业务不属于同一家企业',
          action: '请切换到正确的企业账号后重试' },
        { re: /userId\s*缺失|无法确定发起用户/, system: false,
          cause: '没有识别到发起人',
          action: '请重新登录后再试' },
        { re: /accountName\s*(缺失|为空|未提供|未收到)|needAccountName|未收到.*(公司主体|业务主体)|缺少.*(公司主体|业务主体)|(公司主体|业务主体|companyName).*(缺失|为空|未提供|未收到)/i, system: false,
          cause: '本次请求没有带上公司主体',
          action: '请在页面顶部重新选择公司主体后再试' },
        { re: /未知执行体|未知的\s*fin\.|没有对应场景映射/i, system: false,
          cause: '所选智能体不存在或已下线',
          action: '请重新选择当前可用的业务智能体' },
        { re: /未找到该执行体场景的绑定实例|没有可处理的任务实例|NOT_FOUND/i, system: false,
          cause: '这项业务还没有可处理的任务',
          action: '请先在对应业务里创建任务或上传所需文件，再重新发起' },
        { re: /不支持的 action|INVALID_REQUEST|请求参数|参数不能|参数缺失|格式不正确/i, system: false,
          cause: '请求信息不完整或格式不正确',
          action: '请补充必要信息（如公司主体、报表文件）后重试' },
        { re: /上传.*(失败|不完整|缺失|为空)|需要.*(上传|附件)|needAccountName|附件.*(缺失|为空)|文件.*(不完整|缺失|为空)|请上传/i, system: false,
          cause: '缺少必要文件或文件内容不完整',
          action: '请重新上传完整的文件（如银行流水、报表）后再试' },
        { re: /无有效数据|数据为空|没有(查询到|可用|有效).*数据|未查询到/i, system: false,
          cause: '没有查询到可处理的数据',
          action: '请确认业务数据已录入或文件已上传后再试' },
        { re: /前置步骤|未完成.*(审批|确认|上传)|流程.*(未就绪|未启动)|待办未完成/i, system: false,
          cause: '业务前置步骤还没有完成',
          action: '请先在对应业务里完成上传/审批/确认等前置步骤后重试' },
        { re: /已存在|重复(提交|启动)|已在运行/i, system: false,
          cause: '这项任务已经在处理中',
          action: '请勿重复提交；可在会话里查看当前任务进度' },
        { re: /禁止 A2A 自我委派|自我委派/, system: false,
          cause: '当前已经是该业务的执行场景，不需要再委派',
          action: '请直接在当前会话里继续办理' },
        // ==================== 系统 / 技术类（用户无法自行处理，提供转交技术智能体） ====================
        { re: /执行端无响应|执行端返回失败|无错误信息/, system: true,
          cause: '目标智能体没有返回结果或失败原因',
          action: '请稍后重试；若反复出现，请点击气泡下方的「转交技术智能体排查」' },
        { re: /不可达|无法连接|连接失败|Connection refused|ConnectException/i, system: true,
          cause: '没有连接到目标智能体所在的服务',
          action: '请稍后重试；若持续失败，请点击气泡下方的「转交技术智能体排查」' },
        { re: /场景实例启动失败|实例启动失败|启动场景失败/i, system: false,
          cause: '流程实例未能启动（会话内可能已有流程在等待处理）',
          action: '请先在会话内完成待办；若仍失败，请稍后重试或转交技术智能体排查' },
        { re: /无法解析目标节点|targetNodeId\s*未设置|未找到其所在节点|未设置.*nodeId/i, system: true,
          cause: '没有找到该智能体当前所在的服务',
          action: '请稍后重试；若反复出现，请点击气泡下方的「转交技术智能体排查」' },
        { re: /MQTT\s*(未启用|未连接)|broker\s*不可达|协作通道/i, system: true,
          cause: '智能体之间的通信暂时不可用',
          action: '请稍后重试；若持续失败，请点击气泡下方的「转交技术智能体排查」' },
        { re: /auth-rejected|签名(校验)?(失败|未通过)|身份校验(失败|未通过)/i, system: true,
          cause: '智能体之间的安全校验未通过',
          action: '请点击气泡下方的「转交技术智能体排查」' },
        { re: /TIMEOUT|Request timeout|超时|回填超时/i, system: true,
          cause: '等待智能体回复超时',
          action: '请稍后重试；若反复超时，请点击气泡下方的「转交技术智能体排查」' },
        { re: /INTERNAL_ERROR|NullPointerException|Exception|at\s+[\w$.]+\(/i, system: true,
          cause: '该智能体内部处理时发生异常',
          action: '请点击气泡下方的「转交技术智能体排查」' },
        { re: /未装配|不可用|未启动|未加载|降级|服务.*(异常|失败)/i, system: true,
          cause: '相关智能体服务暂时不可用',
          action: '请稍后重试；若持续不可用，请点击气泡下方的「转交技术智能体排查」' }
    ];

    /** 无法归类时的默认口径：按系统错误处理（提供技术智能体转交选项） */
    var A2A_ERR_DEFAULT = {
        system: true,
        cause: '本次协作未能完成',
        action: '请稍后重试；若重复出现，请点击气泡下方的「转交技术智能体排查」'
    };

    /** 把协议 error 归一化为可匹配文本（对象形态取 原因 > 消息 > 内层 error > 错误码）。 */
    function normalizeErrorText(raw) {
        if (raw == null || raw === '') return '';
        if (typeof raw === 'object') {
            var inner = raw.error;
            var picked = raw.reason || raw.message || raw.errorMessage
                || (inner && (inner.reason || inner.message || inner.code))
                || (typeof inner === 'string' ? inner : '')
                || raw.code || '';
            if (!picked) {
                try { picked = JSON.stringify(raw); } catch (e) { picked = ''; }
            }
            return picked == null ? '' : String(picked);
        }
        return String(raw);
    }

    /**
     * 失败原因分级：返回 {@code {system, cause, action, raw}}。
     *
     * <p>未命中任何规则时按**系统错误**处理并给通用处理方法 —— 因为未被识别的错误
     * 多半是技术异常；原始文本保留在 {@code raw} 里，仅供转交技术智能体时使用。</p>
     */
    function classifyA2aError(raw) {
        var s = normalizeErrorText(raw);
        for (var i = 0; i < A2A_ERR_RULES.length; i++) {
            var r = A2A_ERR_RULES[i];
            if (r.re.test(s)) {
                return { system: !!r.system, cause: r.cause, action: r.action, raw: s };
            }
        }
        return { system: A2A_ERR_DEFAULT.system, cause: A2A_ERR_DEFAULT.cause,
                 action: A2A_ERR_DEFAULT.action, raw: s };
    }

    /**
     * 失败原因人话化（兼容旧调用方）：只返回业务人员可读的**具体原因**。
     * 需要「处理方法」时用 {@link a2aFailureView}。
     */
    function humanizeError(raw) {
        var info = classifyA2aError(raw);
        return info.cause || '未能完成本次请求';
    }

    /**
     * ★ 2026-09-28：执行体返回**原文**抽取 —— `result.summary/text/content/message` 优先，
     *   字符串直接取用，对象兜底紧凑 JSON；统一压空白并裁剪到 500 字。
     *
     * <p><b>请求信封不外泄</b>：TASK_REQUEST 的载荷形如 `{action, parameters}`，直接序列化会把
     * 内部协议结构摊给用户看；原文回显只对**执行体返回值**有意义，故请求信封一律返回空。</p>
     *
     * <p><b>裸 ID 不外泄</b>（2026-09-28 补充）：执行体 summary 里可能夹带 `processInstId`/UUID/
     * 32hex/`*-scene` 场景 ID —— 一律经 {@link scrubIds} 清洗后再入用户面。</p>
     */
    function a2aPayloadText(payload) {
        if (payload == null) return '';
        // ★ 2026-09-28（审计 P0-1）：内部中继批次（FLOW-RELAY）无"人话原文"，一律不外泄
        if (isRelayInternal(null, payload)) return '';
        if (typeof payload === 'string') {
            var rs = scrubIds(payload).replace(/\s+/g, ' ').trim();
            if (looksLikeJson(rs)) return '';
            return rs.length > 500 ? (rs.slice(0, 500) + '…') : rs;
        }
        var pick = function (o) {
            if (o == null) return '';
            if (typeof o === 'string') return o;
            if (typeof o === 'number' || typeof o === 'boolean') return String(o);
            if (typeof o === 'object') {
                if (o.action !== undefined || o.parameters !== undefined) return '';
                // ★ 审计 P0-1：事件批次/信封结构一律不外泄（此前 fallback 到 JSON.stringify ⇒ 裸 JSON 上屏）
                if (Object.prototype.toString.call(o.events) === '[object Array]') return '';
                var keys = ['summary', 'text', 'content', 'message', 'output', 'result'];
                for (var i = 0; i < keys.length; i++) {
                    var v = o[keys[i]];
                    if (typeof v === 'string' && v.trim()) return v;
                    if (v && typeof v === 'object') {
                        var nested = pick(v);
                        if (nested) return nested;
                    }
                }
                // ★ 审计 P0-1：**禁止**对象序列化兜底（宁可只说"已回复"，不可摊开内部结构）
                return '';
            }
            return '';
        };
        var s = (typeof payload === 'object' && payload.result != null)
            ? pick(payload.result) : pick(payload);
        s = scrubIds(String(s == null ? '' : s)).replace(/\s+/g, ' ').trim();
        if (looksLikeJson(s)) return '';
        if (s.length > 500) s = s.slice(0, 500) + '…';
        return s;
    }

    /**
     * ★ 2026-09-28：**用户面裸 ID 清洗**（原文/理由入 UI 前的统一护栏）。
     *
     * <p>去掉：`conversationId=`/`processInstId=`/`messageId=` 片段、UUID、32hex、以及已知
     * `*-scene` 场景 ID（后者替换为其中文名，未知场景 ID 整体剔除）。</p>
     */
    function scrubIds(raw) {
        var s = String(raw == null ? '' : raw);
        if (!s) return '';
        s = s.replace(/[（(]?\s*(conversationId|processInstId|messageId|requestId|remoteTaskId)\s*=\s*[^）)\s,;]*[）)]?/gi, '');
        s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '');
        s = s.replace(/\b[0-9a-f]{32}\b/gi, '');
        // 已知场景 ID → 中文名；未知 `xxx-scene` 形态整体剔除（宁可模糊，不可泄漏）
        s = s.replace(/\b[a-z0-9]+(-[a-z0-9]+)*-scene\b/g, function (id) {
            var ov = profileDict('sceneName', id);        // ★ R-6：profile 词条优先
            if (ov) return ov;
            return Object.prototype.hasOwnProperty.call(SCENE_NAME, id) ? SCENE_NAME[id] : '';
        });
        return s.replace(/\s{2,}/g, ' ').replace(/\s*[（(]\s*[）)]/g, '').trim();
    }

    /**
     * ★★★ 2026-10-24：**失败回执的结构化视图**（具体原因 + 处理方法 + 是否系统错误）。
     *
     * <p>供三处共用：① {@link a2aLine} 组装用户面单句；② {@code App._renderA2aHandoff}
     * 判断是否出现「转交技术智能体排查」；③ {@link a2aTechnicalReport} 生成技术报告。</p>
     *
     * @param d       A2A 事件信封
     * @param payload 执行体返回载荷（会话账本 `payload_json`）
     * @return 非失败事件返回 null；失败事件返回 {@code {status, cause, action, system, raw}}
     */
    function a2aFailureView(d, payload) {
        if (!d) return null;
        var st = String(d.status || '').toUpperCase();
        var sr = d.saResult || (d.payload && d.payload.saResult) || null;
        var srState = sr ? String(sr.state || '').toUpperCase() : '';
        var failed = (st === 'FAILED' || st === 'UNDELIVERABLE' || st === 'ERROR' || st === 'TIMEOUT')
            || !!d.error
            || (payload && typeof payload === 'object' && payload.success === false)
            // ★ 2026-11-14：Trigger 结果没有 status/error，靠信封 state/error 判定失败。
            || (sr && (sr.error || srState === 'FAILED' || srState === 'UNDELIVERABLE'
                || srState === 'TIMEOUT'));
        if (!failed) return null;
        var raw = '';
        if (!raw && sr && sr.error) {
            raw = sr.error.message || sr.error.userCause || sr.error.code || '';
        }
        if (payload && typeof payload === 'object') {
            var pRaw = payload.errorMessage || payload.error || payload.reason || payload.errorCode || '';
            if (!pRaw && payload.success === false) pRaw = payload.message || '';
            if (!pRaw && payload.result && typeof payload.result === 'object') {
                pRaw = payload.result.errorMessage || payload.result.error || payload.result.reason
                    || payload.result.errorCode || '';
                if (!pRaw && payload.result.success === false) pRaw = payload.result.message || '';
            }
            if (pRaw) raw = pRaw;
        }
        if (!raw && d.error) raw = d.error;
        if (!raw && d.errorCode) raw = d.errorCode;
        var info = classifyA2aError(raw);
        // 无 error 文本时按状态给具体原因（避免「未提供原因」这种空话）
        if (!info.raw) {
            if (st === 'TIMEOUT') {
                info = { system: true, cause: '等待智能体回复超时',
                         action: '请稍后重试；若反复超时，请点击气泡下方的「转交技术智能体排查」', raw: '' };
            } else if (st === 'UNDELIVERABLE') {
                info = { system: true, cause: '本次协作没有送达到目标智能体',
                         action: '请稍后重试；若反复出现，请点击气泡下方的「转交技术智能体排查」', raw: '' };
            }
        }
        return { status: st, cause: info.cause, action: info.action, system: !!info.system, raw: info.raw };
    }

    /** 失败原因 + 处理方法的用户面短句（避免重复句号）。 */
    function failureSentence(view) {
        if (!view) return '';
        var s = view.cause || '未能完成本次请求';
        if (view.action) {
            s += (/[。；;]$/.test(s) ? '' : '。') + '处理方法：' + view.action;
        }
        return s;
    }

    /**
     * ★★★ 2026-10-24：**技术排查报告**（只用于转发技术智能体，不进入业务对话正文）。
     *
     * <p>业务人员看到的是 {@link a2aLine} 的人话版本；原始错误、ID、节点、载荷等专业信息
     * 仅随本报告交给 devAgent（技术智能体），由它定位与修复。</p>
     *
     * @param d       A2A 事件信封
     * @param payload 执行体返回载荷
     * @return 可直接发送给技术智能体的多行文本
     */
    function a2aTechnicalReport(d, payload) {
        var view = a2aFailureView(d, payload);
        var lines = [];
        lines.push('请排查以下 A2A 委托执行失败，并给出处理方案：');
        lines.push('');
        lines.push('- 发生时间：' + formatTs(d && d.timestamp));
        lines.push('- 会话：' + ((d && d.conversationId) || '（未提供）'));
        lines.push('- 消息ID：' + ((d && d.messageId) || '（未提供）'));
        lines.push('- 消息类型 / 状态：' + ((d && d.messageType) || '-') + ' / ' + ((d && d.status) || '-'));
        lines.push('- 发起方 → 目标：' + ((d && d.fromAgentId) || '-') + ' → ' + ((d && d.toAgentId) || '-'));
        if (d && d.targetNodeId) lines.push('- 目标节点：' + d.targetNodeId);
        if (view) {
            lines.push('- 用户面提示：' + view.cause + (view.action ? '；处理方法：' + view.action : ''));
            lines.push('- 原始错误：' + (view.raw || '（无）'));
        }
        var payloadText = safeJsonText(payload, 1000);
        if (payloadText) lines.push('- 载荷摘要：' + payloadText);
        return lines.join('\n');
    }

    /** 时间戳 → 本地可读时间（非数字/解析失败原样返回）。 */
    function formatTs(ts) {
        if (ts == null || ts === '') return '（未提供）';
        var n = Number(ts);
        if (!isFinite(n) || n <= 0) return String(ts);
        try {
            return new Date(n).toLocaleString('zh-CN', { hour12: false });
        } catch (e) {
            return String(ts);
        }
    }

    /** 安全 JSON 文本（截断；序列化失败原样转字符串）。 */
    function safeJsonText(o, maxLen) {
        if (o == null) return '';
        var s;
        try { s = JSON.stringify(o); } catch (e) { s = String(o); }
        s = String(s == null ? '' : s);
        return s.length > maxLen ? (s.slice(0, maxLen) + '…') : s;
    }

    /**
     * ★★★ 2026-09-28（双渲染器口径统一）：**A2A 行的唯一文案源**。
     *
     * <p>发言人气泡（`App._appendA2aBubble`）与会话台账行（`CollabView.appendA2A`）**必须共用本函数**，
     * 禁止两处各写一套（历史缺陷：气泡用一套、台账行用另一套，同一事件两种说法）。</p>
     *
     * <p>分档规则（修「假成功」）：</p>
     * <ul>
     *   <li>失败 → 未送达/未完成 + **具体原因 + 处理方法**（原始技术信息不上屏）；</li>
     *   <li>成功 → 回显执行体原文（`a2aPayloadText`），无原文时给"正文同步中/等待返回"；</li>
     *   <li>仅系统类失败由调用方提供「转交技术智能体」选项（见 {@code a2aFailureView.system}）。</li>
     * </ul>
     *
     * @param d       A2A 事件信封 {messageType, status, fromAgentId, toAgentId, error}
     * @param payload 执行体返回载荷（来自会话账本 `payload_json`；SSE 事件本身不带）
     * @return 用户面单句（空串表示不渲染）
     */
    /**
     * ★ 2026-11-14（消费归一）：从任意通道取出 SuperAgent 唯一结果信封。
     *
     * <p>来源优先级：事件顶层 {@code saResult}（Trigger/会话台账）→ 载荷内
     * {@code payload.saResult}。取不到返回 null，行为与改造前完全一致。</p>
     */
    function saResult(d) {
        if (!d) return null;
        var sr = d.saResult || (d.payload && d.payload.saResult) || null;
        return (sr && typeof sr === 'object') ? sr : null;
    }

    /** 信封里的失败短句（原因 + 处理方法），与后端 SaCopy 口径一致。 */
    function saFailureSentence(sr) {
        if (!sr || !sr.error) return '';
        var cause = sr.error.userCause || sr.error.message || sr.error.code || '';
        if (!cause) return '';
        var s = String(cause);
        if (sr.error.userAction) {
            s += (/[。；;]$/.test(s) ? '' : '。') + '处理方法：' + sr.error.userAction;
        }
        return s;
    }

    function a2aLine(d, payload) {
        if (!d) return '';
        var t = d.messageType || '';
        if (t === 'HEARTBEAT') return '';
        var sr = saResult(d);
        // ★★★ 2026-09-28（审计 P0-1）：内部中继批次（FLOW-RELAY）不产生任何用户面文案
        //   —— 它承载的是远端流事件，已被还原为真正的 SSE 流；再渲染一次就是"一屏原始 JSON"。
        if (isRelayInternal(d, payload)) return '';
        var from = agentName(d.fromAgentId);
        var to = agentName(d.toAgentId);
        var st = String(d.status || '').toUpperCase();
        var fail = a2aFailureView(d, payload);
        // ★ 2026-11-07（SA 交互契约 v1）：内部编排管道（sa-router / p2a-route / studio）之间的
        //   请求/回执/状态推进属于**系统路由事实**，不再生成气泡；一次派发只保留
        //   「一条进度 + 一条结果」。失败仍然渲染（保留"转交技术智能体"入口）。
        var orchestration = isInternalSender(d.fromAgentId) || isInternalSender(d.toAgentId);
        if (!fail && orchestration
                && (t === 'TASK_REQUEST' || t === 'DATA_REQUEST'
                    || t === 'TASK_RESPONSE' || t === 'DATA_RESPONSE'
                    || t === 'TASK_STATUS' || t === 'NOTIFICATION')) {
            return '';
        }
        if (fail) {
            // ★ 2026-11-14：有 SA 信封时优先用后端结构化原因/处理方法，避免前后端两套话术。
            var advice = (sr && sr.error) ? saFailureSentence(sr) : failureSentence(fail);
            if (st === 'UNDELIVERABLE') {
                // 目标解析不出中文名时（agentName 回落「业务智能体」），用无主语的结果句式，
                // 避免读成"某个智能体收不到"而用户仍不知是谁。
                var generic = (to === '业务智能体' || to === '智能体' || !to);
                return generic
                    ? '⚠️ 本次协作未能送达：' + advice
                    : '⚠️ 未能送达「' + to + '」：' + advice;
            }
            if ((t === 'TASK_RESPONSE' || t === 'DATA_RESPONSE')
                    && d.fromAgentId && String(d.fromAgentId).trim()) {
                return '⚠️ 「' + from + '」未能完成任务：' + advice;
            }
            return '⚠️ 本次协作未能完成：' + advice;
        }
        // ★ 2026-11-14（消费归一）：SA 信封的 humanText 是权威用户面正文，优先于 payload 猜测。
        var body = (sr && sr.humanText) ? String(sr.humanText) : a2aPayloadText(payload);
        // ★ 2026-11-08（P0-C）：执行体回执/答复可能**只带 d.content**（SSE 实时帧无 payload）。
        //   不补这一步，回执气泡会退化成「正在等待…」或只有链路文案，正文看不到。
        if (!body && d.content
                && (t === 'TASK_RESPONSE' || t === 'DATA_RESPONSE'
                    || t === 'AGENT_RECORD' || t === 'TRIGGER_RESULT')) {
            body = String(d.content);
        }
        // ★ 2026-11-14：Trigger 结果此前未覆盖 ⇒ 正文被丢掉，只剩“协同消息”噪声。
        if (t === 'TRIGGER_RESULT') {
            if (body) return '✅ 「' + from + '」返回：' + body;
            return '🤖 「' + from + '」已完成一次后台任务。';
        }
        if (t === 'TASK_RESPONSE' || t === 'DATA_RESPONSE') {
            if (body) return '✅ 「' + from + '」返回：' + body;
            if (st === 'RECV' || st === 'LOCAL_CONSUMED') return '✅ 「' + from + '」已回复。';
            return '🤖 正在等待「' + from + '」返回结果…';
        }
        if (t === 'TASK_REQUEST' || t === 'DATA_REQUEST') {
            if (st === 'LOCAL_CONSUMED') return '🤖 任务已由「' + to + '」受理。';
            return '🤖 已将任务委托给「' + to + '」，等待执行…';
        }
        if (t === 'AGENT_RECORD' || t === 'AGENT_REGISTERED') return '🤖 「' + from + '」已加入本次协作。';
        if (t === 'PARALLEL_AGGREGATED') return '🤝 多智能体协同结果已汇总。';
        if (body) return '🤖 「' + from + '」：' + body;
        // ★ 2026-09-28（审计 P0-1）：无正文的 NOTIFICATION 等**不产生**"处理中…"噪声行
        //   （此前 TASK_REQUEST 的协作请求也会落到这里，产生与业务无意义的同质行）
        if (t === 'NOTIFICATION') return '';
        var tn = t ? a2aType(t) : '协同消息';
        return '🤝 「' + from + '」与「' + to + '」' + tn + '处理中…';
    }

    global.ChatNext = global.ChatNext || {};
    global.ChatNext.Copy = {
        hasCJK: hasCJK, shortId: shortId, maskPhone: maskPhone, maskValue: maskValue,
        a2aType: a2aType, a2aStatus: a2aStatus, isFailStatus: isFailStatus, direction: direction,
        collabAction: collabAction, collabRole: collabRole,
        agentName: agentName, sceneName: sceneName, activityName: activityName,
        /** ★ 2026-11-07（SA 交互契约 v1）：内部编排管道判定 + 信任徽章文案（唯一源） */
        isInternalSender: isInternalSender, trustLabel: trustLabel, trustTitle: trustTitle,
        humanizeError: humanizeError, scrubIds: scrubIds,
        a2aPayloadText: a2aPayloadText, a2aLine: a2aLine,
        /** ★ 2026-11-14（消费归一）：唯一结果信封读取 + 失败短句 */
        saResult: saResult, saFailureSentence: saFailureSentence,
        /** ★ 2026-10-24：失败回执结构化视图（原因 + 处理方法 + 是否系统错误）与技术排查报告 */
        a2aFailureView: a2aFailureView, classifyA2aError: classifyA2aError,
        a2aTechnicalReport: a2aTechnicalReport,
        /** ★ 2026-09-28（审计 P0-1/P1-5）：能力段 key（色环/图标用）· 内部中继判定 · JSON 识别 */
        agentKey: agentKey, isRelayInternal: isRelayInternal, looksLikeJson: looksLikeJson,
        /** ★ 2026-10-01：结构化数据识别（含 Java Map.toString 形态）+ 用户面文本统一闸门 */
        looksLikeStructural: looksLikeStructural, sanitizeUserText: sanitizeUserText,
        /** 供回归脚本断言"枚举覆盖率"（新增枚举未映射会被扫出） */
        labels: function () {
            return { a2aType: A2A_TYPE, a2aStatus: A2A_STATUS, direction: DIRECTION,
                collabAction: COLLAB_ACTION, collabRole: COLLAB_ROLE,
                // ★ R-6：合并 profile 业务词条，使"枚举覆盖率"断言看到**当前入口实际生效**的映射
                agentName: mergeDict(AGENT_NAME, 'agentName'),
                sceneName: mergeDict(SCENE_NAME, 'sceneName') };
        }
    };
})(window);
