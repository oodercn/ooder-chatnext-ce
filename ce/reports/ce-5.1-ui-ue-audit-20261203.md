# ChatNext 5.1 CE 独立 UI/UE 审计（2026-12-03）

> 审计对象：CE 当前**唯一可在本地完整渲染的用户界面**——对外说明页 `ce/blog/chatnext-5.1-ce.html`；
> 以及运维/集成人员直接面对的 VFS HTTP 响应面（health / 列表 / 404）。
> 方法：本地静态服务器 + Playwright CLI 0.1.19，桌面 1440×900、移动 390×844，桌面/移动全页截图 + DOM/可访问性指标。
> 说明：CE 运行时 UI（`chatnext-min`）目前只有 JS 片段、无 HTML 入口、无后端，**不可渲染**，故不伪造其 UI 审计。
> **状态更新（2026-12-05）**：本报告为历史快照；博文已更新为发布→架构→独立消费→ChatNext 切换→实测截图版本，原“NOT_READY / 未发布”状态卡不再代表当前状态。

## 0. 证据

| 类型 | 路径 |
|---|---|
| 桌面首屏 | `ce/audit/screenshots/blog-desktop.png` |
| 桌面全页 | `ce/audit/screenshots/blog-desktop-full.png` |
| 移动首屏 | `ce/audit/screenshots/blog-mobile.png` |
| 移动全页 | `ce/audit/screenshots/blog-mobile-full.png` |
| API 健康 | `ce/audit/screenshots/api-health.png` |
| API 404 | `ce/audit/screenshots/api-404.png` |
| API 列表 | `ce/audit/screenshots/api-list.png` |
| 指标 JSON | `ce/reports/usability/ui-metrics.json` |

复现：`python -m http.server 8088 --directory e:\github\a2ui`，访问 `/ce/blog/chatnext-5.1-ce.html`。

## 1. 结论

```
视觉与信息架构：良好（层级清晰、三问题主线、状态卡可读）
响应式：基本可用（无横向溢出），但移动导航被裁切且无滚动提示
可访问性：语义地基良好；触控目标偏小、缺跳过导航
API 响应面：可用但"机器味"重（单行 JSON、无 schema/错误目录）
```

问题计数：**Medium 2 · Low 6 · Info 4**。

## 2. 页面结构与可访问性（实测）

| 指标 | 桌面 | 移动 |
|---|---|---|
| viewport | 1440×900 | 390×844 |
| 文档 scrollWidth / innerWidth | 1440 / 1440 | 390 / 390 |
| 横向溢出 | 否 | 否 |
| `h1 / h2 / h3` | 1 / 9 / 4 | 同 |
| 导航链接 | 8 | 8（可横向滚动） |
| 缺失锚点目标 | 0 | 0 |
| 图片 alt | 6/6 | 6/6 |
| 地标 header/nav/main/footer | 4/4 | 4/4 |
| `lang` | zh-CN | zh-CN |
| 正文字号 | — | 16px |
| 导航触控高度 | — | **24.5px** |
| console 错误 | 1（favicon 404） | 1（favicon 404） |

正向：标题层级正确、无跳级；每个导航锚点都有对应 section；6 张截图均有中文 alt；FAQ 使用原生 `<details>`，键盘可操作；表格在窄屏横向滚动而非撑破布局。

## 3. 视觉与信息架构（基于截图）

**做得好的**
- Hero 三行内讲清"是什么/给谁/怎么读"，三个问题在主视觉后立刻出现。
- 状态卡用 PASS / VERIFIED / NOT_READY / 0 四张卡，颜色之外还有文字标签，不依赖颜色单独传达状态。
- 正文最大宽度约 1080px，长文可读性良好；代码/表格/提示块样式统一。
- 深色底与浅色文字的对比度充足（muted #9aa8c4 对 #0b1020 约 7:1，达到 WCAG AA/AAA）。

**问题**
- **U1（Medium）移动端导航被裁切且无滚动提示**：390px 下最后两项（测试明细/动手/FAQ）不可见，`nav .wrap` 可滚动但没有渐隐/箭头提示，用户容易以为导航就这些。
- **U2（Medium）导航触控目标过小**：8 个链接高度均 24.5px，低于 44×44 的常见触控建议；移动端误触/难点。
- **U3（Low）favicon 404**：每次加载产生一条 console 错误，影响"干净控制台"的验收。
- **U4（Low）缺"跳到正文"链接**：键盘用户需依次 Tab 过 8 个导航链接才能到内容。
- **U5（Low）长页缺少回到顶部/目录**：全页高度约 6,600px（桌面全页截图），虽然有 sticky 导航，但深读后回跳成本高。
- **U6（Low）状态卡在窄屏变为单列**：信息密度下降，但可接受；建议保持 2 列或折叠"0 改动"卡。

## 4. API 响应面（运维/集成 UX）

| 观察 | 评价 | 建议 |
|---|---|---|
| `/health` 返回单行 JSON | 机器友好，人读一般 | 增加 `version`、`commit`、`uptimeMs` |
| 404 返回单行 JSON，浏览器需点"美观输出" | 排障体验差 | 统一错误结构 + 文档化错误码 |
| 列表返回 `{"keys":[…]}` | 简洁明确 | 增加 `count`、分页（大集合） |
| 无 OpenAPI/示例页 | 集成成本高 | 提供 `openapi.json` 或静态 API 页 |
| 无 CORS | 浏览器端无法直接联调 | 见可用性审计 F2 |

**U7（Low）**：API 错误响应没有人类可读的 message 字段（404 只有 `error/key`），排障需查代码。
**U8（Low）**：`/health` 不含版本，无法从响应判断部署的是哪个构建。
**U9（Info）**：JSON 单行是合理默认；浏览器"美观输出"可缓解，不建议为此引入 HTML 错误页。
**U10（Info）**：API 无 UI 是当前范围决定的，不应把 `chatnext-min` 的缺失包装成"已完成 UI"。

## 5. 设计建议（按优先级）

1. **移动导航**：改为换行网格或汉堡菜单；若保留横向滚动，加右侧渐隐与 `aria-label="更多导航"`。
2. **触控目标**：导航链接 `padding: 10px 12px; min-height: 44px`，保持视觉紧凑可用负 margin 抵消。
3. **可访问性**：新增 `<a class="skip" href="#questions">跳到正文</a>`，聚焦时显示；补 favicon（可用 `data:,` 占位消除 404）。
4. **回到顶部**：右下角悬浮按钮，滚动 > 800px 显示；或每节末尾"返回顶部"。
5. **API 契约**：提供 `openapi.json` + 统一错误 `{error:{code,message}}`；`/health` 加版本与 uptime。
6. **状态卡**：窄屏保持 2 列，`0 改动`卡可降级为一行说明，减少首屏长度。

## 6. 未覆盖

- `chatnext-min` 真实页面（无 HTML 入口/后端，不可渲染）；
- 真实用户可用性测试（无样本）；
- 屏幕阅读器实机（仅 DOM 语义与键盘可达性静态检查）；
- 高对比度/强制颜色模式、200% 缩放；
- API 压力下的响应时间与错误率（未做压测）。

## 7. 截图索引说明

- `blog-desktop.png`：首屏，可见 Hero、状态卡、三个问题入口；
- `blog-mobile.png`：移动首屏，可见导航在"真实环境…"处被裁切（U1）；
- `api-404.png`：浏览器直接渲染单行 JSON，含"美观输出"开关（U7）；
- `api-health.png` / `api-list.png`：健康与列表响应。
