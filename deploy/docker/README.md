# ZERO STUDIO 一键部署（Docker Compose）

> 这是最小可用栈：预约站 + 中控台 + IM 网关。NAS、Aurora、Godox 不在此栈内，需要单独部署。
> 生产环境请放在 nginx / Caddy 后面，并配置 HTTPS。

## 快速开始

```bash
cd deploy/docker
cp .env.example .env
# 修改 .env 里的密码和域名
bash deploy.sh
```

启动后：

```text
预约站   http://<服务器IP>:8080
中控台   http://<服务器IP>:8081/login
IM 网关  http://<服务器IP>:8090/health
```

日志：

```bash
docker compose logs -f --tail=100
```

停止：

```bash
docker compose down
```

数据卷：

```text
booking-data   预约数据库、上传、成片
control-data   中控台数据
gateway-data   IM 网关数据
```

## 目录

```text
deploy/docker/
  docker-compose.yml
  booking.Dockerfile
  control.Dockerfile
  gateway.Dockerfile
  deploy.sh
  .env.example
  README.md
```

## 说明

- 镜像内不包含任何密码；全部从 `.env` 读取。
- `.env` 不要提交到 Git。
- 预约站的 `data.db` 和 `uploads` 通过软链接落到 `booking-data` 卷。
- 中控台的持久化目录通过 `DATA_DIR=/data` 挂载。
- 默认只绑定 HTTP，请在前面加 HTTPS 反向代理。
- NapCat 不在此栈内；需要单独运行，并让网关指向它。
