# Ooder ChatNext 5.1 CE 开源版本测试报告

> 日期：2026-12-03 · 分支：`ce/5.1` · 结论口径：**只写实测，未执行项明确标注**。

> **状态更新（2026-12-05）**：本报告为 2026-12-03 的历史快照。此后已完成：Central 发布（25 构件 / 50 组件，PUBLISHED，repo1 110/110）、GitHub 双仓推送、ChatNext 5.1 切换到 `5.1.0-ce`。以下历史状态（如“未发布 / 未推送 / NOT_READY”）不再代表当前状态；当前状态见 `ce-5.1-publish-and-consumption-report-20261205.md` 与 `ce/README.md`。

## 0. 环境

| 项 | 值 |
|---|---|
| 分支 | `ce/5.1`（从 `main@1e23636d7` 创建，`main` 未改动、未推送） |
| JDK | Temurin 25.0.4.1（`Temurin 25.0.4.1`） |
| Maven | 3.9.16（离线 `-o`） |
| Node | v20.19.4 |
| 镜像产物 | `.agent-dev/ce-mirror/`（本地 exclude 忽略，不入库） |
| 真实环境 | 教育外网 `外部测试环境（已脱敏）`（完整 VFS + MySQL），Playwright 浏览器取证；验证对象为同源修复后的商业版宿主，非 CE 发行包 |

## 1. 测试结果总表

| # | 项目 | 命令 | 结果 | 证据 |
|---|---|---|---|---|
| 1 | 脚本语法 | `node --check` ×3 | ✅ PASS | `SYNTAX=PASS` |
| 2 | 构建脚本语法 | `node --check _tools/ce-mirror-build.mjs` | ✅ PASS | 同上 |
| 3 | CE 镜像构建 | `node _tools/ce-mirror-build.mjs` | ✅ PASS | 复制 2101 文件、变更 24；规则命中 W1=3/W2=41/W3=15/W4=37/L1=1/V1=7/V2=1 |
| 4 | **镜像同步门禁** | `node _tools/ce-sync-gate.mjs --mirror=.agent-dev/ce-mirror` | ✅ **FAIL=0 WARN=2 PASS=30** | `ce/reports/ce-sync-gate-mirror-report.json` |
| 5 | 内部源码门禁 | `node _tools/ce-sync-gate.mjs` | ⚠️ FAIL=1 WARN=3 PASS=28 | G1 行业词 86 处，**预期**（不改商业版，只在镜像裁剪） |
| 6 | 八步闭环静态预检 | `node ce/e2e/ce-eight-step.mjs --preflight` | ✅ 8/8 PASS | `ce/reports/ce-eight-step-report.json` |
| 7 | 八步运行时验收 | `node ce/e2e/ce-eight-step.mjs --url=<base>` | ⏭ **未执行**：CE 未部署，`endpoints.json` 全空 → 8/8 SKIP，`READY=NOT_READY` | 同上报告 |
| 8 | A/B/C 分层门禁 | `node _tools/domain-policy-gate.mjs --range=main..ce/5.1` | ✅ PASS（G1–G5 全过，改动 21 条目） | 控制台输出 |
| 9 | CE-FS 编译 | `mvn -o -f ce/vfs/vfs-ce-fs/pom.xml test-compile` | ✅ PASS | `BUILD SUCCESS` 1.7s |
| 10 | CE-FS 冒烟 | `java -cp ... CeFsBackendSmokeTest` | ✅ 6/6 PASS | providerType / exists / get / getAll / remove / clear |
| 11 | CE-FS 依赖闭包 | `mvn -o -f ... dependency:tree` | ✅ 仅 2 项 | `net.ooder:scene-spi:5.0.0`、`org.slf4j:slf4j-api:2.0.17`；无 scene-engine/vfs-core/平台模块 |
| 12 | Surefire 单测 | `mvn -o -f ... test` | ⚠️ 未能执行 | 离线缺 `surefire-junit3:3.5.4`；已用无 JUnit 的 main 冒烟替代并通过 |
| 13 | Maven Central / npm 发布 | — | ⏭ 未执行 | 发布门禁未全通，禁止发布不可撤回版本 |
| 14 | docker compose 三服务 | — | ⏭ 未执行 | 仅有模板 `ce/deploy/docker-compose.template.yml`，镜像/端口待 CE 建仓后填实 |

## 2. 关键判定说明

### 2.1 为什么镜像门禁 PASS 而内部门禁 FAIL

`ce-sync-gate` 的 G1/G4/G5 在 `--mirror` 模式扫**镜像产物**，G2/G3/隔离检查仍扫内部仓。
内部源码保留 86 处行业词硬命中（`scene-bpm-contract` 财务流程枚举、`ooder-domain-spi` finance/ledger/dingtalk 注释等），
镜像构建时由 `scrub-rules.json` 做 96 次文案替换后归零。**词表未放宽**，报告记录了扫描源，避免"验错对象"。

### 2.2 版本与坐标

- 镜像内 README/QUICK_START 已统一为 5.1.0（V1=7 次、V2=1 次替换）；内部文件保持原样。
- 发布坐标 `5.1.0-ce`，内部 `agent-sdk-mcp=5.1.0-SNAPSHOT` 未冲突；门禁 C PASS，并保留同号 SNAPSHOT 告警。

### 2.3 CE-FS 能力边界

`CeFsBackend` 实现 `StorageProvider` 的 get/put/remove/getAll/exists/clear 与 `getProviderType="ce-fs"`，
值要求 `Serializable`（JDK 对象序列化），单进程 synchronized、无 HA/副本/鉴权，明确 `reference only, not for production`。
这是"能跑通八步第 5 步"的最小承接实现，不是生产 VFS。

## 3. 发布门禁结论

```
组件级测试：PASS（镜像门禁 0 FAIL、分层门禁 PASS、CE-FS 编译+冒烟+闭包 PASS）
真实环境链路：VERIFIED（同源修复版宿主；ensure / buildView / 浏览器 T1–T6；.cls=0 未闭合）
全量发布门禁：NOT_READY —— 八步运行时 8/8 未执行，docker compose 三服务未部署
```

允许：继续在 CE 分支迭代、写文档、准备 CI、推送 CE 分支留证。
禁止：创建 tag、发布 Maven Central/npm 构件、对外宣称"5.1 CE 可独立部署"。

## 4. 真实环境验证与部署测试（教育外网）

> 验证对象说明：部署的是**同源修复后的商业版宿主**（`Studio.jar`），用于证明 CE 计划共享的链路在真实 VFS 环境中成立；CE 发行包尚未部署，不能据此宣称 CE 已发布。对外宣发版见 `ce/blog/chatnext-5.1-ce.html` §5。

### 4.1 环境与部署前置修复

| 项 | 实测值 |
|---|---|
| 实例 | `http://外部测试环境（已脱敏）`（完整 VFS + MySQL）；部署通道 SSH `23233` |
| 登录 | 入口为根路径 `/`；`/login.html` 在该实例不存在（404）；账号 `user1/123456` |
| 取证 | Playwright 驱动浏览器，接口回读 + 逐屏截图 |

部署前修掉三处"看起来通、实际断"的问题：

1. `ProjectBootstrapService.resolveEngineService()` 原先依赖 `@Autowired(required=false) EngineService`，运行时恒为 null，`ensure` 的 VFS 段永远 `SKIP`；改为优先 `EngineFactory.getAdminESDClient()`，且只缓存 `space != null` 的实例。
2. `/actuator/health` UP 早于引擎异步初始化完成；部署后等待日志 `[initFactory] completed` 再发 `ensure`。
3. `buildView` 500 的根因是本地 Maven 仓库中的 `ouc-core` 旧类（源码已有 `C2UFactory.nullSafeChrome`）；执行 `mvn -pl :ouc-core install` 后重打 `Studio.jar`，备份现网包再上传，500 → 200。

### 4.2 用例与结果

| 用例 | 操作 | 结果 | 截图 |
|---|---|---|---|
| T1 健康检查 | 打开 `/actuator/health` | ✅ UP | 已移除 |
| T2 工程清单 | GET 工程清单 API | ✅ 返回 dsm 工程 | 已移除 |
| T3 登录页 | 打开实例根路径，定位账号/密码/登录按钮 | ✅ 可达 | 已移除 |
| T4 工作台 | user1 登录进入工作台 | ✅ 独立应用与流程工作台可见 | 已移除 |
| T5 流程设计器 | 打开 `/bpm-workbench.html` | ✅ 画布加载真实流程（财务总监审批 / 财务审核 / HR 备案） | 已移除 |
| T6 流程树 | GET 流程树端点 | ✅ 200，节点可读 | 已移除 |
| A1 DSM ensure | POST `/api/studio/projects/dsm/ensure` | ✅ VFS userspace/versionspace/export 三件套 CREATED，Maven layout=true | — |
| A2 buildView | 调用视图构建 | ✅ 500 → 200（修复后） | — |
| A3 `.cls` 产物 | 回读产物目录 | ⚠️ 仍为 0，断点未闭合 | — |

截图原件已于 2026-12-04 从仓库移除（避免把商业实例页面当作 CE 证据）；当前博文截图全部为 `ce/audit/screenshots/ce-0*.png`（CE 本地验收台）。

### 4.3 未闭合项（不伪造通过）

- `.cls=0`：`APIConfig.packageName` 是 URL 路径段而非 Java 包名，ClassPool/Javassist 通路未产出 dsm config，日志有 `javassist.NotFoundException`。
- 重复 `ensure` 一次出现 420s 超时，未取线程栈，原因未定位。
- 八步运行时仍 8/8 SKIP：本验证跑在商业版宿主上，CE 三服务未部署、`ce/e2e/endpoints.json` 为空。

## 5. 全新克隆工程完整复测与深度审计（2026-12-03）

> 目的：排除"在原工作区跑通但换环境不成立"的假成功。工程 `E:\github\a2ui-ce-fresh` 由远端 `https://gitee.com/ooderCN/studio.git` **完整 clone**（19,990 文件），
> 检出 `ce/5.1` 并与 `origin/ce/5.1@3a672c90c` 对齐；JDK 25.0.4.1 + Maven 3.9.16（离线）+ Node v24.19.0。
> 原始日志：`ce/reports/fresh/logs/`（15 份）；结构化报告：`ce/reports/fresh/`。

### 5.1 测试项逐项结果（退出码以 `cmd /v:on` 的 `!errorlevel!` 实测）

| # | 测试项 | 命令 | 退出码 | 判定 | 证据 |
|---|---|---|---|---|---|
| 1 | 完整克隆与分支一致性 | `git clone … && git checkout -b ce/5.1 --track origin/ce/5.1` | 0 | ✅ PASS | `HEAD == origin/ce/5.1 == 3a672c90c`，19,990 文件 |
| 2 | 脚本语法（4 个） | `node --check`（mirror-build / sync-gate / domain-gate / eight-step） | 0 | ✅ PASS | `SYNTAX_EXIT=0` |
| 3 | CE-FS 全新干净编译 | `mvn -o -B -f ce/vfs/vfs-ce-fs/pom.xml clean test-compile` | 0 | ✅ PASS | `fresh-cefs-build.log`，`BUILD SUCCESS` 9.331s |
| 4 | CE-FS 字节码核验 | `javap -cp target/classes net.ooder.ce.fs.CeFsBackend` | 0 | ✅ PASS | `fresh-javap.log`：`implements StorageProvider`，class 9,366 B，时间 18:41:55 |
| 5 | CE-FS 冒烟（真断言） | `java -cp … CeFsBackendSmokeTest` | 0 | ✅ PASS | `fresh-cefs-smoke.log`：6/6 PASS + `CEFS_SMOKE=PASS` |
| 6 | 依赖闭包 | `mvn -o … dependency:tree` | 0 | ✅ PASS | `fresh-dependency-tree.log`：仅 `scene-spi:5.0.0` + `slf4j-api:2.0.17` |
| 7 | Surefire 单测 | `mvn -o … test` | **1** | ❌ FAIL（环境阻断） | `fresh-cefs-mvn-test.log`：离线缺 `surefire-junit3:3.5.4`；**不得改用冒烟结果冒充单测通过** |
| 8 | CE 镜像构建 | `node _tools/ce-mirror-build.mjs` | 0 | ✅ PASS | `fresh-mirror-build.log`：copied=2101 changed=24，W1=3/W2=41/W3=15/W4=37/L1=1/V1=7/V2=1，无 UNUSED |
| 9 | 镜像门禁（修复前） | `node _tools/ce-sync-gate.mjs --mirror=…` | 1 | ⚠️ 假阳性 | `fresh-gate-mirror.log`：FAIL=1（W 分支隔离），见 A1 |
| 10 | 镜像门禁（修复后） | 同上 | 0 | ✅ PASS | `ce/reports/ce-sync-gate-mirror-report.json`：FAIL=0 WARN=2 PASS=30 |
| 11 | 内部源码门禁（修复后） | `node _tools/ce-sync-gate.mjs` | 1 | ✅ 预期 FAIL | `fresh-gate-internal-final.log`：FAIL=1（G1 硬词 86）、WARN=3、PASS=28 |
| 12 | 分层门禁（可变基线） | `node _tools/domain-policy-gate.mjs --range=main..ce/5.1` | 0 | ⚠️ 口径漂移 | 扫描 87 条目（含本地 main 落后的 7 个商业提交），见 A2 |
| 13 | 分层门禁（固定基线） | `… --range=1e23636d7…..ce/5.1` | 0 | ✅ PASS | `fresh-domain-gate-pinned.log`：扫描 34 条目，G1–G5 全过 |
| 14 | 八步静态预检 | `node ce/e2e/ce-eight-step.mjs --preflight` | 0 | ✅ PASS（仅静态） | `fresh-eight-step-final.log`：preflight 8/8、runtime 0/8、skip=8、`READY=NOT_READY` |
| 15 | 八步运行时 | `--url=<base>`（未部署） | — | ⏭ SKIP | `ce/e2e/endpoints.json` 8 项 path 全空；不伪造通过 |
| 16 | 白名单核心契约模块全新编译 | `mvn -o -B -pl scene-spi,ooder-domain-spi,scene-bpm-contract -am clean test-compile -DskipTests` | 0 | ✅ PASS | `fresh-core-modules-build.log`：Reactor 5 模块全 SUCCESS，01:03 min |
| 17 | Surefire 单测（修复后） | `mvn -o -B -f ce/vfs/vfs-ce-fs/pom.xml clean test` | 0 | ✅ PASS | `fresh-cefs-junit.log`：`Tests run: 6, Failures: 0, Errors: 0`，`BUILD SUCCESS` |
| 18 | 八步静态预检（内容断言） | `node ce/e2e/ce-eight-step.mjs --preflight` | 0 | ✅ PASS（仍非运行时） | `fresh-eight-step-content.log`：8/8，每步含文件+内容断言；runtime 8/8 SKIP |
| 19 | 分层门禁（默认固定基线） | `node _tools/domain-policy-gate.mjs` | 0 | ✅ PASS | `fresh-domain-gate-default.log`：区间 `baseCommit..HEAD`，56 条目 G1–G5 全过 |
| 20 | CE 镜像布局（source-subset） | `node _tools/ce-mirror-build.mjs --out=.agent-dev/ce-mirror-v3` | 0 | ✅ PASS | `fresh-mirror-build-v3.log`：copied=2101；`drivers/tiny` 4 文件、`drivers/workflow` 19 文件、`chatnext-min` 72 文件 |
| 21 | 镜像门禁（CE 布局） | `node _tools/ce-sync-gate.mjs --mirror=.agent-dev/ce-mirror-v3` | 0 | ✅ PASS | `ce/reports/fresh/ce-sync-gate-mirror-v3.json`：FAIL=0 WARN=2 PASS=30 |

**总账**：修复后真实 FAIL 0 项；历史 FAIL 1 项（Surefire 环境阻断，已修）；修复前假阳性 1 项（W 门基线，已修）；静态 PASS 但非功能证明 1 组（八步 preflight，已加内容断言并维持"非运行时"口径）；运行时 8/8 仍未执行。

### 5.2 深度审计发现（避免"加成功"/误判通过）

**A1 · 同步门禁基线用可变 ref，导致跨环境假阳性（已修）**
`ce-sync-gate.mjs` 原用 `baseRef=main` 解析基线。原工作区本地 `main` 领先远端 7 个商业提交，CE 从该本地提交分叉；新克隆的 `main` 等于 `origin/main`（落后 7 提交），于是 `git diff main..HEAD` 把 RAD/form/codegen/knowledge 等商业改动算作"CE 分支越界"，W 门假 FAIL（证据：`fresh-gate-mirror.log` FAIL=1、`ce/reports/fresh/ce-sync-gate-mirror-report.json` evidence 列表）。
修复：优先取 `ce/manifest/sync-manifest.json` 的 `baseCommit=1e23636d79f8c6c408be047f72a5b67d5159c2f6`，报告新增 `baseRef/baseCommit` 字段。复跑镜像门 FAIL=0、内部门禁只剩预期 G1 FAIL=86。**教训：门禁报告必须记录实际基线对象，否则"验错对象"。**

**A2 · 分层门禁区间同样受可变基线影响（已修）**
`--range=main..ce/5.1` 在新克隆扫 87 条目、固定基线扫 34 条目，两者都 PASS 但**被测量不同**。已把 `domain-policy-gate.mjs` 的默认区间改为读取 `sync-manifest.baseCommit`（显式 `--range` 仍优先），复跑默认命令扫描 56 条目并 PASS；`ce/README.md` 保留固定基线示例。

**A3 · 八步 `preflight=8/8` 从"仅存在性"升级为"文件+内容断言"（已修，但仍非运行时）**
`ce/e2e/ce-eight-step.mjs` 原仅 `fs.existsSync`；现已为 8 步各加 1 条内容断言（如 `SkillCard` 类声明、`CeFsBackend implements StorageProvider`、`events.contract.json` 含 `channels`/`flow_completed`、compose 含三服务），并把 `CeFsBackend.java` 纳入第 5 步证据。**内容断言仍不等于功能可用**；运行时全 SKIP、`READY=NOT_READY`，禁止把 8/8 静态预检写成八步通过。

**A4 · 冒烟测试是真断言，不是打印式假 PASS（已核验）**
`CeFsBackendSmokeTest.java:41-44` 的 `check()` 失败即抛 `AssertionError`，6 个断言逐项输出；`mvn test` 失败时也未用该冒烟替代判定，而是单列为环境阻断。

**A5 · 门禁脚本失败语义已核验**
`ce-sync-gate.mjs:294` 仅在 `counts.FAIL` 或 `--strict && counts.WARN` 时 `exit 1`；`ce-mirror-build.mjs:108-110` 对未命中规则直接阻断。镜像门 FAIL=0 但 WARN=2 退出 0 是设计口径，不是漏判。

**A6 · 编译副作用污染工作区，已阻断入库**
核心模块 clean 编译触发生成器把 `ooder-pro/.../ActionConfigEnums.js` 的 `Generated at` 从 `Dec 02 10:07:35` 改为 `Dec 03 18:47:06`，内容仅时间戳。该文件属商业版，已 `git checkout --` 还原且未加入提交；提交仅包含 `ce/**` 与 `_tools/ce-*`。这也说明同步门禁 W 必须在**干净工作区**上跑，否则构建残留会造成误判。

**A7 · compose 模板占位符不是真实配置键（已修）**
`ce/deploy/docker-compose.template.yml` 原用 `OODER_CE_SKILLCENTER_URL` / `OODER_CE_VFS_URL`，二者不是 `SkillCenterProperties` / `CeFsBackend` 读取的键。已改为 `SKILL_CENTER_URL`（Spring relaxed binding → `skill.center.url`）与 `JAVA_TOOL_OPTIONS: -Dooder.ce.fs.path=/data/ce-fs`（`CeFsBackend` 读 JVM 系统属性），并挂载 `./data/ce-fs`。模板仍未部署，不能据此声称三服务可用。

**A8 · Surefire 从"环境阻断"修为真实单测（已修）**
根因不是代码缺陷，而是离线仓库缺 `surefire-junit3:3.5.4` / junit-platform provider。修复：`vfs-ce-fs/pom.xml` 显式锁定 `maven-surefire-plugin:3.5.3`（离线有 `surefire-junit-platform:3.5.3`）+ JUnit `5.9.3`（其 launcher 1.9.3 在本地仓库；5.10.2 所需 launcher 1.10.2 缺失），新增 `CeFsBackendTest.java` 6 个 JUnit 5 用例，`CeFsBackendSmokeTest` 保留为无依赖手动入口并由 surefire exclude。实测 `Tests run: 6, Failures: 0, Errors: 0`、`BUILD SUCCESS`，退出码 0。**未用冒烟输出冒充单测；用例与冒烟各自独立执行。**

**A9 · 白名单 `source-subset.dest` 从未生效（已修）**
`ce-mirror-build.mjs` 原只按 `m.path` 复制，完全忽略 `mode/dest`；镜像里因此没有声明中的 `drivers/tiny`、`drivers/workflow`、`chatnext-min`，只有内部源码树路径。修复：构建器支持 `source-subset`，按 `dest` 落位并在 manifest 记录 `subsetModules`；同时修正 `workflow-adapter` 的 `dest` 语义（由包目录改为模块根 `drivers/workflow`，避免 `.../adapter/workflow/src/main/java/...` 路径重复）。重建实测：copied=2101，tiny 4 / workflow 19 / chatnext-min 72 文件，镜像门 `FAIL=0 WARN=2 PASS=30`。

**A10 · W 门未允许 CE 交付脚本（已修）**
`_tools/domain-policy-gate.mjs` 是 D 门要求的 CE 交付件，但不匹配 `_tools/ce-*` 前缀，修改它会被 W 门误判为"改动白名单外商业文件"。已加入 `allowedOutside` 显式允许清单；复跑内部门禁只剩预期 G1 FAIL=86。

### 5.3 结论（全新工程口径）

```
全新编译：PASS（白名单核心契约 5 模块 Reactor + CE-FS clean test-compile + javap + 冒烟 6/6 + 闭包 2 项）
单测：PASS（JUnit 5.9.3 + surefire 3.5.3，6 用例 0 失败；修复前为离线 provider 阻断）
镜像门禁：PASS（FAIL=0 WARN=2 PASS=30，固定基线）
镜像布局：PASS（drivers/tiny 4 + drivers/workflow 19 + chatnext-min 72，按 dest 落位）
分层门禁：PASS（默认固定基线 56 条目，G1–G5 全过）
八步闭环：静态 8/8 PASS（文件+内容断言，非运行时）/ 运行时 8/8 SKIP / READY=NOT_READY
发布门禁：NOT_READY —— 禁止 tag、Maven Central/npm 发布与"可独立部署"表述
```

## 6. 聚合构建、轻量部署与发布尝试（2026-12-03）

> 目标：把 CE 从"文档 + 单模块"推进到可聚合编译、可本地启动、可尝试发布；结果仍按实测写，不把尝试当成功。

### 6.1 聚合工程与轻量 VFS 服务

| 项 | 命令/对象 | 结果 | 证据 |
|---|---|---|---|
| 聚合 POM | `ce/pom.xml`（`vfs-ce-fs` + `vfs-standalone`，`5.1.0-ce`） | ✅ 建立 | 父 POM 含 MIT/SCM/开发者信息与 `central` profile |
| 聚合单测 | `mvn -o -B -f ce/pom.xml clean test` | ✅ 12/12 | `fresh-ce-aggregate-test.log`：CE-FS 6 + HTTP 6 |
| 可执行 jar | `mvn -o -B -f ce/pom.xml package -DskipTests` | ✅ 105,286 B | `vfs-standalone.jar`，Main-Class `net.ooder.ce.http.CeFsHttpServer` |
| 本地运行时 | `java -Dooder.ce.http.port=55341 -jar …` | ✅ PASS | `GET /health` UP；`PUT/GET /artifacts/smoke` 回读 `hello-ce-deploy`；进程已停止 |

轻量服务端点固定集合 `artifacts`，仅文本、≤1 MiB，无鉴权/TLS/HA；定位仍是 reference only。

### 6.2 Docker Compose

`ce/deploy/compose.yaml` 已提供 `vfs` 服务（可构建）+ `full` profile 的 `ollama/ce-agent`（未就绪）。
本机 **无 Docker**，未执行 `docker compose up`；`up.sh/verify.sh/down.sh` 仅做 `bash -n` 语法检查（本机 bash 为 WSL，与 Windows 端口不互通，脚本端到端未跑）。**不得写成"三服务已部署"。**

### 6.3 Maven Central 发布尝试（失败）

`ce/pom.xml` 的 `central` profile 已配置 source/javadoc 附件、`maven-gpg-plugin:3.2.4`、`central-publishing-maven-plugin:0.12.0`（`autoPublish=false`）。

实测：

```text
mvn -o -B -f ce/pom.xml -Pcentral -DskipTests verify    # 退出码 1
gpg: no default secret key: No secret key
gpg: signing failed: No secret key
[ERROR] maven-gpg-plugin:3.2.4:sign ... Exit code: 2
```

- 本机唯一 GPG 密钥 `13D47CE57F221C9C` 已于 **2025-04-13 过期**，且无可用私钥材料；
- **未生成/上传任何 Central 构件**，`vfs-ce-fs:5.1.0-ce`、`vfs-standalone:5.1.0-ce` 均未发布；
- 解除条件：有效 GPG 私钥 + `settings.xml` 的 `central` token + 八步运行时全通。

### 6.4 双远端

| 远端 | 结果 | 证据 |
|---|---|---|
| Gitee `origin` | ✅ 已推送 `ce/5.1` | `git push origin ce/5.1` 成功 |
| GitHub | ❌ 未推送 | 无 `github` remote；`git ls-remote` 三个仓库均 `Connection reset` / `port 443 timed out`；显式 `git push` 退出码 128（`errno 10054`） |

### 6.5 结论

```
聚合编译：PASS（12/12 单测）
轻量运行：PASS（health/put/get/delete 本地实测）
Compose：未执行（无 Docker）
Central：BLOCKED（GPG No secret key；未上传）
GitHub：BLOCKED（网络/远端缺失）；Gitee：PASS
发布门禁：NOT_READY
```

详细操作与解除步骤见 `ce/docs/build-and-deploy.md`；日志见 `ce/reports/fresh/logs/fresh-ce-aggregate-*.log`、`fresh-central-verify.log`。

## 7. 本地可用性与 UI/UE 审计（2026-12-03）

- 构建/启动/API/边界共 14 项实测：`ce/reports/ce-5.1-usability-audit-20261203.md`；
- UI/UE 独立审计（桌面 1440、移动 390，7 张截图）：`ce/reports/ce-5.1-ui-ue-audit-20261203.md`；
- 用户手册：`ce/docs/user-manual.md`。

关键发现：键别名碰撞导致静默覆盖（High）、无 CORS（High）、默认监听 `0.0.0.0` 且无鉴权（Medium）、移动导航裁切与 24.5px 触控目标（Medium）。
这些是**审计发现，不是已修复**；本轮未改 API 行为。

## 8. 版本统一与发布闭包（2026-12-03）

目标：把「多版本并存、发布构件依赖不可解析」两个 Central 阻断项收敛为可验证状态。

### 8.1 结果

| 项 | 结果 | 证据 |
|---|---|---|
| 版本统一（镜像侧） | ✅ 20 个构件 + 5 个父 POM → `5.1.0-ce` | `ce/reports/ce-publish-closure-report.json`：`unresolved=0` |
| 镜像聚合构建 | ✅ 25 模块 `package` BUILD SUCCESS | `publish-closure-report.json` + `mirror-manifest.json` |
| 单元测试 | ✅ 234/234 PASS | `mvn -o -B -f .agent-dev/ce-mirror/pom.xml test` |
| 闭包门禁 P | ✅ PASS，`unresolved=0` | `ce/reports/ce-sync-gate-mirror-report.json` |
| 商业版源码 | 未改动 | 所有改写只发生在 `.agent-dev/ce-mirror/` |

### 8.2 命令

```bash
node _tools/ce-mirror-build.mjs
node _tools/ce-sync-gate.mjs --mirror=.agent-dev/ce-mirror
mvn -o -B -f .agent-dev/ce-mirror/pom.xml -DskipTests package
mvn -o -B -f .agent-dev/ce-mirror/pom.xml test
```

### 8.3 Agent SDK 全量解阻（2026-12-03）

`scene-bpm-contract` → `llm-sdk` → `agent-sdk-core` → `context-spi` / `agent-sdk-spring-boot-starter` /
`agent-sdk-cli` / `agent-sdk-cli-starter` 已全部提升 Tier A：

- `scene-bpm-contract` 只依赖 `ooder-annotation`（`net.ooder.common.JDSException` / `CommonYesNoEnum` / `CommandEventEnums` 均在该模块）；
- `agent-sdk` 父 POM 移除 `ooder-workflow`，`llm-sdk` / `agent-sdk-core` 显式依赖最小契约 `scene-bpm-contract`；
- `context-spi` 为纯 Java 自包含（仅 `net.ooder.sdk.context` 自有包 + JUnit 测试），无外部运行时依赖；
- 仅剩的直连未开源 VFS（`VfsManager` / `VfsSyncService` / `VfsPermission`）按 `excludeSources` 不进 CE 构件，
  唯一消费方是闭源的 `scene-engine`；CE 宿主侧改用 `scene-spi` 接入（详见 `ce/DECISIONS.md` §E 与 `ce/vfs/vfs-ce-fs`）。

### 8.4 仍阻断的 Tier B

`vfs-core`（依赖 `ooder-common-client` / `ooder-config` / `ooder-database` / `ooder-vfs-web`）与
`scene-adapter-workflow`（依赖闭源 `scene-engine`）；逐项证据与解阻方向见 `ce/manifest/publish-closure.json` 的 `tierB`。

Central 仍未发布：GPG 私钥缺失与 Sonatype 命名空间验证未完成，发布门禁保持 `NOT_READY`。

## 9. 2026-12-04 上游同步与 CE 本地复测

### 9.1 上游进度

| 分支 | 领先本地 | 说明 |
|---|---|---|
| `origin/main` | 0 | 已包含在本地历史 |
| `origin/ce/5.1` | 0 | 本地 `b36be4e6a` 与远端一致 |
| `origin/merge-to-main` | 5 | `5e9f51873` CE 文档同步、`5549c952d` RAD 通道、`71ac30d58` index.cls、`5f66edb51` Layout 填充（另有 1 个 merge） |

CE 分支已合并 Tier A 三个提交：`89defe00a`（版本统一/闭包）、`5b3370b75`（解阻 agent-sdk-core）、`7d89fac4f`（Agent SDK 全量 Tier A）。

### 9.2 最终复测结果

| 项 | 结果 | 证据 |
|---|---|---|
| 镜像构建 | ✅ copied=3172，changed=25 | `build-logs/retest-mirror2-build.log`（本地，未入库） |
| 闭包报告 | ✅ `unresolved=0` | `.agent-dev/ce-mirror-final/publish-closure-report.json` |
| 25 模块聚合测试 | ✅ **236/236**（0 fail/0 error） | `retest-mirror2-test.log` |
| 25 模块打包 | ✅ BUILD SUCCESS | `retest-mirror2-package.log` |
| CE 聚合测试 | ✅ 14/14（CE-FS 6 + HTTP 8） | `retest-ce-pom.log` |
| CORS | ✅ `OPTIONS` 204 + 允许方法/头 | 新增 2 个单测 |
| VFS 运行时 | ✅ health / PUT 201 / GET 200 / LIST / DELETE 204 | `ce/audit/screenshots/ce-0*.png` |

### 9.3 门禁异常（已处置）

- **P 闭包门禁 PASS**（`unresolved=0`）。
- **W 分支隔离已恢复 PASS（2026-12-05）**：`91e39f60e`（工程属性配置页，9 个商业文件）已 cherry-pick 回主线
  `5ef227fc79`，并在 `ce/5.1` 以 `a5028ff8d5` 回退；镜像门禁复测 `FAIL=0 WARN=1 PASS=43`，未放宽白名单。
- 内部源码门禁 G1 FAIL=87 仍为预期（行业词只在镜像侧裁剪）。

### 9.4 博文证据替换

- `ce/blog/chatnext-5.1-ce.html` §5 改为「CE 5.1 本地闭环验证」，全部使用 `vfs-standalone` 与
  `ce/audit/dashboard` 验收台截图；商业实例截图 `assets/01-06*.png` 已从仓库删除。
- 截图：`ce/audit/screenshots/ce-01-health.png` ～ `ce-05-delete.png`。

### 9.5 仍阻断

Maven Central（GPG `No secret key`）、GitHub 推送（443 超时/无凭据）、八步运行时（`ce-agent`/`ollama` 未就绪）、
键别名碰撞（可用性审计 F1）。
