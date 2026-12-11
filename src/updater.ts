import { Notice, requestUrl } from 'obsidian'
import { t } from './i18n'
import type FreedivingOsPlugin from './main'

export type FoReleaseInfo = {
  version: string
  notes?: string
  url?: string
}

export type FoUpdateState =
  | { kind: 'idle'; message: string }
  | { kind: 'checking'; message: string }
  | { kind: 'current'; message: string }
  | { kind: 'available'; message: string; release: FoReleaseInfo }
  | { kind: 'error'; message: string }

type Listener = (state: FoUpdateState) => void

/** Semver-ish compare: 0.4.7 < 0.5.0 ; ignores leading v. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .map((p) => {
        const n = Number.parseInt(p, 10)
        return Number.isFinite(n) ? n : 0
      })
  const aa = parse(a)
  const bb = parse(b)
  const len = Math.max(aa.length, bb.length)
  for (let i = 0; i < len; i++) {
    const x = aa[i] ?? 0
    const y = bb[i] ?? 0
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

/**
 * One feed → one `availableRelease` → Notice + 更新 tab + post-check UI.
 * Never show a Notice version that differs from `availableRelease.version`.
 */
export class FoUpdater {
  state: FoUpdateState = { kind: 'idle', message: '尚未检查更新' }
  private listeners = new Set<Listener>()
  private notice: Notice | null = null
  /** Canonical newer release — ONLY source for Notice + 更新 tab. */
  private available: FoReleaseInfo | null = null

  constructor(private plugin: FreedivingOsPlugin) {}

  get runningVersion(): string {
    return this.plugin.manifest.version
  }

  /** Single source for Notice + 更新 tab + post-check display. */
  get availableRelease(): FoReleaseInfo | null {
    return this.available
  }

  /** Version string Notice / banner must both show (or null). */
  get availableVersion(): string | null {
    return this.available?.version ?? null
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.state)
    return () => this.listeners.delete(fn)
  }

  private setState(next: FoUpdateState) {
    this.state = next
    for (const fn of [...this.listeners]) {
      try {
        fn(next)
      } catch {
        /* ignore */
      }
    }
  }

  private setAvailable(release: FoReleaseInfo | null) {
    this.available = release
      ? {
          version: String(release.version).trim(),
          notes: release.notes || '',
          url: release.url,
        }
      : null
  }

  hideNotice(): void {
    this.notice?.hide()
    this.notice = null
  }

  /**
   * Force floating Notice to match `availableRelease` exactly.
   * Hides Notice when nothing is available.
   */
  syncNotice(opts?: { force?: boolean }): Notice | null {
    const ver = this.availableVersion
    if (!ver || !this.plugin.data.updateNotify) {
      this.hideNotice()
      return null
    }
    const root =
      (this.notice as { messageEl?: HTMLElement; noticeEl?: HTMLElement } | null)
        ?.messageEl ||
      (this.notice as { noticeEl?: HTMLElement } | null)?.noticeEl
    const existing = root?.querySelector(
      '.fo-update-notice__text',
    ) as HTMLElement | null
    if (
      !opts?.force &&
      existing?.dataset.foAvailVersion === ver &&
      existing.textContent?.includes(ver)
    ) {
      return this.notice
    }
    return this.showUpdateNotice()
  }

  /** Daily auto-check after load (一息 scheduleUpdateNotice). */
  scheduleAutoCheck(): void {
    if (!this.plugin.data.updateNotify) return
    const run = () => {
      void this.check({ silentCurrent: true, showNotice: true }).catch(() => {})
    }
    this.plugin.registerInterval(window.setTimeout(run, 2500) as unknown as number)
  }

  async check(opts?: {
    showNotice?: boolean
    silentCurrent?: boolean
  }): Promise<FoReleaseInfo | null> {
    // Drop any stale Notice before/during check so it can't outlive a new result
    this.hideNotice()
    this.setState({ kind: 'checking', message: '正在检查更新…' })
    try {
      const release = await this.fetchLatest()
      const installed = this.runningVersion
      if (!release?.version) {
        await this.clearAvailable()
        this.setState({ kind: 'current', message: '已是最新版本' })
        this.syncNotice()
        return null
      }
      if (compareVersions(release.version, installed) <= 0) {
        await this.clearAvailable()
        this.setState({
          kind: 'current',
          message: `已是最新版本（${installed}）`,
        })
        this.syncNotice()
        return null
      }

      // One release object → persist → state → Notice (same version everywhere)
      this.setAvailable(release)
      const canon = this.available!
      this.plugin.data.updateAvailable = {
        version: canon.version,
        notes: canon.notes || '',
        checkedOn: new Date().toISOString().slice(0, 10),
      }
      await this.plugin.saveSettings()

      this.setState({
        kind: 'available',
        message: `有新版本 ${canon.version}`,
        release: canon,
      })
      if (opts?.showNotice !== false) {
        this.syncNotice({ force: true })
      }
      return canon
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error || '检查失败')
      this.setState({ kind: 'error', message })
      if (!opts?.silentCurrent) new Notice(`检查更新失败：${message}`)
      return null
    }
  }

  /**
   * Notice text ALWAYS from `availableRelease.version` — never a passed-in
   * alternate. Marks DOM with data-fo-avail-version for alignment checks.
   */
  showUpdateNotice(): Notice | null {
    const release = this.available
    if (!release?.version) {
      this.hideNotice()
      return null
    }
    this.hideNotice()
    const doc = document
    const message = doc.createDocumentFragment()
    const text = doc.createElement('span')
    text.className = 'fo-update-notice__text'
    text.dataset.foAvailVersion = release.version
    text.textContent = t('updates.noticeNew', { ver: release.version })
    const go = doc.createElement('button')
    go.type = 'button'
    go.className = 'fo-update-notice__go'
    go.textContent = t('updates.goUpdate')
    message.append(text, go)
    const notice = new Notice(message, 0)
    this.notice = notice
    go.addEventListener('click', () => {
      notice.hide()
      this.plugin.openUpdateSettings()
    })
    return notice
  }

  /** Restore banner state from saved updateAvailable after reload. */
  hydrateFromData(): void {
    const avail = this.plugin.data.updateAvailable
    if (!avail?.version) {
      this.setAvailable(null)
      return
    }
    if (compareVersions(avail.version, this.runningVersion) <= 0) {
      void this.clearAvailable()
      return
    }
    this.setAvailable({ version: avail.version, notes: avail.notes })
    const canon = this.available!
    this.setState({
      kind: 'available',
      message: `有新版本 ${canon.version}`,
      release: canon,
    })
    // Do not show Notice on hydrate — next check/syncNotice owns the toast
  }

  private async clearAvailable() {
    this.setAvailable(null)
    this.plugin.data.updateAvailable = null
    await this.plugin.saveSettings()
  }

  /**
   * One feed source per check:
   * 1) plugin-dir `update-feed.json`
   * 2) else optional `updateFeedUrl`
   * 3) else treat as current (= installed)
   */
  private async fetchLatest(): Promise<FoReleaseInfo | null> {
    const dir = this.plugin.manifest.dir
    if (dir) {
      try {
        const raw = await this.plugin.app.vault.adapter.read(
          `${dir}/update-feed.json`,
        )
        const parsed = JSON.parse(raw) as FoReleaseInfo
        if (parsed?.version) {
          return {
            version: String(parsed.version).trim(),
            notes: parsed.notes,
            url: parsed.url,
          }
        }
      } catch {
        /* no local feed */
      }
    }

    const url = this.plugin.data.updateFeedUrl?.trim()
    if (url) {
      const res = await requestUrl({ url, throw: false })
      if (res.status >= 200 && res.status < 300) {
        const parsed = res.json as FoReleaseInfo
        if (parsed?.version) {
          return {
            version: String(parsed.version).trim(),
            notes: parsed.notes,
            url: parsed.url,
          }
        }
      } else {
        throw new Error(`远程检查 HTTP ${res.status}`)
      }
    }

    return { version: this.runningVersion }
  }
}
