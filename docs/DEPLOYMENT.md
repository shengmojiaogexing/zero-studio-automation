# 部署手册（脱敏）

> 本文不包含真实 IP、域名、密码、Token。部署时从 `.private/` 或密码管理器取。

## 1. 服务器准备

### 宁波主机

- Ubuntu 22.04
- 2 核 / 3.8 GB 起
- 安装：`nginx`、`python3`、`python3-venv`、`nodejs`、`rsync`、`sshfs`、`ffmpeg`
- Python venv：`/opt/zero-studio/.venv`
- Node：20.x

### 美国边缘机

- Ubuntu
- 安装：`nginx`、`frps`、`xray`、`easytier`
- nginx 只保留 `/sub.yaml`、443 反代、必要的证书

## 2. 目录约定

```text
/opt/zero-studio/                中控台与共享代码
/opt/zero-studio-booking/        预约站（server.js + HTML + data.db + uploads）
/opt/auroratix/                  AuroraTix
/opt/auroratix-data/             Aurora 数据
/opt/tr3000-panel/               文件站/面板/FTP/分享统计
/opt/godox-lab/                  Godox 实验室
/opt/zero-studio/services/im-gateway/  IM 网关
/srv/tr3000_files/               NAS 挂载点
```

## 3. 环境变量

每个服务使用独立 `.env`，至少包含：

```text
PORT / BIND_HOST
ADMIN_USER / ADMIN_PASSWORD
PUBLIC_BASE_URL
INTERNAL_API_KEY
SESSION / JWT / HMAC 密钥
PUSHPLUS_TOKEN
IM_GATEWAY_URL / NAPCAT_WS_URL / NAPCAT_HTTP_URL
```

要求：

- `.env` 权限 `600`
- 不入库、不打包进前端
- 生产环境使用随机强密码，不与后台管理员密码复用

## 4. systemd 单元

宁波：

```text
zero-studio-booking.service
zero-studio-control.service
zs-monitor.service
auroratix-portal.service
tr3000-files.service
tr3000-panel.service
tr3000-ftp.service
godox-studio.service
im-gateway.service
easytier.service
frps.service
```

美国：

```text
nginx.service
xray.service
frps.service
easytier.service
```

常用命令：

```bash
systemctl daemon-reload
systemctl enable --now <unit>
systemctl restart <unit>
systemctl status <unit> --no-pager
journalctl -u <unit> -n 100 --no-pager
```

## 5. Nginx

### 美国边缘机

- 443 `stream` 按 SNI 分流
- 域名流量转发到 `127.0.0.1:10443`（本机 TLS）
- 本机 vhost 终止 TLS 后反代到 EasyTier 地址：

```nginx
location / {
    proxy_pass http://10.126.126.253:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto https;
}
```

- 其他 SNI 默认走 xray 端口
- 80 只负责 ACME 与 301 到 https

### 宁波

- 10443 上配置各域名 HTTPS vhost
- 8443 仅内部使用，公网 TLS 会被上游重置
- 静态资源：`/tailwind.js`、`/static/tailwind.js`

## 6. TLS

- 使用 acme.sh / Let's Encrypt
- 证书路径：`/etc/nginx/certs/<domain>.crt|key`
- 续期后 `systemctl reload nginx`
- 美国边缘机必须包含中间证书（fullchain）

## 7. EasyTier

宁波：

```bash
easytier-core \
  --network-name tr3000-nas \
  --network-secret <SECRET> \
  --ipv4 10.126.126.253/24 \
  --listeners tcp://0.0.0.0:11010 udp://0.0.0.0:11010 \
  --hostname ningbo-relay
```

美国：

```bash
easytier-core \
  --network-name tr3000-nas \
  --network-secret <SECRET> \
  --ipv4 10.126.126.254/24 \
  --listeners tcp://0.0.0.0:11010 udp://0.0.0.0:11010 \
  --hostname vps-relay \
  --peers tcp://<ORIGIN_IP>:11010
```

TR3000：

- peer 指向宁波 `<ORIGIN_IP>:11010`
- 固定 IP `10.126.126.1`
- 持久化到 `/etc/config/easytier`

## 8. 部署顺序

1. 系统依赖与 Python/Node
2. 目录与 `.env`
3. 数据库初始化
4. systemd 单元
5. nginx 与证书
6. EasyTier 组网
7. 验证内网 HTTP
8. 美国边缘机 443 反代
9. DNS 切换
10. 监控与备份

## 9. 验收

```bash
curl -I https://<DOMAIN>/
curl -I https://<STUDIO_DOMAIN>/login
curl -I https://<NAS_DOMAIN>/
curl -I https://<DOMAIN>/ticket/
```

同时检查：

- `/api/services`、`/api/settings`、`/api/photos`、`/api/projects`
- 中控台登录
- NAS 分享列表
- 两台服务器监控数据
- TR3000 挂载
