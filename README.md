# 错误监控系统

一个基于 `Vite + Vue 3` 的前端错误监控系统，整体方案参考大厂常见的 `Sentry` 思路，并在本地演示版里补齐了更接近生产的能力：

- 浏览器采集运行时错误、异步错误、Vue 组件错误
- 构建阶段上传 `bundle + sourcemap`
- 服务端按 `project / environment / release` 归档产物
- 根据压缩堆栈反查源码位置和代码片段
- SQLite 持久化存储，支持分页、时间筛选和 issue 状态流转
- 告警通知支持 `console / webhook / 企业微信机器人`
- `Playwright + AI` 自动化回归测试

## 当前结构

### 前端

- `src/layouts/AppShell.vue`
  页面整体框架与侧边导航
- `src/router/index.ts`
  多页面路由
- `src/pages/OverviewPage.vue`
  监控概览页
- `src/pages/IssuesPage.vue`
  问题排查页，包含分组、状态流转、breadcrumb、源码反查
- `src/pages/ReleasesPage.vue`
  Release 与 sourcemap 归档页
- `src/pages/TestingPage.vue`
  `Playwright + AI` 自动化测试说明页
- `src/monitoring/client.ts`
  浏览器监控 SDK，负责错误采集与 breadcrumb 记录

### 服务端

- `server/config.js`
  服务、存储和通知配置
- `server/db.js`
  基于 `node:sqlite` 的 SQLite 存储层
- `server/notifier.js`
  告警通知发送器
- `server/app.js`
  API 路由与业务逻辑
- `server/index.js`
  服务启动入口

### 测试

- `playwright.config.ts`
  Playwright 配置
- `tests/e2e/monitoring.spec.ts`
  关键路径端到端用例
- `scripts/run-e2e.mjs`
  一键启动独立服务、构建、预览并执行测试
- `scripts/ai-e2e-report.mjs`
  读取 Playwright JSON 报告，生成 AI 摘要

## 页面路由

- `/`
  监控概览
- `/issues`
  问题排查
- `/releases`
  发布与 sourcemap
- `/testing`
  自动化测试

## 默认配置

### 监控项目

- `projectId`: `vite-vue3-monitor`
- `ingestKey`: `public_demo_key`
- `uploadToken`: `upload_demo_token`

### 通知通道

- `NOTIFIER_PROVIDER=console`
  默认打印到服务端控制台
- `NOTIFIER_PROVIDER=webhook`
  配合 `ALERT_WEBHOOK_URL`
- `NOTIFIER_PROVIDER=wecom`
  配合 `WECOM_BOT_WEBHOOK`

### AI 测试摘要

- `OPENAI_API_KEY`
  配置后 `npm run test:e2e:ai` 会调用模型生成摘要
- `OPENAI_MODEL`
  默认 `gpt-5-mini`

## 本地运行

1. 安装依赖

```bash
npm install
```

2. 启动监控服务

```bash
npm run dev:server
```

3. 启动前端开发环境

```bash
npm run dev
```

4. 构建并上传 sourcemap

```bash
npm run build
```

5. 预览生产构建

```bash
npm run preview
```

## 自动化测试

### 普通 E2E

```bash
npm run test:e2e
```

这条命令会：

1. 使用独立的测试端口和独立 SQLite 目录启动服务
2. 执行生产构建并上传 sourcemap
3. 启动预览站点
4. 运行 Playwright 用例

### E2E + AI 摘要

```bash
npm run test:e2e:ai
```

执行后会在 `playwright-report/ai-summary.md` 里生成摘要：

- 如果没有配置 `OPENAI_API_KEY`，会输出本地降级总结
- 如果配置了 `OPENAI_API_KEY`，会基于 Playwright JSON 报告生成 AI 排障建议

## 关键能力说明

### 问题排查

- issue 分组聚合
- 状态流转：`open / acknowledged / resolved / ignored`
- 负责人认领
- breadcrumb 轨迹查看
- sourcemap 还原源码

### Release 管理

- SQLite 持久化 release 元数据
- sourcemap 文件按 `project/environment/release` 存储
- 支持分页和时间筛选

### 通知告警

- 同组错误出现 `>= 2` 次触发 `warning`
- 同组错误出现 `>= 5` 次触发 `critical`
- 分组标记为 `resolved` 时自动关闭 open alert
- 支持接 `webhook` 和企业微信机器人

## 后续可继续增强

- 接入 MySQL / PostgreSQL / ClickHouse
- 增加用户维度、设备维度和会话维度查询
- 补充性能监控、资源加载异常和接口慢查询
- 引入更完整的告警升级策略与静默规则
- 让 AI 自动读取失败截图和 trace，生成更细的排障结论
