# vfs-ce-fs（CE 5.1 reference only）

> **不是生产件**：只用于让 CE 八步闭环的"产物写入 VFS 并回读"有可运行的承接实现。
> 不提供副本、分片、HA、鉴权、跨进程一致性，也不作性能承诺。

## 依赖闭包

```
net.ooder:vfs-ce-fs:5.1.0-ce
├── net.ooder:scene-spi:5.0.0
└── org.slf4j:slf4j-api:2.0.17
```

**不含** `scene-engine`、`vfs-core`、`ooder-vfs-web`、`ooder-sc-client` 等平台模块。

## 使用

```java
StorageProvider fs = new CeFsBackend(Paths.get("./data/ce-fs"));
fs.put("artifacts", "chat-1", "对话产物");
String v = fs.get("artifacts", "chat-1", String.class).orElse(null);
```

系统属性 `ooder.ce.fs.path` 可覆盖默认根目录 `./data/ce-fs`。

## 构建与冒烟测试

```bash
mvn -B -o -f ce/vfs/vfs-ce-fs/pom.xml test
java -cp ce/vfs/vfs-ce-fs/target/classes:ce/vfs/vfs-ce-fs/target/test-classes \
  net.ooder.ce.fs.CeFsBackendSmokeTest
mvn -B -o -f ce/vfs/vfs-ce-fs/pom.xml dependency:tree
```

## 限制（诚实口径）

- 值必须 `Serializable`（参考实现用 JDK 对象序列化）；
- 单进程内 `synchronized`，多进程并发写同一文件不保证安全；
- 键/集合名做 `[A-Za-z0-9_.-]` 白名单清洗，避免路径穿越；
- 生产请替换为自有 `StorageProvider` 实现，`@ConditionalOnMissingBean` 语义由宿主提供。
