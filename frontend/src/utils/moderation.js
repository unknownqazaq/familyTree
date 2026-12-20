/**
 * moderation.js — pure helpers of the moderation page.
 */
import { displayName, isWife } from './lineage'
import { genderOf } from './kinship'

/** Letters of unchanged text kept around a change. */
const CONTEXT = 60

/**
 * What differs between two texts: the unchanged start and end are cut to a few
 * words of context, so one corrected letter is visible in a long history.
 * @returns {{ head: string, before: string, after: string, tail: string }}
 */
export function splitDiff(before, after) {
  const a = Array.from(before || '')
  const b = Array.from(after || '')
  const max = Math.min(a.length, b.length)
  let start = 0
  while (start < max && a[start] === b[start]) start++
  let end = 0
  while (end < max - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const head = a.slice(0, start)
  const tail = end ? a.slice(a.length - end) : []
  return {
    head: head.length > CONTEXT ? '…' + head.slice(-CONTEXT).join('') : head.join(''),
    before: a.slice(start, a.length - end).join(''),
    after: b.slice(start, b.length - end).join(''),
    tail: tail.length > CONTEXT ? tail.slice(0, CONTEXT).join('') + '…' : tail.join(''),
  }
}

/** «сын», «дочь» or «жена» (an i18n key). */
export const roleKey = (p) => (isWife(p) ? 'moderation.role.wife' : genderOf(p) === 'f' ? 'moderation.role.daughter' : 'moderation.role.son')

/** Long texts are compared inside; short values are shown whole. */
const TEXT_FIELDS = { designation: 'labels.designation', reference: 'labels.reference', history: 'labels.history' }

/**
 * Rows «было → стало» of an edit, in reading order. kind and gender make one
 * row: both answer «сын, дочь или жена».
 * @returns {{ field: string, label: string, before: string, after: string, text: boolean }[]}
 */
export function editRows(t, item) {
  const changed = new Set(item.changed || [])
  const old = item.before || {}
  const rows = []
  const add = (field, label, before, after, text = false) =>
    rows.push({ field, label: t(label), before: before || '', after: after || '', text })

  if (changed.has('name')) add('name', 'moderation.field.name', old.name, item.name)
  if (changed.has('alt_name')) add('alt_name', 'moderation.field.altName', old.alt_name, item.alt_name)
  if (changed.has('parent_id')) {
    const gone = old.parent_id != null && !item.before_parent
    const before = gone
      ? t('moderation.deletedParent', { name: old.parent_name || '№' + old.parent_id })
      : displayName(item.before_parent)
    add('parent_id', 'moderation.field.parent', before, displayName(item.parent))
  }
  if (changed.has('kind') || changed.has('gender')) add('role', 'moderation.field.role', t(roleKey(old)), t(roleKey(item)))
  for (const [field, label] of Object.entries(TEXT_FIELDS)) {
    if (changed.has(field)) add(field, label, old[field], item[field], true)
  }
  return rows
}

/** «Асан Сәрсен», or «Пользователь №12» when the profile has no name; '' when unknown. */
export function userLabel(t, user) {
  if (!user) return ''
  return user.name || t('moderation.userN', { n: user.id })
}

/** «20 декабря 2026 г.»; '' for a missing or broken date. */
export function longDate(value, locale) {
  const d = new Date(value || NaN)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(d)
}
