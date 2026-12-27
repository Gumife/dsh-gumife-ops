# DSH 0.4 落地复验手册

> 现在能做的静态准备已经做完；这份手册是 0.4 正式版发布当天要照着跑的动作。**在此之前没有任何运行时证据**，所有结论都来自升级指南、源码与类型 diff。

## 0. 升级前先记基线（5 分钟）

```
git -C E:/deepseek-workspace/dsh-gumife-ops log -1 --format='%h %s'
powershell -NoProfile -ExecutionPolicy Bypass -File E:/deepseek-workspace/verify.ps1   # 期望 PASS: 12 checks
```

记下当时的 HEAD 与当前 tag（`v0.6.0-local.7`）。回滚点就在这两个值上。

## 1. 升级后第一件事：看它有没有被拒

DSH 拒绝插件时不会在界面上说清楚，只在启动日志里：

```
dsh: skipping profile bundle "<name>": <reason>
dsh: disabling profile plugin <row id or module>: <reason>
```

被拒的第一嫌疑永远是 `engines.dsh`。当前声明 `>=0.2.2-rc.1 <0.5.0-0`，覆盖 0.4 全部预发布与正式版；若改成别的值，先核对这一点。

## 2. 五项运行时复验（按顺序，哪项红了就停在哪项）

| # | 动作 | 期望 | 失败时的第一嫌疑 |
|---|---|---|---|
| 1 | 调 `ops_inspect_local_file` 读任意文件 | 返回内容 | 工具注册/host 探测 |
| 2 | 调 `ops_glob` 与 `ops_grep` | 返回结果 | `execution/` 契约或 worker |
| 3 | 打开 dsh-ops 设置页 | 行能列出、remote 可读 | 服务键（见 §3） |
| 4 | 跑一次 `run_code` 最小程序 | SDK 块出现并执行 | `ctx.ptcRuntime` 接缝 |
| 5 | 四道门禁 + `verify.ps1` | 全 0 退出、PASS 12 | 台账行数（升级不会改代码，一般无关） |

## 3. 服务键：为什么现在用点号，将来也别急着改

实测两版 cordis：

| 版本 | `ctx.get('remote.opsSettings')` | `ctx.get('remote:opsSettings')` |
|---|---|---|
| 4.2.1（0.3 在用） | ✓ | ✗ 没有冒号支持 |
| 4.3.0（0.4 用） | ✓ 内部把点号规范化为冒号 | ✓ |

结论：**点号是唯一两版都通的写法**。0.4 上线时不要因为「指南说改成冒号」就去改——那会在 0.3 上静默失效（面板读不到 remote，且不报错）。只有当 0.4 正式版确实删掉点号兼容时，才一次性改并放弃 0.3。

## 4. 已知的、不该在 0.4 上线时重新发现的结论

- 宿主在 0.4 提供了 ripgrep 版 glob/grep、补丁解析器、PTC 提示生成，但**都不是可注入的 ctx 服务**，本插件没有可委托对象。别为此立 port。
- 本插件 96.8% 的核心行被测试执行过；未执行的 1,170 行全部有懒加载/浏览器/构建期路径，逐个核实过，不是死代码。
- 真正孤立的文件只有 6 个 28 行，已被 `arch-contract.test.mjs` 双向钉住；删它们没有收益，且有破坏 exports 表的风险。

## 5. 回滚

```
# 最短路径：在 profile 配置里关掉 dsh-gumife-ops 这一行，宿主即不再加载它
# 完整回退：
git -C E:/deepseek-workspace/dsh-gumife-ops checkout v0.6.0-local.7 -- .   # 或直接 git switch --detach v0.6.0-local.7
```

`link:` 安装意味着回退就是改源码，不需要重新安装包；回退后必须重启宿主才生效。
## 实测记录：2026-12-27，DSH 0.4.0-rc.1

宿主从 0.3.0-rc.5 升级到 **0.4.0-rc.1**（预发布线），插件未被拒绝，会话里 ops 工具照常工作。实测：

| 检查 | 结果 |
|---|---|
| `scripts/dsh-04-preflight.mjs` | **7/7 ok**（范围接受 0.4、拒绝 0.5；peer 一致；cordis 跨 4.1–4.3；服务键点号；无宿主包 import；exports 有实体；worker 已构建） |
| 全量套件（`verify-suite.mjs --force`） | **1402 项 / 1396 通过 / 0 失败 / 6 跳过**，EXIT=0 |
| 三道 suite gate | 全过（套件、release closure、`cargo check --all-targets`） |
| 四道台账门禁 | `check`/`check-js-ranges`/`check-rust`/`check-aux` 全部 exit=0 |
| `verify.ps1` | PASS: 12 checks |

**一个必须记住的陷阱**：升级不改文件树，所以 `verify.ps1` 第一次报 PASS 是**复用了升级前的 stamp**（stamp 时间 17:47，升级在 18:20 之后）。要让「在 0.4 上跑过」成立，必须 `node scripts/verify-suite.mjs --force`。上表那一行来自强制运行。

**另有补充验证（同一轮稍后补上）**：

- **设置页 remote 可读**：用户在 0.4.0-rc.1 上打开了 dsh-ops 设置页，四张预设卡、「其他」、Bash 执行器、运行时状态全部正常渲染，运行时状态带刷新时间。面板读 `remote.opsSettings` 是通的。
- **`ops_glob` 实调通过**：`path=arch, pattern=[*.mjs]` → `status=completed`，`scanComplete=true`、`pageComplete=true`，返回 5 个文件。
- **`ops_grep` 实调通过，但 `lib/` 下返回 `RESULT_PARTIAL`**：不是故障。`lib/` 里有 15 个 `icon.png` 不是合法 UTF-8，worker 记为 `skipReasons.invalid-encoding:15`，整次遍历于是算「不完整」。**这条行为在 `docs/AUDIT-REPORT.md:113-124` 早有分析与实测记录**（连 oversized 与 invalid-encoding 的提示文案都专门拆分过），所以本轮不改代码，只在此处记明：在插件自己的 `lib/`，任何全类型 grep 都会返回 partial，命中项仍正常返回。


### 补验：2026-12-27 晚，ops_glob / ops_grep 在 0.4 上实调

上一节把这两项列为未验证，现已补上（`ops_load_sdk` 加载后真实调用）：

| 调用 | 结果 |
|---|---|
| `ops_glob({path: arch, pattern: ['*.mjs']})` | `completed`，5 命中，`omitted: 0`，`truncatedBy: none` |
| `ops_grep({path: lib/publication, pattern: 'export function', outputMode: 'count'})` | `completed`，43 命中 / 扫描 30 文件，`truncatedBy: none` |

两者都走 worker + 搜索 crate，所以这一条同时证明：**新版宿主下 worker 的搜索路径可用**，不只是读取路径。设置页 remote 那一项仍需要人眼确认（见上）。

