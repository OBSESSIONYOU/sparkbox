# 仓库安全维护

Dependabot 每周检查依赖和 GitHub Actions；漏洞提醒和安全修复 PR 默认开启。更新 PR 通过现有测试及 Privacy Guard 后，由维护者检查并合入，不自动批准或合并。

常规 npm 版本更新仅选择 minor / patch；major 迁移需单独评估兼容性。`allow.update-types` 不限制漏洞修复更新。CI 使用官方 npm registry 审计，发现 high / critical 漏洞会阻断检查。

本机新克隆建议先执行 `python scripts/privacy_guard.py install`。本机钩子负责上传前拦截，CI 在推送后二次校验，分支保护约束默认分支合入。请勿跳过钩子提交真实密钥或数据库导出文件。
