/**
 * personMeta.js — the one-line «отец — X · N колено · N детей» of a person that
 * carries `father`, `generation` and `children_count`, and the line of ancestors.
 */
import { displayName, isWife } from './lineage'
import { genderOf } from './kinship'

export function personMeta(t, p) {
  const parts = []
  if (p.father?.name) {
    const key = isWife(p) ? 'search.wifeOf' : genderOf(p) === 'f' ? 'search.daughterOf' : 'search.sonOf'
    parts.push(t(key, { name: p.father.name }))
  }
  if (!isWife(p) && p.generation) parts.push(t('tree.generation', { n: p.generation }))
  if (typeof p.children_count === 'number') {
    parts.push(p.children_count === 0 ? t('search.noChildren') : t('tree.childrenN', p.children_count))
  }
  return parts.join(' · ')
}

/** «Орта жүз › Керей › Абақ»; with `tail`, only the nearest ancestors after «…». */
export function ancestorPath(path, tail = Infinity) {
  if (!Array.isArray(path) || !path.length) return ''
  const cut = path.length > tail
  return (cut ? '… › ' : '') + (cut ? path.slice(-tail) : path).map(displayName).join(' › ')
}
