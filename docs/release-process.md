# 发布流程

**核对日期 2026-12-31，以仓库现状为准。** 本文此前描述的那个工作流并不存在——见文末「更正」。

## 唯一入口：手动 dispatch

发布只有一个入口：`.github/workflows/publish.yml`，workflow 名 **Publish release**。

它的触发方式**只有** `workflow_dispatch`，带一个布尔输入 `dry_run`（默认 false）。
**推 tag 不会触发任何发布**——该文件 `on:` 之下没有 `push:`。

```bash
gh workflow run publish.yml --repo Gumife/dsh-gumife-ops -f dry_run=true    # 先试
gh workflow run publish.yml --repo Gumife/dsh-gumife-ops -f dry_run=false   # 再发
```

## 它实际做的事（按 steps 顺序）

1. checkout、node 26、`pnpm install --no-frozen-lockfile`。
2. `cargo build --release --bin dsh-ops-worker`：worker 在 **runner 上现编**。
3. `bin/native-runtime.mjs stage --input … --platform win32-x64` 把载荷写进 `runtime/win32-x64/`，然后 `git add -A && git commit`——这是一个**只存在于该 checkout 的临时提交，不推**。因为 `git archive` 读 HEAD，而载荷不入库。
4. `node scripts/release.mjs --out <runner.temp>`：从 HEAD 打包、把磁盘上的载荷注入归档、用收据校验字节、并**拒绝已发布的版本**（查 `gh release view`；**查询失败也拒绝**，免得把过期 token 当成绿灯）。
5. `gh release create "v$version" <zip> <tar.gz> --notes-file docs/releases/v$version.md --prerelease`。
6. `npm publish --tag local`，token 来自仓库 secret `NPM_TOKEN`（写进 runner 自己的 `.npmrc`，不落仓库）。

## 两个渠道，同一次 checkout

| 渠道 | 产物 | 备注 |
| --- | --- | --- |
| GitHub Release | `.zip` 15 271 909 B / `.tar.gz` 6 831 206 B（`v0.6.0-local.19` 实测） | notes 里写着两个文件的 sha256 |
| npm | 包 6.9 MB、1013 文件 | `files` 含 `runtime`，排除 `runtime/win32-x64/niubash` 与 `*.old-*` |

**没有 `SHA256SUMS` 资产**：指纹写在 `docs/releases/<tag>.md` 的表格里。

## 三种安装入口，只有两种带载荷

| 入口 | 有 worker 吗 | 说明 |
| --- | --- | --- |
| Release 归档 | 有 | 解压后用插件面板「本地目录」或 `link:` 指过去 |
| npm | 有 | `npm i dsh-gumife-ops@local`，只有 `win32-x64` |
| `git clone` | **没有** | `runtime/win32-x64/*` 在 `.gitignore` 里，注释写着 payload never committed |

## 仍然成立的纪律

1. **已发布的版本不重发**：`release.mjs` 用 `gh release view` 判定；`--allow-existing-tag` 只给本地打包用，不是发布口。
2. **不使用 `--clobber`**。
3. **载荷不进仓库**：`runtime/` 由 CI 现编现塞。
4. **发布前本机必须绿**：`npm run sync`、`node scripts/test-local.mjs`、`verify.ps1`，以及 `npm run verify:release` 与 `npm run check:client`（发布这条路 `prepack` 会点名这两道）。

## npm 渠道的几个事实

- token 是仓库 secret `NPM_TOKEN`，granular、**30 天轮换**（当前这枚 2027-01-30 到期）。过期的表现是 401/403，不是静默成功。
- 账号开着**暂存发布**：`npm publish` 先落 staging，registry 上出现占位版本 `0.0.0-stage`（描述写着 "Temporary package placeholder for staged publishing"），需在 npmjs.com 的 **Staged Packages** 点 Approve 才生效。**CI 发版同样如此**，即最后一步仍是一次人工点击。批准后占位版本 `0.0.0-stage` 仍留在 `versions` 里（`npm i <pkg>@0.0.0-stage` 可解析到它）。
- **上线由流程自动核对，不靠记性**：`publish.yml` 在 `npm publish` 之后立刻查一次 registry，把结果写进 run 的 summary；版本未公开会打 warning 并写明批准入口，不会让 step 失败（暂存发布本来就在等批准）。另有 `.github/workflows/npm-landing.yml` 每天 03:17 UTC 巡检最近 30 天的 release 与 registry 的 `versions`：超过 12 小时仍未上线就开 issue，上线后自动关闭对应 issue；手动关掉 issue 表示该版本不会上 npm，不再提醒。手动核对一条命令：`npm view <包名>@<version> version --registry=https://registry.npmjs.org`（返回版本号=已上线，E404=未上线）。

**它删不掉，别再试（2026-12-31 实测三次，每次都换了一种凭据）：**

1. 账号的 2FA 是 `auth-and-writes`（`npm profile get` 可读），写入类操作要一次性验证码；
2. `npm login --auth-type=web` 发出来的是**免 2FA 的 granular token**（登录时 npm 自己会警告一句），而 npm 禁止这类 token 执行 unpublish：`403 … may not perform this action`；
3. 带 `--otp=<真实验证码>` 一样被拒：`403 … Two-factor authentication or granular access token with bypass 2fa enabled is required`。

官方文档里**单版本删除只有命令行一条路**，网页端只能删整包（`docs.npmjs.com/unpublishing-packages-from-the-registry`），所以没有旁的入口。

**结论：留着。** 没有任何 dist-tag 指向它，`npm i dsh-gumife-ops` 仍解析到最新真实版本；只有显式写 `@0.0.0-stage` 才会碰到它，而它里面没有代码。

## 发完之后：两个 `latest` 要手工挪

流水线只做两件事：`gh release create … --prerelease` 与 `npm publish --tag local`。所以**发完这一版，两个渠道的「最新」都还停在上一版**：

- GitHub 的 Latest 只有 `prerelease=false` 的 release 能占，流水线硬写 `--prerelease`；
- npm 的 `latest` 只在包里第一个真实版本落地时自动打一次，之后要人推。

```bash
# npm
npm dist-tag add dsh-gumife-ops@<version> latest --registry=https://registry.npmjs.org
# GitHub（先取 id）
gh api repos/Gumife/dsh-gumife-ops/releases/tags/v<version> --jq .id
gh api -X PATCH repos/Gumife/dsh-gumife-ops/releases/<id> -F prerelease=false -f make_latest=true
```

**这是一个需要人判断的动作，不是漏掉的步骤**：把 `--prerelease` 摘掉等于对外说「这个版本稳定」。本包只在 `win32-x64` 上跑过，愿不愿意这么宣是你的选择；不挪的代价是 Releases 页首推一个更旧的版本。

核对：`npm view dsh-gumife-ops dist-tags` 与 `gh api repos/Gumife/dsh-gumife-ops/releases/latest --jq .tag_name`。dist-tag 写入后立刻回读可能仍是旧值（CDN 缓存），直接问 `https://registry.npmjs.org/-/package/dsh-gumife-ops/dist-tags` 最可靠。

## 更正：此前的版本描述的东西并不存在（2026-12-31）

上一版 81 行描述的是一个 `.github/workflows/release.yml`：tag 触发、四平台矩阵、`SHA256SUMS`、npm「未实现」、以及一个 `scripts/apply-ruleset.mjs` 分支保护脚本。逐条核对结果：

- `git log --all --diff-filter=AD -- .github/workflows/release.yml` **为空**——该文件在本仓库从未存在；`ls .github/workflows` 只有 `ci.yml` 与 `publish.yml`。
- `runtime/` 只有一个平台目录 `win32-x64`，没有四平台矩阵。
- 没有 `SHA256SUMS` 资产（`gh release view --json assets` 只有 zip 与 tar.gz）。
- `scripts/apply-ruleset.mjs`、`.github/required-ci-ruleset.json`、`scripts/check-workflows.mjs` 都不存在。
- npm 渠道现在是**已实现**的（见上），不再是占位。

若将来恢复多平台矩阵或补上 ruleset 脚本，请连带更新本节——不要只改上面的正文。
