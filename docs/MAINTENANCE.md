# 维护手册

这座插件是活体：`~/.dsh/profiles/desktop/node_modules/dsh-gumife-ops` 是指向本目录的 `link:`。改名、移动、归档都会当场断链。

## 0. 一页速查

| 我改了什么 | 必须做 | 不做的后果 |
|---|---|---|
| `lib/` 下的 JS | 跑对应测试；动了 `lib/client/*` 先 `node bin/build-client.mjs` | `lib/client.js` 是打包产物，源改了不重烘，页面仍是旧行为 |
| 只改 `lib/local/profile.js` 的决策值 | 重烘 + 跑 `client-seam` / `client-baseline` / `client-bundle-drift` | 三个测试把旧常量钉死，不同步改断言必然红 |
| Rust 源码 | `bash scripts/build-native-worker.sh install`（先停 worker，见 7.3） | 源码与二进制不一致，安装器回执校验失败 |
| 版本号或要发布 | 两处版本 + CHANGELOG 章节 + 打包 + 验包 + 核对 digest（第 7 节） | 资产看起来正常，装到别人机器上才炸 |
| 文件行数变了 | 同步 `ops-coverage/` 的 csv，只追加或整行替换 | `check` / `check-js-ranges` / `check-aux` 直接红 |
| 任何改动 | `powershell -File verify.ps1` 必须是 `PASS: 11 checks` | 验收没过，不能声称完成 |

## 1. 东西都在哪

| 位置 | 是什么 | 能不能手改 |
|---|---|---|
| `lib/` | 运行时 JS，约 287 个文件 | 能。`lib/local/profile.js` 是本 fork 与上游的接缝层：本 fork 决定得不一样的东西（退役模式、未暴露开关、执行器梯子、策略函数）都在这一个文件里 |
| `lib/client/` | 设置页的源模块 | 能 |
| `lib/client.js` | 上面那些源模块的**打包产物** | 不能。改完源跑 `node bin/build-client.mjs` 重烘 |
| `native/crates/` | Rust：索引、搜索、文档解析等，测试在同目录 `*_tests.rs` | 能 |
| `runtime/win32-x64/` | 编译好的 `dsh-ops-worker.exe` | 不手改，由 `scripts/build-native-worker.sh install` 生成 |
| `test/local/` | 264 个套件，`scripts/test-local.mjs` 是总入口 | 能 |
| `docs/AUDIT-COVERAGE.md` | 覆盖台账的覆盖说明；`check-aux` 要求每个读过的文件在这里被点名 | 能 |

## 2. 改一处要做什么

**只改常量/开关（最常见）**：改 `lib/local/profile.js` → 若影响页面则重烘 → 跑 `test/local/client-seam.test.mjs`、`client-baseline`、`client-bundle-drift`。这三个测试会把旧常量钉死，不同步改断言必然红。

**改页面结构**：改 `lib/client/*.js` → `node bin/build-client.mjs` → `node bin/check-client.mjs`（校验模块表、导入映射、导出是否与源一致）→ 同上的三个测试。

**改 Rust**：改 `native/crates/...` → `cargo test`（或 `scripts/build-native-worker.sh test`）→ 要上线则 `scripts/build-native-worker.sh install`。

改任何 `lib/` 文件前先问一句：**运行时真的走这条路径吗**。本轮就栽过——设置页写着用系统 Git Bash，`lib/shells/resolve.js` 实际优先取随包 niubash 且找不到就 fail-closed。只按界面文案改会改错地方。

## 3. 五个门禁，缺一不可

`ops-coverage/` 随仓库一起走（2026-12-27 起纳入版本控制），以下命令都在仓库根执行；`verify.ps1` 仍在工作区根。

```
node ops-coverage/check.mjs            # 清单 vs 磁盘，打印 audited share
node ops-coverage/check-js-ranges.mjs  # read 必须覆盖 1..N（含末尾无换行的最后一行）
node ops-coverage/check-rust.mjs       # 191 文件 / 52,086 行
node ops-coverage/check-aux.mjs        # 327 文件，且必须在 AUDIT-COVERAGE.md 被点名
node ops-coverage/sync-ranges.mjs      # 文件长度变了：把 `1-N` 的全量区间同步到实际长度
node ops-coverage/sync-snapshots.mjs   # 台账变了：刷新 docs/coverage 快照并删掉指向已删文件的行
powershell -File verify.ps1            # 验收：PASS: 11 checks
```

全量测试：`cd dsh-gumife-ops && node scripts/test-local.mjs`（1317 项，约 90 秒）。

## 4. 台账纪律（三次事故，每次都从数字开始腐烂）

- **只追加，或按 path 整行替换。绝不读回整个 CSV 再写回**：字节预算会截断读取，写回就少行，而 `check-js-ranges` 当时仍报 PASS（它只校已存在的行）。两次分别丢了 18 和 20 条。
- **行数只有一个口径**：`countLines()` —— 末尾有换行就减一，没有就不减。`wc -l` 和 `split('\n').length - 1` 都会把「末尾无换行」的文件少算一行。2026-12-26 之前 `check-aux` 用的正是后者，于是 74 行的台账与校验**一起错了同一个数**，双方一致、文件不同意。同期 `check-rust` 更严重：它的 count 列从不与磁盘比对，只在 basis 与 count 之间自洽，等于 191 个行数从未被验证过。现在三本台账都由脚本对照磁盘校验。
- 改完文件行数不要手改台账，跑仓库根的 `node ops-coverage/fix-ledgers.mjs`（先干跑看要改什么），再加 `--apply`。它**只改数字**——`lines` 列与 basis 里的 `read all N lines`、`of N`；增删行、裁区间仍要人做，因为那是「读过什么」的主张，不是算术。
- `lib/` 文件行数一变，必须同步 `ops-coverage/js-ranges.csv`，否则 `check-js-ranges` 直接 FAIL。
- `manifest.csv` 的 `lines` 列现在是**会被对磁盘校验**的。历史上它有 20 行腐烂过（`consumer/registry.js` 记 44、实际 71），而那一列正是合计与份额的分子分母。
- Rust 台账的 source of truth 是 `ops-coverage/build-rust.mjs` 里的 MAP，改它之后按序重建：`node --check ops-coverage/build-rust.mjs` → `node ops-coverage/build-rust.mjs` → `node ops-coverage/gen-rust-ledger.mjs` → `node ops-coverage/check-rust.mjs`。
- `check-aux` 的文件集合来自 `git ls-files`：**新加的文件必须先 `git add`**，否则台账里那一行会被判成 `stale manifest row`，而文件明明存在。
- 收尾把三本 csv 整份复制到 `docs/coverage/`，用 `cmp` 确认一致。

## 5. 改完什么时候生效

- **JS（`lib/`）**：重烘后要刷新页面；宿主缓存过模块就得重启。
- **Rust**：必须先 `Stop-Process -Name dsh-ops-worker -Force` 再替换 payload——运行中的 `.exe` 被映像锁住，直接 `cp` 报 `Device or resource busy`。换完**必须重启宿主**。
- **不要自行重启 DSH**。只有用户明确说重启才重启。

## 6. 提交

`ops-coverage/` 的门禁脚本与三本台账已随仓库纳入版本控制（2026-12-27），改坏了可以回退。仍留在工作区根、仍**没有版本历史**的只有 `verify.ps1`——它是常驻验收脚本，按工作区约定不移动，改之前先想清楚。

## 6.5 许可义务（唯一会违法的改动面）

上游没有 CONTRIBUTING、SECURITY 或商标条款，fork 不需要额外声明什么。硬约束只有两层：

- **MIT（`LICENSE`）**：所有副本或实质性部分保留版权与许可声明。改名、闭源、商用都可以，署名不能去掉。
- **`NOTICE`**：分发打包运行时才触发，而这个仓库**确实提交了** `runtime/`（335 个文件、104 MB，其中 330 个是 niubash），所以义务是实的：
  - **不可删**：`NOTICE`、`licenses/`、`runtime/win32-x64/niubash` 下的 provenance/校验清单。
  - `gawk`(GPL-3.0-or-later)、`niugit`(GPL-2.0-only) 这类 GPL 组件随二进制分发，必须同时给出许可文本与源码指针。
  - PowerShell 在上游就**不随包分发**，同样不许塞进本仓库。
- 首页必须继续声明「不是上游官方仓库」——MIT 不授予商标权，这句话是唯一防止误解的地方。

删一个 `licenses/` 文件不是「整理目录」，是破坏再分发条件。

## 7. 发布：从版本号到 Release

一次发布是六个动作，顺序不能换。危险处在于：**跳过任何一步都不会当场报错**，错的东西一路绿灯直到别人装上去。

### 7.1 改版本号（两处，必须同改）

`package.json` 的 `version` 与 `dsh-plugin.json` 的 `version`。只改一处时，宿主以一方为准而清单说另一方，两边说法不一致。

`local.N` 里的 N，只在**包内文件、载荷或可见行为**变化时 +1。只改测试、文档、CI 配置时不动——但改了测试却改了产品代码，那就是 +1。

**已发布的 tag 永不覆盖。** 真发布时 `release.mjs` 会拒绝一个已发布的版本号（除非显式 `--allow-existing-tag`），因为那意味着同一个版本号下的字节变了，已经下载过的人对不上哈希。

pre-push 钩子相反，它带着 `--allow-existing-tag`：发布之后包版本会一直是那个号，直到下次 +1，不带这个参数会让发布后的每一次 push 都被拒。**发布闸门严格，推送闸门只管一致性**，两者不该共用一条规则。

### 7.2 补 CHANGELOG 章节

`docs/CHANGELOG.md` 里加 `## [x.y.z] - 日期`，英中成对。`test/local/changelog-version.test.mjs` 三条断言钉住：该版本有对应章节、最新章节就是当前包版本、当前版本全文只出现一次。**没有测试之前，升了版本忘了写章节，四道门禁全绿**。

### 7.3 重建载荷（改了 Rust 才需要）

```bash
bash scripts/build-native-worker.sh install
```

它自带回执校验：新二进制与 `provenance.json` 记的 sha256 不一致时**回滚并报错**，不会留下「源码与二进制各说各话」的状态。

**实测成本**（2026-12-31，本机）：全量 `cargo build --release` **33.1 秒**；`bash scripts/build-native-worker.sh test --all` **5.2 秒**，跑 8 个 core 用例 + 1 个 worker 用例。所以「改了 Rust 就得等很久」不成立，改完就该立刻编一次、跑一次测试。

**`install` 不一定需要先停 worker。** 本次 worker 未被常驻进程占用时直接 `install` 成功；§5 那条「先 `Stop-Process`」是针对 exe 被映像锁住、`copy` 报 `EBUSY` 的情况——报错再停，不要无条件杀进程（那是正在跑的实例）。

**本机 `install` 与「发布」是两件事，不要混为一谈：**

- `install` 只改本机的 `runtime/win32-x64/`，让**本机**重启宿主后加载新 worker；
- 发布时 `publish.yml` 在 runner 上**重新编译**一份，字节与本机那份**不必相同**——两边各自与自己的收据自洽即可，不要拿本机的 sha 去比对归档里的；
- 但**只要 worker 字节变了，就必须发新版本号**：同一个版本号在 GitHub/npm 上是旧字节、本机是新字节，是最难查的那种不一致（`.19` 发的是 `34269f6b…`，`.20` 换成 `6d424ac5…` 并因此升版本）。

本机的 Windows SDK 是分裂的——`um` 在 `10.0.26100.0`、`ucrt` 在 `10.0.22621.0`（都在 `E:\VS\sdk-libs`），vcvars 只认出其中一半，直接编译会在链接阶段报 `LNK1181: cannot open input file 'kernel32.lib'`。先拼环境：

```powershell
$env:PATH='E:\VS\BuildTools\VC\Tools\MSVC\14.44.35207\bin\HostX64\x64;'+$env:PATH
$env:LIB='...\MSVC\14.44.35207\lib\x64;...\10.0.26100.0\um\x64;...\10.0.22621.0\ucrt\x64'
$env:INCLUDE='...\MSVC\14.44.35207\include;...\ucrt;...\um'
```

两个必踩的坑：

- **worker 在跑时 exe 被映像锁住**，`copy` 报 `EBUSY`、`git checkout` 报 `Invalid argument`。先 `Stop-Process -Name dsh-ops-worker -Force`。
- **同源码同工具链重建，字节也会变**。所以不能假设 sha 不变，每次重建后先更新回执、再安装。

### 7.4 让回执接受新版本

`runtime/win32-x64/provenance.json` 里，本机构建写 `version`，上游预编译写 `accepted_for`；两者之一必须等于当前包版本。`test/local/provenance-receipts.test.mjs` 读的是**将要打包的那棵树**，所以它在提交阶段就能拦住 7.7 里那种事故。

### 7.5 打包（用 `scripts/release.mjs`，不要用 `git archive`，更不要 `tar -czf .`）

```bash
node scripts/release.mjs          # 打到 ../.scratch
node scripts/release.mjs --dry-run  # 只跑只读检查
```

它按 `package.json` 的 `files` 白名单取**盘上**的文件，用 `bin/zip.mjs` 写两种格式。三处都不该换回去：

- **不用 `git archive`**：它只看得见跟踪文件，而载荷（166 MB 第三方二进制）是构建或下载来的，不在 git 里。上一版文档还写着用它——那时载荷还在仓库内，这条已经过期。
- **不用 `tar -czf .`**：工作区在中文路径下会失败（`Can't convert a path to a wchar_t string`）。
- **不用平台自带工具**：PowerShell 5.1 绑不上 `ExtractToDirectory`，bsdtar 在这个仓库的 42 个中文文件名上直接中止。所以格式自带，stored 而非 deflate。

zip 是主推：MSYS 的 tar 解包时遇到中文文件名报 `Invalid empty pathname`，Windows 用户用 zip 才不出错。

载荷（`runtime/win32-x64/niubash`）不随包发：它在 `files` 之外，`release.mjs` 还会读一遍 tar 内容，确认里面没有 `niubash/winuxcmd`。首次使用由 `provision-shells --bash` 下载并校验。

### 7.6 验包（`release.mjs` 自动做，不要只看大小）

它把 zip 解到临时目录、在里面跑下面四件事，四件都得是绿的才继续。手工复核时同样这四条：

```bash
node bin/dsh-ops.mjs doctor                            # 期望 ok，没有 fail
node bin/dsh-ops.mjs provision-shells --bash --dry-run # 报出压定版本与 sha256
./runtime/win32-x64/dsh-ops-worker.exe </dev/null; echo $?   # 期望 0
node -p "require('./package.json').version"            # 与回执里的一致
```

### 7.7 上传并核对 digest

```bash
gh release create "v$VER" ../.scratch/*.zip ../.scratch/*.tar.gz \
  --repo Gumife/dsh-gumife-ops --title "$VER" \
  --notes-file "docs/releases/v$VER.md" --verify-tag
gh release view v$VER --json assets    # 读回 digest，与本地 sha256sum 逐字符比
```

`--verify-tag` 要求远端已经有这个 tag，所以先 `git push origin "v$VER"`：它在 tag 不存在时直接拒绝，不会替你造一个指向别的提交的同名 tag。

发布说明里的校验值必须同步换成新的。第一次就因为漏了这一步，页面上写着 sha 的资产已经被覆盖掉了。

**标正式版，不标 Pre-release。** local.7 及更早标过 Pre-release（当时理由是另外三平台的载荷不随包发布），从 local.8 起改成正式版并沿用至今——local.8/9/10/11 的 `isPrerelease` 全是 `false`。这一行以前写的是「标 Pre-release」，与它上面的命令和实际历史都不一致，属于文档滞后。

### 7.8 同步实测数字（**最后一步**，所有文件都就位之后）

`docs/STATE.md` 的 `## 实测数字` 块必须等于树上真实的数字，判据只有一条命令：

```bash
node scripts/sync-all.mjs
```

它内部先 `fix-ledgers --apply` 修两份 CSV 台账，再把 `state-numbers` 报出的差**写回那个块**，然后重跑同一道 gate 自检——写错不可能通过，只会红两次。这条以前要人把差手抄进 `docs/STATE.md`，而抄写正是这道 gate 要防的东西（2026-12-31 改成自写）。

`test/local/state-numbers.test.mjs` 仍是唯一的判据来源：CI 不跑 sync，所以数字漂了照样红。

三个口径不同，别混：

- `tracked_files` = `git ls-files | wc -l`，**只数已跟踪**的文件；新建但没 `git add` 的不算。
- `aux_files` / `aux_lines` / `js_files` / `js_lines` 由 `ops-coverage/check*.mjs` 报，判据是盘上文件。
- `test_files` 数 `test/local/*.test.mjs`。

**为什么必须排最后**：`docs/releases/v$VER.md` 自己就是一个被跟踪文件。先同步数字、再建发布说明，`tracked_files` 就永久差 1——local.13 正是这么差了 1，包里那条 `state-numbers` 从此是红的。这个错在发布流程里**每次都会重复**，不是偶发。

顺序固定为：改版本号 → CHANGELOG → 发布说明 → **同步数字** → 提交 → 打包 → 回填 digest → 提交 → 推送与上传。

同步数字排在**打包之前**，理由就在上一条里：digest 回填只改文件内容、不新增文件，所以「发布说明已经建好、其它文件都在盘上」那一刻，被跟踪文件数就定下来了。放在打包之后，包里带的仍然是旧数字——local.14 第一次打包就是这么错的，白打了一次。

## 8. 三条「看起来完成了」的假象

### 8.1 仓库绿 ≠ 资产对

包内回执写着 `accepted_for: 0.6.0-local.3`，包版本是 `.4`。四道门禁**全绿**，因为所有检查都在拿仓库跟仓库自己比。它在下载者机器上以 `Native worker provenance mismatch` 的形式爆炸，而对方既没有源码也没有这份文档。

防它的办法是 7.4 那条测试：把「将要打包的那棵树」也纳入断言。

### 8.2 门禁绿 ≠ 验收绿

`check` / `check-js-ranges` / `check-rust` / `check-aux` 是 `verify.ps1` 的**子集**。收窄平台时 `lib/execution/runtime.js` 的 `PLATFORMS` 漏改一行，四道门禁全绿，只有验收里的 scope 比对失败。

另一例：`test-local` 绿而 `verify-suite` 红。同一套测试两个入口，前者从我的 shell 继承可写 TEMP，后者拿到不可写的系统 TEMP，`mkdtemp` 抛 `EPERM` 被当成插件缺陷报上来。现在入口处探测一次、落到仓库内目录并导出 `TEMP`/`TMP`，两边一致。

### 8.3 编译通过 ≠ 测试运行过

`cargo test` 曾长期被判定为「本机跑不了」，理由是「沙箱拒绝 link.exe」。真因是 SDK 分裂（7.3），不是权限。教训：出现「环境不允许」时先看具体错误串——`LNK1181` 缺库、`EPERM` 是权限，两件事。

同理，一条测试写了却从没跑过（比如依赖 `cargo test` 的 Rust 守卫），它的价值只是「编译通过」，不能算证据。要么补一个可执行的等价物，要么在提交信息里写明它没跑过。

### 8.4 测试跑过 ≠ 测试收干净

`test/local/persistent-bash-adapter.test.mjs` 给每个用例建一个池键目录（`.scratch/ps-adapter-<pid>-<n>`，一批 9 个），`test/local/persistent-shell.test.mjs` 建 `.scratch/ps-temp`，两边**都从不删除**。后果不是用例失败，而是每跑一次套件就往 `.scratch` 留 9 个空目录；一天下来上千个，还长在别人的临时区里。

它之所以难查，是因为名字**确实在源码里**（就在测试里），可我当时只搜了 `lib`/`bin`，又以一次静默失败的 grep 当成「0 命中」，于是往「外部进程在造垃圾」的方向找了半天。教训有两条：搜索工具返回空要先确认它真的跑了；临时目录的创建点要连 `test/` 一起搜。

规则：**测试创建的目录由测试自己收**——`after()` 里 `rmSync(root, { recursive: true, force: true, maxRetries: 3 })`。判据是「清零后跑一遍，计数仍为零」，不是「用例绿了」。

### 8.1 CI 上的三个环境陷阱（本机永远看不到）

GitHub 的 Windows runner 与这台机器有三处不同，每一处都让「本地全绿」变得没有意义：

| 陷阱 | 症状 | 处理 |
|---|---|---|
| Node 版本 | `@deepseek-ai/dsh` 声明 `>=24.9`，pnpm 每次装都报 mismatch | workflow 用 `node-version: '24'` |
| pnpm 的 build scripts | `ERR_PNPM_IGNORED_BUILDS`，装依赖直接退出 | `--config.dangerouslyAllowAllBuilds=true`；这些是 DSH 自己的 devDeps（koffi、node-pty、protobufjs），脚本要编译原生代码 |
| `%TEMP%` 含 8.3 短名 | `C:\Users\RUNNER~1\...`，realpath 返回长名，于是一切「存下来的路径 vs 解析后的路径」断言全红——一次十几条，没有一条与被测代码有关 | **在产品侧修**：`lib/workspace-preparation.js` 的链接判据放过 `~\d` 形式。整类问题随之消失 |

第三条值得单独记一笔，因为它试错过一次：第一反应是把 runner 的 `TEMP` 指到 `C:\ci-temp`，避开短名。结果套件仍未通过，只是换了一批失败——备份扫描、latch、错误消息里引用的路径，都按 `TEMP` 定位。**改环境是在掩盖根因**；把短名当等价拼写这件事在产品侧修掉之后，同一份套件在 runner 上直接全绿，`TEMP` 保持默认即可。

## 9. 已知未决

见 `AUDIT-REPORT.md` 的「待决项」与「记录但未改」两节。当前挂着的两条：mac 侧 FSEvents 未接进 `MacFsSource`（M2 特性，不是缺陷）、`ops-win-index` 冷扫描用 `len=0` 表示长度未知（字段是 `u64` 不是 `Option`，改动面大）。

### 8.2 CI 环境的三个坑（本机永不可见）

| 坑 | 现象 | 处理 |
|---|---|---|
| **行尾** | `docs/tool-contracts.md` 是生成物且逐字节比对，仓库是 LF、Windows checkout 出 CRLF，`release.mjs` 报 `tool-contracts: docs drifted` | `.gitattributes` 写 `* text=auto eol=lf`。这是 CI 红了一整轮的真根因，不是 Node 版本 |
| **解包器** | PowerShell 5.1 报 `Cannot find an overload for "ExtractToDirectory" and the argument count: "3"`；自带 `tar.exe` 对 42 个非 ASCII 文件名报 `Error exit delayed from previous errors` | `bin/unzip.mjs` 自己读 zip（中央目录 + `node:zlib`），不依赖 runner 装了什么 |
| **构建脚本** | `pnpm install` 报 `ERR_PNPM_IGNORED_BUILDS` | 加 `--config.dangerouslyAllowAllBuilds=true` |

另：`die()` 只打印最后四行会把错误的**首行**吃掉，而首行才是原因；已改成保留首行、折叠调用栈。没有这一条，上面三个坑一个都看不到。

**不要**为了绕开临时目录问题去改 `TEMP`：runner 的 `%TEMP%` 含 8.3 短名（`RUNNER~1`），把 TEMP 指到别处只会换来另一批失败（备份扫描、latch 定位）。

## 架构与覆盖仪器（每轮收尾可选跑，重构前必跑）

```
node arch/scan.mjs                        # 重算依赖图、层分布、可达性与孤儿清单
node arch/scan.mjs && node --test test/local/arch-contract.test.mjs   # 契约：循环=0、hub 上限、孤儿清单双向一致
node ops-coverage/coverage-gaps.mjs       # 覆盖率缺口报告（需先按脚本头部注释采集 NODE_V8_COVERAGE）
```

两者测的东西不同，不要互相替代：`arch/` 看**谁引用谁**（结构性），`coverage-gaps` 看**测试有没有跑到**（行为性）。可达性为假时删代码，覆盖率低时补测试。

### 7.4 Rust 测试：本地能跑，但必须先让 TEMP 可写

```bat
set TEMP=E:\\deepseek-workspace\\.scratch\\tmp\\cargo-temp
set TMP=%TEMP%
```

不加这两行，`cargo test` 会出现 `Os { code: 5, PermissionDenied }` 的假失败（实测 `ops-results` 5/7 失败，加上就 7/7 通过）。完整配方、两版 SDK 拼接与 `cmd //c` 的坑见 `docs/NATIVE-VERIFICATION.md`；实测 743 个测试本地可跑、约 26 秒。**`verify.ps1` 的 rust 档只做类型检查，绿了不代表测试跑过。**

## 变异测试（每次新增门禁时必须同步）

`scripts/mutate-gates.mjs` 会故意弄坏产品代码 120 次，并要求指定套件每次变红。CI 的 `Every gate can fail` 步骤每次推送都跑。

**新增门禁时的义务**：同时加一条变异体，`find`/`replace` 必须落在**决定判定的那个分支**上，不是落在提示文案上——改文案只能证明「它有话说」，改判定才能证明「它会报警」。

写变异体时注意两点：`find` 必须在源码里唯一命中（否则变异器拒绝运行）；`replace` 后代码仍须可解析。运行前工作区必须干净，否则变异器会拒绝，因为半恢复的树不能被读成通过。

**退出码约定**：变异条目可以写 `exit: [1]` 指定「抓到」时必须的退出码。理由是本仓库有门禁用 `2` 表示「本机无法检查」（如 `check-preset-drift` 找不到宿主源）。变异器原先把任何非零都算抓到，于是「没法检查」会被读成「抓到了」——那正是不该有的假绿。

## 改动会绕圈的三处，以及各自的规则

这三处都真实发生过（提交记录在仓库里），写下规则比记住教训可靠。

**1. 服务键 dot→colon→dot（`62071847` → `a27e15f2`）。** 照着升级指南改，没先验证运行中的宿主是否支持新写法。
规则：改任何契约写法前，先确认**当前运行的版本**接受它；两个宿主并存时，选择两边都通的写法，而不是按指南站队。

**2. 临时探针被 `git add -A` 带进提交（`0e0573b7`），再用一个提交删掉（`ab81b29d`）。**
规则：一律显式列出路径 `git add <path>…`；需要全量时先 `git status` 看清单再决定。

**3. 断言嵌层数猜错，同一条改了两遍。** 我先写 `items.items.items`，实际是 `items.items.properties.items`。
规则：断言嵌套结构前先用 `node -e` 把真实形状打印出来，照抄路径，不凭记忆。

**附：同一类还有「台账跟随」补提交。** 52 个提交里有 28 个动过台账 CSV，其中若干是忘了登记新文件或写错行数导致的补丁。
规则：新文件先 `git add` 再跑门禁；写任何含行数的文字前先读实际行数。
