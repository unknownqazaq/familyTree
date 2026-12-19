import { describe, it, expect, vi } from 'vitest'
import { shareLink } from '../utils/share.js'

const URL = 'https://tree.example/tree/6'
const TITLE = 'Сақаба'
const PHONE = { preferShare: true }
const both = () => ({ share: vi.fn().mockResolvedValue(), clipboard: { writeText: vi.fn().mockResolvedValue() } })

describe('shareLink on desktop (default)', () => {
  it('copies even when a share sheet exists', async () => {
    const nav = both()
    await expect(shareLink(URL, TITLE, nav)).resolves.toBe('copied')
    expect(nav.clipboard.writeText).toHaveBeenCalledWith(URL)
    expect(nav.share).not.toHaveBeenCalled()
  })

  it('returns failed when the clipboard write rejects', async () => {
    const nav = { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } }
    await expect(shareLink(URL, TITLE, nav)).resolves.toBe('failed')
  })

  it('returns failed with no clipboard', async () => {
    await expect(shareLink(URL, TITLE, { share: vi.fn() })).resolves.toBe('failed')
  })
})

describe('shareLink on a phone (preferShare)', () => {
  it('uses the system share sheet', async () => {
    const nav = both()
    await expect(shareLink(URL, TITLE, nav, PHONE)).resolves.toBe('shared')
    expect(nav.share).toHaveBeenCalledWith({ url: URL, title: TITLE })
    expect(nav.clipboard.writeText).not.toHaveBeenCalled()
  })

  it('returns cancelled when the user dismisses the sheet (AbortError)', async () => {
    const nav = both()
    nav.share.mockRejectedValue(new DOMException('cancel', 'AbortError'))
    await expect(shareLink(URL, TITLE, nav, PHONE)).resolves.toBe('cancelled')
  })

  it('returns failed on any other share error', async () => {
    const nav = both()
    nav.share.mockRejectedValue(new DOMException('nope', 'NotAllowedError'))
    await expect(shareLink(URL, TITLE, nav, PHONE)).resolves.toBe('failed')
  })

  it('copies when the phone has no share sheet', async () => {
    const nav = { clipboard: { writeText: vi.fn().mockResolvedValue() } }
    await expect(shareLink(URL, TITLE, nav, PHONE)).resolves.toBe('copied')
  })
})

describe('shareLink without any API', () => {
  it('returns failed', async () => {
    await expect(shareLink(URL, TITLE, {})).resolves.toBe('failed')
    await expect(shareLink(URL, TITLE, {}, PHONE)).resolves.toBe('failed')
  })
})
