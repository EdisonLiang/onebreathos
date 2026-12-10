# OneBreath·OS（Obsidian）

Single-user training space. Left sidebar + main pane; Freediving paper colors. Projects, sessions, 课卡模版 (技巧点/考核点), feeling pool — Markdown notes.

**No coach/athlete roles** (Vue web may still have them).

## Enable

```
.obsidian/plugins/freediving-os/
```

1. Open vault **一息obsidian**
2. Community plugins → enable **OneBreath·OS**
3. Command **Open OneBreath·OS**

## Develop

```bash
npm install && npm run build
```

## Version / ship habit

**Bump `manifest.version` on every ship.** Settings「当前版本」reads `manifest.version` — if you forget the bump, the UI stays stuck on the old number.

Checklist before calling a change shipped:

1. Bump `manifest.json` → `version` (semver patch/minor as fits)
2. Keep `package.json` `version` in sync
3. Sync `update-feed.json` to the same real version (no demo-ahead)
4. `npm run build`
5. Confirm Settings → OneBreath·OS → Updates → **Installed version** shows the new number

Current: **0.5.9** · `update-feed.json` version must match installed `manifest.version`. Notice only when a true newer feed exists.
