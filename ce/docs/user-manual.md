# ChatNext 5.1 CE 用户手册（轻量 VFS 服务）

> 适用版本：`5.1.0-ce` · 分支 `ce/5.1` · 更新：2026-12-03
> 定位：**reference only**。CE 当前可独立运行的是轻量 VFS HTTP 服务；完整 Agent 运行时（ce-agent/MCP/A2A/流程）尚未就绪。

## 1. 你能用它做什么

- 在本地启动一个最小的"对话产物"存储服务；
- 通过 HTTP 写入、读回、列出、删除文本产物；
- 用 Docker Compose（可选）把该服务跑在容器里；
- 作为 `StorageProvider` 的参考实现，验证 CE 的存储契约。

不能做：多租户、鉴权、TLS、HA/副本、跨进程一致性、生产级性能承诺。

## 2. 前置条件

| 依赖 | 版本 | 必需 |
|---|---|---|
| JDK | Temurin 25（`maven.compiler.release=25`） | 是 |
| Maven | 3.9.x（本项目实测 3.9.16，可离线 `-o`） | 是 |
| Docker + Compose | 任意较新版本 | 否（仅容器部署） |
| curl | 任意 | 否（验证用） |

> JDK 11/21 会因 class 版本或 release 25 失败；不要混用。

## 3. 快速开始（3 步）

```bash
# 1) 构建（在仓库根）
mvn -o -B -f ce/pom.xml clean package

# 2) 启动（默认 5341；数据写 ./data/ce-fs）
java -Dooder.ce.fs.path=./data/ce-fs -Dooder.ce.http.port=5341 \
  -jar ce/vfs/vfs-standalone/target/vfs-standalone.jar

# 3) 验证
curl http://127.0.0.1:5341/health
curl -X PUT --data-binary "hello" http://127.0.0.1:5341/artifacts/demo
curl http://127.0.0.1:5341/artifacts/demo
```

看到 `CE_FS_HTTP_READY port=5341` 即启动成功。

## 4. 配置

| 配置 | 方式 | 默认 | 说明 |
|---|---|---|---|
| 数据根目录 | `-Dooder.ce.fs.path=...` | `./data/ce-fs` | 绝对/相对路径均可；目录自动创建 |
| HTTP 端口 | `-Dooder.ce.http.port=...` | `5341` | 端口占用会启动失败 |
| 监听地址 | 代码固定 `0.0.0.0` | 全部网卡 | **无鉴权**，仅建议本机/隔离网使用 |
| CORS 允许源 | `-Dooder.ce.http.cors-origin=...` | `*` | 浏览器跨源调用；生产建议收紧 |

> 环境变量 `OODER_CE_FS_PATH` **不会**生效：`CeFsBackend` 读的是 JVM 系统属性。容器里请用 `JAVA_TOOL_OPTIONS`。

## 5. HTTP API

集合名固定为 `artifacts`；值为 UTF-8 文本，单次 ≤ 1 MiB。

| 方法 | 路径 | 成功 | 说明 |
|---|---|---|---|
| GET | `/health` | 200 | `{"status":"UP","provider":"ce-fs","root":"..."}` |
| GET | `/artifacts` | 200 | `{"keys":["a1","a2"]}` |
| PUT | `/artifacts/{key}` | 201 | 请求体即值；空键返回 405（已知问题） |
| GET | `/artifacts/{key}` | 200 | 返回原文；不存在 404 |
| DELETE | `/artifacts/{key}` | 204 | 删除不存在的键也返回 204 |
| 其他 | `/artifacts/{key}` | 405 | 只支持 GET/PUT/DELETE |

示例：

```bash
# 写入
curl -i -X PUT --data-binary "报告正文" http://127.0.0.1:5341/artifacts/report-001

# 读回
curl -i http://127.0.0.1:5341/artifacts/report-001

# 列表
curl -i http://127.0.0.1:5341/artifacts

# 删除
curl -i -X DELETE http://127.0.0.1:5341/artifacts/report-001
```

错误示例：

```json
{"error":"not_found","key":"report-999"}
{"error":"payload_too_large","max":1048576}
{"error":"method_not_allowed"}
```

## 6. Docker Compose 部署（可选）

```bash
# 1) 必须先构建 jar（Dockerfile 直接 COPY）
mvn -o -B -f ce/pom.xml package -DskipTests

# 2) 只启动可运行的 vfs 服务
docker compose -f ce/deploy/compose.yaml up -d --build vfs

# 3) 验证（health → put → get → delete）
bash ce/deploy/verify.sh

# 4) 停止（保留数据）
bash ce/deploy/down.sh
```

说明：

- `vfs` 服务镜像基于 `eclipse-temurin:25-jre`，数据卷 `./data/ce-fs`；
- `ollama` / `ce-agent` 仅在 `full` profile 中声明，**镜像尚不存在，不要执行 `--profile full`**；
- 端口可用 `CE_FS_PORT` 覆盖：`CE_FS_PORT=15341 bash ce/deploy/up.sh`。

## 7. 数据与备份

- 落盘路径：`<root>/artifacts/<清洗后的键>.ser`（JDK 对象序列化）；
- 备份：直接复制整个 `data/ce-fs` 目录（服务运行中复制可能不一致，建议先停止）；
- 重置：停止服务后删除 `data/ce-fs`；
- **不要手工改 `.ser` 文件**，格式随 JDK 序列化变化，不保证跨版本兼容。

## 8. 常见问题

**Q1：启动报端口占用？**
换端口：`-Dooder.ce.http.port=15341`，或先停止占用进程。

**Q2：`PUT` 返回 413？**
请求体超过 1 MiB。CE-FS 是参考实现，不支持大对象；请分片或改用生产 VFS。

**Q3：`PUT /artifacts/` 返回 405？**
当前实现把空键当作集合端点，返回方法不允许；这是已知问题（见可用性审计 F4），不要依赖该行为。

**Q4：两个不同的键互相覆盖？**
已知问题：键清洗会把非 `[A-Za-z0-9_.-]` 字符替换为 `_`，`a/b` 与 `a_b` 会落到同一文件（审计 F1）。请使用字母/数字/下划线/点/短横线作为键。

**Q5：浏览器页面调用 API 被 CORS 拦截？**
5.1.0-ce 已支持 CORS：`OPTIONS` 返回 204，默认 `Access-Control-Allow-Origin: *`，允许 GET/PUT/DELETE。可用 `-Dooder.ce.http.cors-origin=https://your-ui` 收紧；若仍被拦截，检查反向代理是否剥离了 CORS 头。

**Q6：`GET /artifacts` 很慢/占内存？**
列表会反序列化所有值（审计 F5）。大集合请改用生产 VFS 或自行实现 `StorageProvider`。

**Q7：容器里改环境变量不生效？**
路径必须用 JVM 属性：`JAVA_TOOL_OPTIONS="-Dooder.ce.fs.path=/data/ce-fs"`。

**Q8：能用于生产吗？**
不能。无鉴权/TLS/HA，单进程 `synchronized`，仅用于闭环验证。

## 9. 故障排查

| 现象 | 检查 |
|---|---|
| `BUILD FAILURE` 且提示 release 25 | 确认 `JAVA_HOME` 指向 JDK 25 |
| `ClassNotFoundException`/`NoClassDefFoundError` | 用 `mvn -f ce/pom.xml package` 生成的 fat jar，不要用 `target/classes` 直接跑 |
| `CE_FS_HTTP_READY` 未出现 | 看 stderr；多为端口占用或数据目录无权限 |
| `curl` 连接拒绝 | 确认进程存活、端口一致、未被防火墙拦截 |
| 中文乱码 | 请求体按 UTF-8 发送；响应 `Content-Type` 为 `text/plain; charset=utf-8` |

## 10. 已知限制（务必阅读）

1. 无鉴权、无 TLS、默认监听所有网卡；
2. 键清洗存在别名碰撞（F1）；
3. CORS 默认 `*`（可收紧，见 Q5）；
4. 列表加载全部值（F5）；
5. 仅文本、≤1 MiB；
6. 单进程、无 HA/副本/分片；
7. 无访问日志、无指标、无 OpenAPI；
8. CE 运行时 UI 与 Agent 服务未就绪，不能按"完整平台"使用。

## 11. 相关文档

- 构建/部署/发布：`ce/docs/build-and-deploy.md`
- 外部商业服务集成：`ce/docs/integration-commercial-services.md`
- 可用性审计：`ce/reports/ce-5.1-usability-audit-20261203.md`
- UI/UE 审计：`ce/reports/ce-5.1-ui-ue-audit-20261203.md`
- 测试报告：`ce/reports/ce-5.1-open-source-test-report.md`
