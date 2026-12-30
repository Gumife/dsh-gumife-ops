# Native 侧的本地验证策略（reframe）

> 本文提到的交付门（delivery-gate）已于 2026-12-30 整块移除；以下内容按历史记录阅读，见 CHANGELOG 与 AUDIT-COVERAGE 第 238 轮。

> 结论先行：**743 个 Rust 测试可以在这台机器上跑，约 26 秒，全绿。** 前提只有一条——`TEMP` 指向一个可写目录。此前「native 只能靠 CI」的判断是错的，而错的原因不是权限，是临时目录。

## 1. 实测数据（2026-12-27，本机非管理员）

| 项 | 值 | 怎么测的 |
|---|---|---|
| `#[test]` 总数 | 900 | `grep -rho '#\[test\]' native/crates/*/src` |
| Windows 上实际执行 | **743 通过 / 0 失败** | `cargo test --workspace --no-fail-fast`，27 个测试二进制 |
| 未执行的 157 个 | 平台条件编译排除 | `ops-linux-index`(75) 与 `ops-mac-index`(96) 在 Windows 不编译 |
| 纯测试耗时 | 约 26 秒 | 各二进制 `finished in` 求和 |
| 触碰特权 API 的源文件 | 47 个 | xattr / ADS / DACL / FILE_ATTRIBUTE 等关键词 |

### 1.1 关键发现：失败原因是 TEMP，不是权限

`ops-results` 单独跑时 5/7 失败，全部是 `Os { code: 5, PermissionDenied, "拒绝访问" }`。把 `TEMP`/`TMP` 指向 `E:\deepseek-workspace\.scratch\tmp\cargo-temp` 后，同一条命令 **7/7 通过**。

这与本会话其他现象同源：默认临时目录 `C:\Users\17152\AppData\Local\Temp` 上 `mkdtemp` 直接 EPERM、MSYS 的 `sort` 报 `cannot create temporary file`。**一个环境问题伪装成了权限需求**，于是项目长期认为「Rust 测试要管理员」，实际只是临时目录不可写。

## 2. 一条命令

```bat
node scripts/test-native-local.mjs              # 全量，743 项
node scripts/test-native-local.mjs -p ops-results   # 只跑一个 crate
```

脚本自己做完四件事：找 `vcvars64.bat`（可用 `DSH_VCVARS64` 覆盖）、探测两版 SDK 各自提供哪半边并用 `DSH_WINDOWS_SDK` 可覆盖、挑一个**可写**的 TEMP（先试 `<repo>/.scratch/cargo-temp`，再试系统临时目录）、把 cargo 的退出码原样传出。任何一环找不到都会**点名报错**而不是让链接器报「找不到 link.exe」。非 Windows 或无 cargo 时打印 SKIP 并退出 0。

### 2.1 手工配方（脚本失效时的退路）


```bat
call E:\VS\BuildTools\VC\Auxiliary\Build\vcvars64.bat
set K=E:\VS\sdk-libs\Windows Kits\10
rem LIB 必须在 vcvars64 之后追加：SDK 是残缺的两版拼接
set "LIB=%LIB%;%K%\Lib\10.0.22621.0\ucrt\x64;%K%\Lib\10.0.26100.0\um\x64"
set "INCLUDE=%INCLUDE%;%K%\Include\10.0.22621.0\ucrt;%K%\Include\10.0.22621.0\um;%K%\Include\10.0.22621.0\shared"
set TEMP=E:\deepseek-workspace\.scratch\tmp\cargo-temp
set TMP=%TEMP%
cd /d E:\deepseek-workspace\dsh-gumife-ops\native
cargo test --workspace --no-fail-fast
```

两条踩过的坑：

1. **不要用 `cmd //c` 从 MSYS bash 调它**——只打印 banner，什么也不执行。走 pwsh：`& cmd.exe /c "<bat>"`。
2. **`LIB` 必须在 `vcvars64.bat` 之后设**，否则被它覆盖；`10.0.22621.0` 有 `ucrt\x64` 缺 `um\x64`，`10.0.26100.0` 反过来，两版都要拼进去。

## 3. 三档验证强度

| 档 | 命令 | 覆盖 | 什么时候用 |
|---|---|---|---|
| 类型 | `cargo check --workspace --all-targets --offline` | 全部测试目标能编译，不执行 | 每次改 Rust 的第一道，约 10 秒 |
| 本地执行 | 上面那份 bat | 743 个测试真跑，约 26 秒 + 编译 | 改 Rust 后、推送前 |
| CI | `cargo test --workspace` | 同上，且是干净检出 | 权威判定 |

`scripts/verify-suite.mjs` 的 rust gate 用的是第一档，这是**有意的**（注释写明 `cargo test` 需要链接器与 MSVC 环境），不是遗漏。所以本地交付门绿**不代表** Rust 测试跑过——这一点必须记住。

## 4. 本地无法覆盖的部分（有据可依）

| 缺口 | 原因 | 后果 |
|---|---|---|
| `ops-linux-index`(75) / `ops-mac-index`(96) | `cfg` 条件编译，Windows 不编译 | 这两个 crate 的改动只有类型检查与代码评审兜底；要真跑需要对应平台的机器 |
| 卷级 MFT 路径 | 需要提权才能访问卷设备 | 代码里显式要求 elevation，非管理员下走 Unsupported 回退分支（台账第 784 行记录了该语义） |

## 5. 建议的项目规则

1. **改 `native/` 后，推送前跑一次本地全量**（26 秒的代价换掉「CI 红了再回来查」的三分钟往返）。
2. **本地绿不等于 Rust 已验证**：`verify.ps1` 的 rust 档只是类型检查，别把它当测试。
3. **改到 `*-linux-index` / `*-mac-index` 时明说未经执行验证**，不要用「测试全绿」概括。