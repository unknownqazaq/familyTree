/**
 * Every literal t('a.b') key used in the source exists in the English
 * messages (key parity across locales is checked in i18n.keys.spec.js).
 */
import { describe, expect, it } from 'vitest'
import { messages } from '../i18n/index.js'
import { flattenKeys } from '../i18n/keys.js'

const sources = import.meta.glob(['../**/*.vue', '../**/*.js', '!../__tests__/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

describe('i18n keys used in the source', () => {
  it('all exist in en', () => {
    const known = new Set(flattenKeys(messages.en))
    const missing = []
    for (const [file, text] of Object.entries(sources)) {
      for (const m of text.matchAll(/\bt\(\s*'([a-zA-Z][\w]*(?:\.[\w]+)+)'/g)) {
        if (!known.has(m[1])) missing.push(`${file}: ${m[1]}`)
      }
    }
    expect(missing).toEqual([])
  })
})
