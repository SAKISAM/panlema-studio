# 盘了嘛工作台（Panlema Studio）

> **开源、免费起步的多网盘运营与多平台内容分发工作台** · 面向网盘推广者、资源站长与自媒体创作者  
> 官方网站：**[盘了嘛（panlama.com）](https://panlama.com)** · 开源仓库：**[SAKISAM/panlema-studio](https://github.com/SAKISAM/panlema-studio)** · 架构文档：**[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** · 开源协议：**MIT License (Open-Core)**

**盘了嘛工作台（Panlema Studio）** 完整集成 **11 大功能板块**，覆盖多网盘一键转链、夸克/百度真实扫码绑定、广告清理与真实图片推广植入（支持本地二维码/海报直传夸克云端）、批量去水印重命名、分享测活与监控、自动同步与智能追更、双源全网盘搜（考试日历 + KK小站）、AI 智能整理，以及极简三端分发体系：

- 🖥️ **盘了嘛工作台桌面端（Panlema Studio）**：Windows（`.exe`）与 macOS（`.dmg`）原生安装包（Electron 36 + Node 22 内置 `node:sqlite`），双击即启全 11 板块本地后端，自动寻空闲端口，SQLite 本地持久化，零云端强制上传。
- 🧩 **盘了嘛助手浏览器插件（Panlema Assistant）**：轻量开源 Chrome / Microsoft Edge（MV3）侧边栏插件，1 键复用浏览器夸克/百度登录态（免 F12 抄 Cookie）、任意网页嗅探网盘链接、6 大主流创作平台（微信公众号、知乎、微博、百度贴吧、B站、小红书）自动开页填表（0 风控）。
- 📱 **手机 2 步极速发（PWA 免安装桌标）**：扫码添加到手机主屏幕，自动生成高清推广配图卡（3:4 / 16:9）与 5 大平台高转化文案，复制完直接跳转对应 App 发布。

---

## 一、界面预览（纯沙盒演示数据）

| 一键四合一转链主工作台 | 6 阶段新人指引中心 |
| :---: | :---: |
| ![一键四合一转链](artifacts/screenshots/02-transfer-pipeline-result.png) | ![新人指引中心](artifacts/screenshots/13-guide-center.png) |

| 电脑端插件一键发帖 | 极简 3 步 QQ 群群发 |
| :---: | :---: |
| ![电脑插件一键发帖](artifacts/screenshots/25-push-posts.png) | ![QQ群极速群发](artifacts/screenshots/31-push-qq-groups.png) |

| 手机 2 步极速发（PWA） | 盘了嘛助手浏览器插件（MV3） |
| :---: | :---: |
| ![手机极速发](artifacts/screenshots/34-mobile-express.png) | ![盘了嘛助手插件](artifacts/screenshots/37-extension-sidepanel.png) |

---

## 二、快速获取（三端分发）

### 1. 直接下载桌面安装包与开源插件（推荐）
在 GitHub Releases 页面下载或运行 GitHub Actions `Release Panlema Studio Installers & Extension` 工作流，即可一键获取全套成品：
- **Windows 安装包**：`Panlema-Studio-1.0.0-Windows-Setup.exe`（NSIS 安装向导，支持自定义安装路径与系统托盘）
- **macOS 安装包**：`Panlema-Studio-1.0.0-macOS-arm64.dmg`（Apple Silicon 原生构建，已完成完整递归 ad-hoc 签名并通过 `codesign --verify --deep --strict` 校验，拖拽至 Applications 即可运行）
- **开源浏览器插件**：`panlema-assistant-extension.zip`（Edge / Chrome 开启开发者模式后拖入 30 秒直装）

> **🍎 macOS 首次打开提示（1 秒放行）**：  
> 当前开源版本尚未接入 Apple Developer 付费公证，拖拽到「应用程序（Applications）」后首次双击如遇 macOS 安全拦截提示，打开「终端」执行以下命令即可 1 秒放行：
> ```bash
> xattr -cr /Applications/盘了嘛工作台.app
> ```
> （也可在「系统设置 → 隐私与安全性」底部点击「仍要打开」。）

> 推送 `v*` 标签（如 `git tag v1.0.0 && git push origin v1.0.0`）或在 GitHub Actions 页面点击 **Run workflow** 即可自动云端出包并发布 Release，不污染本机环境。

### 2. 开发者本地源码启动（单端口 `3005`）
环境要求：**Node.js >= 22**（内置 `node:sqlite`，零外部数据库依赖）。

```bash
# 1. 安装依赖
npm install

# 2. 开发模式（前端 Vite 5173 热更新，API 代理至 3005）
npm run dev

# 3. 生产模式（编译前后端并单端口一键启动，默认 PORT=3005）
npm run build && npm run start

# 4. 构建开源浏览器插件离线包 -> artifacts/panlema-assistant-extension.zip
npm run build:extension
```

启动后打开浏览器访问：**http://127.0.0.1:3005**（支持自定义 `PORT=3088` 与 `PANLEMA_DB_PATH=/path/to/db`）。

---

## 三、11 大核心板块全功能地图（零精简）

| 板块 | 核心页面与能力 |
| :--- | :--- |
| **1. 工作台与新人指引** | ⚡ 一键四合一转链、🎓 6 阶段新人指引中心、📦 桌面端 / 插件 / 手机端三端分发中心 |
| **2. 多网盘与文件管理** | ☁️ 夸克/百度真实扫码与多网盘文件浏览器、📤 本地上传与记录 |
| **3. 转存与跨网盘搬运** | 📥 批量转存与路径模板、📝 文本原位转链、🔄 跨网盘分片搬运 |
| **4. 广告清理 · 植入 · 改名** | 🧹 独立广告扫描清理、📢 推广文本/真实图片（二维码/海报 ≤10MB 直传夸克）植入、✏️ 5 规则批量去水印重命名 |
| **5. 分享 · 测活 · 监控** | 🎁 批量创建分享、🔗 链接测活与红灯补链导出、📊 浏览/转存趋势监控 |
| **6. 自动同步与智能追更** | 🔁 源目录增量自动同步、📺 智能追更（4K 剧集/课程连载自动追更出链） |
| **7. 盘搜 · 资源库 · 订阅** | 🔍 全网盘搜（默认关联考试日历 + KK小站双真实源）、🗂️ 海报墙资源库与 TMDB 刮削、📡 订阅与口令批量导入 |
| **8. AI 智能整理与刮削** | 🤖 AI 智能分类整理方案预览（支持 DeepSeek/Qwen 或内置零依赖规则引擎） |
| **9. 任务 · 日志 · 开放 API** | 🧾 任务中心、📜 系统日志、🔔 消息通知、🔑 OpenAPI Key 管理 |
| **10. 多平台分发（极简 4 入口）** | 💻 电脑插件一键发帖（6 大主流平台）、📱 手机 2 步极速发、💬 QQ 群极速群发（3 步零配置 + 进阶机器人折叠）、📚 素材库与合集归并 |
| **11. 专业设置中心** | ⚙️ 12 项完整参数配置（转存策略、广告词库、防风控延时、VIP 激活码管理等） |

---

## 四、免费版与 VIP 升级版权益说明

- **免费版（开箱零门槛使用）**：人人可免费绑定第 1 个真实网盘账号、使用一键四合一转链（含清理广告与基础去水印重命名）、我的网盘管理、双源全网盘搜（考试日历 + KK小站）、分享链接测活、手机 2 步极速发、电脑插件一键发帖、QQ 群极速群发与新人指引。
- **盘了嘛 VIP 升级版（激活码解锁）**：支持多网盘不限账号、广告植入工作台与图片广告植入、文本原位转链、跨网盘搬运、独立批量重命名执行、分享数据监控、自动同步与智能追更、素材合集归并、AI 智能整理与影视刮削以及开放 API Key。点击工作台顶部「免费版 · 输入 VIP 激活码」或在 [盘了嘛官网（panlama.com）](https://panlama.com) 获取激活码即可立即解锁。
- **可扩展鉴权架构**：后端激活服务（`server/services/license.ts`）采用 SHA-256 哈希校验，并预留远端官网校验（`PANLEMA_LICENSE_VERIFY_URL`）、环境变量动态配置（`PANLEMA_VIP_CODES`）与本机 SQLite 持久化三层可扩展架构。

---

## 五、数据隐私与自动化验收

所有网盘 Cookie 与业务数据 100% 存储在您本机 SQLite（本地开发：`data/studio.db`；桌面客户端：`userData/panlema-studio.db`），绝不上传任何第三方服务器。

```bash
# 类型检查 + 前后端生产构建 + 浏览器插件构建
npm run typecheck
npm run build
npm run build:extension

# 运行后端 + 适配器 + 全流程 E2E 自动化测试
npm run test:e2e

# 运行 Playwright 无头浏览器全 11 板块 + 手机端 + 插件侧边栏验收
npm run verify:browser
```

更多架构与打包细节请参阅 **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**。

---

## 六、开源协议

本项目基于 **[MIT License](LICENSE)** 开源发布。欢迎在 [盘了嘛官网（panlama.com）](https://panlama.com) 获取更多网盘推广教程与最新客户端更新。
