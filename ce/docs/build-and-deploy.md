# ChatNext 5.1 CE 编译、轻量部署与发布说明

> 日期：2026-12-03 初版 · 2026-12-05 更新发布/推送状态 · 分支：`ce/5.1` · 口径：**只写实测通过项；未执行/被阻塞项明确标注**。

## 0. 当前结论

| 项 | 状态 | 说明 |
|---|---|---|
| 版本统一（Tier A） | ✅ PASS | 20 个构件 + 5 个父 POM 统一为 `5.1.0-ce`（镜像内改写，商业版源码不动） |
| 发布闭包（Tier A） | ✅ PASS | 镜像聚合 25 模块 `package` BUILD SUCCESS、`test` 234/234；闭包门禁 `P` PASS，unresolved=0 |
| 聚合编译 `ce/pom.xml` | ✅ PASS | `vfs-ce-fs` + `vfs-standalone`，`clean test` 12/12 |
| 轻量 VFS 服务（本地） | ✅ PASS | `java -jar` 启动，health/put/get/delete 实测 |
| Docker Compose | ⚠️ 未执行 | 本机无 Docker；`compose.yaml` 仅静态校验 |
| Maven Central 发布 | ✅ 已发布 | `5.1.0-ce` 25 构件 / 50 组件，Portal `PUBLISHED`，repo1 110/110（2026-12-05） |
| GitHub 推送 | ✅ 已推送 | CE 独立仓 `main` + 商业 `studio` 私有仓 `merge-to-main` / `ce/5.1`（2026-12-05） |
| Gitee 推送 | ✅ PASS | `origin` 为 gitee，`ce/5.1` 已推送 |

## 1. 工具链

| 工具 | 版本 | 说明 |
|---|---|---|
| JDK | Temurin 25.0.4.1 | 根 POM 的编译级别是 25；JDK 11/21 会失败 |
| Maven | 3.9.16 | 本机离线仓库 `D:\maven\.m2\repository` |
| Node | 20+（实测 v24.19.0） | 仅门禁/八步脚本需要 |
| Docker | 可选 | `compose.yaml` 需要；本机未安装 |

## 2. 编译 CE 聚合工程

```bash
# 在仓库根执行（ce/pom.xml 是聚合 POM）
mvn -o -B -f ce/pom.xml clean test        # 12 个单测：CE-FS 6 + HTTP 6
mvn -o -B -f ce/pom.xml package -DskipTests
```

产物：

- `ce/vfs/vfs-ce-fs/target/vfs-ce-fs-5.1.0-ce.jar`（StorageProvider 参考实现）
- `ce/vfs/vfs-standalone/target/vfs-standalone.jar`（可执行 fat jar，Main-Class `net.ooder.ce.http.CeFsHttpServer`）

模块说明：

| 模块 | 作用 | 依赖闭包 |
|---|---|---|
| `vfs/vfs-ce-fs` | `StorageProvider` 本地 FS 实现（reference only） | `scene-spi` + `slf4j-api` |
| `vfs/vfs-standalone` | 最小 HTTP 读写面，用于轻量部署验证 | `vfs-ce-fs` + JDK `jdk.httpserver` |

## 2.1 镜像聚合构建（发布闭包）

`ce/pom.xml` 只是本地 VFS 开发聚合；**可发布的聚合工程由镜像构建器生成**，两者不要混淆。

```bash
node _tools/ce-mirror-build.mjs                                   # 复制 + 脱敏 + 版本统一 + 生成镜像聚合 POM
node _tools/ce-release-prepare.mjs                                # 补齐发布插件/元数据/签名参数（幂等）
node _tools/ce-sync-gate.mjs --mirror=.agent-dev/ce-mirror        # 门禁：G1/G4/G5 + P 发布闭包
mvn -o -B -f .agent-dev/ce-mirror/pom.xml -DskipTests package     # 25 模块，全部 5.1.0-ce
mvn -o -B -f .agent-dev/ce-mirror/pom.xml test                    # 单测 234/234
```

镜像构建器做的事：

| 步骤 | 内容 |
|---|---|
| 复制 | 按 `ce/manifest/module-whitelist.json` 复制文本文件（含父 POM 与 Tier A 模块） |
| 版本统一 | 父版本、项目版本、`net.ooder` 依赖版本 → `5.1.0-ce`；修正 `relativePath` |
| 模块裁剪 | `agent-sdk` 只保留 `skill-spi` / `skills-framework` / `agent-sdk-mcp` / `llm-sdk` / `agent-sdk-core` / `context-spi` / `agent-sdk-spring-boot-starter` / `agent-sdk-cli` / `agent-sdk-cli-starter`；`workflow` 只保留 `ooder-domain-workflow` |
| 依赖裁剪 | 移除 `agent-sdk` 的 `ooder-workflow`、`workflow` 的 `ooder-common-client` / `ouc-core` 继承依赖 |
| 依赖补全 | `llm-sdk` / `agent-sdk-core` 追加最小契约 `scene-bpm-contract`（原由 `ooder-workflow` 传递） |
| 源剔除 | `excludeSources`：剔除 `agent-sdk-core` 的 `net.ooder.sdk.service.storage.vfs`（直连未开源生产 VFS，宿主侧改用 `scene-spi` 接入） |
| 聚合生成 | 根 `pom.xml` 的 `<modules>` 替换为 `ce/manifest/publish-closure.json` 的 Tier A 清单 |
| 闭包校验 | 输出 `publish-closure-report.json`；存在未解析 `net.ooder` 依赖即退出码 1 |

发布前再执行 `ce-release-prepare.mjs`（幂等）：移除 gpg 空口令参数（改用 gpg-agent/pinentry）、统一 `central-publishing` 0.12.0、给 `workflow`/`ce`/`agent-sdk-mcp` 注入 source/javadoc/gpg/central 插件、补 `workflow` 发布元数据与 `ooder-domain-workflow` 的 Apache-2.0 声明。

实测结果：`publish-closure-report.json` → `modules=20, unresolved=0`；
`mvn package` → **BUILD SUCCESS（25 模块）**；`mvn test` → **234/234 PASS**。

**Tier B 仅剩 2 项**：`vfs-core`（平台四件套）、`scene-adapter-workflow`（依赖闭源 `scene-engine`）。
逐项证据与解阻方向见 `ce/manifest/publish-closure.json`。

## 3. 本地轻量运行（无需 Docker）

```bash
java -Dooder.ce.fs.path=./data/ce-fs -Dooder.ce.http.port=5341 \
  -jar ce/vfs/vfs-standalone/target/vfs-standalone.jar
```

端点（集合固定 `artifacts`）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | `{"status":"UP","provider":"ce-fs","root":"..."}` |
| GET | `/artifacts` | 列出键 |
| PUT | `/artifacts/{key}` | 写入文本（≤1 MiB） |
| GET | `/artifacts/{key}` | 读回文本；不存在 404 |
| DELETE | `/artifacts/{key}` | 删除，204 |

实测（本机 55341）：

```text
GET  /health            -> {"status":"UP","provider":"ce-fs",...}
PUT  /artifacts/smoke   -> {"key":"smoke","stored":true}
GET  /artifacts/smoke   -> hello-ce-deploy
```

限制：无鉴权/TLS/HA/分片，值必须 `Serializable`（HTTP 面固定写字符串）；仅用于闭环验证，不是生产 VFS。

## 4. Docker Compose 轻量部署

```bash
# 1) 先打包 fat jar（镜像 Dockerfile 直接 COPY 该文件）
mvn -o -B -f ce/pom.xml package -DskipTests

# 2) 只启动可真实运行的 vfs 服务
docker compose -f ce/deploy/compose.yaml up -d --build vfs

# 3) 验证
bash ce/deploy/verify.sh        # health → put → get → delete
```

或使用封装脚本：`bash ce/deploy/up.sh`、`bash ce/deploy/down.sh`。

说明：

- `vfs` 服务镜像基于 `eclipse-temurin:25-jre`，数据卷 `./data/ce-fs`。
- `ollama` / `ce-agent` 位于 `full` profile：**CE 运行时构件尚未就绪，`--profile full` 不能视为可用**。
- 本机无 Docker，`compose.yaml` 未实际 `up`；不要把它写成"已部署"。

## 5. Maven Central 发布（2026-12-05 已完成）

发布坐标：`net.ooder:vfs-ce-fs:5.1.0-ce`、`net.ooder:vfs-standalone:5.1.0-ce`、父 POM `ooder-chatnext-ce:5.1.0-ce`。
发布配置在 `ce/pom.xml` 的 `central` profile：source/javadoc 附件 + GPG 签名 + `central-publishing-maven-plugin`（`autoPublish=false`）。

前置条件：

1. `settings.xml` 有 `<server><id>central</id>` 的 Central Portal token；
2. 本机有**未过期**的 GPG 私钥，且 `gpg --detach-sign` 成功；
3. 八步运行时 8/8 仍未执行（`READY=NOT_READY`）；5.1.0-ce 已按当前发布口径发布，运行时验收作为后续补测项，不追溯修改已发布构件。

执行：

```bash
mvn -B -f ce/pom.xml -Pcentral clean deploy
# autoPublish=false：先进入 Central Portal 的 staged 状态，人工检查后再 publish
```

**发布前阻塞日志（已于 2026-12-05 解除，保留用于排障）**：

```text
mvn -o -B -f ce/pom.xml -Pcentral -DskipTests verify   # 退出码 1
gpg: no default secret key: No secret key
gpg: signing failed: No secret key
[ERROR] maven-gpg-plugin:3.2.4:sign ... Exit code: 2
```

根因：真实 `GNUPGHOME` 中 2026-02 遗留的 `gnupg_spawn_agent_sentinel.lock` / `pubring.kbx.lock`
导致 gpg-agent 无法启动；清理后私钥（无口令）签名成功。原始日志保存在上游分支，不随 CE 独立仓发布。

最终结果：25 构件 / 50 组件上传成功，Portal `PUBLISHED`，`repo1` 全量核对 110/110；
详见 `ce/reports/ce-5.1-publish-and-consumption-report-20261205.md`。

解除步骤（需人工）：

1. 恢复/新建有效 GPG 私钥（`gpg --full-generate-key`），确认 `echo x | gpg --clearsign` 成功；
2. 在 Central Portal 生成 token，写入 `~/.m2/settings.xml` 的 `central` server；
3. 先跑 `mvn -B -f ce/pom.xml -Pcentral -DskipTests verify` 确认签名通过；
4. 再 `mvn -B -f ce/pom.xml -Pcentral clean deploy`，在 Portal 人工 `publish`。

## 6. 双远端推送

当前远端（2026-12-05 完成）：

```text
origin  https://gitee.com/ooderCN/studio.git              # Gitee 主仓
github  https://github.com/oodercn/studio.git             # 私有商业仓（merge-to-main / ce/5.1）
ce      https://github.com/oodercn/ooder-chatnext-ce.git  # 公开 CE 独立仓（main）
```

实测结果：

| 目标 | 结果 | 说明 |
|---|---|---|
| CE 独立仓 | ✅ 已推送 | `main`，初始 commit `c2a2e0c`；25 模块源码 + CE 资产，已通过 `mvn -B -f pom.xml test` |
| 商业 studio | ✅ 已推送 | `merge-to-main`（`085e4f77c2`）与 `ce/5.1`（`35f27f90af`）；仓库为 private |

关键根因：本机商业 clone 为 **shallow**（`.git/shallow` 边界 `dee42236`），直接 push 报
`remote: fatal: did not receive expected object ...`；执行 `git fetch --unshallow origin`
（75,165 objects / 51.83 MiB）后推送成功。后续新 clone 不需要该步骤。

显式命令：

```bash
git remote add github https://github.com/oodercn/studio.git
git push -u github merge-to-main ce/5.1

git clone https://github.com/oodercn/ooder-chatnext-ce.git
```

## 7. 回滚与清理

- 停止 compose：`bash ce/deploy/down.sh`（不删除 `./data/ce-fs`）。
- 本地数据：删除 `./data/ce-fs` 即可；不含商业数据。
- Central 已发布版本不可删除，只能发新版本；`autoPublish=false` 可在 Portal 丢弃 staged bundle。
- 不提交 `.agent-dev/ce-mirror*`、`build-logs/`、`ce/**/target/`。

## 8. 验收清单

- [x] `mvn -o -B -f ce/pom.xml clean test` 12/12
- [x] `vfs-standalone.jar` 可启动，health/put/get/delete 实测
- [x] `ce/deploy/verify.sh` 语法检查（本机 bash 为 WSL，未与 Windows 端口互通，脚本端到端未跑）
- [ ] Docker Compose `up`（本机无 Docker）
- [x] Central 签名与上传（2026-12-05 完成：25 构件 / 50 组件，PUBLISHED，repo1 110/110）
- [x] GitHub 推送（CE 独立仓 `main` + 商业 `studio` 私有仓 `merge-to-main` / `ce/5.1`）
- [x] 独立消费冒烟（空仓库从 Central 拉取 9 jar，`SMOKE_OK`）
- [x] Gitee `ce/5.1` 推送
