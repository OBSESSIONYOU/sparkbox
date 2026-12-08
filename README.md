# SparkBox

一个可**零成本自部署**在 Cloudflare Pages + D1 上的个人知识与工具聚合站：集成了**网站书签收藏、Markdown 独立笔记、AI 智能解析与截图识图入库、每日技术雷达、2FA 动态验证码管理、离线个人百宝箱、PWA 桌面/移动端应用、Chrome/Edge 一键收藏扩展**以及**微信小程序只读预览端**。

> 无需服务器、无需信用卡，使用 Cloudflare 免费额度即可在 5 分钟内拥有属于你自己的私有 + 公开双视图导航与笔记站。

## 核心特性

- **书签收藏 + 独立 Markdown 笔记**：支持公开/私密双可见性、置顶、分类/标签管理、用途筛选、常用视图、批量归档、死链批量检测、最近删除撤销与云端偏好同步。
- **AI 智能添加 & 截图批量入库**：粘贴网址自动抓取标题/简介/图标并由 OpenAI 兼容模型补全分类与标签；支持截图粘贴/拖拽/上传一次识别多个网站候选。
- **每日学习雷达**：按自定义领域（如 `ai`、`robotics`、`systems`）并发聚合 GitHub 热门项目、arXiv / Hugging Face 论文与中英词汇练习，结果缓存于 D1。
- **离线个人百宝箱（按需懒加载）**：内置文本净化、JSON 格式化、URL 编解码、随机密码、专注番茄钟、今日清单、离线二维码生成、本地 2FA 管理器、倒数日、图片压缩、单位换算、Base64、文本 Diff、颜色对比度与正则测试。
- **PWA + 离线缓存 + 系统分享接收**：支持安装到桌面与手机主屏；Android PWA 支持从其他 App 直接「分享网页或截图」到 SparkBox，并提供同源语音速记。
- **全栈安全默认加固**：
  - 独立 `SESSION_SECRET` 签名 `HttpOnly` 会话 Cookie + 登录源 IP 失败速率限制 + 同源 `Origin` 校验。
  - 可选云端 2FA 密钥 `AES-256-GCM`（HKDF-SHA256 + 记录 ID AAD）落库加密。
  - 外发抓取内置 SSRF 内网/云元数据地址阻断与 Workers 并发连接池保护。
  - 完整数据导出支持 PBKDF2 + AES-GCM 口令加密。
- **多端配套**：
  - **Chrome / Edge 扩展**（`browser-extension/`）：安装后在弹窗「站点设置」里填写你的站点地址即可一键私有收藏与新建分类。
  - **微信小程序预览端**（`miniprogram/`）：只读浏览公开/管理员收藏与笔记，支持搜索防抖与游标全量分页。

## 5 分钟自部署（Cloudflare Pages + D1）

完整步骤见 [DEPLOY_FREE.md](DEPLOY_FREE.md)，核心只需 4 步：

1. **安装依赖并登录 Cloudflare**：
   ```bash
   npm install
   npx wrangler login
   ```
2. **创建你的 D1 数据库并更新 `wrangler.jsonc`**：
   ```bash
   npx wrangler d1 create sparkbox-db
   ```
   将命令输出的 `database_id` 填入 `wrangler.jsonc`（可参考 `wrangler.example.jsonc`），如需修改项目名同步调整 `name` 字段。
3. **初始化线上数据库表结构与索引**：
   ```bash
   npx wrangler d1 migrations apply sparkbox-db --remote
   ```
4. **配置管理员密钥并一键部署**：
   在 Cloudflare Dashboard → Workers & Pages → 你的项目 → Settings → Environment variables 中添加至少一个 Secret：
   - `ADMIN_TOKEN`（必填）：管理员登录口令。
   - `SESSION_SECRET`（强烈建议）：32 字节以上随机字符串，用于独立签名管理员会话 Cookie。
   - `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL`（可选）：启用 AI 智能解析、截图识图与每日雷达中文导读。
   - `TOTP_ENCRYPTION_KEY`（可选）：启用云端 2FA 密钥的 `AES-256-GCM` 落库加密。

   然后构建并发布：
   ```bash
   npm run deploy
   ```

## 浏览器扩展使用（Chrome / Edge）

1. 构建后在网页端「更多 → 桌面快速收藏」下载 `sparkbox-extension.zip` 解压，或直接加载仓库中的 `browser-extension/` 目录（打开 `chrome://extensions` 或 `edge://extensions` → 开启「开发者模式」→「加载已解压的扩展程序」）。
2. 点击扩展图标，在底部展开「站点设置」，填入你自己部署的站点网址（例如 `https://your-sparkbox.pages.dev`）并保存；如使用自定义域名，按浏览器提示授予该域名访问权限。
3. 在同一个浏览器中登录你自己的 SparkBox 管理员模式后，即可在任意网页一键选择/新建分类并保存为私有收藏。

## 微信小程序预览端

在微信开发者工具中导入 `miniprogram/` 目录即可开箱预览演示数据；修改 `miniprogram/config.js` 中的 `baseUrl` 为你的站点地址即可同步线上公开收藏（长按首页左上角图标输入 `ADMIN_TOKEN` 可切换只读管理员视图）。详见 [miniprogram/README.md](miniprogram/README.md)。

## 本地开发与验证

```bash
# 1. 复制本地环境变量模板（切勿提交 .dev.vars）
cp .dev.vars.example .dev.vars

# 2. 应用本地 D1 迁移
npx wrangler d1 migrations apply sparkbox-db --local

# 3. 构建并启动本地 Pages + Functions 开发服务
npm run build
npx wrangler pages dev dist

# 4. 运行测试与全量回归验收
npm test
npm run check && npm run check:functions && npm run check:miniprogram
npm run verify
```

## 本地加密备份

仓库内置了基于 AES-256-GCM 的本地 D1 加密导出、完整性校验与隔离内存恢复脚本（不提交明文 SQL）：

```bash
npm run backup           # 导出并加密到本地 backups/ 目录
npm run backup:verify    # 校验密文并做内存 SQLite 恢复验证
npm run backup:decrypt   # 按需解密恢复
```

## 项目结构

```text
├── index.html / styles.css / src/    # 前端应用（核心运行时 + 懒加载功能模块）
├── functions/                        # Cloudflare Pages Functions API 与工具库
├── migrations/                       # D1 数据库增量迁移（0001 ~ 0012）
├── browser-extension/                # Chrome / Edge MV3 一键收藏扩展（可配置站点）
├── miniprogram/                      # 微信小程序只读预览工程
├── scripts/                          # 跨平台 esbuild 构建、静态检查、隐私防泄漏钩子与加密备份
└── tests/                            # Node 单元测试与 Playwright 端到端回归套件
```

## 开源协议

本项目基于 [MIT License](LICENSE) 开源，欢迎自由自部署与二次开发。
