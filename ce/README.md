# CE 5.1 补齐包（ce/5.1 分支）

> **独立仓说明（2026-12-05）**：本文件保留 CE 5.1 的发布过程、门禁与验收历史。独立仓构建请使用仓库根 `pom.xml`（25 模块）与 `ce/pom.xml`（VFS 参考实现）；`_tools/*` 与 `patches/*` 属上游同步工具，不随本仓发布。

> 目的：把 `.trae/documents/chatnext-5.1-ce-open-source-plan-20261203.md` 从"待裁定提案"推进到可执行前置，
> **不污染商业版**：所有文件只存在于 `ce/5.1` 分支，`main` 与 `origin/main` 不受影响。
> `ce/5.1` 分支可推送远端留证；**不打 tag、不发布构件、不合并回 `main`**。

## 目录

```
ce/
├── README.md                       本说明
├── pom.xml                         CE 聚合 POM（vfs-ce-fs + vfs-standalone，5.1.0-ce）
├── DECISIONS.md                    §11 五项裁定 + 商业版共享 5.1 条款 + 新增阻塞项
├── docs/
│   ├── integration-commercial-services.md  外部商业服务（BPM/ORG/Skill Center/VFS/LLM）集成说明
│   ├── build-and-deploy.md         编译、轻量部署、Central 发布与双远端说明
│   └── user-manual.md              轻量 VFS 服务用户手册（快速开始/API/FAQ/限制）
├── LICENSE / NOTICE                MIT 主许可；模块例外、商标与发布状态见 NOTICE
├── THIRD-PARTY-NOTICES.md          第三方声明模板 + SBOM 生成命令
├── manifest/
│   ├── module-whitelist.json       CE 仓唯一允许同步的模块白名单
│   ├── release-coordinates.json    发布坐标 5.1.0-ce（功能版本 5.1.0）
│   ├── publish-closure.json        发布闭包：Tier A 可发布 / Tier B 阻断项与解阻方向
│   └── sync-manifest.json          由门禁生成（同步清单，含 commit 与 blob hash）
├── patches/                        上游同步工具（不随独立仓发布，仅历史留证）
├── vfs/vfs-ce-fs/                  只用 scene-spi 的 StorageProvider reference 实现
├── vfs/vfs-standalone/             轻量 VFS HTTP 服务（health/put/get/delete，可执行 fat jar）
├── smoke/consumer/                 独立消费冒烟（从 Central 拉取 5.1.0-ce，不继承本仓 POM）
├── deploy/
│   ├── compose.yaml                轻量部署（vfs 可运行；full profile 未就绪）
│   ├── .env.example                CE_FS_PORT / SKILL_CENTER_URL
│   ├── up.sh / down.sh / verify.sh 部署与验证脚本（POSIX）
│   └── docker-compose.template.yml 旧模板（保留追溯）
│
│   注：镜像构建按白名单 dest 生成 CE 布局（不入库）：
│   .agent-dev/ce-mirror/drivers/tiny、drivers/workflow、chatnext-min
├── e2e/
│   ├── ce-eight-step.mjs           八步闭环验收（静态预检 / 运行时 HTTP）
│   └── endpoints.json              运行时端点映射（当前为空）
├── blog/
│   ├── chatnext-5.1-ce.html        对外宣发博文（三个问题 + 真实环境验证）
│   └── （截图已迁移）              CE 自证截图见 ce/audit/screenshots/ce-0*.png
└── reports/
    ├── ce-5.1-open-source-test-report.md  完整测试报告（含真实环境验证章节）
    ├── ce-5.1-usability-audit-20261203.md 本地可用性深度审计
    ├── ce-5.1-ui-ue-audit-20261203.md     UI/UE 独立审计（含截图索引）
    ├── usability/                   审计原始日志与 UI 指标
    └── *.json                      门禁与验收报告（随分支留证）
```

截图证据位于 `ce/audit/screenshots/`（桌面/移动全页、API health/404/list）。
```

门禁脚本不在 `ce/` 内，位于 `_tools/ce-mirror-build.mjs`、`_tools/ce-sync-gate.mjs`、`_tools/domain-policy-gate.mjs`。

## 命令

```bash
# 0) 构建 CE 镜像：按白名单复制 + 行业词脱敏 + POM 版本统一 + 生成聚合工程
#    产物 .agent-dev/ce-mirror/（本地 exclude 忽略，不入库；绝不修改商业版源码）
node _tools/ce-mirror-build.mjs
node _tools/ce-release-prepare.mjs                           # 补齐发布插件/元数据（幂等；发布前必跑）
node _tools/ce-sync-gate.mjs --mirror=.agent-dev/ce-mirror   # 镜像门禁：G1/G4/G5 + P 发布闭包

# 0.1) CE 镜像聚合构建（发布闭包验证：25 模块统一 5.1.0-ce）
mvn -o -B -f .agent-dev/ce-mirror/pom.xml -DskipTests package
mvn -o -B -f .agent-dev/ce-mirror/pom.xml test

# 1) 内部源码门禁（G1 仍会 FAIL，属预期：行业词只在镜像侧裁剪）
node _tools/ce-sync-gate.mjs --write-manifest
node _tools/ce-sync-gate.mjs --strict

# 2) 八步闭环静态预检（CE 尚未部署，运行时步骤标 SKIP）
node ce/e2e/ce-eight-step.mjs --preflight
# 运行时（部署后，端点映射写在 ce/e2e/endpoints.json）：
node ce/e2e/ce-eight-step.mjs --url=http://127.0.0.1:8080

# 3) 既有分层门禁；默认已读取 sync-manifest.baseCommit，显式 --range 可覆盖
node _tools/domain-policy-gate.mjs

# 4) CE-FS 编译与 JUnit 单测（离线可执行：surefire 3.5.3 + JUnit 5.9.3）
mvn -o -B -f ce/vfs/vfs-ce-fs/pom.xml clean test
# 独立的手动冒烟（无 JUnit 依赖，surefire 已 exclude 该类）
java -cp "ce/vfs/vfs-ce-fs/target/classes;ce/vfs/vfs-ce-fs/target/test-classes;\
  $HOME/.m2/repository/net/ooder/scene-spi/5.0.0/scene-spi-5.0.0.jar;\
  $HOME/.m2/repository/org/slf4j/slf4j-api/2.0.17/slf4j-api-2.0.17.jar" \
  net.ooder.ce.fs.CeFsBackendSmokeTest

# 5) CE 聚合构建（12 个单测）与轻量 VFS 服务
mvn -o -B -f ce/pom.xml clean test
mvn -o -B -f ce/pom.xml package -DskipTests
java -Dooder.ce.fs.path=./data/ce-fs -Dooder.ce.http.port=5341 \
  -jar ce/vfs/vfs-standalone/target/vfs-standalone.jar

# 6) Docker Compose 轻量部署（需 Docker；本机未安装，未实测）
bash ce/deploy/up.sh
bash ce/deploy/verify.sh
bash ce/deploy/down.sh

# 7) 独立消费冒烟（5.1.0-ce 已发布到 Central）
mvn -B -f ce/smoke/consumer/pom.xml clean compile
mvn -B -f ce/smoke/consumer/pom.xml exec:java
```

发布与双远端说明见 `ce/docs/build-and-deploy.md`；Central 已发布 `5.1.0-ce`（状态见下），GitHub 独立仓已创建并推送：`https://github.com/oodercn/ooder-chatnext-ce`。

## 门禁口径

| 门 | 检查 |
|---|---|
| W 白名单 | 同步路径必须全部落在 `module-whitelist.json`；越界 FAIL |
| G1 业务词表 | 白名单源码/文档不得出现行业词|
| G2 SPI 闸 | 白名单内 SPI 声明行不得相对固定基线（`baseCommit`）删除 |
| G3 声明禁删 | 契约/事件声明文件不得相对固定基线删除 |
| G4 import 边界 | 不得 import `net.ooder.scene.engine.*` / `net.ooder.a2ui.*` |
| G5 非 import 痕迹 | 不得出现上述包的反射字符串或行内全限定名 |
| V 版本 | 内部模式三处漂移仅告警；镜像模式读镜像文档（已应用 version-rules）并 FAIL/PASS |
| C 坐标 | CE 发布版本必须带 `-ce` 隔离后缀，且内部模块去 SNAPSHOT 后不得同号；同号 SNAPSHOT 告警 |
| D 交付件 | LICENSE / NOTICE / THIRD-PARTY-NOTICES / 补丁 / 八步脚本必须存在 |
| P 发布闭包 | 镜像模式下校验：Tier A 构件的 net.ooder 依赖必须全部落在闭包内，且版本统一为 `5.1.0-ce`；存在未解析依赖即 FAIL |

## 外部商业服务集成

接入 BPM / ORG / Skill Center / VFS / LLM 的契约、配置键、桥接边界与验收判据见
`ce/docs/integration-commercial-services.md`。要点：CE 只暴露 SPI 与契约；依赖商业客户端类的桥接代码放宿主侧，
不进 CE 仓；BPM 必须分别配置 `bpm.server.url` 与 `ooder.ids.server.url`。

## 状态（诚实口径）

- ✅ 决策、白名单、门禁、许可模板、八步脚本、对外博文与真实环境截图已落分支；`ce/5.1` **分支已推送 Gitee 留证**，并已落独立仓 `https://github.com/oodercn/ooder-chatnext-ce`（未打 tag、未合并回 `main`）
- ✅ **真实环境链路曾验证（2026-12-03，商业版宿主）**：教育外网 `jzss.bjwzjy.com:23234` 完整 VFS 环境，`ensure` 三件套 CREATED、`buildView` 500→200；详见测试报告 §4。该组商业实例截图已于 2026-12-04 移除，博文改用 CE 自证截图
- ✅ **全新克隆工程复测已做**：从远端完整 clone → `clean test-compile` → 门禁/八步逐项实测并审计，抓出并修复同步门禁"可变 main 基线"假阳性；Surefire 已修为真实 JUnit 单测（6/6，离线可跑）；八步预检升级为文件+内容断言（仍非运行时）；详见测试报告 §5 与 `ce/reports/fresh/logs/`
- ✅ **CE 镜像布局已修**：`source-subset` 的 `dest` 现真正生效，镜像产出 `drivers/tiny`（4）、`drivers/workflow`（19）、`chatnext-min`（72）；**W 隔离已于 2026-12-05 修复**——商业提交 `91e39f60e` 已迁回主线（`5ef227fc79`）并在 CE 回退（`a5028ff8d5`），镜像门禁 **FAIL=0 WARN=1 PASS=43**，P 闭包 PASS（unresolved=0）
- ✅ **聚合构建与轻量部署已实测**：`mvn -o -B -f ce/pom.xml clean test` 12/12；`vfs-standalone.jar` 启动后 `/health` UP、PUT/GET/DELETE 实测通过；Compose 因本机无 Docker 未执行
- ✅ **本地可用性/UI-UE 审计已完成**：14 项运行时实测 + 桌面/移动截图；键别名碰撞（High）仍开放，**CORS 已于 2026-12-04 修复**（OPTIONS 204 + 2 个单测），默认监听 0.0.0.0（Medium）仍开放；详见 `ce/reports/ce-5.1-usability-audit-20261203.md`、`ce/reports/ce-5.1-ui-ue-audit-20261203.md`；用户手册 `ce/docs/user-manual.md`
- ✅ **版本统一与发布闭包（2026-12-03）**：`ce/manifest/publish-closure.json` 定义 Tier A 20 个构件 + 5 个父 POM，镜像构建时统一为 `5.1.0-ce`；镜像聚合 25 模块 `mvn -o -B -f .agent-dev/ce-mirror/pom.xml package` **BUILD SUCCESS**，`test` **236/236**（含 CORS 2 个用例），门禁 P `PASS`（unresolved=0）
- ✅ **Agent SDK 全量解阻（2026-12-03）**：`scene-bpm-contract`/`llm-sdk`/`agent-sdk-core`/`context-spi`/`agent-sdk-spring-boot-starter`/`agent-sdk-cli`/`agent-sdk-cli-starter` 提升 Tier A；`scene-bpm-contract` 只需 `ooder-annotation`（`net.ooder.common.*` 与 `JDSException` 都在该模块），`context-spi` 为纯 Java 自包含；VFS 直连适配包 `net.ooder.sdk.service.storage.vfs`（3 类，唯一消费方为闭源 `scene-engine`）按 `excludeSources` 不进 CE 构件，宿主侧改用 `scene-spi` 接入。Tier B 仅剩 `vfs-core` / `scene-adapter-workflow`
- ✅ **Maven Central 已发布（2026-12-05）**：deployment `4ca5634c-daef-40aa-8abc-f8541a478037`，25 构件 / 50 组件、0 错误；Portal `PUBLISHED`，`repo1` 全量核对 **110/110**（pom/jar/sources/javadoc/asc）。签名根因为 gpg-agent 陈旧锁（已清理），上传受本机 DNS 故障影响（临时 hosts 已移除）
- ✅ **独立消费冒烟通过（2026-12-05）**：全新空本地仓库从 Central 下载 9 个 `net.ooder:*:5.1.0-ce` jar，`clean compile` + `exec:java` 输出 `SMOKE_OK`；工程见 `ce/smoke/consumer/`（不继承本仓 POM）
- ✅ **ChatNext 5.1 坐标切换完成（2026-12-05 18:56）**：53 个业务 POM / 96 处 CE 依赖指向 `5.1.0-ce`；新增 `sdk-host-vfs-adapter` 补齐宿主 VFS 三件套；`scene-engine` + `ooder-pro` clean compile / install 通过；提交 `085e4f77c2` 已推送 `origin/merge-to-main`
- ✅ **2026-12-04 上游同步与复测**：`ce/5.1@b36be4e6a`（含 Tier A 3 个提交）；镜像 copied=3172、`unresolved=0`；25 模块 `test` 236/236、`package` SUCCESS；`vfs-standalone` 真实 CRUD + CORS 通过。博文 §5 为 CE VFS 自证，§6 增加 ChatNext 5.1 实测截图（来源 2026-12-03 回归）
- ✅ **GitHub 双仓已推送（2026-12-05）**：CE 独立仓 `https://github.com/oodercn/ooder-chatnext-ce`（`main`，25 模块源码 + CE 资产）；商业私有仓 `https://github.com/oodercn/studio`（`merge-to-main` + `ce/5.1`）。原推送失败根因为本地 clone 为 shallow，已 `git fetch --unshallow origin` 解除
- ✅ CE 独立仓已创建；npm 包仍未发布、八步运行时验收未执行（CE 三服务未部署；`5.1.0-ce` Maven 构件已发布）
- ✅ `BIZ-LEAK` 已在 **CE 镜像侧**处置：镜像构建应用脱敏规则后，镜像门禁 `FAIL=0`（G1 硬词归零），规则见 `ce/patches/biz-leak/scrub-rules.json`，证据见 `ce/reports/ce-sync-gate-mirror-report.json`
- ❌ 内部源码门禁 G1 仍 FAIL（86 处）属设计预期：商业版源码不改；同步流程必须"先建镜像、再以镜像过门禁"，不得放宽词表伪绿
- ✅ `VERSION-DRIFT`、`COORD-COLLISION` 已处置：镜像文档统一 5.1.0；发布坐标用 `5.1.0-ce` 避开内部 `5.1.0-SNAPSHOT`（门禁 C/V 通过，内部告警保留）
- ⚠️ `VFS-CLOSURE` 骨架就绪：`ce/vfs/vfs-ce-fs` 已落仓（仅依赖 scene-spi/slf4j-api），冒烟 6/6 PASS；八步第 5 步需真实 CE 部署后运行时验收，未验前不得发布（见 DECISIONS.md §E）
- ⚠️ 真实环境仍有未闭合项：`.cls` 产物为 0（`APIConfig.packageName` 语义断点）、重复 ensure 一次 420s 超时；不得把 `buildView 200` 等同于产物完整
