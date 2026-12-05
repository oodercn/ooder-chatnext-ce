# ChatNext 5.1 CE 实施裁定（ce/5.1 分支，2026-12-03）

> 本文件把 `.trae/documents/chatnext-5.1-ce-open-source-plan-20261203.md` §11 的「待裁定」项在 **CE 分支内**收口，
> 不改变 `main` / 商业版代码、坐标或发布流水线。所有条目按提案推荐项裁定，并补上提案缺失的「商业版共享 5.1 基础」条款。

## A. §11 五项裁定（按推荐项执行）

| # | 决策点 | 裁定 | 落地位置 |
|---|---|---|---|
| 1 | 仓库形态 | **新建独立仓 `ooder-chatnext-ce`**（已于 2026-12-05 创建并推送 `https://github.com/oodercn/ooder-chatnext-ce`）；本分支负责白名单、门禁、许可与验收准备 | `ce/README.md`、`_tools/ce-sync-gate.mjs` |
| 2 | 流程最小引擎 | **复用 `scene-adapter-workflow`（19 类）抽 `ooder-ce-workflow`**，裁掉 `scene-engine` 耦合（已核对当前 0 处 `net.ooder.scene.engine` import） | 白名单 `workflow-adapter` |
| 3 | VFS 许可 | **Apache-2.0 + NOTICE**；`vfs-core` 现无 `<licenses>` 块，须在 CE 镜像中补（补丁已备） | `ce/patches/vfs-core-license.patch` |
| 4 | `driver/small` | **暂不开源**，仅 tiny 作为 reference | 白名单未含 `driver/small` |
| 5 | 前端发布形态 | **npm 包 `@ooder/chatnext-min`** | 白名单 `chatnext-min` |

## B. 「商业版共享 5.1 基础」条款（提案缺失项，此处补齐）

1. **共享面只到 SPI / 契约 / SDK**：CE 开放 `scene-spi`、`skill-spi`、`context-spi`、`scene-bpm-contract`、
   `ooder-domain-spi`、`ooder-domain-workflow` 契约、`agent-sdk-*`、`llm-sdk`、`ooder-sc-sdk`、
   事件契约与 Tiny/reference 实现。**不共享** `ooder-pro` 宿主、`scene-engine` 内核、`driver/enterprise`、`driver/small`、
   行业插件与多租户治理；商业版仍以自有实现替换 driver 与 Host。
2. **坐标隔离**：CE 发布物统一 **`5.1.0-ce`** 独立坐标（功能版本仍称 5.1.0）；商业版维持 `5.0.x`，**禁止**同坐标不同内容发布，
   禁止覆盖 Maven Central / npm 已发布版本。CE 与商业版"共用坐标"仅指 **groupId/artifactId 命名规则与 SPI 签名**一致，
   不含二进制混用承诺。
3. **同源不等于同分支**：CE 仓由 CI 按 `ce/manifest/module-whitelist.json` 从内部仓同 commit 号镜像；
   白名单外路径一律不得进入 CE 仓。`main` 分支永不接收 CE 补丁。
4. **升级承诺边界**：5.0 → 5.1 只加不改；SPI 新增方法必须带默认实现；签名变更须走 CE 与商业版双版本弃用周期（两个小版本）。
5. **不可宣称**：不得把 CE 描述为"商业版的完整 5.1 代码基线"；对外只允许表述为"共享协议与 SDK 基础"。

## C. 版本单一真源（裁定）

- CE 功能版本 `5.1.0` 由 `ce/manifest/module-whitelist.json` 的 `targetVersion` 声明，**发布坐标版本** `5.1.0-ce` 由 `ce/manifest/release-coordinates.json` 的 `cePublishVersion` 声明；
- 内部商业版当前真源仍是根 POM `5.0.0`，**本分支不修改**；
- 同步前门禁检查三处漂移（`agent-sdk/README.md`=3.0.1、`agent-sdk/docs/guides/QUICK_START.md`=2.3、根 POM=5.0.0），
  未收敛时 `ce-sync-gate.mjs` 以 `--strict` 阻断，非严格模式仅告警。

## D. 提案中两处事实偏差（本分支已修正文档）

- `events.contract.json` 实际路径：`shared/chatnext-shared/contract/events.contract.json`（提案写成目录根）。
- `skillcenter.ooder.net` / `vfs.ooder.net` 只出现在 `agent-sdk/docs/guides/QUICK_START.md:57-58` 的示例代码中，
  **不是** `OoderSDK.builder()` 的默认值；CE 私有化部署须显式配置。

## E. 新增阻塞项（代码对账发现，提案未列）

| ID | 严重度 | 事实 | 处置 |
|---|---|---|---|
| VFS-CLOSURE | **骨架就绪，运行时待验** | `vfs-core/pom.xml` 依赖 `ooder-vfs-web` 等平台模块，不能只镜像它；CE 仓已落 `ce/vfs/vfs-ce-fs`，`dependency:tree` 仅 `scene-spi:5.0.0` + `slf4j-api:2.0.17`，冒烟 6/6 PASS | 方案见 `ce/patches/vfs-closure/design.md`；八步第 5 步需真实 CE 部署后运行时 PASS，未验前仍阻断发布 |
| VERSION-DRIFT | **已在 CE 镜像侧处置** | 内部 5.0.0 / README 3.0.1 / QUICK_START 2.3 vs CE 5.1.0 | `ce/patches/version/version-rules.json` 在镜像内统一为 5.1.0；门禁 V 在镜像模式读镜像文档并 FAIL/PASS，内部模式仅告警（不改商业版） |
| COORD-COLLISION | **已处置（发布策略）** | 内部 `agent-sdk-mcp=5.1.0-SNAPSHOT` 与 CE 5.1.0 同号风险 | CE 发布版本改为 **`5.1.0-ce`**（功能版本仍 5.1.0）；规则见 `ce/manifest/release-coordinates.json`，门禁 C 校验内部无同号模块且 CE 版本带 `-ce` 后缀；门禁实测 C=PASS，并告警内部 5.1.0-SNAPSHOT 存在 |
| BIZ-LEAK | **已在 CE 镜像侧处置** | 内部源码硬命中 86 处（`scene-bpm-contract` 财务流程枚举/注释、`ooder-domain-spi` finance/ledger/dingtalk/authz 端口注释等）；`_tools/ce-mirror-build.mjs` 按 `scrub-rules.json` 对镜像副本做文案脱敏（W1-W4 共 96 次替换 + L1 vfs-core Apache-2.0），镜像门禁 `FAIL=0`（`ce/reports/ce-sync-gate-mirror-report.json`） | 同步流程固定为"先建镜像→以 `--mirror` 过门禁"；内部源码门禁继续 FAIL 是预期（不改商业版）。**未放宽词表**；新出现行业词须补规则而非改词表 |

## F. 分支隔离规则

- 本分支仅新增 `ce/**` 与 `_tools/ce-*.mjs`，并修正 CE 规划文档的两处事实偏差；
- 不修改任何商业模块源码 / POM / 配置 / 数据；
- `ce/5.1` 分支可推送到远端留证（文档、门禁报告、截图），**不创建 tag、不发布任何构件**；推送不等于发布；
- 商业版 `main` / `origin/main` 不受本分支影响，合并回 `main` 前须人工确认（CE 资产不应默认进入商业版发布流程）。
