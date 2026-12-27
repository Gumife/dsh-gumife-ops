# DSH 0.4 优化与重构方案（reframe）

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
| 测试 | 283 个 test 文件 / 1316 项断言 |

## 3. 与 0.4 能力的重叠矩阵

| 本插件实现 | 0.4 宿主同类 | 判断 |
|---|---|---|
| `ops_glob` / `ops_grep` + `ops-search`/`ops-index`/`ops-*-index` 四 crate | `dsh-tool-fs-search`：**ripgrep 二进制**支撑的 glob/grep | **实测不冲突**：同一棵树、同三组查询、各 3 次取最小——worker 84/84/82 ms vs rg 251/100/98 ms，命中数逐项相同（0/627/266）。**保留自建**，不再考虑交出 |
| `publication/replacements.js`（669 行） | `dsh-fs-patch`：Codex 风格补丁解析 + LF 更新 + 结构化失配 | **待核**：读源码后发现该文件讲的是工具段的发布替换，不是补丁解析；补丁实现位置尚未定位到，不能按文件名推重叠 |
| `ptc/batching-guidance.js`（693 行）+ `publication/ptc.js`（906 行） | `dsh-tool-registry-ptc`：PTC 执行、工具绑定、**SDK 提示生成**；`dsh-ptc-runtime`：抽象接缝 | **部分可委托**。提示生成应收手给宿主，`ctx.ptcRuntime` 已经是在吃的接缝 |
| `execution/` 的 JS↔Rust 边界 | `dsh-fs-exec-host`（`ctx.fs` 规则）、`dsh-sandbox-policy` | 已在消费 `sandboxPolicy`/`fs`，边界本身保留 |
| `ops_documents`（docx/pdf/table）、`ops_batch` | **无对应** | **必须留**。这是真正的差异点 |
| `ops_inspect_local_file` / `ops_read_files` 的分页与字节预算 | 官方 `Read` 被本插件隐掉 | 保留，但需要说明为什么比官方更好 |

## 4. 三条路线

**A. 只适配声明（当前状态）**：改 engines/键，其余不动。代价最小，但重叠面积继续增长，每轮 0.4 改动都要重新核对一次。

**B. 边界收敛（推荐）**：把「宿主已提供且本插件无差异」的三块（补丁解析、PTC 提示生成、glob/grep）改成**可选委托**：宿主有服务就用，没有就回落到现有实现。净删除目标 1,500–2,000 行 JS，crate 不动（保留 Windows 索引与 documents/batch）。

**C. 全面下沉**：连搜索一起交给宿主，本插件只留 documents/batch。删除 4 个搜索 crate 与 `ops_*` 搜索工具。代价：`official-tool-hiding.js` 失去意义、profile 里其他依赖 `ops_glob` 的习惯要改；收益是最大幅度的减重。**不建议**，理由见 6.1。

## 5. 执行顺序（B 路线）

1. **建接缝**：为三块各写一个 `port`（`ports/patch.js`、`ports/ptc-prompt.js`、`ports/search.js`），只暴露本插件需要的少数函数签名，先做「只走现有实现」。检查点：`arch/graph.json` 里这三个 port 的入度集中，且没有任何循环。
2. **能力探测**：在 `apply()` 里探测宿主服务（`ctx.get('ptcRuntime')` 等），探测失败只降级不抛错。检查点：0.3 上探测全为 miss 时行为与今天逐字节一致（同一套测试全绿）。
3. **逐块切换**：先补丁解析（纯函数、风险最低）→ 再 PTC 提示 → 最后搜索（风险最高，涉及 crate）。每块一次提交，每次都能单独回滚。检查点：每块切换后 `verify.ps1` PASS 12 checks。
4. **删旧实现**：确认新路径在 0.3/0.4 都跑过之后才删，删除与切换不同一次提交。检查点：行数台账同步、`arch/graph.json` 重新生成、契约测试仍 0 findings。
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
