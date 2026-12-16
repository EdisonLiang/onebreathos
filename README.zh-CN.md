# OneBreath·OS（Obsidian 插件）

单用户自由潜训练空间。左侧栏 + 主编辑区；项目 · 课次 · 课卡模版（技巧点 / 考核点）· 感觉池 · 训练复盘 · 潜水日志 · 词典 —— 全部落成 Markdown 笔记。

**没有教练 / 运动员角色**（Vue web 版仍有）。

底层数据契约：`fo_schema: freediving-os-v1` + `fo_type` + `fo_id`，见 `src/types.ts`。

**契约闸门**：`fo_schema` 不只是写出去的标记，读端也会验。`src/schema.ts` 把 frontmatter 分成
三种状态 —— `current`（当前版本，正常读）、`legacy`（没有 `fo_schema` 的旧笔记，照读不误）、
`future`（比当前版本新，**一律跳过**，绝不按旧语义硬解）。所以下次改 frontmatter 语义时，
把 `FO_SCHEMA_VERSION` +1 并补迁移，老数据不会被新代码误读成新语义。

**环境要求：Obsidian 1.11.4 或更新**，桌面端与移动端（iOS / Android）都一样。
这个底线不是随便挑的：1.11.4 才引入 Obsidian 自带的钥匙串（`app.secretStorage`），
激活码要存在那里 —— 桌面端由系统钥匙串加密，移动端存在应用自己的设备本地存储
（**移动端不是加密存储**，但仍然在 vault 之外，不会跟着 iCloud / Obsidian Sync 走）。
更老的 Obsidian 根本没有钥匙串，移动端也没有系统钥匙串可回落，插件不会假装能用：
宁可明确拒绝存激活码，也不把它写进会同步到云端的 `data.json`。
老版本 Obsidian 可以继续用 0.5.128。

**两个平台差异**（都写在明处，不静默）：

- **本地进程 MCP 服务器（stdio）只有桌面端能用** —— 它要在这台机器上起一个进程，
  iOS / Android 做不到。移动端连接时会明确提示改用 http/sse 地址；
  远程 MCP（包括内置的 DiveBuddy 知识库）在两端都正常。
- **激活码的存放位置不同** —— 桌面端进系统钥匙串（加密），移动端进 Obsidian 的应用级存储
  （不加密，但设备本地、不同步）。

## 仓库结构

```
src/                  插件源码（44 个 .ts，约 27k 行）
  main.ts             插件入口：注册 View / SettingTab / 房间
  types.ts            数据契约（FoProject / FoSession / FoFeeling …）
  schema.ts           frontmatter 契约闸门：版本解析 + 读端过滤
  paths.ts            vault 目录常量 —— 改目录名从这里开始
  notes.ts            所有 Markdown 读写与 frontmatter 读写
  view.ts             12 个房间的渲染（最大文件）
  dictMcp.ts          DiveBuddy 词典 MCP 客户端
  bookshelfReader.ts  epubjs 阅读器 + 划线注释
  diveLog.ts          FIT / UDDF 解析 + 剖面图
  mcpRuntime.ts       stdio / SSE / HTTP 三种 transport 的 JSON-RPC
  license.ts          授权状态机 + MCP 握手 + 写入口闸门
  licenseUi.ts        授权面板（设置页与插件内设置弹窗共用）
  divebuddy.ts        内置的 DiveBuddy 知识库地址（换知识库改这一处）
  dialogs.ts          通用确认框 / 输入框（不用 window.confirm、window.prompt）
  svg.ts              SVG 字符串 → DOM 节点（不写 innerHTML）
demo/                 puppeteer 截图脚本（开发用，不参与构建）
scripts/
  install-to-vault.mjs  把构建产物装进 vault 的插件目录
  migrate-vault.mjs     vault 数据迁移（幂等，默认 dry-run）
  patch-vendor.mjs      构建期删第三方依赖里的死代码（见文件头注释）
vendor/               第三方许可证 + 构建期替身（localforage-stub.js）
styles.css            手写样式源文件；构建时与 leaflet.css 拼成 dist/styles.css
```

## 开发

```bash
npm install
npm run build          # → dist/main.js + dist/styles.css（先过 typecheck 门禁）
npm run install:vault  # → 装进 vault 的 .obsidian/plugins/freediving-os/
npm run ship           # build + install
npm run dev            # esbuild watch
npm run typecheck      # tsc --noEmit
npm run verify         # = typecheck，作为门禁单独跑
```

> **dist/styles.css 是拼出来的**：`leaflet.css`（第三方，BSD-2）+ 仓库根的 `styles.css`。
> 插件不再运行时往 `<head>` 塞 `<style>` —— Obsidian 的插件规范不允许，
> 社区目录的自动审核也会判 `no-forbidden-elements`。要改样式，改根目录那个
> `styles.css`，别直接改 `dist/`。

> **typecheck 现在是门禁**：`npm run build` 会先跑 `prebuild` → typecheck，
> 有类型错就构建不出来。2026-12 起基线是 **0 个错误**（此前积压 20 个，
> 其中 6 个正是「类型往前走了、数据没跟上」的契约漂移，已一并修掉）。
> 别把 `prebuild` 摘掉 —— 那 20 个就是摘掉门禁攒出来的。

> **渲染/逻辑测试套件不在这个仓库里**：它们住在同级工作区
> `../自由潜文献总结/.audit/`（`mcp-harness`、`desk-render`、`dict-room-test`、
> `dict-reader-test`、`dict-sync-loop-test` 等 19 个套件），跑法是
> `cd ../自由潜文献总结/.audit && bash run-all-regression.sh`。
> 放在仓库外是因为这些套件依赖 jsdom 与 Obsidian 替身，而插件仓库要保持
> 干净、不要给发布产物带测试依赖。

### 装进 vault

`scripts/install-to-vault.mjs` **不硬编码 vault 路径**：

1. 先看环境变量 `FO_VAULT_PATH`
2. 否则解析 `~/Library/Application Support/obsidian/obsidian.json` 的 `vaults` 映射，按目录名匹配「一息OS」

覆盖的只有四个文件：`main.js` / `styles.css` / `manifest.json` / `update-feed.json`。
`data.json` 是运行时状态（含 MCP 配置与密钥引用），**安装脚本不会碰它**。

装完在 Obsidian 里重载（`Cmd/Ctrl+P` → Reload app）。

### 书架 PDF 的文本抽取

书架导入 PDF 时会抽正文写进笔记。抽取器是**手写的**（不引 pdf.js，避免在 Obsidian 的
Electron 里塞 worker），只解 content stream、只取文本显示算子里的字符串。

早期版本在整份文件的 latin1 串上扫 `(...)` 字面量 —— 真实 PDF 抽出来 60% 是非文本字节。
而插件自带的 4 个占位 PDF 恰好是最容易解析的那种，所以问题一直没被发现。

现在可以离线验：

```bash
node scripts/verify-pdf-extract.mjs --sample <文献目录> 40
# 输出每个 PDF 的「可读字符占比」，<90% 的通常是扫描件（没有文字层，要 OCR）
```

40 份真实期刊 PDF 的实测：**可读率 ≥90% 的 38/40，中位 99.7%**（修改前：0/40，中位 41.7%）。
剩下 2 份是没有文字层的扫描件 —— 那种抽不出正文是正常的，导入时会写「未能抽出可读正文，
原件已存入书架」，而不是把乱码当正文。

### Obsidian 的 `addClass` 不按空格拆

```js
// Obsidian 的实现（app.js / enhance.js）
Element.prototype.addClass = function (...e) { this.addClasses(e) }
Element.prototype.addClasses = function (e) {
  if (e) for (let t = 0; t < e.length; t++) this.classList.add(e[t])
}
```

所以 `el.addClass('a b')` 会把 `'a b'` 整个交给 `classList.add` → **抛
`InvalidCharacterError`**。要加多个类名就分开写：

```ts
el.addClass('a')
el.addClass('b')
```

**这个陷阱的影响在于它常常打在 `contentEl.empty()` 之后** —— 弹窗已经被清空，
然后抛异常，结果就是「弹窗只剩一个空框架，什么都没有」。本仓库已经在 `bookshelfReader.ts`
和这两个弹窗上各遇到过一次。

> 验证方式：把 Obsidian 的 `Modal`/`Setting`/DOM 扩展 mock 一份，在 jsdom 里渲染弹窗，
> 断言 `contentEl` 有内容。mock 必须照抄 Obsidian 的 `addClass` 行为（不拆空格），
> 否则会像 2026-12-11 那样**复现不出真 bug**。

### 迁移 vault 里的旧数据

`scripts/migrate-vault.mjs` 修的是「契约往前走了、数据没跟上」那批债：

| 修什么 | 说明 |
|---|---|
| 缺 `fo_schema` 的笔记 | 补上 `freediving-os-v1` |
| 能力点 / 课卡模版缺 `track`、`state_criterion` | 按 `src/abilityPoints.ts` 的种子补齐 |
| 链接前缀 | `10-能力点` → `20-能力点`、`20-课卡模版` → `30-课卡模版` |
| `fo_type: lesson_card_session` | 改成 `session`（代码既不写也不读这个类型，那份「今日课卡」在插件里不会被读取） |
| `app.json` 的新笔记 / 附件目录 | 原先指向不存在的 `30-今日课卡` / `90-附件` |
| `20-课卡模版/` 空置目录 | vault 禁删禁改名，改写成一份用途说明 |

```bash
npm run migrate:vault            # 预览（默认 dry-run，不写盘）
npm run migrate:vault -- --apply  # 真跑
npm run migrate:vault -- --apply --project proj-demo-aida3
```

脚本**幂等**：跑第二遍应当报「待改动文件: 0 个」。写盘前会把原文件备份到
`.migrate-backup/<时间戳>/`。

> vault 在 iCloud 上，**禁止程序删除或改名文件**。所以脚本只改写、不删；
> 真要清掉 `20-课卡模版/` 这种残留目录，得在 Obsidian 或 Finder 里手动删。

## 密钥：放钥匙串，不放库里

插件配置跟着 Obsidian 库一起被 iCloud 同步 —— 明文密钥写进 `data.json` 等于躺在云端。

所以请求头的值不写明文，只写**引用**，真实密钥留在钥匙串里，插件在**连接那一刻**才取出来。

### 后端优先级

| 顺序 | 后端 | 引用格式 | 说明 |
|---|---|---|---|
| 1 | **Obsidian 自带钥匙串**（设置 → 钥匙串） | `obsidian-secret://<id>` | 首选。`app.secretStorage`（Obsidian 1.11.4+）桌面端走 Electron `safeStorage`：macOS 钥匙串 / Windows DPAPI / Linux libsecret 加密，密文落在 Obsidian 的**应用级**存储里，**不在 vault 内** → 不会被 iCloud / Obsidian Sync 带走。 |
| 2 | macOS 登录钥匙串 | `keychain://<service>/<account>` | 回落后端，只有 Obsidian 版本太老（< 1.11.4）时才用。`security find-generic-password -w` 取值。 |
| 3 | 无 | — | 都没有就只剩明文，UI 会明说。 |

两种引用都能读 —— 老配置里的 `keychain://` 不会因为升级就失效。

```
data.json:  "Authorization": "obsidian-secret://freediving-os-<服务器前缀>-authorization"
Obsidian:   设置 → 钥匙串 → id = freediving-os-<服务器前缀>-authorization
```

### 三种搬法

| 方式 | 怎么做 |
|---|---|
| **自动迁移** | 插件启动时扫一遍：明文密钥自动搬走；旧的 `keychain://` 引用会升级成 `obsidian-secret://`（读不到旧的就保留原样，不阻断启动）。 |
| **命令行** | `npm run secrets:keychain` —— 扫描 `data.json` 里的明文密钥，写进 macOS 钥匙串，再把配置改成引用。密钥全程不回显。脚本跑在 Obsidian 之外，只能写这个回落后端；插件下次启动会把 `keychain://` 升级成 `obsidian-secret://`。 |
| **授权页** | 激活授权时，激活码直接写进钥匙串；生成的 MCP 条目**引用同一格**，不复制第二份。 |

> 升级成 `obsidian-secret://` 后，macOS 钥匙串里的旧条目**不会自动删**（留着当回退保险，
> 也避免写盘失败时两边都没了）。确认新引用能连上之后，可以在「钥匙串访问」里手动清掉。

### id 规则

Obsidian 的 secret id 必须匹配 `^[a-z0-9-]+$` 且不超过 64 字符。插件统一用
`freediving-os-<标识前缀>-<请求头名>`，前缀默认取 MCP 服务器的 `id`（不是显示名，改名字不会让引用失效）。
启动时自动迁移按同一套规则算 id，所以不会写出两套。

**激活码例外**：它固定落在 `freediving-os-license-key` 这一格，是全插件**唯一的一份**；
MCP 条目的 `Authorization` 直接引用它，不复制第二份。

### 手动写一条（只对回落后端有意义）

```bash
security add-generic-password -U -s <service> -a <account> -w '<值>'
security find-generic-password -s <service> -a <account> -w   # 读回来验证
```

> `security` 只认三种密码输入：`-w <密码>`（argv）、`-X <十六进制>`（argv）、交互式 TTY 提示 ——
> 没有从 stdin 读的口子（见 `security add-generic-password -h`）。所以走这条路时，
> 写入那一刻密钥会短暂出现在 argv 里。读取没有这个问题。这也是为什么首选 Obsidian 自带的钥匙串。

### 移动端

移动端 Obsidian 的自带钥匙串**不加密**（官方把 JSON 明文放进应用自己的 kv 存储）。
好在它设备本地、不随 vault 同步，比明文写进 `data.json`（会跟着 iCloud 走）仍然安全一档。
插件在移动端照常可用，只是拿不到桌面端那套 OS 级加密。

## 使用授权

插件是**全功能锁**：没激活时是**只读演示** —— 训练项目、课次、感觉、复盘、潜水日志这些
都能看，新建和修改一律拦住。

**例外是「周期工具」那一组**（本地书架 / 笔记本 / 锦囊）：未激活时**入口整个不显示**，
也进不去 —— 侧边栏那一组标题、总览页的工具条、总览页的「本地书架 + 锦囊」卡片，
一律不摆；直接调 `openRoom` 也会被拦下并提示去激活。

为什么单独处理：锦囊（词典 · 随波）走 DiveBuddy 知识库，那个 `Authorization` 就是激活码 ——
没激活码根本连不上；书架与笔记本的写操作本来也归闸门管。与其摆一组点进去就被拦的入口，
不如直接不摆。其余房间不受影响 —— 未激活是只读演示，不是残废版。

### 怎么激活

设置 → 一息·OS → 授权（或插件内设置弹窗的「授权」页）。

这一页只有两种形态：

- **未激活**（没激活过 / 宽限过期 / 被拒）→ 标题 + 状态徽章 + 「激活码」一行：
  填入 DiveBuddy token，点「激活」。**端点不用填** —— 插件连的是内置的
  DiveBuddy 知识库地址（见下）。
- **已激活** → 只剩一个状态徽章。别的什么都不摆 —— 激活过一次之后，
  表单只会变成噪音。

**端点是内置的**：知识库地址里的 uuid 是**知识库 id**，不是用户 id —— 所有用户连的是
同一个知识库，各自的权限由激活码区分。所以插件只问「激活码」这一件事，
地址写死在 `src/divebuddy.ts`（`DIVEBUDDY_MCP_ENDPOINT`）。换知识库改那一处即可；
`data.json` 里已记录的端点优先于它，老用户的既有配置不受影响。

验证方式是一次 MCP `initialize` 握手。判定「有效」要**两条同时成立**：

- HTTP 2xx；
- 响应里能解析出 JSON-RPC 的 `result`。

只看状态码是不够的 —— 站点根路径也会回 200 HTML，那不是 MCP 端点，会被判成
「这个地址不是 MCP 响应」。

激活码存进**钥匙串**（Obsidian 自带钥匙串优先，macOS 钥匙串回落），
`data.json` 里只留引用，所以它不会跟着 vault 同步。
钥匙串里存的是**原始 token**，不带 `Bearer ` 前缀 —— 认证方案在发送时后台拼。

### 激活后会自动多一条 DiveBuddy MCP 条目

激活成功的那一刻，插件把内置的知识库地址写成一条 MCP 服务器条目：
id `divebuddy`、名称 `DiveBuddy`、传输 `http`、`Authorization` **直接引用激活码那一格**
（同一份密文，不存第二份）。

规则：

- 同端点（URL 归一后相同）已经有条目 → **复用**它，不重复添加；
- 那条还没有 `Authorization` → 补上激活码引用；**你自己填过的凭据不覆盖**；
- 那条已经存了**同一把** token（老版本「存入钥匙串」留下的那一格）→
  改成直接引用激活码那一格 —— 配置里只留一个引用，以后换激活码两边一起变。
  旧的那一格钥匙串条目**不自动删**（插件不主动删你钥匙串里的东西），
  确认连得上之后可以在「设置 → 钥匙串」里手动清掉；
- 都没有 → 新建一条。

> 复用已有条目时，插件**不动**那条原有的名字与启用状态 —— 那是你的配置。

**这条目不给人手工维护**：设置里没有 MCP 页，界面上也看不到服务器列表 ——
新增 / 编辑 / 删除一律没有，条目由插件写入，词典与随波要连 MCP 时
（`dictMcp.ts` / `suiboQa.ts`）**按需自动连接**。老版本升级上来时也会补上条目
（`hydrate()` 时检查一次）。

### 离线宽限 30 天

验证成功后，**完全离线也能用满 30 天**。插件每 24 小时静默复验一次；
一旦联网验证成功，宽限期重新起算。

- 超过 30 天没有成功复验 → 降级成只读，联网复验成功后自动恢复。
- 服务端明确拒绝（401/403）→ 立刻降级，不等宽限期走完。
- 网络不通、端点 5xx → **不降级**，宽限期内照常可用（这就是宽限的意义）。

### 披露（社区目录要求逐条对应）

Obsidian 的开发者政策规定：下面这几项只要存在，就必须在 README 里**写明**。

| 项目 | 本插件的情况 |
|---|---|
| 需要账号才能用完整功能 | **是** —— 完整功能要用 DiveBuddy 账号的激活码；未激活是只读演示，「周期工具」那一组（本地书架 / 笔记本 / 锦囊）连入口都不显示（见上） |
| 需要付费才能用完整功能 | **否 —— 可选付费**。本插件自身不收费、不设价格。激活码来自 DiveBuddy 服务：**免费也能拿到激活码**、用满全部功能；DiveBuddy 另有付费订阅，订阅与否**不影响插件的功能**。社区目录档位选 **Optional payments**。 |
| 网络请求 | **是** —— 见「网络请求」章节：Open-Meteo / OpenStreetMap / unpkg，以及内置的 **DiveBuddy 知识库**（`kb.divebuddy.fun`） |
| 读写 vault 之外的文件 | **是** —— 激活码存系统钥匙串（Obsidian 自带钥匙串优先，macOS 钥匙串回落），密文不落在 vault 里 |
| 客户端遥测 | **无** —— 不上报任何使用数据 |
| 动态广告 / 混淆代码 | **无** —— 产物是未混淆的一手代码 |

### 状态机

| 状态 | 含义 | 能不能写 |
|---|---|---|
| `unlicensed` | 从未激活，或这台设备上找不到激活码 | 不能 |
| `checking` | 正在验证 | 不能（验证中） |
| `active` | 已激活，在宽限期内 | 能 |
| `expired` | 宽限期已过 | 不能 |
| `invalid` | 服务端拒绝了激活码 | 不能 |
| `error` | 验证过程出错（网络等） | 看宽限期 |

### 种子豁免

首次启动写入的示范内容（示范工程、能力点模板、锦囊种子）**不受授权限制** ——
不然新用户打开插件看到的是空库，不是「只读演示」。种子写在
`internalWrite(...)` 上下文里，闸门会放行。

### 边界（别把它当 DRM）

这是**客户端软闸门**，不是防篡改 DRM：

- 插件产物是明文 JS，`data.json` 也在 vault 里，用户都能改；
- 真正强制的授权得由服务端在业务接口上校验，那已经超出插件的范围。

它的定位是**引导诚实用户走激活流程**，不是拦住决心绕过的人。

## 网络请求

插件会通信的对象只有下面这些：

| 域名 | 用途 | 什么时候 |
|---|---|---|
| `archive-api.open-meteo.com` | 历史天气（Open-Meteo） | 用户保存潜水地点后 |
| `geocoding-api.open-meteo.com` | 地名反查 | 同上 |
| `marine-api.open-meteo.com` | 海况（海温 / 浪高） | 同上 |
| `nominatim.openstreetmap.org` | 地点名反查坐标 | 用户在潜水日志里填地点 |
| `{s}.tile.openstreetmap.org` | 底图瓦片 | 打开潜水地点地图 |
| `unpkg.com` | Leaflet 图标资源 | 渲染地图标记时 |
| `kb.divebuddy.fun` | **DiveBuddy 知识库**（词典 / 锦囊 / 随波问答） | 激活握手；用知识库功能时 |

**DiveBuddy 知识库地址是内置的**（`src/divebuddy.ts` 里的 `DIVEBUDDY_MCP_ENDPOINT`）——
地址里的 uuid 是**知识库 id**，所有用户连同一个知识库，权限由激活码区分。
授权握手与知识库功能都只打它，插件不连别的地址。

`npm run preflight` 有一道硬门槛专门盯这件事：产物与文档里出现**官方地址以外**的
divebuddy 地址或别的 uuid，一律判失败；`npm run preflight` 还会把上面这份清单打出来，
提交社区目录时照它如实披露。

不外传的东西：

- **不上传任何 vault 内容**。读笔记、训练记录、潜水日志全在本机。
- **密钥只在本机钥匙串**（见下一节），不发往任何服务器 —— 除了用它去连用户自己指定的 MCP 端点。
- 天气 / 地名查询只带经纬度，不带笔记内容、不带项目名。

## 分发

### 打个包给某个人

```bash
npm run build && npm run package:release
# → dist/freediving-os-<version>.zip
```

包里只有运行时真正需要的东西：`main.js` / `manifest.json` / `styles.css` / `vendor/`（第三方许可证）/ `README.md`。

**没有 `data.json`** —— 那是每个 vault 自己的运行时状态（MCP 配置、密钥引用），带着走等于把个人配置塞给别人。

对方怎么装：

1. 解压到 `<他的库>/.obsidian/plugins/freediving-os/`
2. 设置 → 第三方插件 → 关闭安全模式 → 启用 **OneBreath OS**
3. 命令面板执行 **Open OneBreath·OS**

### 给一群人用（BRAT）

1. 把仓库推到公开 GitHub
2. 打个 GitHub Release，把 `npm run package:release` 的 zip 作为附件传上去
3. `manifest.json` 加一行 `"betaUrl": "<release 里 zip 的直链>"`
4. 对方装 [BRAT](https://github.com/TomLining/obsidian-brat) 插件 → 添加你的仓库 → Install

### 上社区插件目录（community.obsidian.md）

> 2026 年起入口已经换成 **community.obsidian.md** —— 不再是给 `obsidianmd/obsidian-releases` 提 PR。
> 下面按现行流程写。

#### 仓库根目录要有的东西

| 文件 | 说明 |
|---|---|
| `README.md` | 社区目录会摘一段展示，相对路径的图片会自动按仓库解析 |
| `LICENSE` | OSI 认可的开源协议，MIT 最常见 |
| `manifest.json` | 描述插件；目录读的是**默认分支 HEAD** 的这一份 |
| `versions.json` | `版本 → minAppVersion` 映射，旧版 Obsidian 装不了最新版时用它回退 |

**构建产物不用提交** —— 安装时是从 GitHub Release 拉的。

#### manifest 的硬规矩（踩了会被直接拒）

- `id`：只能用小写字母、数字、连字符；不能含 `obsidian`；不能以 `plugin` 结尾
- `name`：**只用 Basic Latin**，不能有特殊符号或 emoji（所以是 `OneBreath OS`，不是 `OneBreath·OS`）
- `description`：≤250 字符、**以英文句号 `.` 结尾**、不要出现 "This is a plugin"、避免特殊符号
- `author`：要和仓库 owner 对得上
- `isDesktopOnly`：用了 `fs` / `child_process` 等 Node API 就**必须**是 `true`。本插件的做法是**不用** Node 做任何移动端需要的事：所有 Node 调用都收口在 `src/nodeBridge.ts`，入口先问 `Platform.isDesktopApp`，不是桌面端就返回 `null`。因此可以声明 `isDesktopOnly: false` —— 官方要求的实质是「移动端别崩」，而这条由 `npm run preflight` 的闸门守着（Node 调用散落在 `nodeBridge.ts` 之外 = 发布失败）。
- 命令 id 不要重复插件 id —— Obsidian 会自动加前缀

跑 `npm run preflight` 可以把上面这些机械核对一遍。

#### 发布步骤

```bash
npm run preflight      # 1. 先过预检，硬门槛全绿再往下走
npm run ship           # 2. 构建 + 装进自己的 vault
npm run release:assets # 3. 把 main.js / manifest.json / styles.css 收集到 dist/release-<version>/
```

然后：

```bash
git add -A
git commit -m "release <version>"
git tag <version>          # tag 必须与 manifest.version 完全一致，不带 v
git push origin main
git push origin <version>
```

去 <https://github.com/你的账号/仓库名/releases/new> 建 Release：

- Tag 填 `<version>`，Title 随便
- **拖三个独立文件**进去：`main.js` / `manifest.json` / `styles.css`（zip 不能替代）

最后到 <https://community.obsidian.md>：

1. 用 Obsidian 账号登录
2. 绑定 GitHub 账号（目录靠这个验证仓库归属）
3. Add your plugin，填 `id` / `name` / `description` / `author` / `repo`
4. 选付费档位：**Free / Optional payments / Paid**。Obsidian 自己不收款，
   档位只是告诉用户「这插件要不要花钱、钱在哪花」。
   **本插件选 `Optional payments`** —— 插件自身免费；激活码来自 DiveBuddy，
   免费也能拿到，另有付费订阅，但订阅与否不影响功能。
5. 提交后**自动审核**（2026-05 起的新目录：ESLint 扫描器 + 构建复现校验 + 安全评分卡，
   几分钟出结果）。它会读**默认分支 HEAD** 的 `manifest.json` 和**该版本 tag 的 Release 资产**，
   还会从源码重新构建一遍比对 —— 所以 **tag 必须和 manifest.version 完全一致**，
   且 tag 指向的提交必须能复现出 Release 里那个 `main.js`。

自动审核会给出待修项，改完发新版本 release 即可，不用重开 PR。

#### 扫描器会查什么（用官方 eslint 规则集）

审核用的就是 `eslint-plugin-obsidianmd` 的 recommended 配置，可以本地跑：

```bash
npm i -D eslint@9 @typescript-eslint/parser@8 @typescript-eslint/eslint-plugin@8 eslint-plugin-obsidianmd
# eslint.config.mjs 用官方推荐写法，然后从工程根跑 eslint .
```

必须从**工程根**跑：它按文件名匹配 `package.json` / `manifest.json` / `LICENSE` 一起查，
`eslint src` 只会扫源码，那些检查会静默失效。

它盯得比较紧的几条（本项目已处理）：

- `no-unsupported-api` —— 用了比 `minAppVersion` 更新的 API。**已处理**：
  `minAppVersion` 现在是 **1.11.4**（Obsidian 自带钥匙串 `app.secretStorage` 从这版才有，
  激活码要存在那里；`getLanguage` 要 1.8.7、`revealLeaf` 要 1.7.2，都在底线之下）。
  旧的 `Modal.setTitle`（1.5.1）不再是最新的那条。老 Obsidian 装最新版会被
  `versions.json` 挡回 0.5.128（那版 minAppVersion 还是 1.8.7）。
- `no-forbidden-elements` —— 不许自己创建 `<style>`（CSS 走 `styles.css`）。
- `no-unsanitized/property` —— 不许写 `innerHTML`（SVG 用 `DOMParser` 解析）。
- `no-static-styles-assignment` —— 不许用 `setCssProps` / `setCssStyles` 直接写样式。
  **已处理**：全仓库那 4 处 `setCssProps` 撤掉了 —— 地图高度那条本来就是死代码
  （CSS 里带 `!important`，行内样式压不过），进度条初值交给 CSS 的
  `var(--progress, 0%)`，选区菜单的底边与位移改成一个 CSS 类。
  剩下的行内样式只有**算出来的值**（`style.left = \`${x}px\``）与
  **CSS 变量**（`style.setProperty('--x', v)`），这两类审核不判。
- `settings-tab/no-manual-html-headings` —— 设置页的小标题不许手搓 `<h3>`。
  **已处理**：7 处改成 `new Setting(el).setName(...).setHeading()`
  （这个仓库本来就在品牌标题那处这么写）。
- `prefer-active-doc` / `prefer-window-timers` —— 用 `activeDocument` / `window.setTimeout`，
  弹窗与分屏里才不出错。
- `no-misused-promises` / `no-floating-promises` —— Promise 得 await 或标 `void`。

剩下 200 来条是类型系统的（`no-base-to-string`、`no-unsafe-member-access` 等），
不阻塞上架，但要改就是一次大重构，建议单独排期。

> 审核判 **Error** 的那几条会挡住提交，Warning / Recommendation 不挡。
> 「哪些算 Error」以官方扫描器的判定为准 —— 本地跑 eslint 只能当参考：
> 同一份代码，本地 0.6.0 规则集不报的地方，扫描器可能报。

### 分发前要知道的

- **首次启用会在对方的库里生成一套初始内容**：8 个能力点、均衡闸门日课卡模版、能力画像、词典/锦囊，以及一个「AIDA3 示范课」示例项目（`proj-demo-aida3`）。示例项目是想留着当上手示例，还是改成可选，看你。
- **MCP 端点不再让用户填**：插件内置 DiveBuddy 知识库地址
  （`kb.divebuddy.fun`，所有用户连同一个知识库），发布产物里**不写死维护者的私有
  工作区**。在 设置 → 一息·OS → 授权 填激活码即可，激活成功即生成一条 DiveBuddy 条目。
  设置里**没有 MCP 页**，界面上也看不到服务器列表 —— 插件会自动挑出「知识库那一台」——
  id 或名称里含 `divebuddy` / `dive` / `知识库` / `词典` 的优先，否则取第一台启用的
  http / sse 服务器；一台都没有就全程离线，用本地种子词典。
- `isDesktopOnly: false` —— 移动端没有 Node，所以 Node 能力全部收口在 `src/nodeBridge.ts`（入口先问 `Platform.isDesktopApp`，不是桌面端就返回 `null`）：macOS 钥匙串回落和 stdio 传输的 MCP 服务器在移动端直接不可用，其余功能一致。
- **移动端唯一的功能差异**：stdio 传输的 MCP 服务器要在这台机器上起一个进程，iOS/Android 做不到 —— 移动端连接时会明确提示「请改成 HTTP/SSE 地址」。远程 MCP 服务器（http / sse）包括内置的 DiveBuddy 知识库，在移动端照常工作。
- **解压走纯 JS**：EPUB / DOCX / PDF 的解压用 pako（纯 JS 的 zlib 移植），不是 Node 的 `zlib` —— 移动端没有 Node，用 Node 的话导入会静默变成空内容。
- `author` 写的是 `Edison Leung`；`authorUrl` 是可选字段，等你的 GitHub 账号定了再补。

## 启用插件

在 vault「一息OS」里：设置 → 社区插件 → 启用 **OneBreath OS**，再执行命令 **Open OneBreath·OS**。

## 发版习惯

**每次发版都要改 `manifest.version`。** 设置页「当前版本」读的就是它 —— 忘了改，UI 会一直停在旧版本号。

发版前逐条核对：

1. 改 `manifest.json` → `version`（按需要 patch / minor）
2. `package.json` 的 `version` 保持同步
3. `update-feed.json` 同步到同一个真实版本号（不要提前）
4. `npm run ship`
5. 确认 设置 → OneBreath OS → 更新 → **已安装版本** 显示新号

Current: **0.5.114** · `update-feed.json` 的 version 必须与已安装的 `manifest.version` 一致；只有真正更新的 feed 才会提示。
