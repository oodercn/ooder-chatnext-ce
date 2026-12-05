# CE 5.1 独立消费冒烟

目的：验证 `net.ooder:*:5.1.0-ce` 已可从 **Maven Central** 被外部工程消费（不依赖本仓反应堆）。

## 前置

- JDK 25（`agent-sdk-core` 等构件的 class 主版本为 69）
- Maven 3.9+
- 若 `settings.xml` 配置了阿里云等镜像，注意新发布构件可能有同步延迟；可用不带镜像的 settings 直连 `repo.maven.apache.org`

## 运行

```bash
# 1) 编译
mvn -B clean compile

# 2) 运行
mvn -B exec:java
```

严格验证（全新空本地仓库，强制从 Central 下载）：

```bash
mvn -B -Dmaven.repo.local=.m2-fresh clean compile
mvn -B -Dmaven.repo.local=.m2-fresh exec:java
```

## 期望输出

```text
=== CE 5.1 consumer smoke ===
[annotation] CommonYesNoEnum.YES=YES
[bpm] ActivityStatus.RUNNING=RUNNING active=true matches(running)=true
[context] uri=ctx://conv/smoke-conv path=ce-root/conv/smoke-conv
[scene] get=v1 exists=true type=smoke-memory
[sdk] OoderSDK=net.ooder.sdk.api.OoderSDK
[sdk] SkillRegistry=net.ooder.skills.api.SkillRegistry
[sdk] LlmService=net.ooder.sdk.llm.service.LlmService
SMOKE_OK
```

## 2026-12-05 实测

- 全新空仓库 `.m2-fresh` 从 Central 下载到 9 个 `net.ooder:*:5.1.0-ce` jar：
  `agent-sdk-core`、`llm-sdk`、`skills-framework`、`scene-spi`、`context-spi`、
  `scene-bpm-contract`、`ooder-annotation`、`ooder-sc-client`、`ooder-sc-spi`
- `clean compile` + `exec:java` 均 `BUILD SUCCESS`，输出 `SMOKE_OK`
