# 插件与扩展清单

## 1. 工作台（Electron）

目录：`widget-app/`

| 文件/目录 | 作用 |
|---|---|
| `main.js` | 主进程：窗口、托盘、轮询、AI、电脑操控、面板窗口 |
| `preload.js` | 渲染进程安全桥 |
| `widget.html` | 主悬浮窗 |
| `panel.html` / `panel.js` | 独立生图/对话面板 |
| `settings.html` | 设置页 |
| `assistant.html` | 旧版助手窗口 |
| `scripts/computer.ps1` | 窗口/UIA/鼠标/键盘/截图 |
| `scripts/speech.ps1` | Windows 中文语音识别 |
| `assets/` | 图标、样式资源 |
| `pack_asar.ps1` | 打包 app.asar |

关键能力：

- 双服务器监控（国内 + 美国）
- 新订单 / Push / 待办提醒：边框光圈 + 铃声 + Windows 通知
- 生图/对话独立面板，自动贴边、可单独拖动
- 电脑操控：观察窗口 → 操作 → 弹窗确认 → 审计
- DSH 内核：`dsh headless` 会话续接（需有效 API Key）

## 2. PS 桥插件

目录：`ps-bridge-plugin/`

- Photoshop UXP 插件，把当前画布截图送到工作台
- 工作台侧 WebSocket：`8798`
- 使用方式：工作台「生图」→「从 PS 截取」

## 3. 中控台 NAS 模块

文件：`apps/control-center/nas_routes.py`

- 复用中控台登录态
- 分享列表、下载次数、今日下载
- 读取 `/opt/tr3000-panel/share_stats.json`
- 分享链接基址：`SHARE_PUBLIC_BASE`

## 4. IM 网关

目录：`services/im-gateway/`

- FastAPI，默认 8090
- 适配器：QQ（NapCat）、企业微信客服、微信
- 环境变量：`NAPCAT_WS_URL`、`NAPCAT_HTTP_URL`、`NAPCAT_TOKEN`、`IM_GATEWAY_PORT`

> NapCat 是独立进程。Windows 版 NapCat 不能直接在 Linux 服务器运行；Linux 部署需要 NapCat Linux 包 + QQ Linux 客户端。

## 5. EasyTier

- 私有 P2P 组网
- TR3000、宁波、美国三节点
- 用于 NAS、SSH、边缘反代
- 网络名与密钥在 `.private/` 中

## 6. FRP

- 美国 `frps:7000`
- 历史用于 FTP/预约站穿透
- 当前在线隧道以 FTP 为主

## 7. 监控

- `zs-monitor`：本地 8082
- 中控台 `/api/monitor/metrics` 聚合本地 + 美国
- 美国监控通过 SSH 隧道 `127.0.0.1:18082` 拉取

## 8. 外部依赖

| 依赖 | 用途 |
|---|---|
| DeepSeek / GRSAI | 对话、视觉、生图 |
| Pushplus | 微信推送 |
| DNSPod | DNS |
| Let's Encrypt | TLS |
| NapCat | QQ 接入 |
