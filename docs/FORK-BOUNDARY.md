# fork 边界：哪些是本仓库专有，哪些是通用能力

这个包是上游 bundle 的 fork。两类代码混在一起，靠命名看不出区别；删掉交付门那天就因此多改了六处，
而且没人能回答「这个模块凭什么依赖 fork 的身份常量」（2026-12-30）。这一页把边界写下来，
并由 `test/local/fork-boundary.test.mjs` 钉住。

## fork 专有（只在本 fork 有意义）

| 位置 | 内容 |
| --- | --- |
| `lib/local/profile.js` | 接缝：`IDENTITY`、`RETIRED_MODES`、`RETIRED_SECTIONS`、`keepComponents`、预设策略 |
| `lib/config-updates.js` | 本 fork 自己的历史配置迁移 |
| `lib/settings/merged.js` | 单行合并配置形状（上游是多行） |
| `lib/presets/**` | 预设的取舍，含已退役的 `ops-ptc` |
| `docs/FORK-NOTES.md`、`docs/upstream-watch.md` | fork 决定与上游对照 |
| `package.json` 的 `name` / `author` / `repository` | 发布身份 |

## 通用（换一个宿主或工作区仍然成立）

| 位置 | 内容 |
| --- | --- |
| `lib/capabilities/` | 工具目录与参数表 |
| `lib/execution/` | 文件、批处理、jobs、环境清洗 |
| `lib/publication/` | 发布层与租约 |
| `lib/ptc/` | PTC 模式与引导 |
| `lib/discovery/`、`lib/disk/`、`lib/kernel/` | 发现、磁盘、内核小件 |
| `ops-coverage/`、`bin/`、`scripts/` | 台账与生成器 |
| `test/` | 全部用例 |

## 规则

**只有下列模块可以 import `lib/local/profile.js`**，每个都写明理由；新增一个必须同时改本文件与测试：

- `lib/index.js`（挂载入口）、`lib/config-updates.js`（迁移）、`lib/profile-install.js`（写 profile 入口）
- `lib/settings/{companion,legacy,merged,runtime-contract,runtime-host}.js`（身份与退役段）
- `lib/presets/{config,defaults,types}.js`（预设取舍）
- `lib/components/defaults.js`（组件清单）、`lib/client/{row-form,row-schema}.js`（设置页字段）

生成物 `lib/client.js` 例外：它是从上面这些源烘出来的。

## 这条规则防什么

防的是 fork 色彩**悄悄渗进通用层**：一个本该可移植的模块，某天开始读本 fork 的身份常量，
于是它再也搬不走，而没人会注意到。删交付门时正是这种耦合让改动面从 3 个文件涨到 6 个。