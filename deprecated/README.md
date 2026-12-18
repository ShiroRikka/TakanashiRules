# 已下架规则（墓碑）

本目录保存已下架规则的墓碑文件 `<id>.json`，由 `scripts/generate.mjs` 汇总进 `index.json` 的 `deprecated` 数组，并在 `README.md` 生成区追加「已下架规则」表。

- 下架流程：维护者将根目录 `<id>.json` 移入本目录（`git mv <id>.json deprecated/<id>.json`），并改写为墓碑格式：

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

- 墓碑字段：`id` / `name` / `api` / `version` / `deprecatedAt` 必填，`reason` 可选（≤80 字）；不允许未知字段；文件名必须为 `<id>.json`。
- `deprecatedAt` 为 UTC `YYYY-MM-DD`。
- 根目录与 `deprecated/` 不得出现同一个 `id`；已被下架的 `id` 不得被新规则复用（恢复属罕见操作，须由维护者 revert 下架提交并移除墓碑后另行处理）。
- `index.json` 只输出 `{id, name, since, reason?}`（无 `reason` 时省略该键）。

本目录下的 `README.md` 不是墓碑，不会进入索引。
