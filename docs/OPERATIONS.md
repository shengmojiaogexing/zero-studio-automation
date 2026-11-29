# 日常运维手册（脱敏）

## 1. 每日检查

```bash
# 宁波
systemctl is-active zero-studio-booking zero-studio-control zs-monitor \
  auroratix-portal tr3000-files tr3000-panel tr3000-ftp \
  godox-studio im-gateway easytier frps nginx

# 美国
systemctl is-active nginx xray frps easytier

# 磁盘/内存
df -h /
free -h
```

中控台 → 服务器状态应显示 `10/10`，悬浮窗「服务」同为 10/10。

## 2. 常用重启

```bash
systemctl restart zero-studio-booking zero-studio-control
systemctl restart auroratix-portal tr3000-files tr3000-panel tr3000-ftp
systemctl restart im-gateway
systemctl restart easytier
systemctl reload nginx
```

## 3. 日志

```bash
journalctl -u zero-studio-booking -n 200 --no-pager
journalctl -u zero-studio-control -n 200 --no-pager
journalctl -u easytier -n 200 --no-pager
tail -f /var/log/nginx/error.log
tail -f /var/log/godox-studio.log
```

## 4. 备份

### 预约数据库

```bash
cp /opt/zero-studio-booking/data.db \
   /opt/zero-studio-booking/data.db.bak-$(date +%Y%m%d%H%M)
```

### 上传与成片

```bash
rsync -a /opt/zero-studio-booking/uploads/ /backup/uploads/
```

### 配置

- 所有 `.env` 与 systemd 单元
- nginx 配置与证书
- EasyTier 配置
- TR3000 `/etc/config/easytier`

## 5. 故障处理

### 网站打不开

1. `curl -I https://<DOMAIN>/`
2. 美国机 `systemctl is-active nginx`
3. 宁波 `curl http://10.126.126.253:8081/`
4. 美国机 `ping 10.126.126.253`
5. 检查 443 证书与 SNI 分流

### 中控台页面变成大图标

- 检查 `/static/tailwind.js` 是否 200
- 检查 HTML 是否引用 `/static/tailwind.js`

### 票务 502

```bash
systemctl status auroratix-portal
ss -ltnp | grep 18080
```

Aurora 必须监听 `0.0.0.0:18080`。

### NAS 掉线

```bash
ping 10.126.126.1
easytier-cli peer
mount | grep tr3000
bash /usr/local/bin/tr3000-vps-sync.sh
```

### 公网 8443 被重置

- 这是上游 TLS 拦截，不是 nginx 故障
- 统一使用美国 443 入口，不要依赖 `:8443`

### 悬浮窗 / 面板

- 主窗移动时面板应实时跟随
- 面板可独立拖动；关闭后重新打开恢复自动贴边
- 无边框阴影，6px 通知光圈 + 铃声 + 系统通知

## 6. 安全

- `.private/` 只在本机，权限 600，不提交
- 定期轮换：服务器密码、DNS Token、FRP Token、API Key、SSH 私钥
- 不在聊天/截图/日志中暴露完整 Token
- 公网只开放必要端口

## 7. 已知限制

- 宁波 443 未放行；8443 的 TLS 会被上游重置
- 美国边缘机与宁波之间依赖 EasyTier；美国 EasyTier 停止会导致网站 502
- NapCat Windows 包不能直接在 Linux 运行
- 语音识别当前为 Windows 中文引擎，复杂语句准确率有限
