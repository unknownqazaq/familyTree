import { describe, it, expect, vi } from 'vitest'
import { shareLink } from '../utils/share.js'

const URL = 'https://tree.example/tree/6'
const TITLE = 'Сақаба'

describe('shareLink', () => {
  it('uses the native share sheet when available', async () => {
    const nav = { share: vi.fn().mockResolvedValue() }
    await expect(shareLink(URL, TITLE, nav)).resolves.toBe('shared')
    expect(nav.share).toHaveBeenCalledWith({ url: URL, title: TITLE })
  })

  it('returns failed when the share sheet rejects (e.g. user cancels)', async () => {
    const nav = { share: vi.fn().mockRejectedValue(new DOMException('cancel', 'AbortError')) }
    await expect(shareLink(URL, TITLE, nav)).resolves.toBe('failed')
  })

  it('copies the url when there is no share sheet', async () => {
    const nav = { clipboard: { writeText: vi.fn().mockResolvedValue() } }
    await expect(shareLink(URL, TITLE, nav)).resolves.toBe('copied')
    expect(nav.clipboard.writeText).toHaveBeenCalledWith(URL)
  })

  it('returns failed when the clipboard write rejects', async () => {
    const nav = { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } }
    await expect(shareLink(URL, TITLE, nav)).resolves.toBe('failed')
  })

  it('returns failed with neither share nor clipboard', async () => {
    await expect(shareLink(URL, TITLE, {})).resolves.toBe('failed')
  })
})
