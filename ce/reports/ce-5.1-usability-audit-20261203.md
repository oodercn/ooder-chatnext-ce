# ChatNext 5.1 CE 本地可用性深度审计（2026-12-03）

> 审计对象：`ce/5.1` 本地构建环境（Windows + Temurin 25 + Maven 3.9.16，离线仓库）。
> **2026-12-04 更新**：F2（CORS）已修复并新增 2 个单测；F1 键碰撞仍开放。
> 审计范围：构建、启动、HTTP API、边界/错误、安全默认值、部署脚本、文档一致性。
> 口径：只写实测；未执行项单列；**不把"能编译"等同于"可用"**。
> **状态更新（2026-12-05）**：本报告为历史快照；Central 发布、GitHub 双仓推送与 ChatNext 5.1 切换已完成，文中“Central 未发布”等状态不再代表当前状态。当前状态见 `ce-5.1-publish-and-consumption-report-20261205.md`。

## 0. 方法与证据

| 项 | 值 |
|---|---|
| 代码版本 | `ce/5.1`（本地工作区，HEAD 与 `origin/ce/5.1` 同源） |
| 构建 | `mvn -o -B -f ce/pom.xml clean package`（12 个单测） |
| 运行 | `java -Dooder.ce.fs.path=… -Dooder.ce.http.port=55342 -jar ce/vfs/vfs-standalone/target/vfs-standalone.jar` |
| 请求工具 | `curl.exe`，记录完整状态行/头/体 |
| 原始日志 | `ce/reports/usability/logs/build.log`、`runtime-audit.log` |
| 截图/指标 | `ce/audit/screenshots/`、`ce/reports/usability/ui-metrics.json` |
| 未执行 | Docker Compose（本机无 Docker）；Central 发布（GPG 阻塞）；八步运行时（CE 三服务未部署） |

## 1. 结论

```
构建：PASS（12/12 单测，BUILD SUCCESS）
启动：PASS（3s 内 /health 200）
基础 API：PASS（PUT 201 / GET 200 / 404 / 405 / 413 / Unicode）
安全默认值：FAIL（0.0.0.0 + 无鉴权）
数据正确性：FAIL（键别名碰撞会静默覆盖）
浏览器集成：PASS（CORS 已修：OPTIONS 204 + 允许方法头）
部署：BLOCKED（无 Docker；ce-agent 镜像不存在）
文档：PARTIAL（用户手册本轮补齐；API 契约仍无 schema）
```

问题计数：**High 1（F1）· Medium 6 · Low 7 · Info 3**；原 High F2（CORS）已修复。

## 2. 构建可用性

| 检查 | 结果 | 证据 |
|---|---|---|
| 聚合 POM 解析 | ✅ | `ce/pom.xml` 两模块均进入 Reactor |
| 干净构建 | ✅ | `clean package` 退出码 0，`BUILD SUCCESS` |
| 单元测试 | ✅ 12/12 | CE-FS 6 + HTTP 6，0 failures/errors |
| 可执行 jar | ✅ | `vfs-standalone.jar` 105,278 B，Main-Class 正确 |
| 离线可复现 | ✅ | 全部依赖来自本地仓库（`-o`） |
| 构建副作用 | ⚠️ | 根工程构建会改商业文件时间戳（已在 CE 流程中隔离；本审计仅构建 CE 模块，未触发） |

## 3. 运行时功能与边界（逐项实测）

| # | 用例 | 期望 | 实测 | 判定 |
|---|---|---|---|---|
| R1 | `GET /health` | 200 + UP | 200 `{"status":"UP","provider":"ce-fs",…}` | ✅ |
| R2 | `PUT /artifacts/a1` | 201 + stored | 201 `{"key":"a1","stored":true}` | ✅ |
| R3 | `GET /artifacts/a1` | 200 + 原文 | 200 `hello` | ✅ |
| R4 | `GET /artifacts/nope` | 404 | 404 `{"error":"not_found",…}` | ✅ |
| R5 | `POST /artifacts/a1` | 405 | 405 | ✅ |
| R6 | `PUT /artifacts/`（空键） | 400 参数错误 | **405** | ❌ F4 |
| R7 | `PUT /artifacts/../../etc/passwd` | 拒绝或安全落盘 | 201，落盘为 `____etc_passwd.ser`，**响应回显原始键** | ⚠️ F6 |
| R8 | `PUT /artifacts/a%2Fb` + `a_b` | 两个独立键 | **互相覆盖，GET 均为 v2** | ❌ F1 |
| R9 | 1.1 MB `PUT` | 413 | 413 `payload_too_large` | ✅ |
| R10 | Unicode `PUT/GET` | 原样回读 | `你好-CE` 原样 | ✅ |
| R11 | `OPTIONS` + Origin | CORS 预检 204 | **204 + `Access-Control-Allow-*`**（2026-12-04 修复） | ✅ |
| R12 | `DELETE` 不存在键 | 幂等 | 204（未单独记录，代码路径确认） | ✅（文档需说明） |
| R13 | 列表端点 | 键列表 | 200 `{"keys":[…]}`，按文件名排序 | ✅ |
| R14 | 大集合列表 | 不加载全部值 | `getAll()` 反序列化全部值 | ⚠️ F5 |

证据：`ce/reports/usability/logs/runtime-audit.log`（含每条状态行）。

## 4. 安全与运维默认值

| 项 | 实测 | 风险 | 建议 |
|---|---|---|---|
| 监听地址 | `0.0.0.0` | 同网段可直接访问 | 默认 `127.0.0.1`，显式 `-Dooder.ce.http.host=0.0.0.0` 才对外 |
| 鉴权 | 无 | 任意读写 | 明确 reference only；生产用宿主鉴权/网关 |
| TLS | 无 | 明文 | 由反向代理终止 |
| 路径穿越 | 存储层清洗 | 低 | 响应回显清洗后的键，或直接 400 |
| 请求体上限 | 1 MiB | 低 | 保留并文档化 |
| 访问日志 | 无 | 排障困难 | 增加 method/path/status/耗时 |
| 健康信息 | 仅 status/provider/root | 缺版本 | 增加 version/commit/uptimeMs |
| 并发 | `synchronized` 单进程 | 多进程不安全 | 文档已声明 |

## 5. 部署可用性

| 检查 | 结果 |
|---|---|
| `compose.yaml` 结构 | ✅ 静态可读；`vfs` 服务依赖本地构建的 jar |
| Docker 实际 `up` | ⏭ 未执行（本机无 Docker） |
| `up.sh/verify.sh/down.sh` | ✅ `bash -n` 通过；未做容器内端到端 |
| `full` profile | ⚠️ `ce-agent` 镜像不存在，不能视为可用 |
| 端口冲突 | ⚠️ 脚本未预检；占用时报错不友好 |
| Windows 体验 | ⚠️ 脚本为 POSIX；需 WSL/Git Bash，且 WSL 与 Windows 端口不互通 |

## 6. 文档一致性

| 项 | 结果 |
|---|---|
| 构建命令与实际产物 | ✅ 一致（`ce/pom.xml`、`vfs-standalone.jar`） |
| 端口/系统属性 | ✅ `ooder.ce.http.port`、`ooder.ce.fs.path` 与实际一致 |
| API 示例 | ✅ 与实测一致 |
| Compose 说明 | ✅ 明确"仅 vfs 可运行、full 未就绪" |
| API schema/OpenAPI | ❌ 缺失（仅有本文端点表） |
| 用户手册 | ✅ 本轮新增 `ce/docs/user-manual.md` |
| 发布说明 | ✅ 明确 Central 未发布及阻塞原因 |

## 7. 问题清单（按严重度）

### High

**F1 · 键别名碰撞导致静默覆盖**
`CeFsBackend.safe()` 将非 `[A-Za-z0-9_.-]` 字符替换为 `_`，`a/b` 与 `a_b` 映射到同一文件。
证据：两次 PUT 均 201，随后两个 GET 都返回 `v2`。
影响：数据丢失且无告警。
建议：键用 URL-safe Base64 或 `hash(key)` 作为文件名，原键写入元数据；补回归测试。

**F2 · 无 CORS（2026-12-04 已修复）**
原：`OPTIONS` 返回 405、无 `Access-Control-Allow-*`，浏览器无法跨源调用。
现：`OPTIONS` 返回 204，响应带 `Allow-Origin/Methods/Headers`；默认 `*`，可用 `-Dooder.ce.http.cors-origin=...` 收紧；新增 2 个单测（CE 聚合 14、镜像 236）。

### Medium

**F3 · 默认监听 `0.0.0.0` 且无鉴权**
建议默认回环，显式放开；启动日志打印监听地址与警告。

**F4 · 空键 PUT 返回 405**
`PUT /artifacts/` 被当作集合端点，返回方法不允许，语义误导。建议 400 `invalid_key`。

**F5 · 列表加载全部值**
`getAll()` 反序列化每个值仅为取键。建议 `listKeys()` 只读文件名。

**F6 · 路径穿越响应回显原始键**
落盘已安全，但 `{"key":"../../etc/passwd"}` 会误导调用方。建议回显清洗后键或 400。

**F7 · 部署脚本缺少前置检查**
`up.sh` 直接调用 `mvn`/`docker`，缺失时报错不明确。建议 `command -v` 检查并给安装提示。

**F8 · API 无稳定错误码/schema**
404/405/413 的 JSON 形状不一致。建议统一 `{error:{code,message}}` 并提供 OpenAPI。

### Low

**F9 · `/health` 缺版本/运行时长**；**F10 · 无访问日志**；**F11 · 未校验 Content-Type**；**F12 · 删除不存在键语义未文档化**；**F13 · 未提供 Windows 原生脚本**；**F14 · Compose 端口冲突无预检**；**F15 · favicon 404 造成控制台噪声**（UI 侧）。

### Info（正向）

- 路径穿越在存储层被阻断（`____etc_passwd.ser` 留在根内）；
- 1 MiB 上限与 413 生效；Unicode 正常；
- 12 个单测为真实断言，非打印式假通过；
- `GET /artifacts` 排序稳定，便于人工核对。

## 8. 建议修复顺序

1. F1 键编码（数据正确性，优先）；
2. F3 默认回环（安全；F2 CORS 已修）；
3. F4/F5/F6（API 语义与内存）；
4. F7/F8 + 访问日志/健康版本（可运维性）；
5. 其余 Low 项随版本迭代。

## 9. 未执行项（不得视为通过）

- Docker Compose `up`（本机无 Docker）；
- CE 三服务（ollama/ce-agent/vfs）联合运行；
- 八步运行时 8/8（`endpoints.json` 为空）；
- Maven Central 发布（GPG `No secret key`）；
- 并发/压力/长稳测试。

## 附录 · 复现命令

```bash
mvn -o -B -f ce/pom.xml clean package
java -Dooder.ce.fs.path=./data/ce-fs -Dooder.ce.http.port=55342 \
  -jar ce/vfs/vfs-standalone/target/vfs-standalone.jar

curl -i http://127.0.0.1:55342/health
curl -i -X PUT --data-binary hello http://127.0.0.1:55342/artifacts/a1
curl -i http://127.0.0.1:55342/artifacts/a1
curl -i -X OPTIONS -H "Origin: http://localhost:3000" \
  -H "Access-Control-Request-Method: PUT" http://127.0.0.1:55342/artifacts/x
```
