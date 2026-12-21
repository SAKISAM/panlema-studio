# 盘了嘛工作台（Panlema Studio）开源架构文档

> **项目定位**：面向网盘推广者、资源站长与自媒体创作者的开源多网盘运营与多平台内容分发工作台。  
> **官方网站**：[panlama.com](https://panlama.com) · **开源仓库**：[SAKISAM/panlema-studio](https://github.com/SAKISAM/panlema-studio) · **开源协议**：MIT License (Open-Core)

---

## 1. 总体架构概览

盘了嘛工作台采用 **「单机本地优先（Local-First）+ 前后端同端口一体化 + 三端协同」** 架构，所有账号凭证与业务数据均落盘至本机 SQLite，无需部署外部数据库，也不强制上传云端。

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                             用户交互三端                                  │
├─────────────────────────┬─────────────────────────┬─────────────────────┤
│  Electron 桌面客户端     │  盘了嘛助手浏览器插件    │  手机 PWA 2 步极速发 │
│  (desktop/main.cjs)     │  (extension/ MV3)       │  (public/sw.js)     │
│  Windows .exe / macOS   │  Chrome / Edge 侧边栏    │  扫码免安装桌标      │
└────────────┬────────────┴────────────┬────────────┴──────────┬──────────┘
             │ HTTP 127.0.0.1:<port>   │ HTTP / API            │ LAN / HTTP
             ▼                         ▼                       ▼
┌─────────────────────────────────────────────────────────────────────────┐
│             Express 5 单端口服务 (server/index.ts · 默认 3005)            │
│   - 静态托管 Vue 3 + Tailwind CSS 4 SPA (dist/)                          │
│   - REST API 路由层 (server/routes/*)                                    │
│   - 多网盘适配器层 (server/adapters/*: 夸克/百度/阿里/迅雷/UC/115 等)     │
│   - 扫码登录服务 (server/services/qrLogin.ts)                            │
│   - 多平台分发适配器 (server/adapters/pushPlatforms.ts)                  │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │ Node.js >= 22 内置 node:sqlite
                                     ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                     SQLite WAL 本地持久化存储                            │
│  - 源码开发模式：data/studio.db（可通过 PANLEMA_DB_PATH 自定义）          │
│  - 桌面客户端模式：app.getPath('userData')/panlema-studio.db             │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. 目录结构说明

| 目录 / 文件 | 职责 |
| :--- | :--- |
| `src/` | Vue 3 + TypeScript + Tailwind CSS 4 前端 SPA，包含 11 大功能板块与 34+ 视图页面 |
| `server/` | Express 5 后端服务、SQLite 表结构（`db.ts` / `pushDb.ts`）、网盘适配器、扫码与多平台分发路由 |
| `shared/` | 前后端共享 TypeScript 类型定义（`shared/types.ts`） |
| `desktop/` | Electron 桌面端主进程（`main.cjs`）、安全 Preload 桥接（`preload.cjs`）与桌面图标资源 |
| `extension/` | 盘了嘛助手（Panlema Assistant）Chrome / Edge Manifest V3 开源浏览器插件源码 |
| `public/` | PWA 清单（`manifest.webmanifest`）、Service Worker（`sw.js`）与品牌图标 |
| `scripts/` | E2E 自动化测试、浏览器验收、插件打包与图标生成脚本 |
| `.github/workflows/` | GitHub Actions 全平台自动化出包流水线（Windows NSIS / macOS DMG / 插件 ZIP / Release） |

---

## 3. 11 大核心板块划分

1. **工作台与新人指引**：一键四合一转链主工作台、6 阶段新人指引中心、桌面端/插件/手机端三端分发中心。
2. **多网盘与文件管理**：夸克/百度真实扫码与多网盘统一适配器、目录树文件管理、本地上传记录。
3. **转存与跨网盘搬运**：批量转存与路径模板、文本原位转链替换、跨网盘分片搬运。
4. **广告清理 · 植入 · 改名**：广告文件扫描清理、推广文本与真实图片（二维码/海报 ≤10MB 直传夸克 OSS）植入、5 规则正则批量重命名与实时预览。
5. **分享 · 测活 · 监控**：批量创建分享、全量链接测活与失效补链导出、浏览与转存趋势监控。
6. **自动同步与智能追更**：源目录增量同步、剧集/专栏智能追更出链。
7. **盘搜 · 资源库 · 订阅**：双默认真实源盘搜（考试日历 + KK小站）一键转链、海报墙资源库与元数据刮削、订阅源与口令批量导入。
8. **AI 智能整理与刮削**：支持 OpenAI 兼容模型（如 DeepSeek/Qwen），留空时自动切换内置本地规则引擎。
9. **任务 · 日志 · 开放 API**：任务执行队列流水、系统日志、消息通知与 OpenAPI Key 权限管理。
10. **多平台分发（极简 4 入口）**：电脑端浏览器插件一键同步 22 个主流内容平台（覆盖图文自媒体、社媒种草、知识社区、技术博客 4 大类）、手机 2 步极速发、极简 3 步 QQ 群群发（折叠保留 NapCat/OneBot 进阶推送）与素材库合集归并。
11. **专业设置中心与真实 VIP 激活门禁**：12 项完整配置，并基于前后端双重硬锁（`requireVip` 中间件 + 激活码弹窗）实现免费版与 VIP 升级版分级权益控制。

---

## 4. 桌面端与三端协同机制

### 4.1 Electron 桌面端（`desktop/` + `electron-builder.yml`）
- **零外部数据库依赖**：Electron 36 内置 Node.js 22.19+，原生提供 `node:sqlite`，打包无需任何 C++ 原生模块重编译。
- **独立后端进程**：`desktop/main.cjs` 通过 `utilityProcess.fork()` 启动已编译的 `dist-server/server/index.js`，并设置工作目录为可写的 `app.getPath('userData')`。
- **安全可写路径**：通过环境变量 `PANLEMA_DB_PATH` 将 SQLite 写入 `userData/panlema-studio.db`，避免向只读的 `app.asar` 或安装目录写入数据；静态页面（`PANLEMA_STATIC_DIR`）与插件离线包（`PANLEMA_ARTIFACTS_DIR`）通过 `extraResources` 提供。
- **自动端口与系统托盘**：默认探测 `127.0.0.1:3005`，若被占用自动顺延至空闲端口；关闭主窗口默认最小化到系统托盘，支持一键在默认浏览器打开或重启本地后端。

### 4.2 开源浏览器插件（`extension/`）
- 采用 Chrome / Edge **Manifest V3** 与 `sidePanel` API。
- 支持一键关联当前浏览器已登录的夸克/百度账号至本地工作台，支持任意网页网盘链接抓取与 22 个主流内容平台（富文本/Markdown/短动态）一键同步填入。

### 4.3 手机 PWA（`public/`）
- `public/sw.js` 仅缓存前端静态壳资源，**绝不拦截 `/api/*` 动态接口**，保证状态实时准确。

---

## 5. 本地开发与 CI 出包流水线

```bash
# 类型检查 + 前后端构建 + 浏览器插件打包
npm run typecheck
npm run build
npm run build:extension

# 运行全链路沙盒 E2E 测试
npm run test:e2e

# 本地打包桌面安装包
npm run desktop:pack:win   # Windows x64 NSIS (.exe)
npm run desktop:pack:mac   # macOS arm64 DMG (.dmg)
```

GitHub Actions 工作流（`.github/workflows/release-installers.yml`）在推送 `v*` 标签或手动触发 `workflow_dispatch` 时，并行构建：
- `Panlema-Studio-<version>-Windows-Setup.exe`（`windows-latest`）
- `Panlema-Studio-<version>-macOS-arm64.dmg`（`macos-14`，显式关闭无证书自动签名）
- `panlema-assistant-extension.zip`（`ubuntu-latest`）

全部构建成功后自动汇总并生成 `SHA256SUMS.txt` 发布至 GitHub Releases。
