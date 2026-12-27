# DSH 0.4 就绪清单

> 状态：**已为 0.4 做好静态准备，未做运行时验证**。0.4 目前只有预发布（`0.4.0-alpha.1/2/3`、`0.4.0-rc.1`），正式版未发布。

## 已经做完的（静态）

| 项 | 内容 | 依据 |
|---|---|---|
| 版本闸门 | `engines.dsh` 与 DSH peer = `>=0.2.2-rc.1 <0.5.0-0`；cordis peer = `>=4.1.0 <4.4.0-0` | 原上界 `<0.4.0-0` 会让 DSH 拒绝整个 bundle；`dsh-version.md`：有 `engines.dsh` 时它单独裁决 |
| 关联服务键 | 保持点号 `remote.<ns>` | 点号是唯一两版都通的写法：`cordis@4.3` 的 `normalizeServiceName` 把点号换成冒号并在 `get()` 里调用；`4.2.1` 没有冒号处理 |
| 升级指南逐条核对 | v0.4.0-alpha.1/2/3 三份，8 项可能命中，只有 `cordis-associate-colon` 真命中（且按上一条处理） | 其余 7 项在本插件源码中 grep 计数为 0 |
| 宿主服务面 | 插件消费 15 个服务名，14 个在 0.4 包里都有提供方包 | `@deepseek-ai/dsh-base@0.4.0-rc.1` 装上后列包核对 |

`tuiPanels` 是唯一没有提供方包的：它来自桌面宿主而非 npm 包，插件已按「缺了就让面板功能挂起」处理，不算风险。

## 0.4 正式发布当天要做的（运行时）

1. 升级宿主，确认 `plugin_manager` 的 `list_bundles` 里本插件行不是拒绝态；若被拒，按启动日志里的 `dsh: skipping profile bundle ...` 原文定位。
2. 逐个手测 ops 工具：`ops_inspect_local_file`、`ops_glob`、`ops_grep`、`ops_bash`、`ops_read_table`、`ops_read_docx`、`ops_read_pdf`、`ops_diff`。
3. 打开 ops 配置面板，确认三处 remote 查找都返回对象而不是「the opsSettings remote is unavailable」。
4. 跑 `powershell -File verify.ps1`：必须 `PASS: 12 checks`。
5. 跑 CI 一轮（推一个空提交或 `workflow_dispatch`），确认 runner 上仍绿。

## 如果第 1 步就被拒

说明 0.4 正式版的 `engines` 判定比预发布更严，或插件声明的其它字段不合格。先读拒绝原文再动，不要凭症状猜——本仓库对「把失败当空结果」已经付过代价（见 `docs/coverage/README.md` 的踩坑记录）。
