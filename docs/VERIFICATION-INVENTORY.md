# 阻断性检查的证据清点

> 每一件会拦住提交/发布的东西，都该能回答一句：**它失败过吗？** 这份清点按「证据强度」分三级，并写明每一级为什么停在那里。

## 三级证据

| 级别 | 含义 | 判据 |
|---|---|---|
| **A 变异证明** | 故意破坏后它确实变红过 | `scripts/mutate-gates.mjs` 里有对应条目，且 CI 上 `survived 0` |
| **B 契约测试** | 它的判定被单独断言过，但没在真实失败场景里抖动过 | `test/local/` 里有对应测试 |
| **C 仅人工** | 只能靠人看，或依赖仓库外的活体状态 | 下面逐条说明理由 |

## 一、仓库内、有变异（A 级）

`scripts/mutate-gates.mjs` 的条目数与覆盖以 `docs/STATE.md` 实测块为准（数字会变，不在此处复写），CI 的 `Every gate can fail` 步骤要求 `survived 0`。覆盖的门禁族：

`check-client`、`check-types`、`check-silent-catches`、`check-release`、`gen-tool-contracts`、`verify-suite` 的三道 gate、`arch/` 五条规则中的三条、`scripts/dsh-04-preflight.mjs`、以及 100 余条针对产品行为的断言。

新增门禁的义务（见 `docs/MAINTENANCE.md`）：**必须同时加一条变异体**，且 find/replace 落在决定判定的分支上，不落在提示文案上。

## 二、仓库内、只有契约测试（B 级）

| 检查 | 为什么没到 A |
|---|---|
| `bin/build-client.mjs --check`（生成物是否是最新的） | 变异会改生成物本身，恢复机制依赖它自己没坏，风险高于收益 |
| `scripts/check-preset-drift.mjs` | 在 CI 上它必然 exit 2（没有宿主源）。「无法检查」不能算「抓到」，所以它**明确不带变异** |
| `bin/check-types.mjs` | 它的判定是「tsc 的声明产物与源码是否一致」，变异要改 `.d.ts` 再等一次完整 tsc；代价（分钟级）远高于它守护的风险，且失败面狭窄。缺的变异由 `bin/gen-tool-contracts.mjs --check` 的 A 级变异间接覆盖同一类漂移 |
| `bin/check-release.mjs` 的 payload 收据校验 | 需要真实 payload 与已构建 worker；契约测试已覆盖七条拒绝 + 自洽树必须失败在 payload 门 |

## 三、仓库外、只能人工（C 级）

`verify.ps1` 住在工作区根、**不在仓库内**，它检查的是活体机器状态，因此它的失败面无法在 CI 里构造。逐条列出它会在什么情况下变红（来自源码的 `Add-Failure` 调用点）：

| 失败消息 | 触发条件 | 为什么不能变异 |
|---|---|---|
| `live plugin source is missing` / `has no package.json` / `profile entry is missing` / `is not a link` / `points elsewhere` | 插件目录被删改，或 profile 里的链接断掉、被复制成实体目录、指向别处 | **已下沉为 A 级**：判定在 `scripts/check-live-links.mjs`，用临时 workspace + profile + junction 造出每一种失败；变异体 5 条（如 `live-links-copy-accepted`、`live-links-unmounted-fails`）。`verify.ps1` 调用它，无 node 时走内联兜底 |
| `credits report entry is missing` / `modules are missing` | `credits-expiry-report/` 被清理 | **已下沉**：判定在 `scripts/check-credits-source.mjs`，临时目录里可造；`verify.ps1` 无 node 时内联兜底 |
| `source.json names no script` / `points at a missing script` / `is unreadable` | `~/.dsh/credits-expiry/source.json` 被改坏 | **已下沉**：同一模块，`--source` 是参数；变异体 `credits-source-trusted` |
| `dsh-ops doctor is missing` / `doctor failed` | `bin/dsh-ops.mjs doctor` 消失或报错 | doctor 的判定在 `lib/cli/doctor.js`，有自己的变异（`node scripts/mutate-gates.mjs --list | grep doctor` 可数），但「doctor 缺失」这一支没有——它只被 `verify.ps1` 的那次调用覆盖 |
| `pre-push hook is missing` / `core.hooksPath is ... not '.githooks'` | 钩子被删或 hooksPath 被改 | **已升级为 A 级**：判定逻辑搬到 `scripts/check-hook-installed.mjs`，有真仓库单测 + 变异体 `hook-hooks-path-trusted`；`verify.ps1` 仅调用它（无 node 时保留内联兜底） |
| `the repository gate script is missing` / `repository gates failed` | `scripts/verify-suite.mjs` 消失或红 | 后者由 A 级变异间接覆盖（套件红时它必红） |

## 四、结论与建议

**A 级由 CI 强制，B 级有三条明确记录的理由，C 级全部归因于同一个结构原因：检查逻辑住在仓库外。**

`verify.ps1` 的检查分两类：判定已下沉到仓库内的（hook 存在性与 `core.hooksPath`、credits 报告三项、doctor 的失败标签），现在有契约测试或变异体，能在临时目录里造出失败；仍依赖活体状态的（活体插件链接、profile 软链、credits 目录本身被清理），只能人工看，理由逐条列在第三节表格里。哪一类占多数取决于下沉进度，不写死数字。

**建议（已实施，2026-12-28）**：纯逻辑部分已全部下沉——hook 存在性与 `core.hooksPath` 在 `scripts/check-hook-installed.mjs`，credits 报告三项在 `scripts/check-credits-source.mjs`，活体插件链接在 `scripts/check-live-links.mjs`。`verify.ps1` 现在是调用方：每个判定优先调仓库脚本，只有在没有 node 的机器上才走内联兜底。三处都已进入可变异、可 CI 的范围，与其它条目同级；clone 那份内联实现仍只保证「无 node 时也不静默通过」。
## 判定面覆盖（2026-12-27 实测）

变异条数不是覆盖率的答案。下面的数字回答的是另一个问题：**有多少「会改变行为的分支」背后站着一条变异**。

| 指标 | 实测（2026-12-28） | 复现方式 |
|---|---|---|
| `lib/` 文件 | 285 | 递归数 `lib/` 下的 `.js`/`.mjs`/`.cjs` |
| `if (` 判定点 | 3,210 | 各文件里 `if (` 子串出现次数之和 |
| 至少有一条变异指向的文件 | 104（36%） | `MUTATIONS` 的 `file` 去重后与 `lib/` 文件取交集 |
| 这些文件持有的判定点 | 2,216（**69%**） | 同上，对这些文件求和 |
| 测试文件 | 365 | `test/local/*.test.mjs` |
| 其中 import 了 `lib/` 模块 | 288 | 出现 `from '../../lib/` 或 `import('../../lib/` |
| 其余（不 import lib） | 77 | 上一行的补集 |

后六项由 `test/local/mutation-naked-accounted.test.mjs` 按同一算法重算并比对。「行为断言 vs 只读源码文本」那层更细的分类基于正则，不纳入门禁；需要时现算，不要引用旧数。

所以 32% 的判定点没有变异守护。这不是要全补——3,297 个分支里多数是输入校验与边界，补满了维护成本会超过收益。列出来是为了让「补哪里」有依据，而不是凭感觉。

### 判定最密且此前零变异的区域

> **判定数 = 文件里 `if (` 出现的次数**，定义只有这一个：`grep -o 'if (' <file> | wc -l`。它可复现，`test/local/mutation-naked-accounted.test.mjs` 里有一条门禁按同一算法重算，所以这列不会随着代码改动悄悄变旧（2026-12-28 修正前，13 行里有 6 行与自己的文件不符，最大偏差 106 对 31）。

> **棘轮的强度要按余量读，不要按承诺读**：`GROWTH_ALLOWANCE` 是**每个**未覆盖文件各自可以增长的 marker 数（20），所以真实余量 = 20 × 记录文件数。余量 = 20 × 记录文件数 − 已用增长（当日 2026-12-28 记录 10 个文件、已用 2，故 198；这两个数会随变异表增长而变，按公式重算，不要照抄）。**记录值高于实测时（例如文件被拆小），真实余量会比这条公式更大**——那正是跳闸线被悄悄放宽的情形，`node ops-coverage/mutation-baseline.mjs` 的 `shrank`/`dropped` 行会指出来，按行手改。也就是说，一个未覆盖文件悄悄长大 20 个判定点以内不会被发现。跑 `node ops-coverage/mutation-baseline.mjs` 的 header 会直接给出 `naked files N` 与 `grown <file> a -> b`——后者就是已经用掉的余量。

> **这套计数只有一个用途：描述一个文件有多少判定点。** `ops-coverage/mutation-baseline.mjs` 另有一套更宽的 `markerCount`（`if`/`throw`/`catch`、`||`、`&&`、`===`、`!==` 的出现数，阈值 50），只用来粗筛「哪些文件值得补」。两者回答不同问题，数字互不可比；核对 baseline 名单时用它自己的算法（`node ops-coverage/mutation-baseline.mjs` 输出差集），别拿这张表的数字去对（2026-12-28 我这样对过一次，凭空多出十几个「漏判」）。

| 文件 | `if` | 行数 | 本轮处置 |
|---|---|---|---|
| `lib/publication/ptc.js` | 102 | 930 | 见下方已知缺口 |
| `lib/client.js` | — | — | 生成物，不直接变异（源在 `lib/client/`）。两列都留 `—`：它的 `if (` 数随构建变，写死会每天漂 |
| `lib/publication/replacements.js` | 79 | 668 | **已补 2 条**：fail-open 与 admission |
| `lib/bash-ipc.js` | 61 | 805 | 待评估 |
| `lib/ptc/batching-guidance.js` | 58 | 692 | 待评估 |
| `lib/cli/provision-shells.js` | 57 | 781 | 待评估 |

**行数 = `wc -l`**（换行符个数）。此列此前按 `split('\n')` 计，把末尾空行也算了一行，于是 5 行整齐地多 1；`lib/client.js` 多 12，因为它是生成物、被重新构建过，所以留 `—` 而不是写一个每天都会变的数。两列都由 `test/local/mutation-naked-accounted.test.mjs` 按同一算法重算（2026-12-28）。

### 已知缺口：`publication/ptc.js` 的 load_sdk 准入

`forbidden.length > 0` 与 `permitted(agent, api)` 决定「哪些 API 能被这个 agent 加载」。目前只有 `bash-selfheal.test.mjs` 之类的**源码形状断言**（`source.includes(...)`），没有任何测试真的调用 `mountPtc` 验证拒绝行为。搭那套 ctx 需要伪造 fibers、`ptcRuntime`、`subprocess` 与 tools 注册，约 200 行，而且假 ctx 自身会成为未测代码——与「宁可记录也不堆假件」一致，本轮不做，记在这里。

## 运行环境的限制（不是代码缺陷）

| 现象 | 事实 | 处理 |
|---|---|---|
| `live-links`/`tool-index` 的 junction 用例在整套里红、单跑绿 | 从 **MSYS bash** 启动的 node 上，`fs.symlinkSync(target, path, 'junction')` 之后 `lstatSync().isSymbolicLink()` 返回 **false** 且 `isDirectory` 为 true；同一代码从 **pwsh** 启动返回 true。`.scratch/tmp`、`native/target`、仓库根三处一致（2026-12-28） | 跑测试用 pwsh，并把 Git 的 `usr/bin` 放进 PATH；诊断消息已写明 `run this suite from pwsh, not MSYS bash` |

## 变异体存活的两种解释，必须分开

一条变异存活不等于「测试太弱」。另一种情况是**等价变异体**：改动的行为与原来完全一致，任何测试都不可能发现它。

本轮实例：`requestedApis` 末尾的 `[...new Set(requested)]` 与 `migrateRawNames` 内部的 `[...new Set(...)]` 互为冗余。先后对两处各做一条变异，**都存活**——因为另一处补上了行为。这说明去重被两道防线重复保护，而两道防线彼此掩盖了对方的变异。

处理方式不是加断言（加了也不可能变红），而是**删掉冗余防线**：`requestedApis` 里那次去重已删除，去重现在只有一个载体（`migrateRawNames`，它也是唯一能把两种拼写折叠成同一个名字的地方）。删除后同一条变异立刻被抓，说明留下的那道防线是真的在被验证的。

判据：拿不准存活原因时，先问「去掉这处改动，行为是否有可观测差异」。没有差异 → 等价变异体，去找冗余；有差异但没人测 → 才是缺测试。

## 结构性不可测：`publication/ptc.js` 的准入逻辑

`publication/ptc.js` 有 102 个判定点（全库最密），决定哪些 API 能被 agent 加载、哪些工具被发布。它此前有五处「测试」，读进去全是 `source.includes('...')` 形状断言——检查代码里写着某句话，不检查那句话产生什么行为；重构改写法会红，行为错了可能仍绿。

**判定：不再尝试为 `mountPtc` 内部判定补行为测试或变异。** 理由是该函数与 `entry`、`exec`、`fibers`、`ptcRuntime`、`subprocess` 和 tools 注册纠缠，搭一套能驱动它的 ctx 约 200 行，而这套假 ctx 自身就是未测代码，比它守护的代码还长；用未测代码验证未测代码，得到的是更贵的错觉。

替代路径（已执行）：把它内部**能独立成纯函数**的部分抽出来测，例如 `requestedApis`、`unloadRequested`、`decodeContinuation`、`ptcVisibility`。这些已各自有断言与变异。剩下的准入判定列入已知缺口，等 `mountPtc` 因别的原因被重构时一并处理。

## 已补的一条真缺口

`decodeContinuation` 里有一条不显眼的守卫：`tool === 'result'` 时必须带 `action: 'page'`，否则返回 undefined。此前**没有任何断言覆盖它**——也就是说，去掉这行不会有测试变红，agent 会跟着一个并不存在的分页走。现已补断言（C11b）与变异（`continuation-result-nonpage-accepted`）。

## 提交前拦截（2026-12-27 起）

`.githooks/pre-commit`（A 级，有行为测试与变异）：拒绝暂存 `.probe*` / `.scratch*` / `*.log` / `*.tmp` / `*.bak-<date>`，并在提交前跑四道台账门禁。pre-push 仍重复跑同样四道——两个窗口拦的不是同一件事：提交进了日志，就不能不重写历史地撤掉。

测试：`test/local/pre-commit-hook.test.mjs`；变异：`pre-commit-scratch-gate-dropped`。


## 结构性不可测（判据与名单）

判据：模块只导出一个 `mountXxx(root, config, gate)`，内部判定全部依赖宿主装配（fibers、`ptcRuntime`、`subprocess`、tools 注册），且**测试里对该导出的引用数为 0**。测它需要一套约 200 行的假宿主，而假宿主本身即未测代码——用未测代码验证未测代码只会得到更贵的错觉。

| 模块 | 判定数 | 测试引用 |
|---|---|---|
| `lib/publication/ptc.js` | 102 | 0（`bash-selfheal` 只做源码文本断言） |
| `lib/discovery/controller.js` | 45 | 0（`grep -rn mountDiscovery test/local` 无命中） |

替代做法：把其中能独立成纯函数的部分抽出来测（已做：`requestedIndexQuery`、`ptcVisibility`、`requiredModeFor`、`proxyFor`）。

### 第二类：本机缺 peer 依赖，模块根本装不进 node

判据：模块顶层 `import` 了只声明为 peer/devDependency、而本仓库 `node_modules` 里不存在的包，因此**任何** `import` 都会 `ERR_MODULE_NOT_FOUND`。这类不需要假宿主，只需要一次导入就能证伪：

```
node -e "import('./lib/client/row-form.js')"
# import=FAIL ERR_MODULE_NOT_FOUND Cannot find package 'react'
```

| 模块 | 判定数 | 阻塞点 |
|---|---|---|
| `lib/client/row-form.js` | 6 | 顶层 `import { jsx } from "react/jsx-runtime"` + `useEffect/useMemo/useState` |
| `lib/client/detail.js` | 10 | 拆分后剩下的 JSX 组件（纯函数已移入 `detail-view.js` 并有测试） |

替代做法与 `detail-view.js` 同法：**把纯逻辑抽到不依赖 react 的文件里再测**。`row-form` 的纯逻辑（`groupsFor`/`bundleGates`/`changedFields`/`executorOps`/`readRowValues`）已经在 `lib/client/row-schema.js`，且 `test/local/row-schema-executor.test.mjs` 覆盖了其中三条判定；剩下的是组件内的 UI 条件（哪些开关置灰、卡片展开态），要测它们就得先有一个 react 运行时——那是本仓库不打算背的成本。


## 变异体的 `gate` 字段是什么

`gate` 声明「这条变异应当由哪条断言抓住」。变异器现在会**验证这句声明**：跑完后在失败输出里找 `gate` 文本，找不到就记 `caught (unlabeled)`，并在汇总里单列 `unlabeled N of M caught`。

实测（2026-12-27）：一度 **67/156（43%）** 无法归因——标签是转述而非断言原文。按日志里真实触发的断言批量改写 60 条后降到 **13/156（8%）**。

当时剩余 13 条的成因有三类，**此后已逐条消除**：

- 5 条是 `bin/` 门禁，输出只有 `exit 1`，没有断言行（`tool-contracts`、`silent-catch`、`client-baseline` 等）；
- 4 条指向 `check()` 风格测试文件，失败行以 `FAIL <文本>` 打印而非 node 的 `✖`，标签只能描述行为；
- 4 条是工具自己打印的消息（`release-provenance`、`preflight-ranges-disagree` 等）。

2026-12-28 复核：全量输出里已经没有 `unlabeled` 行。**这里的数不写死**——它是每次运行的结果，不是可以抄进文档的常量；复核方式就是跑一次全量、看汇总里有没有那一行。


### 第三类：入口私有，或被永不返回的命令包住（2026-12-28 补）

| 文件 | 判定 | 为什么不能测 |
|---|---|---|
| `lib/publication/native.js` | 24 | 唯一导出 `mountNative` 在核心路径上必须先 `resolveWorker` 再 `acquireSharedFile`，两者都要真实 worker 进程；没有 worker 时函数在 `inject` 之前就 return，`execute` 的 scope 守卫根本走不到。造一个假 worker 就是把被测对象换掉 |
| `lib/cli/panel.js` | 22 | HTTP 路由与 `reportPath` 全在私有的 `createPanelServer` 里，唯一导出 `commandPanel` 结尾 `await new Promise(() => {})` 永不返回；要测只能导出内部函数，那会改动公开面预算 |

**这两条连同前面的 JSX 两类，构成一个重要判据：判定密度不是待办清单。** 按密度排序的“待补文件”里，排在前面的往往是入口私有、依赖 react、或需要真实子进程的文件——它们不是没人测，是**在这个仓的成本结构下不该用单测测**。挑目标时要先问三件事：导出面够不够、依赖装不装得上、跑一次是否产生真实副作用；三问有一问答不上，就该进这张表而不是进待办。

### 第四类：入口自己就是集成动作

| 文件 | 判定 | 为什么不能单测 |
|---|---|---|
| `scripts/release.mjs` | 29 | `--dry-run` 在早退前已 spawn `bin/native-runtime.mjs check --staged` 校验 166 MB payload 收据，属于集成动作；pre-push 每次都跑它，单测再跑一遍只是重复昂贵子进程 |

### 第六类：必须真实宿主注册表（2026-12-28 补）

| 文件 | 判定 | 为什么不能单测 |
|---|---|---|
| `lib/presets/ops-ptc/register.js` | 31 | 注册路径 `activate` 先 `await settlePendingRestore(registry)`；用桩注册表（含 `register`/`current`/`update`/`snapshot`）调用时，**既不注册也不警告**——实测 50 ms 内无任何输出，说明它停在这步等某个协议完成。要让测试前进，就得复刻宿主注册表的“结算”协议，成本高于被保护行为本身 |
