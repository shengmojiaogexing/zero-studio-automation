#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -f .env ]; then
  cp .env.example .env
  echo "已生成 .env，请先修改密码和域名，然后重新执行。"
  exit 1
fi
docker compose up -d --build
docker compose ps
echo "预约站 http://<IP>:8080"
echo "中控台 http://<IP>:8081/login"
