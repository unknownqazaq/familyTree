/**
 * kinship.js
 *
 * Pure kinship terms from a `computeRelation` result (kind 'ancestor' | 'common'),
 * the two people's genders and whether they share a mother.
 * Keys are relative to the `kin.` i18n section.
 */

/** 'm' | 'f'. Legacy records without gender: wives are 'f', others 'm'. */
export function genderOf(person) {
  const g = person?.gender
  if (g === 'm' || g === 'f') return g
  return person?.kind === 'wife' ? 'f' : 'm'
}

const g1 = (g) => (g === 'f' ? 'f' : 'm')

/**
 * @returns {null
 *   | { shape: 'both', key: string, n?: number }
 *   | { shape: 'pair', keyA: string, keyB: string, n?: number }}
 */
export function kinship({ kind, distance, ancestor, downA, downB, genderA, genderB, sameMother } = {}) {
  const gA = g1(genderA)
  const gB = g1(genderB)

  if (kind === 'ancestor') {
    const n = distance
    if (!(n >= 1)) return null
    const upKey = n <= 3 ? `up.${n}` : 'up.far'
    const downKey = n <= 4 ? `down.${n}.` : 'down.far.'
    const aIsAnc = ancestor === 'a'
    const res = {
      shape: 'pair',
      keyA: aIsAnc ? upKey : downKey + gA,
      keyB: aIsAnc ? downKey + gB : upKey,
    }
    if (n >= 4) res.n = n
    return res
  }

  if (kind !== 'common' || !(downA >= 1) || !(downB >= 1)) return null

  if (downA === downB) {
    const n = downA
    const combo = gA === 'm' && gB === 'm' ? 'mm' : gA === 'f' && gB === 'f' ? 'ff' : 'mf'
    if (n === 1) return { shape: 'both', key: `${sameMother === false ? 'halfSiblings' : 'siblings'}.${combo}` }
    if (n <= 4) return { shape: 'both', key: `cousins.${n}.${combo}` }
    return { shape: 'both', key: 'cousinsFar', n }
  }

  const aOlder = downA < downB
  const min = Math.min(downA, downB)
  const diff = Math.abs(downA - downB)
  const gElder = aOlder ? gA : gB
  const gYounger = aOlder ? gB : gA
  let elder
  let younger
  if (min === 1 && diff === 1) {
    elder = `uncle.${gElder}`
    younger = `nephew.${gYounger}`
  } else if (min === 1 && diff === 2) {
    elder = `greatUncle.${gElder}`
    younger = `greatNephew.${gYounger}`
  } else if ((min === 2 || min === 3) && diff === 1) {
    elder = `cousinUncle.${min}.${gElder}`
    younger = `cousinNephew.${min}.${gYounger}`
  } else {
    return null
  }
  return aOlder
    ? { shape: 'pair', keyA: elder, keyB: younger }
    : { shape: 'pair', keyA: younger, keyB: elder }
}

/** 'within' (<= 7 generations on both sides) | 'beyond' | null (not a common-ancestor relation). */
export function jetiAta({ kind, downA, downB } = {}) {
  if (kind !== 'common') return null
  return downA <= 7 && downB <= 7 ? 'within' : 'beyond'
}

/** Final phrase for a `kinship()` result, or null. `t` is vue-i18n's t. */
// RelationPage's `kin` computed builds the same phrase with bold-name slots: keep the two in sync.
export function kinshipText(t, result, nameA, nameB) {
  if (!result) return null
  const params = kinTermParams(t, result)
  if (result.shape === 'both') {
    return t('kin.both', { a: nameA, b: nameB, term: t(`kin.${result.key}`, params) })
  }
  return t('kin.pair', {
    a: nameA,
    b: nameB,
    termA: t(`kin.${result.keyA}`, params),
    termB: t(`kin.${result.keyB}`, params),
  })
}

/**
 * Params for a term: `n`, plus `gens` (the pluralised «21 колено» / «21 буын»
 * from `plural.generations`) for the far terms.
 */
export function kinTermParams(t, result) {
  const n = result?.n
  return n == null ? {} : { n, gens: t('plural.generations', n) }
}
