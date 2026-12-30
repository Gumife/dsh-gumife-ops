# DSH 0.4 优化与重构方案（reframe）

> 本文提到的交付门（delivery-gate）已于 2026-12-30 整块移除；以下内容按历史记录阅读，见 CHANGELOG 与 AUDIT-COVERAGE 第 238 轮。

> 目标：0.4 不再「改接口」，而是把能力收到宿主里。这份文档回答一个问题——**哪些代码必须留给自己，哪些应当改吃宿主服务**。

## 1. 领域与隐藏需求

**域**：插件在宿主能力下沉（capability extraction）期的架构收敛。既不是功能开发，也不是纯升级——是在宿主提供同类能力之后重新划边界。

没被说出口但必须满足的：
1. 0.3 上继续可用（当前用户就在 0.3.0-rc.5 上跑），重构不能以「等升级」为前置。
2. 工具名与行为对调用方稳定（`ops_*` 是本 profile 的实际入口，官方 glob/grep 被 `official-tool-hiding.js` 隐掉）。
3. 台账与门禁继续绿：重构会改行数，`check`/`check-aux` 每次都要同步，不能靠关掉门禁换速度。

## 2. 现状实测（重构的基线）

| 指标 | 值 |
|---|---|
| `lib/` | 287 文件 / 39,258 行 |
| 依赖边 / 循环 | 822 边 / **0** 个强连通分量 |
| 层分布 | foundation 84 / primitives 79 / domain 53 / surface 71 |
| 出度最高 | `publication/ptc.js` 36（906 行）、`index.js` 27、`discovery/controller.js` 23、`execution/files.js` 22 |
| 入度最高 | `policy.js` 38、`paths.js` 33、`capabilities/registry.js` 22、`publication/publication-ledger.js` 18 |
| 最大文件 | `publication/ptc.js` 906、`bash-ipc.js` 806、`cli/provision-shells.js` 782、`cli/cache-reclaim.js` 703、`ptc/batching-guidance.js` 693、`delivery-gate/gate.js` 670、`publication/replacements.js` 669、`kernel/result-cache-gc.js` 627 |
| Rust | 10 个 crate（ops-files / ops-search / ops-index / ops-win-index / ops-linux-index / ops-mac-index / ops-documents / ops-batch / ops-results / ops-protocol） |
| 测试 | 见 `docs/STATE.md` 实测块（数字会变，不在此处复写） |

## 3. 与 0.4 能力的重叠矩阵

| 本插件实现 | 0.4 宿主同类 | 判断 |
|---|---|---|
| `ops_glob` / `ops_grep` + `ops-search`/`ops-index`/`ops-*-index` 四 crate | `dsh-tool-fs-search`：**ripgrep 二进制**支撑的 glob/grep | **实测不冲突**：同一棵树、同三组查询、各 3 次取最小——worker 84/84/82 ms vs rg 251/100/98 ms，命中数逐项相同（0/627/266）。**保留自建**，不再考虑交出 |
| 无此项 | `dsh-fs-patch`：Codex 风格补丁解析（`@@` 块） | **不适用**：本插件没有 `apply_patch`（全库 0 处字面量），编辑工具是 `edit_file`，契约是 `oldText`/`newText` 字面替换（`capabilities/file.js:15`）。两者语义不同，无从委托 |
| `ptc/batching-guidance.js`（693 行）+ `publication/ptc.js`（906 行） | `dsh-tool-registry-ptc`：PTC 执行、工具绑定、SDK 提示生成 | **不适用**：`capabilities/sdk.js` 只是 loader 工具的 schema 与描述（16 行），不是提示生成器；`publication/ptc.js` 是 PTC 工具的发布与提示通知。宿主生成本插件的 SDK 段，本插件不重复实现 |
| `execution/` 的 JS↔Rust 边界 | `dsh-fs-exec-host`（`ctx.fs` 规则）、`dsh-sandbox-policy` | 已在消费 `sandboxPolicy`/`fs`，边界本身保留 |
| `ops_documents`（docx/pdf/table）、`ops_batch` | **无对应** | **必须留**。这是真正的差异点 |
| `ops_inspect_local_file` / `ops_read_files` 的分页与字节预算 | 官方 `Read` 被本插件隐掉 | 保留，但需要说明为什么比官方更好 |

## 4. 三条路线

**A. 只适配声明（当前状态）**：改 engines/键，其余不动。代价最小，但重叠面积继续增长，每轮 0.4 改动都要重新核对一次。

**B. 边界收敛（推荐）——但经核对后，「委托」的对象是零个。** 三条候选逐个证伪：搜索实测更快（见上）；`apply_patch` 不存在（契约是 `edit_file` 的 `oldText`/`newText`）；SDK 提示本就由宿主生成。所以 B 路线的真实内容不是「改成调用宿主」，而是：

1. **不再新增重复能力**：覆盖矩阵里凡是宿主已提供的，一律不实现第二遍。
2. **内部去重与减重**：以覆盖率为依据删掉测试跑不到的分支（下节）。
3. **接缝只留真实在吃的那一个**：`ctx.ptcRuntime` 已经是宿主服务，保持；不再为假设中的宿主服务预先造 port。

**C. 全面下沉**：连搜索一起交给宿主，本插件只留 documents/batch。删除 4 个搜索 crate 与 `ops_*` 搜索工具。代价：`official-tool-hiding.js` 失去意义、profile 里其他依赖 `ops_glob` 的习惯要改；收益是最大幅度的减重。**不建议**，理由见 6.1。

## 5. 执行顺序（B 路线）

1. **先量覆盖率**：`node --experimental-test-coverage` 跑全量套件，拿到每文件的未执行行。**这是删除的唯一依据**——导出符号统计不成立（255 个「他处未引用」里含同文件内部使用的符号，例如 `FILE_CAPABILITIES`）。
2. **按未覆盖行清理**：只删「既无测试执行、也无可达调用路径」的分支；删一个文件就同步台账一次。检查点：每次删除后四道门禁退出码为 0。
3. **去重**：找出跨文件的相似实现（例如多处 `sort`/路径归一/错误包装），合并到单一 util。检查点：`arch/graph.json` 循环数仍为 0，入度向 util 集中。
4. **不造虚假接缝**：在宿主真正提供并实测优于本插件之前，不预建 port。检查点：新增文件必须能指出「它替代了哪段既有代码」。
5. **收敛隐藏策略**：重新审视 `official-tool-hiding.js`——隐藏官方 glob/grep 的理由是否还成立（若搜索已委托宿主，就不该再隐藏）。检查点：profile 里工具清单要么全 `ops_*`，要么全官方，不能半隐。

## 6. 验收测试（Definition of Done）

1. **双宿主同断言**：同一套 `test/local` 在 0.3 与 0.4 两个宿主上各跑一次，结果必须一致；差异只允许出现在「探测到/未探测到宿主服务」这一处日志。
2. **委托可回滚**：把宿主服务探测强制关掉（环境变量），全部测试仍绿——证明回落路径不是死代码。
3. **净删除可量化**：重构完成后 `lib/` 总行数必须比基线 39,258 少 ≥1,000 行，且 `arch/graph.json` 的循环数仍为 0。
4. **工具面无缺口**：`ops_*` 工具清单与重构前逐项比对，只允许「多」不允许「少」；少任何一个都要在 README 写明迁移路径。
5. **门禁不被削弱**：`check-aux` 文件数只增不减，`AUDIT-COVERAGE.md` 继续点名每一个新增文件。

## 7. 需要现在拍板的三件事

**7.1 搜索要不要交出去 —— 已用数据定：不交。** 实测（`lib/` 287 文件，各 3 次取最小）：零命中 worker 84 ms / rg 251 ms；高频 84 / 100 ms；中频 82 / 98 ms，命中数 0/627/266 逐项相同。自建在同等查询下命中一致且更快（risident worker 摊薄了进程启动），所以「交出去换减重」的收益前提不成立。保留 4 个 crate 与 `ops_*` 一致性。

**7.2 委托是否默认开启**：建议**按宿主版本开**（0.4 上默认委托、0.3 上默认自建），而不是按服务探测——探测成功但语义不同会造成难查的差异。

**7.3 PTC 提示生成谁写**：交给宿主意味着本插件的 `batching-guidance.js`（693 行）大幅缩水；留着自己写意味着每次宿主改提示规范都要跟。建议**跟随宿主**，把本插件特有的分批策略作为参数注入。

## 8. 减重判据（本轮实测的方法论结论）

「-1,000 行」这个目标必须先有可依据的度量，否则就是按体积挑靶子。本轮试过两种度量，结论如下：

| 方法 | 结果 | 是否可用 |
|---|---|---|
| 导出符号「他处未引用」统计 | 906 个导出里 255 个在别处未出现 | **不可用**：同文件内部使用的符号也会被算进去（实测 `FILE_CAPABILITIES` 就在自己文件里被引用），所以这 255 个不是死代码 |
| `node --experimental-test-coverage --test` | 套件跑完 EXIT=0，但**没有产出覆盖率表** | 暂不可用：本仓库的测试多为自带断言的自定义脚本，不是 `node:test`，覆盖汇总拿不到 |

下一步的正确仪器是 `NODE_V8_COVERAGE` + 聚合（或 c8）：它对「子进程 + 自定义断言」同样生效，能给出每文件未执行行。**在拿到这个数据之前，不做任何以「减重」为名的删除。**

## 9. 覆盖率仪器与「未执行 ≠ 死代码」（第 2 轮实测）

`ops-coverage/coverage-gaps.mjs` 用 `NODE_V8_COVERAGE` 把 V8 的字节区间映射成行号，给出「哪些行一次都没跑」。实测（283 个测试文件、1316 项断言）：

| 指标 | 值 |
|---|---|
| 核心（非客户端） | 277 文件 / 36,248 行 / **96.8% 覆盖** |
| 零覆盖 | 22 文件 / 1,170 行 |
| 客户端源码 | 2,723 行 / 17.4%（浏览器侧，node 测试天然覆盖不到） |

**关键结论：这 1,170 行没有一行可删。** 逐个人工核实后，22 个文件全部有活跃加载路径：

| 文件 | 行数 | 加载方式 |
|---|---|---|
| `lib/presets/ops-ptc/register.js` | 465 | `lib/index.js:116` 动态 `import()`，仅 ops-ptc 模式 |
| `official-tool-hiding.js` | 311 | 客户端组件 `components/hide-official` 引入 |
| `review/*`（4 文件） | 226 | `bin/dsh-ops.mjs:149` 的 `review` 子命令动态引入 |
| `shells/pinned.js` | 38 | `bin/build-bash-ipc.mjs` 构建期 |
| `discovery/index.js` 等 | 106 | 客户端 bundle 按 specifier 加载 |
| 4 个 `types.js` / `outcome.js` | 4 | 类型桩 |

因此 B 路线里「净删除 ≥1,000 行」这个指标**不可达**：可删集合接近空集。要减行只能靠**替换实现**（去重），而第 3 节已证明三处委托面都不存在。结论：0.4 的准备应当是「声明与接缝对齐 + 保持不加代码」，不是减重。

### 仪器自身的两个坑
1. `NODE_V8_COVERAGE` 下每个子进程退出时各写一份 JSON，必须全量聚合（本次 344 份）；只读一份会得到荒谬结论。
2. 我第一版聚合脚本产出的 `gaps.json` 与第二版口径不一致（同一次运行给出 27 vs 22 个零覆盖文件）。**同一事实两种口径时必须重算到唯一脚本**，最终以 `coverage-gaps.mjs` 单脚本为准。

### 9.1 修好仪器：进口从 1 个变成 3 类，不可达从 57 降到 6

`arch/scan.mjs` 原来只扫 `lib/`，把「没有 import 它的文件」误判为不可达。补上三类真实入口后重算：

| 入口 | 形态 |
|---|---|
| `lib/index.js` | 宿主加载的唯一模块 |
| `bin/*.mjs` | 每个子命令的起点（`bin/dsh-ops.mjs` 突破 57 个误报的主因） |
| `scripts/*.mjs` | CI 与发布流程执行的脚本（`preset-sync.js` 的引入者在这里） |
| `package.json` 的 `exports` | 组件走包导出表加载，**全仓无任何 import** |

| 指标 | 修正前 | 修正后 |
|---|---|---|
| 入口种子 | 1 | 58 |
| 不可达 | 57 文件 | **7 文件 / 30 行** |

残余 7 个是真正的孤立文件，已写成双向断言（新孤儿会红，清单过期也会红）：`adapter/dsh/types.js`、`capabilities/types.js`、`components/defaults.js`、`components/mode-ops-ptc/index.js`、`consumer/types.js`、`execution/child-env.js`、`kernel/outcome.js`（各 1 行类型桩）、`components/defaults.js`（14 行）、`components/mode-ops-ptc/index.js`（10 行，FORK-NOTES 记载它已从 `COMPONENTS` 列表移除）。

**因此可删集合 = 28 行**，不是 1,000 行。目标里那条指标按代码事实不可达，已在轮 2/3 两轮独立核实。
