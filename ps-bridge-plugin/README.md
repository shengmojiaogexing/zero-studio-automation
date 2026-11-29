# ZERO PS 桥（Photoshop UXP 插件）

把 PS 当前画布截取给 **ZERO STUDIO 工作台**，用于图生图/对话参考。

## 安装

1. 先安装并启动 **ZERO STUDIO 工作台**（默认监听 `ws://127.0.0.1:8798`）
2. Photoshop 2025 → 菜单 **增效工具 / Plugins → 开发 → 载入插件**
   - 需要 Adobe **UXP Developer Tool**（Adobe Creative Cloud 里可装）
   - 选择本文件夹 `ps-bridge-plugin`（含 manifest.json）
3. 在 PS 里打开面板「ZERO PS 桥」，状态变「已连接工作台」

> 也可以把整个文件夹放到 `C:\Program Files\Adobe\Adobe Photoshop 2025\Plug-ins\` 后重启 PS（需要管理员权限）。

## 使用

- 工作台 → 悬浮窗 → 助手 → 生图 → 「从 PS 截取」
- 工作台会向插件发 `capture`，插件把当前画布导出为 PNG 并回传
- 截图会作为参考图加入生图（最多 4 张），可直接图生图

## 协议

- WebSocket：`ws://127.0.0.1:8798`
- 工作台 → 插件：`{"type":"capture"}`
- 插件 → 工作台：`{"type":"canvas","dataUrl":"data:image/png;base64,..."}`

## 注意

- PS 需要先打开一个文档
- 截取使用 `saveAs.png(asCopy=true)`，不会改动原文档
- 插件未连接时，工作台「从 PS 截取」会提示「PS 桥未连接」
