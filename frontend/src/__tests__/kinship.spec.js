import { describe, it, expect } from 'vitest'
import { genderOf, kinship, jetiAta, kinshipText } from '../utils/kinship'
import appI18n, { messages } from '../i18n/index'
import { createI18n } from 'vue-i18n'

const base = { genderA: 'm', genderB: 'm', sameMother: null }
const common = (downA, downB, extra = {}) => ({ kind: 'common', downA, downB, ...base, ...extra })

describe('genderOf', () => {
  it('uses explicit gender', () => {
    expect(genderOf({ gender: 'f' })).toBe('f')
    expect(genderOf({ gender: 'm', kind: 'wife' })).toBe('m')
  })
  it('legacy records without gender: wife -> f, else m', () => {
    expect(genderOf({ kind: 'wife' })).toBe('f')
    expect(genderOf({})).toBe('m')
    expect(genderOf({ gender: 'x' })).toBe('m')
    expect(genderOf(null)).toBe('m')
  })
})

describe('kinship: ancestor', () => {
  it('A is ancestor', () => {
    expect(kinship({ kind: 'ancestor', ancestor: 'a', distance: 1, genderA: 'm', genderB: 'f' })).toEqual({
      shape: 'pair', keyA: 'up.1', keyB: 'down.1.f',
    })
  })
  it('B is ancestor', () => {
    expect(kinship({ kind: 'ancestor', ancestor: 'b', distance: 2, genderA: 'f', genderB: 'm' })).toEqual({
      shape: 'pair', keyA: 'down.2.f', keyB: 'up.2',
    })
  })
  it('distance 3 and 4', () => {
    expect(kinship({ kind: 'ancestor', ancestor: 'a', distance: 3, genderB: 'm' })).toMatchObject({ keyA: 'up.3', keyB: 'down.3.m' })
    expect(kinship({ kind: 'ancestor', ancestor: 'a', distance: 4, genderB: 'm' })).toMatchObject({ keyA: 'up.far', keyB: 'down.4.m', n: 4 })
  })
  it('far', () => {
    expect(kinship({ kind: 'ancestor', ancestor: 'a', distance: 5, genderB: 'f' })).toEqual({
      shape: 'pair', keyA: 'up.far', keyB: 'down.far.f', n: 5,
    })
  })
})

describe('kinship: siblings and cousins', () => {
  it('siblings by gender combos', () => {
    expect(kinship(common(1, 1))).toEqual({ shape: 'both', key: 'siblings.mm' })
    expect(kinship(common(1, 1, { genderA: 'f', genderB: 'f' }))).toEqual({ shape: 'both', key: 'siblings.ff' })
    expect(kinship(common(1, 1, { genderB: 'f' }))).toEqual({ shape: 'both', key: 'siblings.mf' })
    expect(kinship(common(1, 1, { genderA: 'f' }))).toEqual({ shape: 'both', key: 'siblings.mf' })
  })
  it('half siblings only when sameMother === false', () => {
    expect(kinship(common(1, 1, { sameMother: false }))).toEqual({ shape: 'both', key: 'halfSiblings.mm' })
    expect(kinship(common(1, 1, { sameMother: true })).key).toBe('siblings.mm')
  })
  it('unknown mothers (null/undefined) -> plain siblings, not half', () => {
    expect(kinship(common(1, 1, { sameMother: null })).key).toBe('siblings.mm')
    expect(kinship({ kind: 'common', downA: 1, downB: 1, genderA: 'm', genderB: 'm' }).key).toBe('siblings.mm')
  })
  it('cousins 2..4', () => {
    expect(kinship(common(2, 2))).toEqual({ shape: 'both', key: 'cousins.2.mm' })
    expect(kinship(common(3, 3, { genderB: 'f' })).key).toBe('cousins.3.mf')
    expect(kinship(common(4, 4, { genderA: 'f', genderB: 'f' })).key).toBe('cousins.4.ff')
  })
  it('cousins far n>=5', () => {
    expect(kinship(common(5, 5))).toEqual({ shape: 'both', key: 'cousinsFar', n: 5 })
    expect(kinship(common(9, 9)).n).toBe(9)
  })
})

describe('kinship: uncle / nephew', () => {
  it('uncle (A older)', () => {
    expect(kinship(common(1, 2, { genderA: 'f' }))).toEqual({ shape: 'pair', keyA: 'uncle.f', keyB: 'nephew.m' })
  })
  it('B is the uncle', () => {
    expect(kinship(common(2, 1, { genderB: 'm', genderA: 'f' }))).toEqual({ shape: 'pair', keyA: 'nephew.f', keyB: 'uncle.m' })
  })
  it('great uncle', () => {
    expect(kinship(common(1, 3, { genderB: 'f' }))).toEqual({ shape: 'pair', keyA: 'greatUncle.m', keyB: 'greatNephew.f' })
    expect(kinship(common(3, 1))).toEqual({ shape: 'pair', keyA: 'greatNephew.m', keyB: 'greatUncle.m' })
  })
  it('cousin uncle/nephew 2..3', () => {
    expect(kinship(common(2, 3))).toEqual({ shape: 'pair', keyA: 'cousinUncle.2.m', keyB: 'cousinNephew.2.m' })
    expect(kinship(common(4, 3, { genderB: 'f' }))).toEqual({ shape: 'pair', keyA: 'cousinNephew.3.m', keyB: 'cousinUncle.3.f' })
  })
  it('undefined cells -> null', () => {
    expect(kinship(common(1, 4))).toBeNull()
    expect(kinship(common(4, 5))).toBeNull()
    expect(kinship(common(2, 4))).toBeNull()
    expect(kinship({ kind: 'same' })).toBeNull()
    expect(kinship({ kind: 'none' })).toBeNull()
  })
  it('very distant kin: fallback term, no crash', () => {
    expect(kinship(common(12, 9))).toBeNull()
    expect(kinship({ kind: 'ancestor', ancestor: 'b', distance: 40, genderA: 'm' })).toMatchObject({ keyB: 'up.far', n: 40 })
    expect(kinship(common(12, 12))).toMatchObject({ key: 'cousinsFar', n: 12 })
  })
})

describe('jetiAta', () => {
  it('7/7 within, 7/8 beyond, 1/1 within', () => {
    expect(jetiAta({ kind: 'common', downA: 7, downB: 7 })).toBe('within')
    expect(jetiAta({ kind: 'common', downA: 7, downB: 8 })).toBe('beyond')
    expect(jetiAta({ kind: 'common', downA: 1, downB: 1 })).toBe('within')
    expect(jetiAta({ kind: 'common', downA: 12, downB: 9 })).toBe('beyond')
  })
  it('null for non-common', () => {
    expect(jetiAta({ kind: 'ancestor', distance: 2 })).toBeNull()
    expect(jetiAta({ kind: 'same' })).toBeNull()
    expect(jetiAta({ kind: 'none' })).toBeNull()
  })
})

describe('kinshipText', () => {
  const mk = (locale) => createI18n({
      legacy: false,
      locale,
      fallbackLocale: false,
      missingWarn: false,
      fallbackWarn: false,
      messages,
      pluralRules: appI18n.global.pluralRules,
    }).global.t
  const phrase = (loc, res) => kinshipText(mk(loc), res, 'Аян', 'Бек')

  it('both: ru/kk/en', () => {
    const r = kinship(common(1, 1))
    expect(phrase('ru', r)).toBe('Аян и Бек — братья')
    expect(phrase('kk', r)).toBe('Аян және Бек — туған бауырлар')
    expect(phrase('en', r)).toBe('Аян and Бек are brothers')
  })
  it('pair: ru/kk/en', () => {
    const r = kinship(common(1, 2, { genderA: 'm', genderB: 'f' }))
    expect(phrase('ru', r)).toBe('Аян — дядя, Бек — племянница')
    expect(phrase('kk', r)).toBe('Аян — әкесінің бауыры, Бек — бауырының қызы')
    expect(phrase('en', r)).toBe('Аян is the uncle, Бек the niece')
  })
  it('n interpolation', () => {
    const r = kinship({ kind: 'ancestor', ancestor: 'a', distance: 6, genderB: 'm' })
    expect(phrase('ru', r)).toBe('Аян — предок в 6-м колене, Бек — потомок в 6-м колене')
    expect(phrase('kk', r)).toBe('Аян — 6 буын жоғарыдағы ата, Бек — 6 буын төмендегі ұрпақ')
    expect(phrase('en', r)).toBe('Аян is the ancestor 6 generations up, Бек the descendant 6 generations down')
    const c = kinship(common(6, 6))
    expect(phrase('ru', c)).toBe('Аян и Бек — дальняя родня: общий предок 6 колен назад')
    expect(phrase('kk', c)).toBe('Аян және Бек — 6 буын жоғарыдағы атадан қосылатын ағайын')
  })
  it('far terms use plural.generations: 21 колено, not 21 колен', () => {
    const c = kinship(common(21, 21))
    expect(phrase('ru', c)).toBe('Аян и Бек — дальняя родня: общий предок 21 колено назад')
    expect(phrase('kk', c)).toBe('Аян және Бек — 21 буын жоғарыдағы атадан қосылатын ағайын')
    expect(phrase('en', c)).toBe('Аян and Бек are distant kin: common ancestor 21 generations back')
    expect(phrase('ru', kinship(common(22, 22)))).toBe('Аян и Бек — дальняя родня: общий предок 22 колена назад')
    const up = kinship({ kind: 'ancestor', ancestor: 'b', distance: 21, genderA: 'f' })
    expect(phrase('kk', up)).toBe('Аян — 21 буын төмендегі ұрпақ, Бек — 21 буын жоғарыдағы ата')
    expect(phrase('ru', up)).toBe('Аян — потомок в 21-м колене, Бек — предок в 21-м колене')
  })
  it('half siblings / cousins render', () => {
    expect(phrase('ru', kinship(common(1, 1, { sameMother: false, genderB: 'f' })))).toBe('Аян и Бек — единокровные брат и сестра')
    expect(phrase('kk', kinship(common(2, 2)))).toBe('Аян және Бек — немере ағайын')
    expect(phrase('en', kinship(common(4, 4)))).toBe('Аян and Бек are third cousins')
  })
  it('null -> null; jeti strings exist in all locales', () => {
    expect(kinshipText(mk('ru'), null, 'a', 'b')).toBeNull()
    for (const loc of ['ru', 'kk', 'en']) {
      expect(mk(loc)('kin.jeti.within')).not.toBe('kin.jeti.within')
      expect(mk(loc)('kin.jeti.beyond')).not.toBe('kin.jeti.beyond')
    }
  })
  it('every kinship key resolves in every locale', () => {
    const results = []
    for (const [a, b] of [[1,1],[2,2],[3,3],[4,4],[5,5],[1,2],[1,3],[2,3],[3,4]])
      for (const gA of ['m','f']) for (const gB of ['m','f'])
        for (const sm of [null, false]) results.push(kinship(common(a, b, { genderA: gA, genderB: gB, sameMother: sm })))
    for (const d of [1,2,3,4,5,9]) for (const g of ['m','f'])
      for (const anc of ['a','b']) results.push(kinship({ kind: 'ancestor', ancestor: anc, distance: d, genderA: g, genderB: g }))
    for (const loc of ['ru','kk','en']) {
      const t = mk(loc)
      for (const r of results) {
        const text = kinshipText(t, r, 'A', 'B')
        expect(text, JSON.stringify(r)).toBeTruthy()
        expect(text).not.toMatch(/kin\.|\{|\}/)
      }
    }
  })
})
