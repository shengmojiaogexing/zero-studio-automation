# ZERO STUDIO 自托管架构

本文是脱敏版本：所有公网 IP、域名、密码、Token、私钥路径均已替换为占位符。

## 1. 总体结构

```text
                         ┌────────────────────────────┐
                         │  DNSPod / DNS              │
                         │  <DOMAIN> -> <EDGE_IP>     │
                         └─────────────┬──────────────┘
                                       │
                         ┌─────────────▼──────────────┐
                         │  美国边缘机 <EDGE_IP>       │
                         │  nginx 443（TLS 终止）      │
                         │  xray / frps               │
                         │  /sub.yaml                 │
                         └─────────────┬──────────────┘
                                       │ EasyTier 加密隧道
                                       │ 10.126.126.0/24
                         ┌─────────────▼──────────────┐
                         │  宁波主机 <ORIGIN_IP>       │
                         │  Ubuntu 22.04               │
                         │  booking / control / NAS   │
                         │  Aurora / monitor / godox  │
                         └─────────────┬──────────────┘
                                       │ EasyTier P2P
                         ┌─────────────▼──────────────┐
                         │  TR3000 便携 NAS            │
                         │  10.126.126.1               │
                         │  SMB / FTP / 分享站         │
                         └────────────────────────────┘
```

## 2. 两台服务器职责

### 美国边缘机

- 公网 443 入口，负责 TLS 终止
- 通过 EasyTier 把请求转发到宁波的 HTTP 服务
- 保留 `/sub.yaml` 订阅
- 运行 xray、frps
- 不使用公网 8443 直连宁波（该端口会被上游重置 TLS）

### 宁波主机

- 预约站、客户门户、中控台、监控、票务、NAS、FTP、Godox
- 通过 EasyTier 与 TR3000 组网
- 通过 SSHFS 把 TR3000 硬盘挂到 `/srv/tr3000_files`
- 不直接暴露 443（上游未放行）；对外统一由美国边缘机 443 进入

## 3. 服务与端口

| 服务 | 端口 | 说明 |
|---|---:|---|
| booking | 8080 | 预约站、客户门户、API |
| control-center | 8081 | 中控台、CRM、订单、NAS 管理 |
| zs-monitor | 8082 | 主机指标 |
| auroratix-portal | 18080 | 票务门户 |
| tr3000-files | 18089 | NAS 在线预览/分享/打包 |
| tr3000-panel | 18088 | TR3000 设备面板 |
| tr3000-ftp | 2121 | FTP |
| godox-studio | 18780 | Godox 固件实验室 |
| im-gateway | 8090 | 微信/QQ 网关 |
| EasyTier | 11010/tcp+udp | 组网与中继 |
| frps | 7000 | FRP 服务端 |
| nginx | 443/8443/80 | TLS、反代 |

## 4. 域名与入口

对外统一使用：

```text
https://<DOMAIN>              客户官网
https://<PORTAL_DOMAIN>       客户自助锁档
https://<STUDIO_DOMAIN>       中控台
https://<NAS_DOMAIN>          NAS 分享站
https://<PANEL_DOMAIN>        TR3000 面板
```

> 不再使用 `:8443`。美国边缘机终止 TLS 后走 EasyTier 到宁波。

## 5. 数据与存储

| 数据 | 位置 |
|---|---|
| 预约数据库 | `/opt/zero-studio-booking/data.db` |
| 客户上传/成片 | `/opt/zero-studio-booking/uploads` |
| 预览/返图 | `/opt/zero-studio/previews`、`/opt/zero-studio/outputs` |
| Aurora 数据 | `/opt/auroratix-data` |
| NAS 原片 | TR3000 `/mnt`，VPS 挂载到 `/srv/tr3000_files` |
| TR3000 面板分享统计 | `/opt/tr3000-panel/share_stats.json` |

## 6. 网络与组网

- EasyTier 网络名：`tr3000-nas`
- 宁波节点：`10.126.126.253`
- 美国节点：`10.126.126.254`（边缘反代使用）
- TR3000：`10.126.126.1`
- 美国边缘机与宁波之间走 EasyTier，避免公网 8443 的 TLS 拦截

## 7. 关键设计决策

1. **443 由美国边缘机终止**：宁波 443 被上游封，8443 的 TLS 会被重置。
2. **NAS 不暴露 445**：通过 EasyTier + SSHFS 挂载，公网只暴露分享站/FTP。
3. **工作台独立**：Electron 工作台只做客户端，不依赖浏览器；DSH 内核通过 `dsh headless` 接入。
4. **配置与代码分离**：`.env`、数据库、上传、日志、私钥不入库。
