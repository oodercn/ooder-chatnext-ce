# ChatNext 5.1 CE 集成商业服务说明（BPM / ORG / Skill Center / VFS / LLM）

> 日期：2026-12-03 · 分支：`ce/5.1` · 依据：本分支源码逐项对账。
> **本文是集成契约说明，不是"已部署"声明**：CE 三服务未部署、八步运行时 8/8 SKIP；`5.1.0-ce` Maven 构件已于 2026-12-05 发布到 Central（PUBLISHED，repo1 110/110）。

## 0. 适用范围与两条接入通道

CE 自身只交付 SPI、契约、SDK 与 reference 实现，**不内置商业宿主与商业服务**。外部商业服务通过两条通道接入：

| 通道 | 形态 | 适用场景 | 源码影响 |
|---|---|---|---|
| A · 进程内 SPI 替换 | 实现 CE 公布的 Java 接口，由宿主注入 Bean | 需要换掉组织/存储/模型/向量/数据引擎等单点能力 | CE 源码零改动；实现放商业宿主侧 |
| B · 外部 ESB / HTTP 代理 | 通过 REST 端点 + 服务地址注册表调用商业服务 | BPM 流程定义、组织 REST、Skill Center、分布式 VFS 等已有服务 | CE 源码零改动；只传配置键 |

**边界规则（强制）**：任何依赖商业客户端类（如 `OrgClient`、`ProcessDefServiceAPI`、`VFSDiskServiceAPI`）的桥接代码**不得进入 CE 仓**；由商业宿主或部署侧提供实现 Bean。白名单与门禁见 `ce/manifest/module-whitelist.json`、`ce/DECISIONS.md` §B。

## 1. 接入面总览

| 能力 | CE 侧契约（通道 A） | 商业服务（通道 B） | 关键配置键 | CE 默认 |
|---|---|---|---|---|
| 流程定义 / BPM | `ProcessDefinitionPort`（`ooder.process/v1`） | `ProcessDefService` ESB；北向任务 API | `bpm.server.url`、`ooder.ids.server.url`、`ooder.northbound.base-url` | 无外部 BPM；本地 JSON 定义 |
| 组织 / 权限 | `OrganizationService`、`AuthzPort` | org-server REST (`/api/org/**`) | `ooder.org.server.url` / `OODER_ORG_SERVER_URL` | `JsonOrganizationServiceImpl`（本地 JSON） |
| Skill Center | `SkillCenterClient`、`CatalogPort` | Skill Center (`/api/sc/**`) | `skill.center.url`、`skill.center.token` | 未配置则不装配 Bean |
| VFS / 产物存储 | `StorageProvider` | 远程 VFS ESB 代理 | `ooder.ce.fs.path`；商业侧 `ooder.vfs.client.url` 等 | `CeFsBackend`（本地 FS，reference only） |
| LLM / 向量 | `LlmProvider`、`VectorStore` | 企业网关 / OpenAI 兼容端点 | 由实现方自定；Ollama 默认 `11434` | Tiny 驱动 / 内存向量 |

## 2. BPM 商业服务接入

CE 接外部 BPM **优先走只读 SPI**；需要完整流程引擎时走 HTTP/ESB，而非把 `scene-engine` 内核带进 CE。

### 2.1 通道 A：流程定义只读投影（推荐起步）

- 接口：`net.ooder.domain.spi.flow.ProcessDefinitionPort`，`ooder-domain-spi/src/main/java/net/ooder/domain/spi/flow/ProcessDefinitionPort.java:10`。
- 签名：`String API_VERSION = "ooder.process/v1"`；`ProcessDefinitionView load(String processId, String version)`；`boolean exists(String processId, String version)`。
- 语义：把 `process-def/<processId>/<version>.json` 投影为只读视图；定义不存在返回 `null`，调用方按空结果降级，**不阻塞主链**（同文件 L4-8）。
- 现成实现参考：C 层 `ooder-biz-form` 的 `SceneEngineProcessDefinitionPort`（注释 L6）。商业宿主实现同一接口即可，CE 侧不改代码。

本地定义根目录：`scene-engine/.../JsonProcessDefinitionRepository.java:41` 的 `./data/process-definitions/`；开关 `scene.engine.vfs.processdef.enabled`（L49）；registry 文件 `data/skillflow-vfs/process-def/flow-registry.json`。

### 2.2 通道 B：ESB 远程代理

- 契约：`net.ooder.bpm.client.service.ProcessDefService`，`ooder-common/ooder-workflow/.../bpm/client/service/ProcessDefService.java:15`，方法含 `getProcessDefIdList`、`getProcessDefVersionList`、`loadProcessDefArrtibutes`、`getFirstActivityDefInProcess` 等（L26-147）。
- 客户端：`.../bpm/client/api/ProcessDefServiceAPI.java:25` 映射 `@RequestMapping("/api/ids/ProcessDefService/")`，L27 `@EsbBeanAnnotation(id="ProcessDefService")`，L106 用 `EsbUtil.parExpression("$ProcessDefService")` 取址。
- 地址注册：`ooder-pro/src/main/java/net/ooder/JDSPlugs.java:175-218`：
  - `bpm.server.url`（L177）指向 bpm-server（承载 `/api/bpm/**`、`/api/processdef/**`）；
  - `ooder.ids.server.url`（L192）指向 aiserver（承载 6 个 IDS bean 与 `/api/ids/**`），**缺省回退 `bpm.server.url`**；
  - 6 个 bean 用 `ServiceAddressRegistry.registerExplicit(...)` 钉死（L204-209），`SkillDefService` 走 bpm-server（L212），`BPDWebServiceAPI` 走 IDS（L216）；
  - 未传参且集群路由未下发时，兜底 `http://127.0.0.1:5340`（L225-231），该兜底可被集群覆盖，不是 explicit。
- **踩坑事实**：IDS 门面与 BPM 设计面不是同一节点；只配一个 `bpm.server.url` 会导致一端 404（JDSPlugs L185-191 实测注释）。生产接入必须分别传两个 URL。

### 2.3 北向任务协议

`ooder-bpm-core/.../protocol/impl/BpmNorthboundProtocol.java`：
- 取址（L92-93）：`ooder.northbound.base-url`，回落 `ooder.agent.service.url`；**空值 = 保持本地模式**。L38-42 明确不用 `@Value`，走系统属性 + 显式 setter（setter 优先）。
- 端点：`POST /api/agent/task/submit`（L179）、`GET /api/agent/task/{id}/status`（L353）、`.../cancel`（L463）、`.../result`（L586）；头 `X-OODER-Source` 默认 `northbound-protocol`（L42）。

### 2.4 事件契约

`shared/chatnext-shared/contract/events.contract.json:2-26`：`version=1.1.0`；`channels.chat` 含 `delta / thinking / tool_call / tool_result / artifact / usage / done / error`；别名 `flow_completed → flow_complete`。外部 BPM 回传事件必须按此契约发，否则前端无法渲染。

### 2.5 接入步骤与判据

1. 宿主实现 `ProcessDefinitionPort` 并注册为 Bean（或在无完整 BPM 时直接读本地 JSON）。
2. 需要完整 BPM 时，同时传 `-Dbpm.server.url=<bpm-server>` 与 `-Dooder.ids.server.url=<aiserver>`，不要用单地址兜底。
3. 需要北向任务下发时再设 `-Dooder.northbound.base-url=<agent-service>`。
4. 判据：按 `processId+version` 能 `load` 到非空视图；`GET /api/processdef/resolve?processInstId=&processDefId=`（`bpm-server/.../ProcessDefServiceController.java:35`）200；SSE 事件名与契约一致。

## 3. ORG 商业服务接入

### 3.1 CE 侧 SPI 与 reference

- `net.ooder.scene.org.OrganizationService`：`scene-spi/src/main/java/net/ooder/scene/org/OrganizationService.java:16`；`CompletableFuture` 风格，覆盖公司/部门/用户查询与 CRUD（L23-112）。
- reference：`scene-adapter-org-msg/.../JsonOrganizationServiceImpl.java:31`，构造入参 `dataPath`（L42-55），数据文件 `companies.json / departments.json / users.json`（L64/82/100），并发审计事件走 `SceneEventPublisher`（L402-417）。只依赖 scene-spi，与商业 org-server 无代码关联。

### 3.2 商业 org-server REST

- `OrgClient`：`ooder-common/ooder-clients/src/main/java/net/ooder/client/api/OrgClient.java:48`：
  - 取址优先级：`-Dooder.org.server.url` → 环境变量 `OODER_ORG_SERVER_URL` → 默认 `http://127.0.0.1:5332`（L41-55）；纯 Java 对象，**网络失败不抛异常**，只记日志返回空值/false（L44-46）。
  - 端点（L29-39）：`GET /api/org/person/{id}`、`/auth/login`、`/auth/verify`、`/auth/current`、`/auth/{pid}/permissions`、`/orgs/all`、`/tree` 等。
- 管理侧 `OrgAdminRestClient`：`ood-plugs/org3/.../OrgAdminRestClient.java:26-31`，取址链 `-Dorg.server.url` → `ORG_SERVER_URL` → `ServiceAddressRegistry.resolve("OrgAdminService"|"org")` → JDSConfig，端点 `/api/org/admin/**`。
- 服务端：`org-server/.../OrgController.java:21` 映射 `/api/org`；`application.properties:21-23` 中 `user.username=org_admin`、`user.systemCode=org`。

### 3.3 桥接方式（重要：没有现成适配器）

源码中**未找到** `OrganizationService` 直接委托 `OrgClient` 的适配器。接入方式为：由商业宿主提供一个实现 `OrganizationService` 的 Bean，方法内部转调 `OrgClient` 的对应 REST 端点；CE 侧只认接口，不认实现类。权限判定另可接 `ooder-domain-spi` 的 `AuthzPort`（`decide(AuthzRequest)`，永不返回 null，`.../authz/AuthzPort.java:11`）。

### 3.4 判据

`getUser/getDepartmentTree` 能返回商业组织数据；登录/权限端点 200；关闭外部 org-server 时宿主按 `OrgClient` 的空值语义降级，不产生 NPE 或无限重试。

## 4. Skill Center 接入

- SPI：`net.ooder.sc.spi.SkillCenterClient`，`ooder-sc-sdk/ooder-sc-spi/.../SkillCenterClient.java:38`，方法 `start/bootstrap/access/directory/address/uplink/nodes/catalog/close`（L41-88）；`Access` 内部接口注册/激活/登录/心跳端点在 L93-121。
- 目录端口 `CatalogPort`：`.../spi/catalog/CatalogPort.java:37`，只读端点 `GET /api/sc/app/skills?capability&agentId&nodeId&sceneId`、`/catalog`、`/agents`、`/nodes`、`/skills/changes?since=`、`/categories`、`/v1/scenes`、`POST /api/sc/app/resolve`、`/skills/{id}/manifest`、`POST /api/sc/app/skills/search`（L40-114）。
- 客户端与装配：`ooder-sc-client/.../DefaultSkillCenterClient.java`、`SkillCenterClientBuilder.java`；`ooder-sc-spring-boot-starter/.../SkillCenterAutoConfiguration.java`。
- 配置键（`.../SkillCenterProperties.java:14-30`，前缀 `skill.center`）：

| 键 | 默认 | 说明 |
|---|---|---|
| `skill.center.enabled` | true | false 时完全不出 Bean |
| `skill.center.auto-start` | true | false 时需手工 `start()` |
| `skill.center.url` | — | **缺失则不装配 Bean**（防坏 Bean） |
| `skill.center.token` / `credential` | — | 共享令牌 / 激活凭据 |
| `skill.center.node-name` | 见取值链 | `<sysId>-<port>`；取值链见 L32-34 |
| `skill.center.capabilities` | — | 注册上报能力串；留空按角色推导，无损接管必配 |
| `skill.center.cache.*` / `address.*` | 30s / 5s 等 | 缓存与变更拉取 |

- **口径修正**：`skillCenter.ooder.net` 只是 `agent-sdk/docs/guides/QUICK_START.md:57-58` 的示例值，**不是** SDK builder 默认值；私有化部署必须显式配置。`ce/deploy/docker-compose.template.yml` 已改为 `SKILL_CENTER_URL`（Spring relaxed binding → `skill.center.url`），VFS 路径改用 `JAVA_TOOL_OPTIONS: -Dooder.ce.fs.path=...`（`CeFsBackend` 读系统属性，不读环境变量）。

## 5. VFS / 产物存储接入

### 5.1 CE reference

`ce/vfs/vfs-ce-fs/src/main/java/net/ooder/ce/fs/CeFsBackend.java:28` 实现 `StorageProvider`：
- 默认根 `./data/ce-fs`，可由系统属性 `-Dooder.ce.fs.path` 覆盖（L33-35，README L24）；
- `getProviderType()` 返回 `ce-fs`（L42-45）；`<collection>/<key>.ser` JDK 序列化，值须 `Serializable`；
- 坐标 `net.ooder:vfs-ce-fs:5.1.0-ce`，依赖闭包仅 `scene-spi:5.0.0` + `slf4j-api:2.0.17`；
- **明确非生产件**：单进程 synchronized、无 HA/副本/鉴权/跨进程一致性。

### 5.2 商业分布式 VFS

- ESB 代理接口：`ooder-common/ooder-vfs-web/.../api/VFSDiskServiceAPI.java:24`、`VFSClientServiceAPI.java:28`、`VFSStoreServiceAPI.java:24`。
- 地址：`aiserver/.../EarlyJDSConfigInitializer.java:104-111` 设 `vfs.remote.enabled=true`，`VFSDiskServiceAPI.serverUrl` / `VFSClientServiceAPI.serverUrl` 指向 `${vfs.namenode.port|VFS_NAMENODE_PORT:5342}`；`vfs.store.internal-url` 默认 `http://127.0.0.1:5341`（L717/749-764）。
- 宿主显式覆盖：`ooder-pro/.../JDSInit.java:474-501` 用 `-Dooder.vfs.client.url`（namenode）、`-Dooder.vfsstore.url`（store）走 `registerExplicit`，**优先级最高，集群路由不可覆盖**。
- **VFS-CLOSURE 阻断**：`vfs-core` 依赖 `ooder-vfs-web`/`ooder-sc-client`/`ooder-config`/`ooder-database` 等平台模块，不能只镜像它（`ce/patches/vfs-closure/design.md` §1）。生产接入要么自实现 `StorageProvider`，要么由商业宿主提供远程实现；不得声称 CE 自带分布式 VFS。

## 6. LLM / 向量接入

- `net.ooder.scene.spi.LlmProvider`（`scene-spi/.../spi/LlmProvider.java:22`）：`chat/chatAsync/chatStream/chatWithContext/getModelName/getProviderType/isAvailable`；`VectorStore`（同目录 L21）：`addVector(s)/search/deleteVector/clear/size/getProviderType`。
- CE 默认：`scene-engine/.../driver/tiny`（Ollama，compose 模板端口 `11434`）、`JsonVectorStore`/`InMemoryVectorStore`、`fallback/{InMemoryStorageProvider,NoOpVectorStore,MockLlmProvider}`。
- 企业网关/多模型路由属商业版；CE 侧只需实现同名 SPI，不改宿主。

## 7. 配置键速查

| 键 | 值/默认 | 来源 |
|---|---|---|
| `bpm.server.url` | bpm-server，如 `:5340` | `JDSPlugs.java:177` |
| `ooder.ids.server.url` | aiserver，如 `:9004`；回退 `bpm.server.url` | `JDSPlugs.java:192` |
| `ooder.northbound.base-url` | 空=本地模式；回落 `ooder.agent.service.url` | `BpmNorthboundProtocol.java:92` |
| `ooder.org.server.url` / `OODER_ORG_SERVER_URL` | 默认 `http://127.0.0.1:5332` | `OrgClient.java:51-55` |
| `org.server.url` / `ORG_SERVER_URL` | 管理侧，`/api/org/admin/**` | `OrgAdminRestClient.java:26-29` |
| `skill.center.url` | 缺失不装配 Bean | `SkillCenterProperties.java:17` |
| `skill.center.token` / `capabilities` | 按需 | `SkillCenterProperties.java:18,22` |
| `ooder.ce.fs.path` | `./data/ce-fs` | `CeFsBackend.java:33-35` |
| `ooder.vfs.client.url` / `ooder.vfsstore.url` | namenode / store，`registerExplicit` | `JDSInit.java:485-501` |
| `vfs.namenode.port` / `vfs.remote.enabled` | `5342` / true | `EarlyJDSConfigInitializer.java:104-111` |
| `scene.engine.vfs.processdef.enabled` | 本地流程定义开关 | `JsonProcessDefinitionRepository.java:49` |

## 8. 三种组合与验收门禁

| 组合 | 说明 | 当前状态 |
|---|---|---|
| 纯 CE reference | Tiny + CeFsBackend + JsonOrganizationServiceImpl + 本地定义 | 组件级 PASS；八步第 5 步运行时未执行 |
| 混合（推荐验证路径） | CE 容器 + 外部 org-server / Skill Center / VFS | 接口契约已对齐；未做端到端部署验证 |
| 商业宿主 | 全量 BPM/ORG/VFS/企业网关，CE 只作 SDK 与契约来源 | 商业版既有实现；本分支不改商业源码 |

发布门禁（沿用 `ce/reports/ce-5.1-open-source-test-report.md` §3/§4）：
- 允许：CE 分支迭代、文档、门禁留证；
- 禁止：创建 tag、发布 `5.1.0-ce` 构件/npm 包、宣称"5.1 CE 可独立部署"；
- 解除条件：CE 三服务部署、`ce/e2e/endpoints.json` 填实、八步运行时 8/8 PASS、VFS-CLOSURE 运行时验证通过。

## 9. 未决与诚实口径

1. **ORG 无现成桥接适配器**：`OrganizationService → OrgClient` 须由宿主实现，本文只给契约。
2. **compose 模板未接线**：`OODER_CE_SKILLCENTER_URL` / `OODER_CE_VFS_URL` 是占位符，不是 Spring 键，部署前必须映射到真实键。
3. **BPM 双地址不可合并**：IDS 与 BPM 设计面分节点，单地址必有一端 404（已由 `JDSPlugs` 注释实证）。
4. **A2A 编排模式 API 未在仓内找到实现**：仅在 BPM 控制器注释中出现 `/api/bpm/orchestration/resolve`，故本文不把它列为可用接入点。
5. **真实环境验证对象**：`ce/reports/ce-5.1-open-source-test-report.md` §4 的验证跑在同源修复后的商业版宿主上，不是 CE 发行包；`.cls=0` 与重复 ensure 420s 超时仍未闭合。
