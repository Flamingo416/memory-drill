# CLAUDE.md

本仓库唯一权威的协作文档是 **AGENTS.md**。

- 动手修改任何文件之前，必须完整阅读 `AGENTS.md` 与 `CHANGELOG.md` 的最新记录；
- 开工前在 `CHANGELOG.md` 的 `[Unreleased]` 登记改动，完成后更新日志并递增
  `js/core.js` 中的 `APP_VERSION`；
- 数据结构变更必须递增 `Core.SCHEMA_VERSION` 并在 `js/storage.js` 的 `migrate()` 中写迁移逻辑；
- 改完核心逻辑必须运行 `node tools/smoke-test.js` 且全绿。
