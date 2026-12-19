/**
 * share.js — share a link via the system share sheet, else copy it.
 */

/**
 * @param {string} url
 * @param {string} title
 * @param {Navigator|object} [nav]
 * @returns {Promise<'shared'|'copied'|'failed'>} cancelling the share sheet counts as 'failed'
 */
export async function shareLink(url, title, nav = globalThis.navigator) {
  if (typeof nav?.share === 'function') {
    try {
      await nav.share({ url, title })
      return 'shared'
    } catch {
      return 'failed'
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
