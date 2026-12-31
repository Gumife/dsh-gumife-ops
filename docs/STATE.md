# 状态卡

As of: 2026-12-27T20:20

新会话、或长上下文里开始失去细节时：先跑 `node scripts/session-brief.mjs`，再读这里。

**读法**：`FORK-NOTES.md` 是历史流水（5000+ 行，按日期记当时怎么想），里面有一部分断言已经过期——它记录过去，不是现状。要判断现在的行为，读代码与门禁输出，或 `docs/VERIFICATION-INVENTORY.md`。
它给的是**现场测量**（HEAD、门禁、变异数、测试文件数、状态卡漂移），比这份文字权威；两者冲突时信命令。

## 这是什么

`dsh-gumife-ops`：DSH 的 ops 工具插件，**活体插件**——profile 里是 `link:` 软链，源码在此目录，运行在 DSH 里。
不改名、不移动、不归档；改动重启宿主即生效。

## 为什么做这些

这个插件出错的方式几乎都不是崩溃，而是**结果错、却不报错**：读工具把没读到的行当成读到了、发布器把同一件工具挂两次或一次都不挂、面板把失败报成完成、运行时动作在环境已经变了之后照旧执行。用户看到的是“模型答得不对”，没有任何栈可以追。

所以衡量进展的尺子不是“测了几个文件”，而是**这条判定错了会不会有人发现**。变异体是那把尺子：它把代码改坏，看有没有一条断言变红；红了却说不清是哪条断言的（`unlabeled`），等于没证明。同一个理由解释了这里反复强调的三件事：

1. **能测的必须有变异**——只有测试没有变异，等于从没证明那个测试会失败；
2. **测不到的必须写清为什么**——`docs/VERIFICATION-INVENTORY.md` 记障碍（入口私有、依赖 react、要真实子进程），`DEBT` 记可测但还没做的并附一句理由；
3. **数字必须由门禁重算**——手写的“已完成 N 个”过两轮就会骗人。

## 不变量

- 任一改动都要：四道台账门禁全 0 + CI 绿。只跑「自己关心的那个测试」不算验证。
- 新文件先 `git add` 再跑门禁（`check-aux` 用 `git ls-files` 取文件集，未跟踪等于不存在）。
- 方向选择见 [`docs/下一步方向.md`](下一步方向.md)：每个候选都写判据、代价与验收，只做「收益可证且不引入新不确定」的那条。
- 台账行数**不手写**：跑 `node ops-coverage/fix-ledgers.mjs --apply`，再补 basis 文字。
- **跑测试用 pwsh，不从这个 MSYS bash 起 node**：同一段 `fs.symlinkSync(..., 'junction')`，pwsh 下 `isSymbolicLink()` 为 true，MSYS bash 下为 false 且报 `isDirectory`（2026-12-28 三位置对照）。从 bash 跑会让 `live-links`/`tool-index` 变假红；门自己用 pwsh + `gateEnv` 补 bash，所以「门绿而手动跑红」时先怀疑通道。
- **验收脚本与变异全量不可并行**：两者都读写同一棵树，同时跑会让门读到被临时改写的源码，`every anchor still occurs exactly once` 会红。串行：先跑完变异，再跑门。
- 新测试文件要两处登记：`ops-coverage/manifest-aux.csv` 一行 + `docs/AUDIT-COVERAGE.md` 点名。
- 新门禁必须配变异体；锚点单行 ≤120 字符；一个变异只跑一个测试文件。
- 修 bug 必须能被测试抓住：改完把修复撤掉，看它是否变红。

## 常用命令

| 目的 | 命令 |
|---|---|
| 当前事实 | `node scripts/session-brief.mjs` |
| 四道门禁 | `node ops-coverage/check.mjs` 等四条（check / check-js-ranges / check-rust / check-aux） |
| 全量套件 | `node scripts/verify-suite.mjs --force` —— 不加 `--force` 会复用 stamp，升级后必须加 |
| 变异自检 | `node scripts/mutate-gates.mjs`（要求工作区干净）；`--only <id>` 单跑 |
| 0.4 前置 | `node scripts/dsh-04-preflight.mjs` |
| 验收脚本 | `powershell -NoProfile -ExecutionPolicy Bypass -File ../verify.ps1` |

## 反复踩过的坑 → 谁抓

| 坑 | 抓住它的东西 |
|---|---|
| 新文件忘 `git add` / 忘在审计文档点名 | `check-aux`（pre-commit 也跑） |
| 手写台账行数写错 | `check-js-ranges` + `fix-ledgers` |
| 提交前只跑了部分测试 | CI 的 suite job；本地用 `verify-suite --force` |
| 断言恒真或恒假（永不失败） | 变异器：对应变异体会显示 survived。**survived ≠ 等价变异体**——先查测试是不是把两种返回路径看成了同一个（例：假 subprocess 抛错被函数内部 `catch` 吞成同一种回退，于是「被拒绝」与「准备失败」结果相同，六条断言全成永真） |
| 拒绝类断言只断言「结果是 false」 | 必须同时断言**副作用没发生**（一次都没 spawn / 没写盘），并留一条正向对照证明夹具真能走到那一步 |
| 一个变异名两个测试文件 | `oneFileViolations`，harness 直接 exit 2 |
| 锚点过长或多行 | `mutation-anchor-shape.test.mjs` |
| 加了 export 没动预算 | `public-surface.test.mjs`（pre-commit 跑） |
| 把「套件被跳过」当成「套件通过」 | stamp 时间戳；升级/改树后必须 `--force` |
| 变异体的 `gate` 只是转述、不是断言原文 | 变异器报 `unlabeled`；具体条数以 `mutate-gates` 输出的 `unlabeled N of M` 为准，不在这里复写数字 |
| 改了 `scripts/` 或 `test/` 的文件后忘了重跑 `state-numbers` | `pre-commit` 现在会跑（仅当暂存了 `scripts/`、`test/`、`docs/STATE.md`）；在此之前一个会话里漏跑过三次 |
| 文件末尾无换行时 `>>` 追加会粘到最后一行（台账、文档都中过） | 写后 `tail -1` 看有没有粘连；必要时先补换行 |
| 全量变异还在跑的时候去改工作区 | 它跑完发现树脏就 `EXIT=2`，读起来像变异把源码弄坏了；等它退出再改，见到 `EXIT=2` 先用 `git status` 确认脏的是不是自己刚写的文件 |
| 变异锚点里写了会漂的数字（计数、行号） | 改了被变异文件（或手改基线数字）后锚点命中 0 次，全量跑 10 分钟才报 `harness-error`；锚点只写稳定文本，会漂的数字用结构位置（键名）代替。`test/local/mutation-anchors.test.mjs` 已挂进 `pre-commit`，提交时就红 |
| 断言数组顺序，却说不清顺序由谁保证 | 第一次依赖 `Date.now()` 的毫秒（本机同毫秒、CI 跨毫秒），第二次依赖 `readdirSync` 的枚举顺序（本机与门禁环境相反），两次都是门禁环境红、本机绿。断言顺序前先找到承诺它的那一层；找不到就改成集合断言，或让夹具给出顺序 |
| 把门禁输出重定向到 `/tmp/*.log` | 本机 MSYS 没有可写的 `/tmp`，重定向失败让每条命令都只剩退出码 1，四道门禁会被读成「全红」；日志写 `$TEMP`（固定为 `.scratch/tmp`），或者不重定向直接看输出 |
| 动手写新测试文件前没查它是否已经存在 | 用 `tools.write` 整份重写会静默覆盖上一轮的版本。先 `git log --oneline -- <path>`、再 `grep` 变异表里有没有指向该文件的条目、再看 `manifest-aux.csv` 有没有它的行。本轮就是这样把 `819d9d9b` 的 12 用例 / 34 断言版本覆盖成 10 用例的（净减少），最后靠「老变异的 gate 引用了我这儿不存在的用例名」才发现 |
| 用 `Set-Content` 整份重写台账 CSV | 写完是 CRLF，`check-aux` 报 `header must be path,lines,status,basis`，行数也看着像少了三分之二（其实 `rows N` 是扫描行数、不是文件行数）。台账只按行追加：用 `tools.edit` 或 `>>`，别用 PowerShell 覆写 |

## 证据等级（写进文档前先定位自己在这一栏）

| 等级 | 长什么样 | 怎么写 |
|---|---|---|
| **门禁可证** | 有测试或变异体盯着，改了就会红 | 直接陈述，因为机器保证它 |
| **实测快照** | 某天在某台机器上量到的数（耗时、计数、体积） | 必须带日期或「快照 / snapshot」字样，并说明换机器会变 |
| **观察未复现** | 当时看到、但仓库里没有记录、今天也复现不了 | 写明「据当时观察 / 无记录 / 未复现」，不要写成事实 |

判据只有一句：**读者能不能自己重跑一遍**。能 → 门禁可证或实测快照；不能 → 必须标成观察。

门禁：`test/local/doc-evidence-levels.test.mjs` 要求活文档里凡出现 `N ms` 的行都带日期或快照标记——耗时是最容易被当成常数传下去的一类数字。

## 已关闭（别重做）

每条一句：做了什么 / 何时 / 谁在守。判断「这事是不是已经做过」先看这里。

- 四条 flaky CI 断言（treeKey 亚毫秒、resident-binary 预算、verify-suite 时钟、manager-inventory junction）— 2026-12-27 — 各自测试 + CI 门禁
- 下载守卫的决定路径零测试（`download-guard/policy.js` 零测试零变异、`resolveDownloadGuard` 只被文档键名检查碰到）— 2026-12-27 — `test/local/download-guard-policy.test.mjs`、`test/local/download-guard-template.test.mjs` 与 14 条变异
- Niubash 回收器只测失败路径（dry run 是否真删、复用/恢复、bytes、非目录兄弟、target 自身、父目录缺失都没测）— 2026-12-28 — `test/local/niubash-reclaim-decisions.test.mjs` 与 8 条变异
- 四道台账门禁下沉进仓库并接进 CI，且证明它真能拦住坏台账（探针 run 52040674793 红）— 2026-12-27 — pre-push 钩子 + CI 的 Ledger gates
- 变异器加固：变异体必须可解析、一个变异只跑一个测试文件、unlabeled 归因、锚点形状限制 — 2026-12-27 — 五个专项测试
- DSH 0.4 适配：engines 区间、服务键保持点号、preflight 七项、0.4.0-rc.1 上套件 1402 项全绿 — 2026-12-27 — preflight + CI
- 活文档防腐：路径引用门禁、数字单一来源、FORK-NOTES 只当历史读 — 2026-12-27 — 两个门禁测试
- 结果缓存回收的误删风险：五条变异（软链、win32 uid、陌生条目、根预算、陌生名字）— 2026-12-27 — 三条 GC 测试
- 交付门已移除（判词、监听、提示段、设置开关一并删除），验收改由收尾前手动跑 `verify.ps1` — 2026-12-30 — CHANGELOG；删后两篇配置参考仍写着该段，由 `test/local/docs-sections.test.mjs` 抓住
- profile 里一条 stale bashPath 与整行幽灵 dsh-ops-local 已删 — 2026-12-27 — delivery-gate + verify.ps1
- 按需工具（grep/glob/read_files/stat/edit_file）在压缩与重启后丢失 —— 已改为自动恢复：名单落 `~/.dsh/dsh-ops/sdk-selection.json`，`user/message` 补队列、`step/end` 写盘 — 2026-12-30 — `lib/ptc/selection-store.js` 6 条单测；`publication/ptc.js` 的接线**无自动化测试，只有两次重启实测**（19:13 首轮即可用、20:24 次轮可用）。两处差异未查清：宿主的声明何时恢复、为何一次落首轮一次落次轮，按「观察未复现」记，不要写成事实。复审后加固：恢复改走 `allowedApis`（受 `gate.dynamic === false` 约束，磁盘不能绕过披露策略）、空选择不写盘（边界在恢复发布前不会抹掉记录）、写失败经 `ctx.logger.warn` 留痕；读入侧同样执行 `MAX_NAMES`
- 结果缓存回收的 TOCTOU（inspect 与 remove 之间不复检，中途被换成链接会顺着删）— 2026-12-30 — **判定不修**：窗口在一个同步函数内，Windows 建链接还需特权；完整修要 dev/ino 复检加 `fs` 注入口，而 `kernel/result-cache-gc.js` 正顶着 626 行预算（加 15 行即破）。等这个文件被拆开时一并做
- ops_glob / ops_grep 在 0.4.0-rc.1 上实调通过（43 命中 / 30 文件，与升级前一致）— 2026-12-27 — 记录在 0.4 落地文档

## Next

- 变异覆盖：`lib/` 里多数 `.js` 仍是零变异。**哪些算「该补」不在这里手写**——判据是 `ops-coverage/mutation-baseline.mjs` 的 `markerCount`（`if`/`throw`/`catch`/`||`/`&&`/`===`/`!==` 的出现数）达到 50，`node ops-coverage/mutation-baseline.mjs` 直接给出差集，以它输出为准（当前 `lib` 8 个、`scripts` 2 个，全部已有归属：`DEBT` 已清零，其余在 `docs/VERIFICATION-INVENTORY.md` 点名并写明障碍）。**总数与目标文件数只写在下方数字块**（`mutations` / `mutated_files`）。这一段原先手写过两版名单，两版都已过时：先是「61 个、21%」落后两个文件，后来写的「最该补的是 `disk/measure.js`、`panel/collect.js`、`panel/fold.js`」在写下当天就失效——那三个文件现在都在变异表里，而当时真正的候选是按这套 `markerCount` 算出来的另外几个。`cli/niubash-payload.js` 的回收器那半已覆盖（第 132 轮）；它的 tar 读取与清单校验只能经一枚与清单 SHA 相符的归档到达，而清单把归档的 SHA 与字节数钉在源码里，本机无法构造这样的归档——这一半属于**不可达**，不是没测。
- 已判结构性不可测：`publication/ptc.js`、`discovery/controller.js`（判据在 `docs/VERIFICATION-INVENTORY.md`）。
- 0.4 运行时：套件已在 0.4.0-rc.1 全绿（1402 项）；面板 remote 未验，需人眼看 UI。

## 待修清单（记录未修，非通过）

这几条由 2026-12-30 的只读评审发现。**本机没有 MSVC 的 `link.exe`，`cargo check` 编译不了**，所以既没改也没验证——它们不是「已修」，是「知道在哪、等有工具链时再做」。

| 位置 | 问题 | 证据 |
| --- | --- | --- |
| `native/src/bash.rs:217` | 孙进程继承管道时读者线程等不到 EOF，5 秒后整条流被丢弃，却报 `stdout:""`、`bytesTotal:0`、`truncated:false` | 只读推断；现有测试只覆盖超时与 spill |
| `native/crates/ops-files/src/file_output.rs:77` | `budget ≤ ~1212` 时 `room` 归零：返回 0 条、`consumed=0`、`nextOffset` 等于请求的 offset，分页方永远推进不了，且看起来像正常截断页 | 算术确定（`ENVELOPE_MARGIN` 1024 + 骨架 ~188） |
| `native/src/main.rs:116` | `serve` 用 `read_until` 读行、2 MiB 上限在读完之后才判；`one_shot` 已用 `take(...)` 限流，两种模式不一致 | 只读推断 |
| `native/crates/ops-results/src/spill.rs:194` | `mark_head` 在插入 `reference`（`:219`）之前调用，`paged` 恒为 false，跳过行的回退分支永不执行；内联页被裁剪时调用方按 `nextOffset` 续读会跳过未交付的行 | 结构确定（字段顺序可证） |

| `package.json` 的 `bench:*` | `bench/cli.mjs` **从未进入 git**（`git log --all -- bench` 为 0 条），目录也不在盘上；脚本的提示却写「repository-only…run from a dsh-ops checkout」，读起来像换个 checkout 就有。结果：克隆出来的仓库**跑不了任何基准** | 结构确定（历史与目录双重核对） |

`dsh-ops-windows-metadata` 本机 13 条用例中 8 条失败，错为 `code 5 拒绝访问`；**成因未证实**：该 crate 注释称不需要启用特权，本进程确实未提权，而 CI（`.github/workflows/ci.yml`）在 `windows-latest` 上跑同一条 `cargo test --workspace`。要定性只需一次提权对照。

`scripts/release.mjs` 的变异基线从 56 记到 78（历轮新增的发布闸门）。**评审指出这是把门禁抬过检查点，而非它注释里说的“record why”**——基线文件是纯数字，理由只在提交信息里；且那四处新判断是纯字符串比较、可以测。更好的做法（未做）：把 tar 失败判定抽成 `classifyTarFailure(plain, listed)` 并配 1 条测试 + 1 条变异，release.mjs 会降到 65 markers、基线可保持 56。

变异台账只覆盖 `lib/`、`scripts/`、`bin/`、`arch/` 四个 scope，而 `SCOPES` 是手写列表、没有任何门禁枚举顶层目录：`test/` 共 366 个 `.mjs`、其中 13 个 ≥50 判定点（用仓库同一 `markerCount` 复算），全都不在台账里（`native/` 那条评审意见的数字口径未能复现，不写入记录）。**记录不修**（本轮只把承诺改成真话）；要真覆盖需在棘轮里断言「顶层目录 ⊆ SCOPES ∪ 显式排除表」，那会立刻要求为 `test/` 与 `native/` 建基线，改动面大于收益。

**pre-commit 的四个 `node --test` 门读工作树、不读暂存区**：把改动只留在 index、用 `git show HEAD:<file>` 还原工作树后再提交，钩子会放行（实测），而提交内容是坏的；CI 仍能抓住。要修得让这几道门读 `git show :<path>`，属结构性改动，未做。

**`bin/check-types.mjs` 有意跳过没有同名 `.js` 的 `.d.ts`**：那条 `continue` 被变异 `type-drift-sibling-skip-dropped` 守着，变异说明写的是「把无运行时的声明报成 stale 会让每条孤儿注解变成误报」。代价是死声明无人发现——`lib/settings/` 下一个声明（其实现已在 `c7b9306` 那次提交里删除）从那时起一直留到本轮才被删掉，期间类型门照常打印「every one of them still exported」。要收紧得先证明不存在合法的「只有声明、没有运行时」模块，属设计改动，未做。

**`native/src/bash.rs` 的两处（本轮读码确认，未改）**：`native/src/bash.rs:52`/`:73` 在 spill 文件建不出来或写失败时丢掉错误，`:85` 仍把请求路径当作 `spillPath` 回传，于是回答里给出一个不存在（或上次运行遗留同名）的路径；`:210` 的 `try_wait` 观测失败与「被信号杀死」走同一分支，输出 `signal: true`。**本机改不了也验不了**：`cargo check --offline` 在 build script 阶段就失败（`could not compile io-extras (build script)` 等 10 个包），需要 MSVC 的 `link.exe`。改一段编译不了的原生代码等于把风险推给 CI，所以只记录。

**`lib/shells/host-tool.js:110` 的 `sandbox.denied` 语义**：审批被拒时 catch 无条件写 `denied: false`。但该字段的两个消费方（`lib/shells/host-contract.js:55`、`lib/shells/jobs.js:49`）会把它渲染成「sandbox denied file access under … mode」，改成 `true` 反而会把「用户拒绝」说成「沙箱拒绝」。错误文本里已有 `APPROVAL_DENIED`，可判读，故不改，记录这处歧义。

重开条件：能编译 native 的环境（VS Build Tools 的 `link.exe`）。届时应先补一条 `maxBytes` 取最小合法值时的分页推进用例，和一条孙进程持管道时的部分输出用例。

## 实测数字

下面是门禁与变异器的**输出**，不是质量结论。`test/local/state-numbers.test.mjs` 每次重算并逐项比对：
改代码会让它红，改这里不会。别在别处复写这些数字。

```
js_files 284
js_lines 37744
rust_files 191
rust_lines 52498
aux_files 419
aux_lines 44034
mutations 473
mutated_files 142
test_files 362
tracked_files 1485
```
