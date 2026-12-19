import { describe, it, expect, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import i18n from '../i18n'

const t = (key, n) => i18n.global.t(key, n)
const setLoc = (l) => { i18n.global.locale.value = l }

describe('plural rules', () => {
  afterEach(() => setLoc('ru'))

  it('ru generations', () => {
    setLoc('ru')
    const exp = { 1: '1 колено', 2: '2 колена', 5: '5 колен', 11: '11 колен', 21: '21 колено', 22: '22 колена' }
    for (const [n, s] of Object.entries(exp)) expect(t('plural.generations', Number(n))).toBe(s)
  })
  it('ru recordsFound', () => {
    setLoc('ru')
    expect(t('search.recordsFound', 2)).toBe('2 записи найдено')
    expect(t('search.recordsFound', 5)).toBe('5 записей найдено')
  })
  it('en generations', () => {
    setLoc('en')
    expect(t('plural.generations', 1)).toBe('1 generation')
    expect(t('plural.generations', 3)).toBe('3 generations')
  })
  it('kk generations', () => {
    setLoc('kk')
    expect(t('plural.generations', 3)).toBe('3 буын')
  })
  it('PersonForm has no locale branches', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../components/PersonForm.vue'), 'utf8')
    expect(src).not.toMatch(/isRu|isKk/)
  })
})
