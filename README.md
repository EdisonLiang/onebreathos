# OneBreath OS

Run your freediving training as plain Markdown notes inside your own Obsidian vault — training projects, sessions, lesson cards, ability points, dive logs and reviews.

**中文文档 / Chinese documentation: [README.zh-CN.md](README.zh-CN.md)**

OneBreath OS is a single-user workspace. There are no coach and athlete roles: the plugin assumes you own your data, and every note stays a normal Markdown file that you can read, sync, diff, back up and version like any other note in your vault.

---

## What you get

### Training workspace

| Section | What it does |
|---|---|
| **Overview** | Training cycle, load across projects, dive-site map |
| **Cycle board** | Every active project's load at a glance |
| **Today's desk** | The session you planned, with its lesson cards |
| **Focus cabin** | Execution timer for static apnea / dynamic apnea work |
| **Feeling pool** | Post-session sensations: "water-like", "numb", "strong" — inbox style |
| **Depth meter** | Depth trajectory from your dive computer |
| **Ability profile** | Technique points and assessment points, with progress |
| **Training review** | Daily / weekly / monthly review, plus the dive log |

Lesson cards are Markdown templates with two kinds of entries: **technique points** (what you train) and **assessment points** (what you are tested on). Ability points are tracked against those entries, so the ability profile fills itself in as you log sessions.

### Cycle tools

| Section | What it does |
|---|---|
| **Bookshelf** | Read EPUB / TXT / Markdown / PDF in Obsidian; import a book and it becomes a note, highlights and all |
| **Notebook** | Your notes, classified and searchable |
| **Knowledge base** | Bilingual freediving dictionary, plus a free-form question-and-answer assistant |

### Dive log

The dive log parses **FIT** files from Garmin / Shearwater computers and **UDDF** files, draws the depth profile, and can pull historical weather, sea temperature and wave height for the dive site. Dive sites you save are shown on a map, and the map is the entry point for the weather lookups.

---

## Install

1. In Obsidian, open **Settings → Community plugins** and turn off **Restricted mode**.
2. Browse the community directory and install **OneBreath OS**, or download the three release assets (`main.js`, `manifest.json`, `styles.css`) from the [GitHub releases](https://github.com/EdisonLiang/onebreathos/releases) and drop them into `<vault>/.obsidian/plugins/freediving-os/`.
3. Enable the plugin. On first launch it seeds a small demo project, a set of ability-point templates and a starter knowledge-base note, so you are not staring at an empty vault.

**Requires Obsidian 1.8.7 or later.** The plugin uses `getLanguage()` (1.8.7) and `Workspace.revealLeaf()` (1.7.2); on an older app the plugin falls back to its own locale guess instead of failing to start. **Desktop only** — it reads dive-computer files and stores your activation code in the operating system keychain, both of which need Node/Electron APIs.

---

## Activation: a free plugin with optional payments

**OneBreath OS itself is free and has no price, no trial and no feature that you can only buy from the plugin author.** The community directory payment tier is **Optional payments** because the optional DiveBuddy subscription may be involved — see the table below.

To use the plugin beyond read-only mode you need an **activation code** (a DiveBuddy account token). A free DiveBuddy account is enough to get one; whether or not you subscribe to DiveBuddy's paid plans does **not** change what this plugin can do.

| Without an activation code | With an activation code |
|---|---|
| Everything is **read-only**: you can read your projects, sessions, feelings, reviews and dive log, but creating and editing are blocked | Full read and write access to the whole workspace |
| The **Cycle tools** group (Bookshelf, Notebook, Knowledge base) is not shown at all — no entry points, and opening it directly is refused | All three tools are available |

**How to activate:** Settings → OneBreath OS → Authorization → paste your activation code → **Activate**. The endpoint is built into the plugin, so there is nothing else to fill in.

The code is verified with a single MCP `initialize` handshake against the built-in knowledge-base endpoint, and a code counts as valid only when the response is both HTTP 2xx **and** contains a parsable JSON-RPC `result` — a bare 200 on a non-MCP URL is not accepted.

**Offline grace period.** After a successful verification you keep full access for **30 days** completely offline. The plugin re-verifies silently every 24 hours, and the grace period restarts on every successful check. A network failure or a server-side error does **not** downgrade you; an explicit rejection from the server (HTTP 401 or 403) downgrades immediately.

**This is a client-side gate, not DRM.** The plugin ships as plain, unobfuscated JavaScript and its `data.json` lives in your vault, so a determined user can always modify it. Its purpose is to guide honest users through activation, not to stop anyone. Nothing you write is ever held hostage: your notes stay readable and exportable at all times.

---

## Your data stays in your vault

- **Nothing from your vault is uploaded.** Notes, training records and dive logs never leave your machine.
- **No telemetry.** The plugin reports no usage data of any kind, client-side or server-side.
- **No advertising.** No ads, no banners, no pop-ups, and no network-loaded scripts.
- **Your activation code never enters the vault.** It is written to the operating system keychain — Obsidian's own keychain first (`Settings → Keychain`), falling back to the macOS login keychain — and the plugin configuration only stores a reference such as `obsidian-secret://freediving-os-license-key`. Because the vault is often synced with iCloud or Obsidian Sync, storing the code in `data.json` would have put it in the cloud; the keychain reference keeps it on the machine.
- **Weather and geocoding lookups carry only coordinates.** They never include note text, project names or anything else from your vault.

---

## Network requests

These are the only hosts the plugin talks to:

| Host | Purpose | When |
|---|---|---|
| `archive-api.open-meteo.com` | Historical weather (Open-Meteo) | after you save a dive site |
| `geocoding-api.open-meteo.com` | Reverse geocoding (Open-Meteo) | same |
| `marine-api.open-meteo.com` | Sea conditions — sea temperature, wave height | same |
| `nominatim.openstreetmap.org` | Place name to coordinates (OpenStreetMap) | when you type a place into a dive log |
| `{s}.tile.openstreetmap.org` | Map tiles | when you open the dive-site map |
| `unpkg.com` | Leaflet marker icons | when map markers are rendered |
| `kb.divebuddy.fun` | **DiveBuddy knowledge base** — dictionary and question answering | activation handshake, and whenever you use a knowledge-base feature |

The DiveBuddy knowledge-base address is built into the plugin. The UUID in it identifies the **knowledge base**, not your account — every user talks to the same knowledge base, and your activation code is what determines your permissions there. The plugin does not contact any other address for this purpose.

`npm run preflight` enforces this: if the built artifact or the documentation ever mentions a DiveBuddy address other than the official one, or any other UUID, the release gate fails.

---

## Third-party code

The plugin bundles the libraries below. Each remains under its own license, and the license texts are in [`vendor/`](vendor).

| Library | Version | License | Used for |
|---|---|---|---|
| [epub.js](https://github.com/foliojs/foliojs-epub.js) | 0.3.93 | BSD-2-Clause | Rendering EPUB documents in the Bookshelf reader |
| [JSZip](https://stuk.github.io/jszip/) | 3.10.2 | MIT | Reading EPUB archives |
| [@xmldom/xmldom](https://github.com/xmldom/xmldom) | 0.8.15 | MIT | XML parsing inside epub.js |
| [Leaflet](https://leafletjs.com/) | 1.9.4 | BSD-2-Clause | The dive-site map |
| [Chart.js](https://www.chartjs.org/) | 4.4.8 | MIT | Dive profile charts |
| [fit-file-parser](https://github.com/dgrtwo/fit-file-parser) | 6.2.9 | MIT | Parsing FIT dive logs |

The browser build of JSZip additionally contains pako, lie, readable-stream and setimmediate (all MIT). Their license notices are preserved in the built `main.js`.

**One dependency was upgraded past a security advisory.** epub.js 0.3.93 pins `@xmldom/xmldom` to `^0.7.5`, and that range falls inside the span flagged by the security advisory (< 0.8.12). The plugin overrides that pin and ships **0.8.15**, so the affected versions are not in the bundle. The library is only used to parse the OPF and NCX metadata of an EPUB **that you yourself imported into your own vault**. `npm run preflight` fails the release if the version listed in this table ever drifts from what is actually bundled.

**The plugin's own code is not obfuscated.** There is no `eval`, no `new Function`, and no runtime code generation of any kind in the shipped bundle — the release gate in `npm run preflight` fails if any of those appear in the built artifact.

---

## License

[MIT](LICENSE) © 2026 Edison Leung.

---

## Development

```bash
npm install
npm run build          # → dist/main.js + dist/styles.css (typecheck runs first)
npm run ship           # build + install into your vault
npm run preflight      # release gate: manifest, privacy, build artifacts
npm run typecheck      # tsc --noEmit
```

The deeper Chinese-language notes — vault layout and migrations, the keychain backends, the authorization state machine, the PDF text extraction caveats and the submission checklist — live in [README.zh-CN.md](README.zh-CN.md).

Two build details worth knowing:

- **`dist/styles.css` is assembled at build time** from `leaflet.css` (third-party, BSD-2-Clause) plus this repository's own `styles.css`. The plugin never injects a `<style>` element at runtime, which the Obsidian plugin guidelines do not allow.
- **Three dead code paths are removed from vendored dependencies at build time** by `scripts/patch-vendor.mjs` — see the comments there for exactly which ones and why each is provably unreachable. The build fails loudly if a dependency update invalidates one of those patches.
- **The release gate checks the built artifact, not just the source.** `npm run preflight` fails if `dist/main.js` contains `createElement("script")`, `eval` or `new Function`, so a future dependency update cannot quietly reintroduce them.

## Troubleshooting

**"This plugin needs an activation code."** Open Settings → OneBreath OS → Authorization and paste your code. If the code is rejected, the plugin shows the reason (rejected by the server versus could not be verified).

**The Cycle tools are missing from the sidebar.** That is expected without an activation code; they are hidden rather than shown-and-refused.

**Nothing happens after I install an update.** Reload the app (`Cmd/Ctrl+P` → *Reload app*). The plugin's data lives in your vault and is never touched by an update.
