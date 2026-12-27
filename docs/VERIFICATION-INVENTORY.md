# 阻断性检查的证据清点

> 每一件会拦住提交/发布的东西，都该能回答一句：**它失败过吗？** 这份清点按「证据强度」分三级，并写明每一级为什么停在那里。

## 三级证据

| 级别 | 含义 | 判据 |
|---|---|---|
| **A 变异证明** | 故意破坏后它确实变红过 | `scripts/mutate-gates.mjs` 里有对应条目，且 CI 上 `survived 0` |
| **B 契约测试** | 它的判定被单独断言过，但没在真实失败场景里抖动过 | `test/local/` 里有对应测试 |
| **C 仅人工** | 只能靠人看，或依赖仓库外的活体状态 | 下面逐条说明理由 |

## 一、仓库内、有变异（A 级，122 条）

`scripts/mutate-gates.mjs` 当前 122 个条目，CI 的 `Every gate can fail` 步骤要求 `survived 0`。覆盖的门禁族：

`check-client`、`check-types`、`check-silent-catches`、`check-release`、`gen-tool-contracts`、`verify-suite` 的三道 gate、`arch/` 五条规则中的三条、`scripts/dsh-04-preflight.mjs`、以及 100 余条针对产品行为的断言。

新增门禁的义务（见 `docs/MAINTENANCE.md`）：**必须同时加一条变异体**，且 find/replace 落在决定判定的分支上，不落在提示文案上。

## 二、仓库内、只有契约测试（B 级）

| 检查 | 为什么没到 A |
|---|---|
| `bin/build-client.mjs --check`（生成物是否是最新的） | 变异会改生成物本身，恢复机制依赖它自己没坏，风险高于收益 |
| `scripts/check-preset-drift.mjs` | 在 CI 上它必然 exit 2（没有宿主源）。「无法检查」不能算「抓到」，所以它**明确不带变异** |
| `bin/check-release.mjs` 的 payload 收据校验 | 需要真实 payload 与已构建 worker；契约测试已覆盖七条拒绝 + 自洽树必须失败在 payload 门 |

## 三、仓库外、只能人工（C 级）

`verify.ps1` 住在工作区根、**不在仓库内**，它检查的是活体机器状态，因此它的失败面无法在 CI 里构造。逐条列出它会在什么情况下变红（来自源码的 `Add-Failure` 调用点）：

| 失败消息 | 触发条件 | 为什么不能变异 |
|---|---|---|
| `live plugin source is missing` | 某个活体插件目录被删或改名 | 要破坏工作区里正在运行的插件 |
| `live plugin source has no package.json` | 目录在但清单缺失 | 同上 |
| `profile entry is missing` | `~/.dsh/profiles/desktop/node_modules/<name>` 不存在 | 改的是 profile，属活体安装 |
| `profile entry is not a link` | 该条目被复制成实体目录（软链被破坏） | 需要改活体 profile |
| `profile entry points elsewhere` | 软链指向别的目录 | 同上 |
| `credits report entry is missing` / `modules are missing` | `credits-expiry-report/` 被清理 | **已下沉**：判定在 `scripts/check-credits-source.mjs`，临时目录里可造；`verify.ps1` 无 node 时内联兜底 |
| `source.json names no script` / `points at a missing script` / `is unreadable` | `~/.dsh/credits-expiry/source.json` 被改坏 | **已下沉**：同一模块，`--source` 是参数；变异体 `credits-source-trusted` |
| `dsh-ops doctor is missing` / `doctor failed` | `bin/dsh-ops.mjs doctor` 消失或报错 | doctor 本身有 A 级变异（3 条），但「缺失」这一支没有 |
| `pre-push hook is missing` / `core.hooksPath is ... not '.githooks'` | 钩子被删或 hooksPath 被改 | **已升级为 A 级**：判定逻辑搬到 `scripts/check-hook-installed.mjs`，有真仓库单测 + 变异体 `hook-hooks-path-trusted`；`verify.ps1` 仅调用它（无 node 时保留内联兜底） |
| `the repository gate script is missing` / `repository gates failed` | `scripts/verify-suite.mjs` 消失或红 | 后者由 A 级变异间接覆盖（套件红时它必红） |

## 四、结论与建议

**A 级已到 122 条且 CI 强制，B 级有三条明确记录的理由，C 级全部归因于同一个结构原因：检查逻辑住在仓库外。**

这意味着 `verify.ps1` 的 12 项检查里，只有「仓库门禁」那两项能被间接证明会红，其余十项**从未被证明会失败**——它们是「一直绿所以看起来对」，而不是「红过所以确定对」。

**建议（未实施）**：把纯逻辑部分（hook 存在性、hooksPath、活体链接解析）下沉为仓库内 `scripts/verify-workspace.mjs`，让 `verify.ps1` 变成薄壳调用它。这样这些检查就进入了可变异、可 CI 的范围，与其它 122 条同级。代价是改动工作区根那个常驻脚本，属于结构性改动，需单独决策。