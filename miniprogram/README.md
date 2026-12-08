# SparkBox 微信小程序预览版

这是一个**只读**的微信小程序客户端工程，用于在微信开发者工具或真机体验版中浏览自己部署的 SparkBox 网站收藏与独立笔记（写入、编辑、2FA 与百宝箱留在网页端完成）。

## 快速开始

1. 在微信开发者工具中选择「导入项目」，项目目录选择本仓库的 `miniprogram/`。
2. `project.config.json` 默认使用 `touristappid`（测试号占位），无需开通云开发，直接点击「编译」即可预览内置演示数据。
3. 如需连接你自己部署的 SparkBox 站点，修改 `miniprogram/config.js` 中的 `baseUrl`：
   ```js
   baseUrl: "https://your-site.pages.dev"
   ```
4. 如需在真机体验版中打开，前往微信公众平台申请小程序测试号或使用你自己的小程序 AppID，替换 `project.config.json` 中的 `appid`，并在真机开启调试模式（或将你的站点域名配置进微信公众平台的「request 合法域名 / 业务域名」）。

## 核心功能

- **收藏与笔记统一浏览**：支持按分类分组展示、分类计数排序、标签筛选、搜索防抖与置顶标记。
- **内置页内网页视图**：点击「打开」进入 `pages/web/web` 内置视图，并提供「复制链接」兜底。
- **日间 / 夜间主题**：独立持久化到微信本地存储，自动同步导航栏颜色。
- **只读管理员视图**：长按首页左上角图标，输入你自己在 Cloudflare Pages 配置的 `ADMIN_TOKEN`，即可查看私密收藏与私密笔记；口令只存在本机 Storage，失效（401）时自动清除并退回公开视图。
- **游标全量分页**：使用 `/api/links` 与 `/api/notes` 的 `cursor` 游标分页并发拉取。

## 静态检查

在仓库根目录执行：

```bash
npm run check:miniprogram
```
