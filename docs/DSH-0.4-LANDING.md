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