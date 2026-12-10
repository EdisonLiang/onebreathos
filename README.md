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

覆盖的只有三个文件：`main.js` / `styles.css` / `manifest.json`。
`data.json` 是运行时状态（含 MCP 配置与令牌），**安装脚本不会碰它**。

装完在 Obsidian 里重载（`Cmd/Ctrl+P` → Reload app）。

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
