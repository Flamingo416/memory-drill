# AGENTS.md — 跨设备协作文档（唯一权威版本）

> 🚨 **强制要求（对一切 AI 助手 / 开发者 / 设备有效）**
>
> 在修改本仓库的**任何文件**之前，你必须：
>
> 1. **完整阅读本文件**（AGENTS.md）；
> 2. 阅读 `CHANGELOG.md` 顶部的 `[Unreleased]` 区块，以及最近 3 条已发布记录；
> 3. 开工前先在 `CHANGELOG.md` 的 `[Unreleased]` 区块**登记**你将要做的改动；
> 4. 完成后在 `CHANGELOG.md` 中记录结果，并递增 `js/core.js` 中的 `APP_VERSION`
>    （语义化版本：`major.minor.patch`）。
>
> **违反以上流程的修改不得提交。** 本仓库名称刻意保持中性（不含业务术语），请保持这一惯例。

---

## 1. 项目是什么

一个**纯静态、零依赖、零构建**的记忆训练网页应用（PWA）。

- 用途：录入"实体 → 条目列表"形式的数据（当前主题为"变电站 → 出线"），
  然后以**循环随机出题**的方式辅助记忆。
- 运行方式：任何现代浏览器直接打开 `index.html` 即可（macOS / Windows / Android 通用）；
  部署到 GitHub Pages 后可在手机上"添加到主屏幕"当 App 使用，并支持离线。
- 数据存储：**只存在浏览器 localStorage 中**，不上传任何服务器。
  跨设备搬运数据通过应用内"导出 / 导入"（JSON 文件或纯文本）完成。
- 在线地址：https://flamingo416.github.io/memory-drill/

### 设计原则（新增代码必须遵守）

1. **零依赖**：禁止引入 npm 依赖、框架、CDN、构建步骤。原生 HTML/CSS/JS 即可。
   如确有必要引入，须在 CHANGELOG 中说明理由并征得用户同意。
2. **file:// 降级可用**：直接双击打开 index.html 也必须能完整使用核心功能
   （Service Worker 仅在 https/localhost 注册，属正常降级）。
3. **数据结构可演进**：任何 localStorage 数据结构的变更必须
   （a）递增 `Core.SCHEMA_VERSION`；（b）在 `storage.js` 的 `migrate()` 中写逐级迁移逻辑；
   （c）在 CHANGELOG 中说明。**禁止破坏老用户的已有数据。**
4. **题库通用化**：核心面向"题库（Deck）+ 题型模板"，换主题 / 换题型只扩展、不改底层。
5. 用户数据（localStorage、导出文件）**永远不要提交进 git 仓库**（.gitignore 已含导出文件匹配）。
6. **隐私硬约束（用户明确要求）：录入的变电站/线路信息禁止上传。**
   - 数据只允许存在于浏览器 localStorage 与应用内手动导出的文件/剪贴板中；
   - `index.html` 的 CSP 已设 `connect-src 'self'`，从浏览器层面禁止一切外部网络请求——
     任何"加个统计/云同步/上报"类改动都与此约束冲突，必须先征得用户同意并更新本文件；
   - `sw.js` 只允许缓存同源 GET 静态资源，禁止改写为转发任何用户数据；
   - 每次发布前用 `grep -rnE "fetch\(|XMLHttpRequest|WebSocket|sendBeacon" js/ sw.js index.html`
     自查：唯一允许出现的 fetch 是 sw.js 中的同源静态资源缓存。
7. **导出加密约定**：UI 的导出入口一律加密（密码方案）；**不得恢复明文导出按钮**。
   旧明文文件的导入兼容必须保留。密码不落盘、不进 localStorage、不写日志、不进提交信息；
   忘记密码无恢复途径，界面必须持续警示。加密信封格式见 `js/crypto.js` 头部注释。

---

## 2. 文件地图

| 文件 | 作用 | 修改注意 |
|---|---|---|
| `index.html` | 唯一页面入口 | 顶部注释即强制阅读提醒；不引入外部资源 |
| `css/style.css` | 全部样式（明暗主题、响应式） | 明暗主题变量集中在 `:root` 与 `:root[data-theme="dark"]` |
| `js/core.js` | **纯逻辑层**（无 DOM）：数据模型、归一化、题库生成、判题、会话轮次 | 可被 Node 直接 require；`APP_VERSION` 在此定义 |
| `js/crypto.js` | 导出加密/解密（PBKDF2-SHA-256 + AES-256-GCM，浏览器原生 Web Crypto） | 密码绝不落盘；改格式必须升 `FORMAT_VERSION` 并保兼容 |
| `js/storage.js` | localStorage 持久化、schema 迁移、导出/导入 | schema 变更必须走 `migrate()` |
| `js/ui.js` | 视图渲染、Toast、模态框 | 不持有业务状态 |
| `js/app.js` | 路由、事件绑定、交互状态（`window.App`） | 业务状态唯一来源 |
| `manifest.webmanifest` / `sw.js` | PWA 清单与服务工作者（离线缓存） | 新增静态文件时记得加入 `sw.js` 的 `ASSETS` 列表 |
| `icons/` | PWA 图标（PNG） | 由 `tools/gen-icons.js` 生成 |
| `tools/gen-icons.js` | 生成图标的纯 Node 脚本 | 改图标后重新运行 |
| `tools/smoke-test.js` | 核心逻辑冒烟测试（Node 直接运行） | **任何核心逻辑改动后必须运行** |
| `AGENTS.md` / `CLAUDE.md` / `CHANGELOG.md` / `README.md` | 协作文档 | 见强制流程 |

---

## 3. 数据模型（localStorage）

- 键：`memorydrill.data.v1`（数据）、`memorydrill.settings.v1`（设置，如主题）。
- 顶层结构（`Core.newData()` 生成，见 `js/core.js`）：

```js
{
  schemaVersion: 2,            // 结构版本；变更时必须递增并写迁移
  appVersion: '0.3.0',
  activeDeckId: 'main',
  decks: [{
    id: 'main',
    title: '变电站 ↔ 出线',
    type: 'entity-to-items',   // 题型模板标识，未来可扩展新类型
    entityLabel: '变电站',      // 实体名（题目正面）
    itemLabel: '线路',          // 条目名（题目的列表答案）
    createdAt, updatedAt,
    entities: [{ id, name, voltage, items: [{id, name}], createdAt, updatedAt }]
    // voltage ∈ '35'|'66'|'110'|'220'|'330'|'500'（GB/T 156 序列，Core.VOLTAGE_LEVELS）
  }],
  practice: null,              // 未完成的练习会话（含全部题目与进度，可断点续练）
  lastSession: null,           // 上一次已结束的练习总结
  lastWrongQuestions: [],      // 最近一次会话的错题（兼容旧字段）
  wrongBank: []                // 跨会话累积错题库（按题目 id 去重，可清空）
}
```

### 导出 / 导入格式（四种，导入自动识别）

1. 加密 JSON：`{"format":"memorydrill.encrypted", ...}` 信封（AES-256-GCM）；
2. 加密文本：单行 `MDENC1:` + base64（剪贴板/微信通道）；
3. 旧明文 JSON（兼容导入）；4. 旧明文文本（`【变电站】` 区块，兼容导入）。

### 关键语义（判题与出题依赖，改动必须过测试）

- **电压等级（v0.3.0 起）**：实体唯一键 = **电压等级 + 归一化名称**——同名变电站在
  不同电压等级下是**不同实体**，独立出题、独立判题、答案带等级徽章。
  电压等级列表固定为 `Core.VOLTAGE_LEVELS`（35/66/110/220/330/500，GB/T 156），
  新增/删除等级必须同步迁移、UI、文档。
- **同名实体合并**：录入层允许重复（警告但允许）；**生成题库时在同一电压等级内按归一化名称合并**，
  同名实体的条目取并集，题库中（等级, 名称）只出现一次。
- **多答案条目**：同一条目名出现在同一等级的多个实体下时，反向题（条目→实体）为**多答案题**，
  答出任意一个对应实体即判对，并展示该等级全部对应实体。
- **题目 id 带等级段**：`e:等级:归一化名` / `i:等级:归一化名`（如 `e:110:甲变电`）。
  错题库按 id 去重；"全部"练习 = 按国标顺序并集各等级题库，禁止跨等级合并建题。
- **错题库（wrongBank）**：跨会话累积，会话结束时按题目 id 合并去重（`Core.mergeWrongBank`）；
  重练按 `q.voltage` 过滤；重练答对**不**自动移除（追加式，手动清空）。
- **归一化规则**（`Core.normalizeText`）：NFKC（全角转半角）→ 转小写 → 去除所有空白 →
  从末尾反复剥离 `线 / 路 / 站` 单字后缀。**两侧对称剥离，只用于比较，不用于显示。**

---

## 4. 出题与练习规则

- **练习范围（v0.3.0 起）**：开始练习前先选范围——各电压等级单独练习（`scope` = 等级）
  或"全部变电站出线"（`scope` = `'all'`，按国标顺序并集各等级题库）；
  会话持久化 `scope` 字段，续练/结算显示范围徽章。
- 练习入口三种：实体→条目（`entity`）、条目→实体（`item`）、混合随机（`mixed`），
  另有"错题重练"（`retry`，题库 = wrongBank 按范围过滤）。
- **一轮的定义**：混合模式 = 该范围全部实体题 + 全部条目题各出现一次；
  单选模式 = 该方向全部题各出现一次。
- **循环不打断**：一轮结束后自动进入下一轮，**无任何弹窗提示**，仅轮次徽标更新；
  跨轮时保证新轮首题 ≠ 上轮末题。
- **判题**：打字输入 + 自动判题 + "想不起来"按钮（记为错，展示答案）。
  实体题按"答对 / 写错 / 漏答"三类展示，与输入顺序无关；
  条目题答出任意一个对应实体即通过，展示该等级全部对应实体。
- 练习进度**每答一题即时持久化**，关闭页面后可从首页"继续上次练习"恢复；
  若练习开始后数据被修改（对比 `deckRevision`），恢复时提示重新开始。
- **渲染约定（v0.2.1 回归点）**：答题阶段用 `Core.currentQuestion(session)`；
  结果阶段必须用 `App.lastResult.q`（刚答的题）——答完后 `session.index` 已指向下一题，
  最后一题答完会越界。恢复进度时须先归一化索引（越界则 `Core.nextQuestion`）。
- **错题重练**：入口在首页/练习方式页/结算页 → 范围选择页（各等级错题数 + 全部错题，
  `Core.bankCountsByLevel`）；错题库追加式累积，重练答对不移除，可随时清空
  （重练页与设置危险区均有入口）。
- 不限时；结算页显示总题数、正确数、正确率、用时与错题清单（带等级徽章），可"重练错题"。

---

## 5. 界面结构（视图）

`home`（首页/分级统计/续练入口）→ `practice-scope`（选练习范围：各等级/全部）
→ `modes`（选练习方式，显示当前范围）→ `practice`（出题，无限循环）
→ `summary`（结算）；`record-level`（选录入电压等级）→ `record`（录入，含"保存此站 /
全部完成保存并退出 / 批量粘贴"，显示当前等级）；`mindmap`（数据总览思维导图：
电压等级 → 变电站 → 出线）；`overview`（数据修改：等级范围筛选 + 单站/单线编辑删除、
清空全部仅全部模式）；`retry-scope`（错题重练范围：各等级/全部 + 清空错题库）；
`settings`（导出/导入（范围化）/主题/版本）。

状态与事件：`window.App`（app.js）持有状态；`ui.js` 只负责渲染；
事件用 `data-action` / `data-form` 委托绑定（在 app.js 中集中处理），新增按钮沿用此模式。

---

## 6. 扩展指南（未来迭代的推荐路径）

- **换主题（同题型）**：新建 Deck 数据即可（未来可加"题库管理"界面）。
- **新题型模板**：在 `core.js` 增加 deck.type 分支（题库生成 + 判题各一处），
  在 `ui.js` 增加对应答题视图，同步更新本节文档与 CHANGELOG。
- **新增字段**（如所属区域/台区）：数据模型加字段 → `migrate()` 补默认值 →
  UI 与判题按需使用；**不得**破坏旧数据。
- **新增电压等级**：同步 `Core.VOLTAGE_LEVELS`、CSS 等级配色（`.vXX`）、本文档与 CHANGELOG。
- **换出题策略**（如记忆曲线）：修改 `core.js` 会话部分，保持 `practice` 可序列化。

---

## 7. 测试与提交

```bash
node --check js/*.js          # 语法检查
node tools/smoke-test.js      # 核心逻辑冒烟测试（必须全绿）
```

- 提交信息格式：`type: 简述`（type ∈ feat/fix/refactor/docs/chore）。
- 推送后 GitHub Pages 自动部署（main 分支根目录），数分钟内生效。

## 8. 环境备忘

- 仓库：`Flamingo416/memory-drill`（公开；数据不在仓库中）。
- 提交身份：`Flamingo416 <Flamingo416@users.noreply.github.com>`。
- 网络提示（2026-08-23 实测）：本机直连 `github.com:443` 可能不通，而 `api.github.com`
  与 `ssh.github.com:443` 可用。origin 已设置为
  `ssh://git@ssh.github.com:443/Flamingo416/memory-drill.git`，推送失败时优先走该地址；
  换设备克隆同样可用：`git clone ssh://git@ssh.github.com:443/Flamingo416/memory-drill.git`。
- 当前版本：`0.3.0`（2026-09-02）。
- 隐私限制备注：CSP `frame-ancestors` 经 `<meta>` 下发会被浏览器忽略（仅 HTTP 响应头有效），
  GitHub Pages 无法下发该响应头——即无法阻止页面被 iframe 嵌入；数据仍受
  `connect-src 'self'` 保护不外传。
