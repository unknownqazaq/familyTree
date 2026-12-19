/**
 * pillMeasure.js — real text widths for tree pills via an offscreen canvas,
 * using the pill fonts from PILL and the app font family (--font).
 */
import { PILL } from './treeLayout.js'

/**
 * FontFaceSet.load only fetches faces whose unicode-range covers the given
 * text (default: a space, i.e. Latin), so pass Latin, Cyrillic and Kazakh letters.
 */
export const FONT_SAMPLE = 'Aa Аа Әә Ғғ Ққ Ңң Өө Ұұ Үү Һһ Іі 0123'

/** Canvas font strings for each pill text role. */
export function pillFonts(family) {
  return {
    label: `${PILL.fontWeight} ${PILL.fontSize}px ${family}`,
    count: `${PILL.countFontWeight} ${PILL.countFontSize}px ${family}`,
    badge: `${PILL.badgeFontWeight} ${PILL.badgeFontSize}px ${family}`,
  }
}

/**
 * @param {Document} [doc]
 * @returns {null | {
 *   measureText: (text: string, role?: 'label'|'count'|'badge') => number,
 *   ready: Promise<void>,
 * }} null without a 2d canvas. `ready` resolves once the fonts are loaded
 *   (cache cleared then: earlier widths may have used a fallback font).
 */
export function createPillMeasure(doc = globalThis.document) {
  const ctx = doc?.createElement?.('canvas')?.getContext?.('2d')
  if (!ctx) return null

  const view = doc.defaultView ?? globalThis
  const family =
    view.getComputedStyle?.(doc.documentElement)?.getPropertyValue('--font')?.trim() || 'system-ui, sans-serif'
  const fonts = pillFonts(family)
  const cache = new Map()

  function measureText(text, role = 'label') {
    const key = `${role}\u0000${text}`
    let w = cache.get(key)
    if (w === undefined) {
      ctx.font = fonts[role]
      w = ctx.measureText(text).width
      cache.set(key, w)
    }
    return w
  }

  const load = doc.fonts?.load?.bind(doc.fonts)
  const ready = (load ? Promise.all(Object.values(fonts).map((f) => load(f, FONT_SAMPLE))) : Promise.resolve())
    .catch(() => {})
    .then(() => {
      cache.clear()
    })

  return { measureText, ready }
}
