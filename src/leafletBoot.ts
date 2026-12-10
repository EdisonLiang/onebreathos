/**
 * Bundled Leaflet for Obsidian — no CDN.
 * Imperative tile hardening beats Obsidian `img { max-width: 100% }`.
 */
import L from 'leaflet'
import leafletCss from 'leaflet/dist/leaflet.css'

const TILE_FIX = `
/* OneBreath·OS Leaflet tile fix — must win over Obsidian img{max-width:100%} */
.leaflet-container img.leaflet-tile,
.leaflet-container .leaflet-tile,
.leaflet-tile-pane img,
.leaflet-tile-container img,
img.leaflet-tile {
  max-width: none !important;
  max-height: none !important;
  width: 256px !important;
  height: 256px !important;
  min-width: 256px !important;
  min-height: 256px !important;
  padding: 0 !important;
  margin: 0 !important;
  border: none !important;
  box-sizing: content-box !important;
}
.fo-dive-location-map .leaflet-container {
  position: absolute !important;
  inset: 0 !important;
  width: auto !important;
  height: auto !important;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  background: #dfe8df !important;
}
`

let cssReady = false

export function ensureLeafletCss(): void {
  if (cssReady && document.querySelector('style[data-fo-leaflet-bundled]')) return
  let el = document.querySelector(
    'style[data-fo-leaflet-bundled]',
  ) as HTMLStyleElement | null
  if (!el) {
    el = document.createElement('style')
    el.setAttribute('data-fo-leaflet-bundled', '1')
    document.head.appendChild(el)
  }
  // Append at end of head so we load after Obsidian/theme sheets
  el.textContent = `${leafletCss}\n${TILE_FIX}`
  document.head.appendChild(el)
  cssReady = true
}

/** Force each tile img to 256×256 ignoring Obsidian max-width. */
export function hardenTileImage(img: HTMLElement): void {
  img.style.setProperty('max-width', 'none', 'important')
  img.style.setProperty('max-height', 'none', 'important')
  img.style.setProperty('width', '256px', 'important')
  img.style.setProperty('height', '256px', 'important')
  img.style.setProperty('min-width', '256px', 'important')
  img.style.setProperty('min-height', '256px', 'important')
  img.style.setProperty('padding', '0', 'important')
  img.style.setProperty('margin', '0', 'important')
  img.style.setProperty('border', '0', 'important')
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
  ensureLeafletCss()
  // Fix default marker icons when bundling (webpack/esbuild path issue)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (L.Icon.Default.prototype as any)._getIconUrl
  L.Icon.Default.mergeOptions({
    iconRetinaUrl:
      'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
    iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
    shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  })
  return L
}

export { L }
