# 免费自部署指南（Cloudflare Pages + D1）

本指南帮助你在 **Cloudflare 免费额度**下，从零部署一套完全属于你自己的 SparkBox 实例。

## 前置准备

- Node.js 20+（推荐 Node.js 24 LTS）
- 一个免费的 [Cloudflare 账号](https://dash.cloudflare.com/)

## 第一步：安装依赖并登录 Wrangler

```bash
npm install
npx wrangler login
```

## 第二步：创建你自己的 D1 数据库

```bash
npx wrangler d1 create sparkbox-db
```

命令会输出类似以下配置：

```json
{
  "binding": "DB",
  "database_name": "sparkbox-db",
  "database_id": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
}
```

打开仓库根目录的 `wrangler.jsonc`（原始模板见 `wrangler.example.jsonc`）：
1. 将 `database_id` 替换为你刚刚生成的 ID；
2. 将 `name` 改为你自己的 Cloudflare Pages 项目名（例如 `my-sparkbox`）；
3. 如使用第三方 OpenAI 兼容接口，可修改 `vars.OPENAI_BASE_URL` 和 `vars.OPENAI_MODEL`（或留作默认值在 Secrets 中覆盖）。

> **提示（开源主干与个人线上配置分离）**：如果你直接基于公开仓库开发并部署自己的线上站，建议把个人配置写在仓库根目录未纳入 Git 的 **`wrangler.local.jsonc`**（已加入 `.gitignore` 并受 `scripts/privacy_guard.py` 提交拦截保护）。`npm run backup` 会自动优先读取 `wrangler.local.jsonc`（也支持 `SPARKBOX_D1_DATABASE` 与 `SPARKBOX_BACKUP_REMOTE` 环境变量把加密备份推送到独立私有远端）；线上发布可执行 `npm run build && npx wrangler pages deploy dist --project-name=<你的项目名> --branch=main --commit-dirty=true`。

## 第三步：应用 D1 数据库迁移

本地开发库与线上生产库分别执行一次迁移（包含全部 12 份表结构与复合分页索引）：

```bash
# 线上生产数据库
npx wrangler d1 migrations apply sparkbox-db --remote

# 如需本地调试（可选）
npx wrangler d1 migrations apply sparkbox-db --local
```

## 第四步：首次构建并部署到 Cloudflare Pages

```bash
npm run deploy
```

首次运行 `wrangler pages deploy` 时，如果 Cloudflare 中尚无同名 Pages 项目，按终端提示确认创建即可。部署完成后会获得一个免费的 `https://<你的项目名>.pages.dev` 域名。

## 第五步：配置生产环境变量（Secrets）

进入 **Cloudflare Dashboard → Workers & Pages → 你的项目 → Settings → Environment variables**（选择 Production），点击 **Add variable** 并勾选 **Encrypt（Secret）**：

| 变量名 | 是否必填 | 说明 |
| --- | --- | --- |
| `ADMIN_TOKEN` | **必填** | 管理员登录口令，建议使用 20 位以上高强度随机串 |
| `SESSION_SECRET` | **强烈建议** | 用于独立签名 `HttpOnly` 会话 Cookie 的密钥（不填会退回使用 `ADMIN_TOKEN`） |
| `OPENAI_API_KEY` | 可选 | 启用智能网址解析、截图识别和每日雷达中文导读 |
| `OPENAI_BASE_URL` | 可选 | OpenAI 兼容接口地址，默认 `https://api.openai.com/v1`（仅允许公网 HTTPS/HTTP 地址） |
| `OPENAI_MODEL` | 可选 | 模型名称，默认 `gpt-4o-mini` |
| `OPENAI_API_MODE` | 可选 | `auto`（默认）、`responses` 或 `chat` |
| `TOTP_ENCRYPTION_KEY` | 可选 | 云端 2FA 密钥 `AES-256-GCM` 落库加密主密钥（建议 32 字节随机串，不填则兼容明文） |
| `GITHUB_TOKEN` | 可选 | 提高每日雷达调用 GitHub API 的速率配额 |

生成随机密钥示例：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

保存环境变量后，在 Cloudflare Pages 后台点一次 **Retry deployment** 或在本地再运行一次 `npm run deploy` 使其生效。

## 第六步：绑定 D1 到 Pages 生产环境

进入 **Cloudflare Dashboard → Workers & Pages → 你的项目 → Settings → Bindings**：
- 点击 **Add → D1 database**
- Variable name 填写：`DB`
- D1 database 选择：`sparkbox-db`
- 保存后重新部署一次即可生效。

## 第七步：快速验收

将下面命令中的 `<your-site>` 替换为你部署好的域名：

```bash
curl -I https://<your-site>.pages.dev/
curl https://<your-site>.pages.dev/api/links?limit=5
curl https://<your-site>.pages.dev/api/daily?topic=ai
```

打开网页点击「管理员模式」，输入你在第五步设置的 `ADMIN_TOKEN` 登录，即可开始收藏网站、记录 Markdown 笔记与管理 2FA 令牌。

## 可选：安装隐私防泄漏 Git 钩子

如果你计划将自己的二次开发推送到 GitHub，建议在仓库根目录执行一次（需 Python 3.9+）：

```bash
python scripts/privacy_guard.py install
```

它会在每次 `git commit` 和 `git push` 前自动拦截误暂存的密钥、`.dev.vars` 与明文数据库文件。详见 [docs/privacy-guard.md](docs/privacy-guard.md)。
