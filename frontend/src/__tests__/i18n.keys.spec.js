import { describe, it, expect } from 'vitest'
import { messages } from '../i18n/index.js'
import { flattenKeys } from '../i18n/keys.js'

describe('i18n key parity', () => {
  it('flattenKeys returns dotted paths', () => {
    expect(flattenKeys({ a: { b: 'x', c: { d: 'y' } }, e: 'z' }).sort()).toEqual(['a.b', 'a.c.d', 'e'])
  })

  it('en, ru, kk have identical key sets', () => {
    const en = flattenKeys(messages.en).sort()
    expect(flattenKeys(messages.ru).sort()).toEqual(en)
    expect(flattenKeys(messages.kk).sort()).toEqual(en)
  })
})
