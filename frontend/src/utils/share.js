/**
 * share.js — share a link: the system share sheet on phones, else copy it.
 */

/**
 * @param {string} url
 * @param {string} title
 * @param {Navigator|object} [nav]
 * @param {{ preferShare?: boolean }} [options] preferShare: use navigator.share
 *   when available (phones); otherwise the link is copied to the clipboard
 * @returns {Promise<'shared'|'copied'|'cancelled'|'failed'>} 'cancelled' when
 *   the user dismisses the share sheet
 */
export async function shareLink(url, title, nav = globalThis.navigator, { preferShare = false } = {}) {
  if (preferShare && typeof nav?.share === 'function') {
    try {
      await nav.share({ url, title })
      return 'shared'
    } catch (e) {
      return e?.name === 'AbortError' ? 'cancelled' : 'failed'
    }
  }
  if (typeof nav?.clipboard?.writeText === 'function') {
    try {
      await nav.clipboard.writeText(url)
      return 'copied'
    } catch {
      return 'failed'
    }
  }
  return 'failed'
}
