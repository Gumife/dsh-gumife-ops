# ops 插件审查 · 新会话交接

## 任务
把 dsh-ops-local 剩余未审的 168 个 js 文件逐个逐段读完，发现缺陷即修并补测试，结论写进台账。
只读为主；改代码必须带能复现的测试。

## 第一步：加载技能 reframe
沿用它已产出的覆盖矩阵与三级判据（逐行读过 / 定向审过 / 未触碰）。
矩阵与判据已经存在，**不要重新 reframe 一遍，不要推翻已有的 119 条区间记录**。

## 环境
- 工作区：`E:\deepseek-workspace`（命令默认起点）
- 活体插件：`dsh-ops-local`，版本 `0.6.0-local.3`；profile 里是 `link:`，改源码即改运行代码
- 门禁：`verify.ps1` 在**工作区根**，不许删/改名/移出
- Rust：`native/` 是 workspace；worker 包名 `dsh-ops-core`，二进制名 `dsh-ops-worker`

## 开动前必读（别自己摸底，这三份就是全部上下文）
1. `dsh-ops-local/docs/AUDIT-COVERAGE.md` —— 末尾三节最关键：目录索引、缺陷复现与已排除假设、已撤回的判断
2. `dsh-ops-local/AUDIT-REPORT.md` —— 7 个已修缺陷、2 个设计取舍、撤回的结论
3. `ops-coverage/js-ranges.csv` —— 唯一可引用的覆盖口径
4. `ops-coverage/missing-168.txt` —— 待读清单，168 行，每行一个路径

## 当前状态（2026-12-25 实测）
| 项 | 值 |
|---|---|
| `lib/` 下 js 文件 | 287 |
| 有区间记录 | 119（read 109 / partial 10） |
| 无记录待读 | **168** |
| 已修缺陷 | 7 个，各有测试钉死 |
| 门禁 / 清单 | PASS 11 checks / check.mjs PASS / check-rust.mjs PASS |
| worker 载荷 | sha256 `9249b0e7…`，与 `runtime/win32-x64/provenance.json` 一致 |
| 工作树 | 干净 |

## 台账写入规则（`check-js-ranges.mjs` 会逐条校验，写错就 FAIL）
文件：`ops-coverage/js-ranges.csv`，表头必须逐字是 `path,lines,status,ranges`。
- `path`：相对 `dsh-ops-local/` 的路径，如 `lib/execution/files.js`
- `lines`：必须等于文件实际行数（`wc -l` 口径，即按换行结尾切）
- `status`：只允许 `read` 或 `partial`
- `ranges`：分段写 `1-40;60-96` 用分号连接；**状态写 `read` 时区间必须覆盖 1..全部行**，漏一行就 FAIL

读完一个文件就追加一行；只读了一部分就标 `partial` 并在 ranges 写清读了哪几段。

## 每轮收尾必跑（全绿才算完成一轮）
```
cd /e/deepseek-workspace
pwsh -NoProfile -File ./verify.ps1          # 期望 PASS: 11 checks
node ops-coverage/check.mjs                 # 期望 PASS + range record: N read / N listed, of 287 files
node ops-coverage/check-rust.mjs            # 期望 PASS
node ops-coverage/check-js-ranges.mjs       # 追加台账后必跑，期望 rows N + PASS
```
JS 单测：`cd dsh-ops-local && node --test test/local/*.test.mjs`
Rust 测试：`.scratch/t-*.bat` 已封装 `vcvars64.bat` 与 `LIB=E:\VS\sdk-libs\Windows Kits\10`，直接跑该 bat；
或 `cargo test -p ops-search` / `-p ops-files`。**Rust 需要 VC 环境，裸 cargo 会失败。**

## 改 Rust 后的部署步骤（顺序不能乱）
```
cd dsh-ops-local/native && cargo build --release --bin dsh-ops-worker
pwsh -c "Stop-Process -Name dsh-ops-worker -Force -ErrorAction SilentlyContinue"
cp native/target/release/dsh-ops-worker.exe runtime/win32-x64/dsh-ops-worker.exe
# 把新 sha256 写进 runtime/win32-x64/provenance.json 的 sha256 字段
pwsh -NoProfile -File ../../verify.ps1   # 回到工作区根跑
```
**必须先生成、再停进程、再复制**：worker 运行中文件被映像锁住，`cp` 会报 `Device or resource busy`。
停掉不丢状态，插件按需重新拉起 worker。换完用真实调用验一次（例：`ops_grep` 扫含二进制文件的目录，看 nextAction）。

## 硬约束
- **不许自己重启 DSH**。只有我亲口说「重启dsh」才允许；你只能提醒「这里要重启才生效」。
- **不许猜**。事实要么读出来、要么问出来；推断必须标注为推断并给依据。
- 结论必须写进台账，不许只留在对话里。
- 改动面大或不可逆（删/移/提交/换载荷）之前，先列改前改后和理由。

## 7 个已修缺陷：不要重验
`execution/files.js` 存储失败静默 / `cli/doctor.js` 的 `&&` 应为 `!==` / `result-cache-gc` 空根误报失败 /
`panel/collect.js` 被拒读永久缓存 / `client/detail.js` 反斜杠路径误判 / 中英字典键 parity /
`projections/ptc/continuation.js` 续读越过末行。
每个都有测试；撤掉修复会变红。新会话常见浪费就是把它们再跑一遍。

## 2 条已撤回的判断：不要当缺陷重开
1. `ops_grep` content 模式「`matched>0` 却 0 条」—— 核查后不成立，机制不在原先猜的位置。
2. 「含二进制目录恒报 `error`」—— `scan_tests.rs:33` 有既有测试证明作者刻意如此，是设计取舍；
   要改成 ripgrep 口径属于设计变更，需单独决策并改那条测试。

## 找什么（这轮真找到过的模式）
1. **静默失败**：`catch` 空实现、错误只吞不报；存储/写入失败被当成功。
2. **布尔判断写错**：`&&` 与 `!==` 混用、字符串当真值判断（`'false'` 是真）。
3. **缓存不失效**：被拒读/被拒写的结果被永久缓存。
4. **路径反斜杠**：`path.normalize` 前后比较、`\` 与 `/` 混判。
5. **字典键不一致**：中英文案键错位，一处改另一处没改。
6. **分页/游标越界**：`offset + limit` 正好越过末行、续读产生空页却报 complete。

## 已知坑（都踩过）
- `ops_grep` / `ops_read_files` 等不是常驻工具：**先** `ops_load_sdk({tools:["grep"]})`，**下一步**才能调；
  当步调用会报 `tools.ops_grep is not a function`。`ops_inspect_local_file` 与 `ops_bash` 常驻。
- `ops_read_files` 返回是嵌套 `items[].items[{line,text}]`；`ops_inspect_local_file` 是平铺 `data.items`，
  整页读完时内容在 `data.text`（此时没有 `items`）。字段取错会拿到空。
- 字节预算截断时 `total - rows - omitted` 可能为 -1：那是最后一行「部分返回」被同时计入，**不是 off-by-one，别改**。
- CSV 写入用 LF；长文本别用 PowerShell `Add-Content`（会把 JSON 引号原样写入），走临时文件 + `[IO.File]::AppendAllText`。
- `git restore` / `git checkout` 被安全网拦；恢复文件用 `git show` + 显式行尾。
- 提交信息用 `git commit -F 文件`，不要在 `-m` 里写 `\n`。
- `ops_grep` 结果可疑时用 shell `grep` 对照，并在回复里说明为什么用对照。

## 汇报口径
中文紧凑 Markdown；给「路径:行号 + 结论」，不贴大段源码；只报阶段结论、方向变化或卡住的地方。
报问题前先自己找反例；报全绿前先确认覆盖到哪。
