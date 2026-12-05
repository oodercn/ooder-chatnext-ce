# Ooder 开源 5.1 审计说明：发布、套包与 ChatNext 5.1 消费

> 审计时间：2026-12-05 14:17 初版；18:18 更新发布结果；18:56 更新 ChatNext 5.1 坐标切换结果（Asia/Shanghai）
> 范围：CE 5.1 发布闭包（20 个构件 + 5 个父 POM）与主线 ChatNext 5.1（`ooder-pro` 宿主 + `shared/chatnext-shared` + 各域 `resources/chatnext` 业务包）
> 证据：Central Portal API、`repo1.maven.org` 在线探测、CE 镜像聚合构建、全仓 POM/Import 静态统计
> 口径：只写可复现的实测结果；未执行/未生效项明确标注

---

## 0. 结论摘要

1. **发布状态：已发布（PUBLISHED）。** 2026-12-05 18:08 上传、18:18 状态 `PUBLISHED`；deployment `4ca5634c-daef-40aa-8abc-f8541a478037`，25 构件/50 组件、0 错误；`repo1.maven.org` 全量核对 **110/110** 通过（5 父 POM 的 pom+asc；20 构件的 pom/jar/sources/javadoc/jar.asc）。
2. **套包能力：完整。** Tier A 共 20 个可发布构件 + 5 个父 POM，覆盖 Agent SDK、Skills、Skill Center、Scene 契约、Domain SPI/Workflow、注解与 VFS 参考实现；顶层公开类型合计 **2,574** 个。
3. **ChatNext 消费：已完成 `5.1.0-ce` 坐标切换（2026-12-05 18:56）。** 53 个业务 POM、96 处 CE 构件依赖统一指向 `5.1.0-ce`；新增宿主侧 `sdk-host-vfs-adapter`；`scene-engine` 与 `ooder-pro` 均完成 clean compile + install，依赖树中 CE 构件全部为 `5.1.0-ce`。
4. **7 个构件无产品消费**：`agent-sdk-spring-boot-starter`、`agent-sdk-cli`、`agent-sdk-cli-starter`、`agent-sdk-mcp`、`ooder-sc-testkit`、`vfs-ce-fs`、`vfs-standalone`，属 SDK 自助/测试/参考实现定位。
5. **外部消费与商业宿主消费均已证明。** 独立工程 `ce/smoke/consumer`（不继承任何 ooder POM）在全新空本地仓库下从 Central 下载 9 个 `net.ooder:*:5.1.0-ce` jar，`clean compile` + `exec:java` 输出 `SMOKE_OK`；ChatNext 5.1 已切换到 Central 坐标，不再是“仅源码反应堆消费”。
6. **剩余边界：** GitHub 双仓已推送（CE 独立仓 + 商业私有仓）；npm 包未发布；八步运行时未执行；`agent-sdk-core` 的 `service/storage/vfs` 包由商业宿主适配层补齐。

---

## 1. 发布状态

### 1.1 Central 上传与发布状态

| 项 | 结果 |
|---|---|
| 上传时间 | 2026-12-05 18:08:32（CST） |
| deploymentId | `4ca5634c-daef-40aa-8abc-f8541a478037` |
| 命名空间 | `net.ooder` |
| 构件/组件 | 25 个构件 / 50 个组件（pom + jar + asc） |
| 校验错误 | 0 |
| Portal 状态 | `PUBLISHED`（18:18:31） |
| repo1 可见性 | ✅ 全部 200（18:19 起） |
| 全量核对 | **110/110 通过**（pom/jar/sources/javadoc/asc） |

上传的 25 个坐标与 §2.1 清单一致（20 构件 + 5 父 POM）。上传前 14:17 首查为 25/25 `404`，属预期。

### 1.2 本地发布就绪度

| 项 | 结果 | 证据 |
|---|---|---|
| 镜像聚合构建 | ✅ 25 模块 `package` SUCCESS | `mvn -B -f .agent-dev/ce-mirror/pom.xml -Pcentral-release -DskipTests package` |
| 主构件 | ✅ 19 个 jar | `agent-sdk-core` / `llm-sdk` / `skills-framework` / `ooder-annotation` 等 |
| 源码/文档附件 | ✅ 19/19 `-sources.jar` + `-javadoc.jar` | 逐构件探测 |
| 发布元数据 | ✅ name/description/url/licenses/developers/scm 齐全 | `workflow` 已补；`ooder-domain-workflow` 声明 Apache-2.0 |
| 发布插件 | ✅ gpg/source/javadoc/central 覆盖全部 25 模块 | `workflow`/`ce`/`agent-sdk-mcp` 已注入 |
| Central 插件 | ✅ `central-publishing-maven-plugin:0.12.0`（支持 `tokenAuth`） | 全镜像统一 |
| 凭据 | ✅ `settings.xml` 中 `central` server 有 username/password | 未打印敏感值 |
| GPG | ✅ 私钥 `456E7D9E56E3B70F`（有效期至 2028-02-06） | `gpg --list-secret-keys` |
| 签名执行 | ✅ 25 模块全部签名成功 | 清理 gpg-agent 陈旧锁后完成（见 §1.3） |

> 注意：发布所需的镜像 POM 补丁已固化为 `_tools/ce-release-prepare.mjs`（幂等）；重建镜像后执行一次即可（见 §4）。

### 1.3 发布执行与根因（2026-12-05 18:00–18:08）

| 环节 | 结果 | 说明 |
|---|---|---|
| GPG 签名 | ✅ 通过 | 真实 `GNUPGHOME` 中清理 2026-02 遗留的 `gnupg_spawn_agent_sentinel.lock` 与 `pubring.kbx.lock` 后，gpg-agent 正常启动；私钥实为**无口令**，25 模块直接签名成功 |
| Central 连通 | ✅ 通过 | 17:5x 本机 DNS 故障（内网 DNS 超时、公网 DNS 53 被阻断）；临时 hosts 映射后恢复（HTTP 200） |
| 上传 | ✅ 成功 | 109.2 MB bundle；`Uploaded bundle successfully` |
| 校验 | ✅ 0 错误 | 25 构件 / 50 组件 |
| 发布 | ✅ PUBLISHED | `autoPublish=true`；18:18:31 完成发布，repo1 110/110 可见 |
| 离线模式 | ❌ 不可用 | `mvn -o` 时插件明确 `Goal publish requires online mode ... skipping` |

---

## 2. 5.1 套包功能与 API 支持

### 2.1 构件清单与 API 规模

统计口径：`src/main/java` 的 Java 文件数；公开类型为顶层 `public class/interface/enum/@interface/record` 去重计数。

| 构件 | 功能定位 | Java 文件 | 顶层公开类型 | 代表性 API |
|---|---|---:|---:|---|
| `ooder-annotation` | 注解、通用枚举/异常、UI 元数据 | 876 | 874 | `@Enumstype`、`@AttributeName`、`ComboInputType`、`CommonYesNoEnum`、`CommandEventEnums`、`JDSException` |
| `scene-bpm-contract` | BPM 枚举与元数据契约（无引擎实现） | 146 | 145 | `ActivityStatus`、`ProcessStatus`、`ActivityDefEnums`、`BpmField`、`BpmPanel`、`FormRightEnums` |
| `llm-sdk` | LLM 驱动、路由、NLP、上下文与配额 | 244 | 237 | `LlmService`、`UnifiedLlmService`、`LlmDriver`、`MultiLlmAdapterApi`、`NlpService`、`ContextTemplateApi` |
| `agent-sdk-core` | Agent 运行时与 SDK 核心 | 868 | 821 | `OoderSdk`、`OoderSDK`、`AgentFactory`、`SceneManager`、`CapRegistry`、`EventBus`、`StorageService`、`ProtocolHub` |
| `context-spi` | 六层上下文契约、地址与迭代算法 | 46 | 46 | `ContextAddress`、`ContextView`、`ContextBudget`、`PathBasedContextStorage`、`WriteSemantics` |
| `agent-sdk-spring-boot-starter` | Spring Boot 自动配置 | 2 | 2 | `OoderSdkAutoConfiguration`、`OoderSdkProperties` |
| `agent-sdk-cli` | 命令行入口与命令路由 | 58 | 58 | `CliCommand`、`CliRouter`、`CliParser`、`InteractiveCli`、`ExtensionRegistry` |
| `agent-sdk-cli-starter` | CLI 自动配置 | 2 | 2 | `OoderCliAutoConfiguration`、`OoderCliProperties` |
| `agent-sdk-mcp` | MCP 客户端（stdio / HTTP） | 6 | 6 | `McpClient`、`McpTransport`、`StdioMcpTransport`、`HttpMcpTransport`、`McpToolDescriptor` |
| `skills-framework` | 技能发现/安装/调用/包管理与同步 | 206 | 205 | `SkillRegistry`、`SkillPackageManager`、`SkillInvoker`、`SkillDefinition`、`SkillManifest`、`SkillMdParser` |
| `skill-spi` | 外部 LLM/组织/VFS 服务端口 | 7 | 7 | `LlmService`、`OrgService`、`VfsStorageService`、`LlmConfigDTO` |
| `ooder-sc-spi` | 技能中心端口契约 | 18 | 18 | `CatalogPort`、`ExecutionPort`、`DiscoveryPort`、`AddressResolverPort`、`AddressNotifyPort` |
| `ooder-sc-client` | 技能中心客户端与集群注册 | 45 | 44 | `DefaultSkillCenterClient`、`AbstractClusterJoinClient`、`SkillCenterSession`、`ApplySkillsRequest` |
| `ooder-sc-spring-boot-starter` | 技能中心自动配置 | 3 | 3 | `SkillCenterAutoConfiguration`、`SkillCenterLifecycle`、`SkillCenterProperties` |
| `ooder-sc-testkit` | 技能中心测试替身 | 1 | 1 | `FakeSkillCenterServer` |
| `scene-spi` | 场景/组织/模型/存储 SPI | 18 | 18 | `StorageProvider`、`OrganizationService`、`LlmProvider`、`SceneDataEngine`、`HttpClientProvider` |
| `ooder-domain-spi` | 领域只读端口与授权契约 | 72 | 72 | `AgentDomainPort`、`AuthzPort`、`BusinessFlowCatalog`、`BusinessResourceLoader`、`ArtifactRegistryPort` |
| `ooder-domain-workflow` | 流程表单/待办/路由视图契约（Apache-2.0） | 15 | 13 | `ProcessFormAPI`、`RouteToAPI`、`ActivityWorkListAPI`、`WorkList`、`ActivityInstView` |
| `vfs-ce-fs` | `StorageProvider` 本地 FS 参考实现 | 1 | 1 | `CeFsBackend` |
| `vfs-standalone` | 轻量 VFS HTTP 服务 | 1 | 1 | `CeFsHttpServer` |
| **合计** |  | **2,638** | **2,574** |  |

### 2.2 父 POM

| 父 POM | 作用 |
|---|---|
| `ooder-platform` | 平台聚合与统一插件/编译基线 |
| `agent-sdk` | Agent SDK 聚合与版本管理 |
| `workflow` | 流程域聚合（已补发布元数据） |
| `ooder-sc-sdk` | 技能中心 SDK 聚合 |
| `ooder-chatnext-ce` | CE 聚合（VFS 参考实现） |

### 2.3 API 能力域

| 能力域 | 构件 | 说明 |
|---|---|---|
| Agent 运行时 | `agent-sdk-core` | 场景/Agent/能力/事件/路由/协议/存储/Nexus |
| LLM 与 NLP | `llm-sdk` | 多模型路由、降级、配额、上下文模板、NLP |
| 上下文契约 | `context-spi` | 六层模型、地址、预算、合并/写语义 |
| 技能体系 | `skills-framework` + `skill-spi` | 发现/安装/调用/包管理/MD 技能/同步 |
| 技能中心 | `ooder-sc-spi` + `ooder-sc-client` + starter + testkit | 端口契约、客户端、自动配置、测试替身 |
| 场景契约 | `scene-spi` + `scene-bpm-contract` | 存储/组织/模型 SPI、BPM 枚举与元数据 |
| 领域契约 | `ooder-domain-spi` + `ooder-domain-workflow` | 只读端口、授权、流程表单/待办/路由 |
| 注解与通用类型 | `ooder-annotation` | 注解、枚举、异常、UI/表单元数据 |
| VFS 参考实现 | `vfs-ce-fs` + `vfs-standalone` | 单机 FS 后端与轻量 HTTP 面（reference only） |

### 2.4 已知 API 缺口

- `agent-sdk-core` 中直连生产 VFS 的 `net.ooder.sdk.service.storage.vfs`（`VfsManager` / `VfsSyncService` / `VfsPermission`）**不进 CE 构件**；宿主需改用 `scene-spi` 的 `StorageProvider` 接入（唯一外部消费方为闭源 `scene-engine`）。
- `vfs-core` 与 `scene-adapter-workflow` 仍在 Tier B：前者依赖未开源平台四件套，后者依赖闭源 `scene-engine`。

---

## 3. ChatNext 5.1 对开源 5.1 的消费情况

### 3.1 口径

- **ChatNext 5.1 宿主**：`ooder-pro`（Ooder RAD Studio，含 `static/shared/chatnext-base` 前端）。
- **前端**：`shared/chatnext-shared`、`@ooder/chatnext-min` 通过 HTTP 消费宿主 API，不直接依赖 Java 构件。
- **业务包**：各 `ooder-domain-*` / `ooder-biz-*` 的 `src/main/resources/chatnext`。
- 统计基于 `merge-to-main`（2026-12-05），排除 `.agent-dev`、`target`、`_build`、`_legacy`、`_deploy` 等副本目录。

### 3.2 `ooder-pro` 直接 POM 依赖（7/20）

| 构件 | 版本写法 | scope |
|---|---|---|
| `ooder-annotation` | `${ooder.version}` | compile |
| `ooder-domain-spi` | `${ooder.version}` | compile |
| `scene-bpm-contract` | `${ooder.version}` | compile |
| `agent-sdk-core` | `5.0.1` | compile |
| `ooder-sc-client` | `${ooder.version}` | compile |
| `skills-framework` | `${scene-engine.version}` | compile |
| `llm-sdk` | `${llm-sdk.version}` | compile |

### 3.3 `ooder-pro` 直接源码 import（10/20）

按 import 文件数排序：

| 构件 | import 文件数 |
|---|---:|
| `ooder-annotation` | 1,745 |
| `ooder-domain-spi` | 135 |
| `scene-bpm-contract` | 132 |
| `agent-sdk-core` | 85 |
| `scene-spi` | 65 |
| `llm-sdk` | 43 |
| `skills-framework` | 19 |
| `context-spi` | 13 |
| `ooder-sc-client` | 7 |
| `ooder-sc-spi` | 5 |

> `scene-spi`、`context-spi`、`ooder-sc-spi` 未在 `ooder-pro` POM 直接声明，经 `scene-engine` 传递获得。

### 3.4 经闭源 `scene-engine` 的传递消费

`ooder-pro` 直接依赖 `scene-engine`（闭源编排内核），后者对 CE 构件的 import 规模：

| 构件 | import 文件数 |
|---|---:|
| `scene-spi` | 228 |
| `agent-sdk-core` | 195 |
| `scene-bpm-contract` | 73 |
| `skills-framework` | 35 |
| `llm-sdk` | 33 |
| `context-spi` | 29 |
| `ooder-annotation` | 4 |
| `ooder-domain-spi` | 4 |

**含义**：ChatNext 对 CE 的消费有相当一部分是“经 scene-engine 的间接消费”；scene-engine 不开源，因此外部开发者无法用 CE 复现这条链路。

### 3.5 产品线消费矩阵

| 构件 | 产品消费方（示例） | 结论 |
|---|---|---|
| `ooder-annotation` | `ooder-pro`、`ood-plugs`、`ouc`、`aiserver`、`bpm-server` 等 35 个模块 | ✅ 广泛消费 |
| `scene-bpm-contract` | `ooder-pro`、`scene-engine`、`ooder-bpm-core`、`scene-adapter-*` | ✅ |
| `llm-sdk` | `ooder-pro`、`scene-engine`、`ooder-agent-service`、`ooder-biz-finance/patent` | ✅ |
| `agent-sdk-core` | `ooder-pro`、`scene-engine`、`aiserver`、`bpm-server`、`ooder-bpm-core`、`ooder-biz-*` | ✅ |
| `context-spi` | `scene-engine`、`scene-adapter-vfs` | ✅（仅间接） |
| `skills-framework` | `ooder-pro`、`scene-engine`、`aiserver`、`bpm-server`、`skill-center` | ✅ |
| `skill-spi` | `aiserver`、`bpm-server`、`ooder-bpm-core`、`vfs-core` | ✅ |
| `ooder-sc-spi` | `console-ai`、`ooder-sc-client` | ✅ |
| `ooder-sc-client` | `ooder-pro`、`skill-center`、`im-ai`、`lucene-server`、`ooder-agent-service` 等 12 个 | ✅ |
| `ooder-sc-spring-boot-starter` | `ooder-codeagent` | ✅（单点） |
| `scene-spi` | `scene-engine`、`scene-adapter-config-http`、`scene-adapter-org-msg` | ✅ |
| `ooder-domain-spi` | `ooder-pro`、`scene-engine`、`org-server`、`ood-plugs`、`ooder-biz-*` 等 14 个 | ✅ |
| `ooder-domain-workflow` | `workflow/ooder-biz-workflow` | ✅（单点） |
| `agent-sdk-spring-boot-starter` | 无 | ❌ 未消费 |
| `agent-sdk-cli` | 仅 SDK 内部 `agent-sdk-cli-starter` | ❌ 无产品消费 |
| `agent-sdk-cli-starter` | 无 | ❌ 未消费 |
| `agent-sdk-mcp` | 无 | ❌ 未消费 |
| `ooder-sc-testkit` | 仅 SDK 测试 | ❌ 无产品消费 |
| `vfs-ce-fs` | 无 | ❌ 参考实现 |
| `vfs-standalone` | 无 | ❌ 参考实现 |

**汇总**：产品线消费 **13/20**；ChatNext 直接消费 **7/20（POM）/ 10/20（import）**；无产品消费 **7/20**。

### 3.6 版本对齐结果（2026-12-05 18:56 完成切换）

- 业务 POM 中 CE 构件引用：**53 个 POM / 96 处版本** 统一为 `5.1.0-ce`；根 POM 仅新增模块声明，不参与坐标替换。
- 未改动的版本：非 CE 平台模块保持 `5.0.0`（如 `ooder-vfs-web`、`ooder-common-client`、`ooder-config`、`ooder-workflow`）；闭源 `scene-engine` 保持 `5.0.1`。
- Provider 模块（`agent-sdk/**`、`scene-spi`、`scene-bpm-contract`、`ooder-common/ooder-annotation`、`ooder-sc-sdk/**`、`ooder-domain-spi`、`workflow/ooder-domain-workflow`）不参与替换，其发布件由 CE 镜像产出。
- `ooder-pro` 依赖树核对：`agent-sdk-core` / `llm-sdk` / `skills-framework` / `context-spi` / `skill-spi` / `scene-spi` / `scene-bpm-contract` / `ooder-annotation` / `ooder-domain-spi` / `ooder-sc-client` / `ooder-sc-spi` 全部为 `5.1.0-ce`；`scene-engine` 为 `5.0.1`。
- 结论：ChatNext 5.1 已从**同仓源码反应堆消费**切换为**Central 发布坐标消费**。

### 3.7 消费层级

| 层级 | 定义 | 当前状态 |
|---|---|---|
| L0 源码反应堆 | 同一仓内以模块依赖编译 | ✅ 已满足 |
| L1 发布坐标 | POM 依赖 `net.ooder:*:5.1.0-ce`（来自 Central） | ✅ 53 个 POM / 96 处 |
| L2 外部消费证明 | 独立工程从 Central 拉取并编译/运行 | ✅ `SMOKE_OK` |
| L3 商业宿主切换 | ChatNext 5.1 按 CE 坐标构建并核对依赖树 | ✅ clean compile + install |

---

## 4. 差距与建议

### P0：确认发布结果（已完成）
1. ✅ 上传成功、Portal `PUBLISHED`、`repo1` 全量核对 110/110 通过。
2. ✅ 25 个坐标全部 200（含 sources/javadoc/asc）。
3. ✅ GPG 签名已修复（陈旧锁清理），无需再手工解锁。

### P1：补齐“已发布坐标消费”证明（已完成）
- ✅ 独立工程 `ce/smoke/consumer`（不继承任何 ooder POM），依赖 7 个 `5.1.0-ce` 构件。
- ✅ 全新空仓库 `-Dmaven.repo.local=.m2-fresh` 从 Central 下载 9 个 `net.ooder` jar（含传递依赖）。
- ✅ `clean compile` + `exec:java` 输出 `SMOKE_OK`（注解、BPM 契约、上下文地址、StorageProvider、SDK 类型）。
- ✅ ChatNext 5.1 完成坐标切换：53 个业务 POM / 96 处依赖指向 `5.1.0-ce`，`scene-engine` + `ooder-pro` clean compile / install 通过；提交 `085e4f77c2` 已推送 `origin/merge-to-main`。
- 备注：若本机 `settings.xml` 配置阿里云镜像，新发布构件可能尚未同步；用不带镜像的 settings 直连 `repo.maven.apache.org`。

### P1：明确 7 个未消费构件的定位
- `agent-sdk-spring-boot-starter` / `agent-sdk-cli(-starter)` / `agent-sdk-mcp`：SDK 自助能力，建议在 README 标注“非 ChatNext 运行时依赖”。
- `ooder-sc-testkit`：测试替身，标注 test-only。
- `vfs-ce-fs` / `vfs-standalone`：reference only，不作为生产依赖。

### P2：发布可复现性（已落地）
- ✅ 新增 `_tools/ce-release-prepare.mjs`：在镜像生成后补齐发布插件/元数据/签名参数，并将 central-publishing 统一为 `0.12.0`；脚本幂等，重复执行无副作用。
- ✅ 已验证：全新探针镜像（`--out=.agent-dev/ce-mirror-probe`）经 prepare 后，25 模块 `-Pcentral-release package` BUILD SUCCESS；`vfs-ce-fs` 的 effective POM 确认 gpg/source/javadoc/central 四项齐全。
- 后续可选：把 prepare 规则进一步声明化到 `publish-closure.json`（当前脚本内常量已与清单口径一致）。

### P2：API 完整性
- `agent-sdk-core` 的 `service/storage/vfs` 包被剔除，宿主需使用 `scene-spi.StorageProvider`；商业侧已用 `sdk-host-vfs-adapter` 以相同 FQN 补齐三件套（见 §6.2），后续建议逐步迁移到 `StorageProvider`。
- `scene-engine` 闭源导致 ChatNext 的间接消费无法被外部复现；CE 文档应把“哪些能力必须由宿主实现”列清楚。

---

## 5. 证据与复现命令

### 5.1 中央仓库探测
```powershell
$arts = @('ooder-platform','agent-sdk','workflow','ooder-sc-sdk','ooder-chatnext-ce',
 'ooder-annotation','scene-bpm-contract','llm-sdk','agent-sdk-core','context-spi',
 'agent-sdk-spring-boot-starter','agent-sdk-cli','agent-sdk-cli-starter','agent-sdk-mcp',
 'skills-framework','skill-spi','ooder-sc-spi','ooder-sc-client','ooder-sc-spring-boot-starter',
 'ooder-sc-testkit','scene-spi','ooder-domain-spi','ooder-domain-workflow','vfs-ce-fs','vfs-standalone')
foreach ($a in $arts) {
  $u = "https://repo1.maven.org/maven2/net/ooder/$a/5.1.0-ce/$a-5.1.0-ce.pom"
  "{0} -> {1}" -f $a, (& curl.exe -s -o NUL -w "%{http_code}" --max-time 15 $u)
}
```
> 注：2026-12-05 17:5x 本机 DNS 故障时，曾临时在 `C:\Windows\System32\drivers\etc\hosts` 增加
> `104.18.24.105 central.sonatype.com` 以完成上传；发布完成后已移除该临时条目。

### 5.2 套包构建与发布
```powershell
# 构建（离线可验证 sources/javadoc）
mvn -o -B -f .agent-dev/ce-mirror/pom.xml -Pcentral-release -DskipTests `
  -Dgpg.skip=true -Dmaven.source.skip=false -Dmaven.javadoc.skip=false package

# 发布（必须在线；离线会被 central-publishing 跳过）
mvn -B -s D:\maven\.m2\settings.xml -f .agent-dev/ce-mirror/pom.xml -Pcentral-release `
  -Dgpg.skip=false -DskipTests -Dmaven.source.skip=false -Dmaven.javadoc.skip=false deploy
```
> 签名前置：确保 `%APPDATA%\gnupg` 中没有陈旧的 `S.gpg-agent*` 与 `*.lock`；
> 否则 gpg-agent 无法启动，表现为 `No pinentry` / `IPC connect call failed`。

### 5.3 消费统计
- POM：解析所有 `<dependency>` 块中 `net.ooder` 坐标，排除 `.agent-dev`、`_build`、`_legacy`、`_deploy`、`target`。
- Import：统计 `import net.ooder.<prefix>` 的文件数，按前缀映射到构件。

### 5.5 独立消费冒烟
```bash
# 常规
mvn -B -f ce/smoke/consumer/pom.xml clean compile
mvn -B -f ce/smoke/consumer/pom.xml exec:java

# 严格验证：全新空本地仓库，强制从 Central 下载
mvn -B -Dmaven.repo.local=.m2-fresh -f ce/smoke/consumer/pom.xml clean compile
mvn -B -Dmaven.repo.local=.m2-fresh -f ce/smoke/consumer/pom.xml exec:java
```

### 5.6 关键文件
- 发布闭包：`ce\manifest\publish-closure.json`
- 候选清单：`_tools\ce-mirror-build.mjs`
- 门禁报告：`ce\reports\ce-sync-gate-mirror-report.json`
- 本报告：`ce\reports\ce-5.1-publish-and-consumption-report-20261205.md`

---

## 6. ChatNext 5.1 坐标切换审计（2026-12-05 18:56）

### 6.1 切换范围与架构变化

| 项 | 切换前 | 切换后 |
|---|---|---|
| 业务 POM 引用 `5.1.0-ce` | 0 处 | 53 个 POM / 96 处 |
| `agent-sdk-core` | 5.0.1（本地反应堆 / 旧坐标） | `5.1.0-ce`（Central） |
| VFS 三件套 | 随商业 `agent-sdk-core` 源码提供 | CE 剔除，宿主 `sdk-host-vfs-adapter` 同包名补齐 |
| `scene-engine` | 5.0.1，依赖 5.0.x CE 构件 | 5.0.1，依赖 `5.1.0-ce` |
| `ooder-pro`（ChatNext 宿主） | 依赖 5.0.x | 依赖 `5.1.0-ce` |
| 非 CE 平台模块 | 5.0.0 | 5.0.0（不变） |

```text
ce/5.1 源 --镜像/门禁--> 25 模块 5.1.0-ce --Central--> 独立消费工程 (SMOKE_OK)
                                                   └--> ChatNext 5.1 (merge-to-main)
                                                          ├─ POM 统一 5.1.0-ce
                                                          └─ sdk-host-vfs-adapter
                                                             (VfsManager / VfsSyncService / VfsPermission)
```

### 6.2 宿主 VFS 适配

CE `agent-sdk-core` 不包含 `net.ooder.sdk.service.storage.vfs`（`VfsManager` / `VfsSyncService` / `VfsPermission`），唯一外部消费方是闭源 `scene-engine`。切换后新增商业侧模块 `sdk-host-vfs-adapter`（version `5.0.0`），以**相同 FQN** 提供三件套：

- 依赖：`agent-sdk-core:5.1.0-ce`（`SyncEvent` / `SyncListener`）、`ooder-vfs-web:5.0.0`（`CtVfsFactory` / `CtVfsService`）、`ooder-common-client:5.0.0`（`FileInfo` / `Folder`）、`ooder-annotation:5.1.0-ce`（`JDSException`）、`slf4j-api`。
- 源码：3 个类原样迁移，不修改包名与签名；`scene-engine` 以 `5.0.0` 依赖引入。
- 理由：避免为了 VFS 三个类把商业 `agent-sdk-core:5.0.1` 拉回 classpath，造成 `5.0.1` 与 `5.1.0-ce` 混用。

### 6.3 验证证据

| 检查 | 命令 | 结果 |
|---|---|---|
| 适配模块 | `mvn -o -B -pl sdk-host-vfs-adapter -am -DskipTests install` | BUILD SUCCESS（3 源文件） |
| 引擎 | `mvn -o -B -pl scene-engine -am -DskipTests clean compile` | BUILD SUCCESS（1299 源文件） |
| ChatNext | `mvn -o -B -pl ooder-pro -am -DskipTests clean compile` | BUILD SUCCESS（45 模块） |
| 安装 | `mvn -o -B -pl ooder-pro -am -DskipTests install` | BUILD SUCCESS |
| 依赖树 | `mvn -o -B -pl ooder-pro -am dependency:tree -Dverbose` | CE 构件全部 `5.1.0-ce`，无 5.0.x 残留 |
| 提交 | `085e4f77c2`（`merge-to-main`） | 已推送 `origin/merge-to-main` |

### 6.4 ChatNext 5.1 实测截图

> 截图来自 2026-12-03 ChatNext 5.1 回归测试（真实浏览器会话）；2026-12-05 的坐标切换以 clean compile / install / 依赖树验证，未在切换后重跑 UI 回归。两类证据边界分开标注。

| 截图 | 说明 |
|---|---|
| `ce/audit/screenshots/chatnext-5.1-designer-flow.png` | 设计师完整管线 0/6，Architect 模式开始执行 |
| `ce/audit/screenshots/chatnext-5.1-architect.png` | TreeGrid + Dialog 方案推理与任务归档 |
| `ce/audit/screenshots/chatnext-5.1-approval.png` | “最终审批”节点通过，流程继续执行；并行 4 子任务归档 |
| `ce/audit/screenshots/chatnext-5.1-ordermgmt.png` | 订单管理系统页面生成过程（TreeGrid + Dialog + Form） |

### 6.5 切换后残余边界

- **GitHub 双仓已推送**：CE 独立仓 `https://github.com/oodercn/ooder-chatnext-ce`（`main`）；商业私有仓 `https://github.com/oodercn/studio`（`merge-to-main` / `ce/5.1`）。原推送失败根因为本地 clone 为 shallow（`.git/shallow` 边界 `dee42236`），已 `git fetch --unshallow origin` 解除。
- **UI 回归未在切换后重跑**：编译、安装、依赖树已通过；如作为发布门禁，需补一次运行时回归。
- **npm 包未发布**：`5.1.0-ce` Maven 构件与 CE 独立仓已发布，前端 npm 包尚未发布。
- **八步运行时未执行**：`ce-agent` / `ollama` 未就绪，`endpoints.json` 为空。
- **非 CE 平台模块保持 5.0.0**：未发布 `5.1.0-ce` 坐标，这是有意边界，不是遗漏。
