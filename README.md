# Ooder ChatNext CE 5.1

Ooder ChatNext 5.1 Community Edition：协议与 SDK 开源，生产能力留给商业版。

- 功能版本：`5.1.0`
- 发布坐标：`net.ooder:*:5.1.0-ce`（Maven Central，已发布）
- 许可：MIT；`vfs-core` 与流程契约为 Apache-2.0，详见 `NOTICE`
- 详细文档：`ce/README.md`
- 发布与消费审计：`ce/reports/ce-5.1-publish-and-consumption-report-20261205.md`
- 审计博文：`ce/blog/chatnext-5.1-ce.html`

## 构建与测试

```bash
# 25 个模块（20 构件 + 5 父 POM）
mvn -B -f pom.xml test

# CE 自带轻量 VFS（reference only）
mvn -B -f ce/pom.xml package
```

## 目录

| 路径 | 内容 |
|---|---|
| `agent-sdk/` | Agent SDK、LLM、Skills、context / skill SPI |
| `scene-spi/`、`scene-bpm-contract/` | 场景与 BPM 契约 |
| `ooder-domain-spi/`、`workflow/` | 领域契约与流程契约 |
| `ooder-sc-sdk/` | 技能中心客户端 SDK |
| `ooder-common/ooder-annotation/` | 注解与通用类型 |
| `vfs-core/`、`ce/vfs/` | VFS 平台层与 CE 参考实现 |
| `shared/`、`chatnext-min/` | 前端共享资产与最小面板 |
| `drivers/` | Tiny / workflow reference 驱动 |
| `ce/` | 文档、审计、清单、部署、冒烟与测试 |
| `MIRROR-MANIFEST.json` | 同源镜像来源与脱敏统计 |

## 边界

CE 不包含商业宿主 `ooder-pro`、编排内核 `scene-engine`、行业插件与多租户治理。
Tiny 驱动与 `vfs-ce-fs` 标注 `reference only, not for production`；CE 为单租户、单机形态，不承诺 HA / 鉴权 / 性能 SLA。
