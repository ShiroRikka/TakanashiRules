# TakanashiRules

Takanashi 的独立规则仓库：存放由社区维护的「规则」文件（第三方公开采集站 API 地址与元数据），并以离线校验、确定性生成与下架墓碑机制治理。

## 免责声明

- 本仓库**仅收录第三方公开采集站的 API 地址与元数据**，不托管、不分发、不提供任何影视内容或播放服务；所有内容均来自第三方，本仓库不保证其合法性、准确性、可用性或持续有效。
- 本仓库与 LunaTV-config、MoonTV、MoonTVPlus、Kazumi 及各采集站运营方**无任何隶属、合作、授权或背书关系**，亦未获其授权或认可。
- 初始规则清单依据公开信息**独立编写**，并非复制自 jin18 配置；规则标识、命名与排序均独立制定，不复用其文件结构、域名 key 或编排。
- 权利人如认为某项收录侵犯其合法权益，请通过 Issue 提出，经核实后相关规则将立即下架（移入 `deprecated/`）。
- 使用者应自行遵守所在国家或地区的法律法规；使用本仓库规则所产生的一切后果与合规责任均由使用者自行承担。

## 规则文件

每条活跃规则是仓库根目录下的一个 JSON 文件，文件名必须严格等于 `<id>.json`：

```json
{
  "id": "example-zy",
  "name": "示例资源",
  "api": "https://example.com/api.php/provide/vod",
  "version": 1,
  "author": "可选"
}
```

- 仅允许 `id`、`name`、`api`、`version`（可选，缺省 `1`）、`author`（可选）五个字段，任何未知字段都会被 CI 拒绝。
- `id`：`^[a-z0-9][a-z0-9-]*$`，≤40 字符；规则标识一经发布不应更改，也不得复用已下架规则的 `id`。
- `name`：1–30 个 Unicode 码点，纯展示文本；不得含 emoji、控制字符、首尾空白、连续空白，也不得以 `-` 或 `·` 开头 / 结尾。
- `api`：以 `http://` 或 `https://` 开头、host 非空、不含 `user:pass@`；非标准路径与 `?url=` 代理包装按原样收录。
- `version`：正整数，内容变更时必须严格递增；新规则从 `1` 起。
- `author`：可选，1–40 码点，省略而不是留空。

完整约束见 [`schema/rule.schema.json`](./schema/rule.schema.json)（权威实现为 [`scripts/validate.mjs`](./scripts/validate.mjs)）与 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。已下架规则保存在 `deprecated/<id>.json`，格式见 [`deprecated/README.md`](./deprecated/README.md)。

## 规则索引与发现方式

App（Takanashi）先从规则仓库基址读取 `index.json`，再按 `<base>/<id>.json` 拉取单条规则文件；默认基址、镜像回退与缓存策略由 App 侧决定，本仓库只保证文件内容与生成结果一致。

`index.json` 由 `scripts/generate.mjs` 自动生成（**禁止手改**）：

- 顶层 `{ "schemaVersion": 1, "rules": [...], "deprecated": [...] }`，不包含 `generatedAt` 等额外字段。
- `rules` 按规则标识升序，每条包含 `{id, name, api, version, author, lastUpdate}` 六个字段；无作者时 `author` 为 `""`；`lastUpdate` 取该规则文件最近一次 git 提交的 UTC 日期（`YYYY-MM-DD`）。
- `deprecated` 按规则标识升序，条目为 `{id, name, since, reason?}`，无 `reason` 时省略该键；没有已下架规则时为 `[]`。

## 规则一览

以下表格由 `scripts/generate.mjs` 根据根目录规则文件与 `deprecated/` 自动生成，**请勿手工修改**；贡献流程见 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。

<!-- RULES:START -->
<!-- 本区域由 `scripts/generate.mjs` 自动生成，请勿手工修改。 -->

| 规则标识 | 名称 | 作者 | 版本 | 最近更新 | API 主机 |
| --- | --- | --- | --- | --- | --- |
| [`360-ziyuan`](./360-ziyuan.json) | 360 资源 | — | 1 | 2026-12-18 | 360zyzz.com |
| [`aidan-yingshi`](./aidan-yingshi.json) | 艾旦影视 | — | 1 | 2026-12-18 | pz.v88.qzz.io |
| [`aiqiyi`](./aiqiyi.json) | 爱奇艺 | — | 1 | 2026-12-18 | iqiyizyapi.com |
| [`baiduyun-zy`](./baiduyun-zy.json) | 百度云zy | — | 1 | 2026-12-18 | pz.v88.qzz.io |
| [`baofeng-ziyuan`](./baofeng-ziyuan.json) | 暴风资源 | — | 1 | 2026-12-18 | bfzyapi.com |
| [`dianying-tiantang`](./dianying-tiantang.json) | 电影天堂 | — | 1 | 2026-12-18 | caiji.dyttzyapi.com |
| [`douban-ziyuan`](./douban-ziyuan.json) | 豆瓣资源 | — | 1 | 2026-12-18 | caiji.dbzy5.com |
| [`feifan-ziyuan`](./feifan-ziyuan.json) | 非凡资源 | — | 1 | 2026-12-18 | api.ffzyapi.com |
| [`guangsu-ziyuan`](./guangsu-ziyuan.json) | 光速资源 | — | 1 | 2026-12-18 | api.guangsuapi.com |
| [`haohua-ziyuan`](./haohua-ziyuan.json) | 豪华资源 | — | 1 | 2026-12-18 | hhzyapi.com |
| [`hongniu-ziyuan`](./hongniu-ziyuan.json) | 红牛资源 | — | 1 | 2026-12-18 | www.hongniuzy2.com |
| [`ikun-ziyuan`](./ikun-ziyuan.json) | iKun资源 | — | 1 | 2026-12-18 | ikunzyapi.com |
| [`jinying-dianbo`](./jinying-dianbo.json) | 金鹰点播 | — | 1 | 2026-12-18 | jyzyapi.com |
| [`jisu-ziyuan`](./jisu-ziyuan.json) | 极速资源 | — | 1 | 2026-12-18 | jszyapi.com |
| [`liangzi-ziyuan`](./liangzi-ziyuan.json) | 量子资源 | — | 1 | 2026-12-18 | cj.lzcaiji.com |
| [`maotai-ziyuan`](./maotai-ziyuan.json) | 茅台资源 | — | 1 | 2026-12-18 | caiji.maotaizy.cc |
| [`maoyan-ziyuan`](./maoyan-ziyuan.json) | 猫眼资源 | — | 1 | 2026-12-18 | api.maoyanapi.top |
| [`modu-dongman`](./modu-dongman.json) | 魔都动漫 | — | 1 | 2026-12-18 | caiji.moduapi.cc |
| [`modu-ziyuan`](./modu-ziyuan.json) | 魔都资源 | — | 1 | 2026-12-18 | www.mdzyapi.com |
| [`piaoling-ziyuan`](./piaoling-ziyuan.json) | 飘零资源 | — | 1 | 2026-12-18 | p2100.net |
| [`ruyi-ziyuan`](./ruyi-ziyuan.json) | 如意资源 | — | 1 | 2026-12-18 | cj.rycjapi.com |
| [`subo-ziyuan`](./subo-ziyuan.json) | 速播资源 | — | 1 | 2026-12-18 | subocaiji.com |
| [`uku-yingshi`](./uku-yingshi.json) | U酷影视 | — | 1 | 2026-12-18 | api.ukuapi88.com |
| [`wangwang-ziyuan`](./wangwang-ziyuan.json) | 旺旺资源 | — | 1 | 2026-12-18 | api.wwzy.tv |
| [`wolong-ziyuan`](./wolong-ziyuan.json) | 卧龙资源 | — | 1 | 2026-12-18 | wolongzyw.com |
| [`wujin-ziyuan`](./wujin-ziyuan.json) | 无尽资源 | — | 1 | 2026-12-18 | api.wujinapi.me |
| [`xinlang-ziyuan`](./xinlang-ziyuan.json) | 新浪资源 | — | 1 | 2026-12-18 | api.xinlangapi.com |
| [`zuida-ziyuan`](./zuida-ziyuan.json) | 最大资源 | — | 1 | 2026-12-18 | api.zuidapi.com |
<!-- RULES:END -->

## 贡献与治理

- 贡献新源或修改规则请阅读 [`CONTRIBUTING.md`](./CONTRIBUTING.md)，并一律通过 Pull Request 提交；提交 PR 即表示同意以 [MIT 许可](./LICENSE) 授权所提交的规则文件。
- CI 全程离线：校验可解析、schema、文件名、字段、跨规则 `api` 去重、内容变更必须升 `version`；手改 `index.json` 或 README 生成区会直接失败。CI 不联网探测源，也不做自动体检、自动禁用或自动下架。
- 源失效请通过 Issue 模板「源失效报障」反馈；经确认的失效源由维护者移入 `deprecated/`。
- 合并进 `main` 后，生成工作流会重算 `index.json` 与 README 生成区并由机器人提交。

## 许可

本仓库全部内容（脚本、schema、文档与规则 JSON 文件）以 [MIT License](./LICENSE) 发布，版权归 TakanashiRules contributors 所有。
