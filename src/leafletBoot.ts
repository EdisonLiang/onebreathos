/**
 * Bundled Leaflet for Obsidian — no CDN.
 * Imperative tile hardening beats Obsidian `img { max-width: 100% }`.
 *
 * Leaflet 的样式表不再运行时注入 <style>：Obsidian 的插件规范不允许插件自己
 * 往 <head> 里塞样式（社区目录的自动审核会判 no-forbidden-elements）。现在改为
 * 构建时把 leaflet.css 拼进插件自己的 styles.css（见 esbuild.config.mjs）。
 */
import L from 'leaflet'

/** Force each tile img to 256×256 ignoring Obsidian max-width. */
export function hardenTileImage(img: HTMLElement): void {
  // 样式写在 styles.css 的 .leaflet-tile.fo-leaflet-hardened-tile 里
  // （多带一层 .leaflet-tile 提高特异性，顶得过 Obsidian 全局的 img{max-width:100%}；
  //  不用 !important —— 社区目录的 CSS 审核会把它算成警告）。
  img.addClass('fo-leaflet-hardened-tile')
}

export function hardenAllTiles(root: ParentNode): void {
  root.querySelectorAll('img.leaflet-tile, .leaflet-tile-pane img').forEach((n) => {
    hardenTileImage(n as HTMLElement)
  })
}

export type FoLeafletMap = L.Map

/** Bind tileload + MutationObserver so late Obsidian CSS cannot shrink tiles. */
export function bindTileHardening(map: L.Map): () => void {
  const container = map.getContainer()
  const onTile = (e: L.TileEvent) => {
    if (e.tile) hardenTileImage(e.tile)
  }
  map.on('tileload', onTile)
  map.on('tileloadstart', onTile)
  hardenAllTiles(container)
  const mo =
    typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => hardenAllTiles(container))
      : null
  mo?.observe(container, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class', 'width', 'height'],
  })
  return () => {
    map.off('tileload', onTile)
    map.off('tileloadstart', onTile)
    mo?.disconnect()
  }
}

export function getLeaflet(): typeof L {
  // Fix default marker icons when bundling (webpack/esbuild path issue)
  const proto = L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown }
  delete proto._getIconUrl
  L.Icon.Default.mergeOptions({
    iconRetinaUrl:
      'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
    iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
    shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  })
  return L
}
