# 错误监控系统

一个基于 `Vite + Vue 3` 的前端错误监控演示项目，方案参考大厂常用的 `Sentry` 设计思路：

- 浏览器采集运行时错误、异步错误、Vue 组件错误
- 构建阶段产出并上传 sourcemap 到监控服务
- 服务端依据 `release + minified file + line/column` 反查原始源码
- 控制台面板中查看错误聚合、搜索筛选与源码定位结果
- 引入 `project / environment / release` 维度与上传鉴权
- 支持错误状态流转、breadcrumb 轨迹和基础告警规则

## 技术架构

### 前端

- `Vite + Vue 3`
- 自定义监控 SDK，负责拦截 `window.onerror`、`unhandledrejection`、`app.config.errorHandler`
- `Vite Plugin` 在 `build` 后自动上传 sourcemap
- SDK 自动记录点击、页面加载、网络请求等 breadcrumb

### 服务端

- `Express`
- 本地文件持久化存储 release、bundle、sourcemap、错误事件
- 使用 `source-map` 库做堆栈映射，还原源码与代码片段
- 基于 `X-Monitor-Project`、`X-Monitor-Key`、`X-Monitor-Token` 做项目鉴权
- 对同类错误按指纹分组，支持搜索与分组详情查看
- 支持 `open / acknowledged / resolved / ignored` 状态流转
- 内置基础阈值告警：同组错误出现 `>= 2` 次触发 `warning`，`>= 5` 次触发 `critical`

## 默认鉴权配置

演示项目内置了一组默认配置：

- `projectId`: `vite-vue3-monitor`
- `ingestKey`: `public_demo_key`
- `uploadToken`: `upload_demo_token`

你也可以通过环境变量覆盖：

```bash
MONITOR_DEFAULT_PROJECT=my-app
MONITOR_INGEST_KEY=my-public-key
MONITOR_UPLOAD_TOKEN=my-upload-token
MONITOR_ENVIRONMENT=production
```

## 快速开始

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

4. 构建并上传 sourcemap（带上传鉴权）

```bash
npm run build
```

`build` 会将 `dist/assets/*.js.map` 与构建后的 bundle 一起上传到 `http://127.0.0.1:3001`，并携带项目与上传令牌。

5. 预览生产构建

```bash
npm run preview
```

## 典型使用链路

1. 先启动监控服务 `npm run dev:server`
2. 执行 `npm run build`，把当前 release 的 sourcemap 上传上去
3. 访问预览页面，点击“制造运行时错误 / 异步错误 / Vue 错误”
4. 页面会将错误上报到监控服务
5. 在左侧查看错误聚合与搜索结果，在右侧查看经过 sourcemap 反查后的原始源码行列号与代码片段
6. 在详情区可查看 breadcrumb、切换处理状态，并看到打开中的告警

## 目录结构

```text
.
├── plugins/
│   └── uploadSourcemapPlugin.ts
├── server/
│   └── index.js
├── src/
│   ├── monitoring/client.ts
│   ├── App.vue
│   ├── main.ts
│   └── style.css
└── vite.config.ts
```

## 生产化建议

- 接入鉴权与项目维度隔离，避免任意客户端上传 sourcemap
- 使用对象存储保存 sourcemap，并设置严格的上传与访问策略
- 增加告警、用户行为面包屑、性能指标、会话回放
- 接入 MySQL / PostgreSQL / ClickHouse 等存储错误事件
- 上传流程补充 CI/CD 自动 release 管理
