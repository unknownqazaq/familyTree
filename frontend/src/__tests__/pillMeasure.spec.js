import { describe, expect, it, vi } from 'vitest'
import { createPillMeasure, FONT_SAMPLE, pillFonts } from '../utils/pillMeasure.js'

function fakeDoc({ ctx = true, fonts } = {}) {
  const context = {
    font: '',
    measureText: vi.fn(function measureText(text) {
      return { width: text.length * (this.font.startsWith('600 13px') ? 8 : 6) }
    }),
  }
  return {
    context,
    documentElement: {},
    defaultView: { getComputedStyle: () => ({ getPropertyValue: () => " 'Golos Text', system-ui, sans-serif" }) },
    createElement: vi.fn(() => ({ getContext: () => (ctx ? context : null) })),
    fonts,
  }
}

describe('pillFonts', () => {
  it('builds canvas fonts from PILL and the --font family', () => {
    expect(pillFonts("'Golos Text', sans-serif")).toEqual({
      label: "600 13px 'Golos Text', sans-serif",
      count: "600 12px 'Golos Text', sans-serif",
      badge: "600 10px 'Golos Text', sans-serif",
    })
  })
})

describe('createPillMeasure', () => {
  it('returns null without a 2d canvas', () => {
    expect(createPillMeasure(fakeDoc({ ctx: false }))).toBeNull()
  })

  it('measures with the role font from --font and caches results', () => {
    const doc = fakeDoc()
    const m = createPillMeasure(doc)
    expect(m.measureText('Алаш', 'label')).toBe(32)
    expect(m.measureText('Алаш', 'label')).toBe(32)
    expect(doc.context.measureText).toHaveBeenCalledTimes(1)
    expect(m.measureText('12', 'count')).toBe(12)
    expect(doc.context.font).toBe("600 12px 'Golos Text', system-ui, sans-serif")
  })

  it('ready resolves after the fonts load and clears the cache', async () => {
    let release
    const loaded = new Promise((r) => (release = r))
    const doc = fakeDoc({ fonts: { load: vi.fn(() => loaded) } })
    const m = createPillMeasure(doc)
    m.measureText('Алаш', 'label')
    expect(doc.fonts.load).toHaveBeenCalledWith("600 13px 'Golos Text', system-ui, sans-serif", FONT_SAMPLE)
    expect(FONT_SAMPLE).toMatch(/Ә/)
    release()
    await m.ready
    m.measureText('Алаш', 'label')
    expect(doc.context.measureText).toHaveBeenCalledTimes(2)
  })

  it('ready resolves even when font loading fails or is unsupported', async () => {
    await expect(createPillMeasure(fakeDoc()).ready).resolves.toBeUndefined()
    const failing = fakeDoc({ fonts: { load: () => Promise.reject(new Error('x')) } })
    await expect(createPillMeasure(failing).ready).resolves.toBeUndefined()
  })
})
