# OneBreath·OS（Obsidian 插件）

单用户自由潜训练空间。左侧栏 + 主编辑区；项目 · 课次 · 课卡模版（技巧点 / 考核点）· 感觉池 · 训练复盘 · 潜水日志 · 词典 —— 全部落成 Markdown 笔记。

**没有教练 / 运动员角色**（Vue web 版仍有）。

底层数据契约：`fo_schema: freediving-os-v1` + `fo_type` + `fo_id`，见 `src/types.ts`。

## 仓库结构

```
src/                  插件源码（35 个 .ts，约 26k 行）
  main.ts             插件入口：注册 View / SettingTab / 房间
  types.ts            数据契约（FoProject / FoSession / FoFeeling …）
  paths.ts            vault 目录常量 —— 改目录名从这里开始
  notes.ts            所有 Markdown 读写与 frontmatter 读写
  view.ts             11 个房间的渲染（最大文件）
  dictMcp.ts          DiveBuddy 词典 MCP 客户端
  bookshelfReader.ts  epubjs 阅读器 + 划线注释
  diveLog.ts          FIT / UDDF 解析 + 剖面图
  mcpRuntime.ts       stdio / SSE / HTTP 三种 transport 的 JSON-RPC
demo/                 puppeteer 截图脚本（开发用，不参与构建）
scripts/
  install-to-vault.mjs  把构建产物装进 vault 的插件目录
vendor/               第三方许可证（JSZip MIT / epub.js BSD-2）
styles.css            手写样式（Obsidian 自动注入，不参与构建）
```

## 开发

```bash
npm install
npm run build          # → dist/main.js
npm run install:vault  # → 装进 vault 的 .obsidian/plugins/freediving-os/
npm run ship           # build + install
npm run dev            # esbuild watch
npm run typecheck      # tsc --noEmit
```

> `npm run typecheck` 目前基线是 **20 个既存错误**（`bookshelfReader` 5 / `diveLog` 4 / `dictMcp` 4 / `mcpRuntime` 3 / `notes` 2 / `view` 1 / `cover` 1）。
> 这些是 esbuild 时代就存在的（esbuild 不做类型检查，所以一直没暴露）。修完就把它当门禁用。

### 装进 vault

`scripts/install-to-vault.mjs` **不硬编码 vault 路径**：

1. 先看环境变量 `FO_VAULT_PATH`
2. 否则解析 `~/Library/Application Support/obsidian/obsidian.json` 的 `vaults` 映射，按目录名匹配「一息OS」

覆盖的只有四个文件：`main.js` / `styles.css` / `manifest.json` / `update-feed.json`。
`data.json` 是运行时状态（含 MCP 配置与密钥引用），**安装脚本不会碰它**。

装完在 Obsidian 里重载（`Cmd/Ctrl+P` → Reload app）。

## 密钥：放钥匙串，不放库里

插件配置跟着 Obsidian 库一起被 iCloud 同步 —— 明文密钥写进 `data.json` 等于躺在云端。

所以请求头的值可以写成 **`keychain://<service>/<account>`** 引用，真实密钥留在 macOS 登录钥匙串，插件在**连接那一刻**才用 `security find-generic-password -w` 取出来：

```
data.json:  "Authorization": "keychain://divebuddy-f110ab66/Authorization"
钥匙串:     service=divebuddy-f110ab66  account=Authorization  value=Bearer mcp_…
```

读取时密钥只出现在子进程 stdout，不进 argv、不落盘、不进日志。

### 三种搬法

| 方式 | 怎么做 |
|---|---|
| **命令行**（推荐） | `npm run secrets:keychain` —— 扫描 `data.json` 里的明文密钥，写进钥匙串，再把配置改成引用。密钥全程不回显。 |
| **插件设置** | MCP 服务器编辑弹窗 → 「存入钥匙串」按钮，把当前请求头的明文值搬进去，输入框自动回写成引用。 |
| **自动迁移** | 插件启动时扫一遍，发现明显是密钥的明文值就自己搬走；搬不动（钥匙串锁了 / 没授权）就保持原样，不阻断启动。 |

### 手动写一条钥匙串项

```bash
security add-generic-password -U -s <service> -a <account> -w '<值>'
security find-generic-password -s <service> -a <account> -w   # 读回来验证
```

> `security` 不支持从 stdin 取密码，写入那一刻密钥会短暂出现在 argv 里 —— 这是工具本身的限制。读取没有这个问题。

**注意**：service 名用 MCP 服务器的 `id`（不是显示名），改名字不会让引用失效。

## 启用插件

在 vault「一息OS」里：设置 → 社区插件 → 启用 **OneBreath·OS**，再执行命令 **Open OneBreath·OS**。

## 发版习惯

**每次发版都要改 `manifest.version`。** 设置页「当前版本」读的就是它 —— 忘了改，UI 会一直停在旧版本号。

发版前逐条核对：

1. 改 `manifest.json` → `version`（按需要 patch / minor）
2. `package.json` 的 `version` 保持同步
3. `update-feed.json` 同步到同一个真实版本号（不要提前）
4. `npm run ship`
5. 确认 设置 → OneBreath·OS → 更新 → **已安装版本** 显示新号

Current: **0.5.109** · `update-feed.json` 的 version 必须与已安装的 `manifest.version` 一致；只有真正更新的 feed 才会提示。
