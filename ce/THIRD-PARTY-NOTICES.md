# Third-Party Notices（模板 / 发布前须生成最终版）

> 状态：**模板**。CE 发布前必须执行下方命令生成 `SBOM` 与本文件的最终版，随发行物一并交付。
> 本模板列出白名单 POM 中已确认的第三方依赖族，用于人工核对；**不得**当作完整清单对外发布。

## 生成命令（发布门禁）

```bash
mvn -B org.cyclonedx:cyclonedx-maven-plugin:makeAggregateBom \
  -DoutputFormat=json -DoutputName=sbom -DincludeScope=runtime
# 产物：target/sbom.json → 复制到发布目录，并据此更新本文件
```

## 已知依赖族（来自白名单模块 POM，需逐项确认许可证文本）

| 依赖族 | 典型坐标 | 许可（待核） | 来源模块 |
|---|---|---|---|
| Jackson | `com.fasterxml.jackson.core:jackson-databind` | Apache-2.0 | agent-sdk-mcp、llm-sdk |
| SLF4J | `org.slf4j:slf4j-api` | MIT | agent-sdk-*、llm-sdk |
| Fastjson2 | `com.alibaba.fastjson2:fastjson2` | Apache-2.0 | agent-sdk-core、llm-sdk、vfs-core |
| Spring Boot | `org.springframework.boot:spring-boot-starter*` | Apache-2.0 | starter / llm-sdk / vfs-core |
| SQLite JDBC | `org.xerial:sqlite-jdbc` | Apache-2.0 | vfs-core |
| MySQL Connector | `mysql:mysql-connector-java` | GPL-2.0 **需确认**（建议 CE 移除或换 MariaDB） | vfs-core |
| Redis 客户端 | `org.springframework.boot:spring-boot-starter-data-redis` | Apache-2.0 | vfs-core |
| Commons IO / Lang3 | `commons-io`、`org.apache.commons:commons-lang3` | Apache-2.0 | vfs-core |
| pinyin4j | `com.belerweb:pinyin4j` | Apache-2.0（待核） | vfs-core |
| Lombok | `org.projectlombok:lombok` | MIT | vfs-core、llm-sdk |

## 发布前核对项

- [ ] SBOM 已生成且与 CE 实际构件一致
- [ ] GPL 类依赖已从 CE 构建树移除或取得合法例外（MySQL Connector 优先处理）
- [ ] 每个依赖的许可文本已随发行物附带
- [ ] `vfs-core` 的 Apache-2.0 声明已应用（见 `patches/vfs-core-license.patch`）
- [ ] 本文件由模板升级为最终清单后移入发布目录
