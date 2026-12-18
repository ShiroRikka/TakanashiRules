# 贡献指南

感谢你愿意为 TakanashiRules 贡献规则！本仓库只收录**第三方公开采集站的 API 地址与元数据**，不托管、不分发任何影视内容。

## 许可与授权

本仓库整仓以 [MIT License](./LICENSE) 发布。**你提交 Pull Request 即表示同意所提交的规则文件及贡献内容以 MIT 许可发布**，并确认你拥有提交该内容的权利。若你不同意，请不要提交 PR。

## 提交 PR 即表示你确认（一句话自述）

PR 模板顶部要求你写**一句话自述**，需涵盖以下五点：

1. **来源**：你从何处得知或获得该源（源站主页、公开渠道等）；
2. **是否自测搜索 / 详情可用**：是否亲自测试过搜索与详情接口（不强制提交截图或实测证据，CI 不联网）；
3. **非成人源**：该源不含色情 / 低俗等成人内容；
4. **`api` 不重复**：与仓库现有规则的 `api` 不重复（比较时忽略 scheme / host 大小写与末尾 `/`）；
5. **有权提交**：你有权提交该规则，并同意以 MIT 许可贡献到本仓库。

## 规则文件格式

每条活跃规则是仓库根目录下的一个 JSON 文件，文件名必须严格等于 `<id>.json`，文件内容为**单个 JSON 对象**（数组、旧式 `{cache_time, api_site}` 配置等一律拒绝）。

| 字段 | 必填 | 约束 |
| --- | --- | --- |
| `id` | 是 | 规则标识，`^[a-z0-9][a-z0-9-]*$`，≤40 字符；必须与文件名一致（`<id>.json`） |
| `name` | 是 | 展示名称，1–30 个 Unicode 码点；禁止控制字符、首尾空白、连续空白、emoji（`\p{Extended_Pictographic}`）、首尾 `-` 或 `·` |
| `api` | 是 | 以 `http://` 或 `https://` 开头，host 非空，禁止 `user:pass@` 等 userinfo；非标准路径与 `?url=` 代理包装按原样填写 |
| `version` | 否 | 正整数，缺省 `1`；内容变更时必须严格大于上一版本，不得降低 |
| `author` | 否 | 1–40 个 Unicode 码点，去空白后非空、无控制字符；不填时请省略该字段（不要写 `""`） |

不允许任何未知字段（如 `detail`、`cache_time`、`tags`、`icon`、`lastUpdate` 等）。机器可读 schema 见 [`schema/rule.schema.json`](./schema/rule.schema.json)，权威校验实现为 [`scripts/validate.mjs`](./scripts/validate.mjs)。

示例：

```json
{
  "id": "example-zy",
  "name": "示例资源",
  "api": "https://example.com/api.php/provide/vod",
  "version": 1,
  "author": "your-github-name"
}
```

## 新增规则

1. 在仓库根目录新增 `<id>.json`，`version` 从 `1` 起；`id` 使用品牌名拼音 kebab-case，不复用已有规则或已下架规则的 `id`。
2. 确认 `name` 不含 emoji 与首尾 `-` / `·`，修正多余空白（CI 只拒收、不改写）。
3. 确认 `api` 与现有规则不重复：比较时 scheme / host 小写并去掉尾部 `/`，路径与查询串原样保留。
4. 运行本地检查（见下），然后提交 PR。

新源不要求在 PR 中附实测截图，但请如实填写「是否自测搜索 / 详情」。CI 全程离线，不联网探测源；入库后若源失效，通过 Issue 报障并由维护者下架。

## 修改已有规则

- 修改 `name` / `api` / `author` 等内容时，**必须同时把 `version` 递增**（严格大于基线提交中的版本），否则 CI 失败。
- 不要修改 `id`（`id` 就是规则身份）；需要更换标识请按「新增 + 下架」处理。
- 不要手工修改 `index.json` 与 `README.md` 生成区，见下文。

## 下架（deprecated）流程

仅维护者执行：

1. 将根目录 `<id>.json` 移入 `deprecated/<id>.json`（`git mv <id>.json deprecated/<id>.json`）并改写为墓碑：

   ```json
   {
     "id": "old-zy",
     "name": "旧源",
     "api": "https://old.example.com/api.php/provide/vod",
     "version": 1,
     "deprecatedAt": "2026-12-19",
     "reason": "源站失效"
   }
   ```

2. 墓碑字段：`id` / `name` / `api` / `version` / `deprecatedAt` 必填，`reason` 可选（≤80 字）；`deprecatedAt` 为 UTC `YYYY-MM-DD`；不允许未知字段；文件名仍须为 `<id>.json`。
3. 根目录与 `deprecated/` 不得同时存在同一 `id`；已下架的 `id` 不得被新规则复用。下架属永久停用，恢复极为罕见（由维护者 revert 下架提交并移除墓碑）。

## 禁止手改的文件

- `index.json`：完全由 `scripts/generate.mjs` 生成，PR 中手改会直接失败。
- `README.md` 中 `<!-- RULES:START -->` 与 `<!-- RULES:END -->` 之间的生成区：表格由生成器重写，手改会直接失败；生成区之外的手写说明可以修改。

合并进 `main` 后，生成工作流会自动重算 `index.json` 与 README 生成区并由 `github-actions[bot]` 提交；本地可用 `node scripts/generate.mjs` 预览生成结果并一并提交，CI 校验会更顺畅。

## 本地检查（零依赖、离线）

需要 Node.js 20+（CI 使用 Node 22），无需 `npm install`：

```bash
node --test               # 校验与生成脚本的离线单元测试
node scripts/validate.mjs # 校验规则文件、schema、api 去重、版本递增与生成文件是否最新
node scripts/generate.mjs # 重新生成 index.json 与 README 生成区
```

`validate.mjs` 默认以 `HEAD^`（上一提交）为基线检查内容变更与 `version` 递增，也可传入 `--base <commit>` 或设置 `GITHUB_BASE_SHA`。尚未提交的新规则文件可用 `--date YYYY-MM-DD`（或 `SOURCE_DATE`）指定 `lastUpdate` 的临时回退日期，提交后以 git 提交日期为准。

## 报障与 Issue

- 新源申请：使用「申请收录新源」表单。
- 源失效 / 播放异常：使用「源失效报障」表单，尽量写明规则标识、现象与发生时间。
- 空白 Issue 已关闭，请使用上述模板；权利人下架请求请直接说明权利依据与涉及规则，经核实后即下架。
