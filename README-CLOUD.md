# BookkeepingBeta V1.0 云端版

这版保留原有 React/Vite UI，把 LocalStorage 变成“本地缓存 + PostgreSQL 云端持久化”。

## 解决的问题

- 新设备可使用同一用户名/密码登录
- 注册用户写入 PostgreSQL
- 密码使用 bcrypt 哈希，不再保存明文
- HttpOnly Session Cookie，默认 30 天
- 账户与交易按 user_id 隔离
- 旧版本 LocalStorage 用户在原设备首次登录时会自动迁移
- 账户/交易修改自动同步云端
- 删除交易会同时反向恢复账户余额
- Docker Compose 一键部署
- PostgreSQL 数据卷持久化

## 部署

1. 安装 Docker / Docker Compose。
2. 复制 `.env.example` 为 `.env`。
3. 修改 `POSTGRES_PASSWORD`，不要使用示例值。
4. 执行：

```bash
docker compose up -d --build
```

5. 浏览器访问：

```text
http://服务器IP:8787
```

生产环境建议在前面加 HTTPS 反向代理（Caddy / Nginx / Traefik）。

## 旧数据迁移

在旧设备上打开新版：
- 输入旧用户名和旧密码；
- 如果服务器还没有该用户，前端会自动把本机 LocalStorage 用户、账户、交易迁移到 PostgreSQL；
- 迁移完成后，手机/新电脑即可直接登录同一账号。

如果服务器已经存在同名账号但密码不同，系统会拒绝覆盖。

## 备份

```bash
chmod +x backup.sh
./backup.sh
```

建议通过 cron 每天执行一次，并把 `backups/` 再同步到另一台机器/对象存储。

## 开发

```bash
npm install
# PostgreSQL 运行后
npm run server
npm run dev
```

开发前端默认请求 `/api`；如果 Vite 和 API 不在同一地址，请设置：

```text
VITE_API_BASE_URL=https://你的API域名/api
```

> 注意：这是第一版云端化改造。账户/交易仍采用“整组 JSON 同步”，后续如果要做多人协作、审计日志、复杂查询、手机 App，可进一步把 accounts/transactions 拆成独立关系表。
