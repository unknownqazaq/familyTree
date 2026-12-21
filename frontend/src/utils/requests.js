/**
 * requests.js — pure helpers of change requests: «Мои заявки» and the
 * moderator's card. A request is that of GET /api/requests.
 */
import { motherOrFather, parentKindOf } from './family'
import { isWife } from './lineage'

/**
 * @typedef {import('./family').Line & {
 *   result: 'accepted'|'declined'|null, familyId: number|null, familyName: string, itemIds: number[],
 *   correctIn: { id: number, name: string }|null
 * }} RequestLine  its notes are in words; `itemIds`: one line may stand for two
 *   items; `correctIn`: the family whose panel puts the line back (`?from`)
 */

/** «отец — Құмар», of a LineState; not for one without a parent. */
export function parentText(t, state) {
  const name = { name: state.parentName }
  if (isWife(state)) return t('change.husband', name)
  if (!state.parentKind) return t('change.parent', name)
  return state.parentKind === 'wife' ? t('change.mother', name) : t('change.father', name)
}

/** «Переименовать · Перенести»: one change may do both. */
export function actionText(t, { action, was, now }) {
  const differs = (field) => !!was && !!now && was[field] !== now[field]
  const isEdit = action === 'change' || (action === 'move' && (differs('name') || differs('gender')))
  const parts = [isEdit && (differs('gender') ? 'change' : 'rename'), action !== 'change' && action]
  return parts.filter(Boolean).map((part) => t(`change.action.${part}`)).join(' · ')
}

/** An id is not given for somebody who is not seen, so the names count then. */
function isMoved(before, after) {
  if (before.parent_id !== after.parent_id) return after.parent_id != null || !!after.parent_name // else he is just not seen any more
  return after.parent_id == null && !!after.parent_name && before.parent_name !== after.parent_name
}

/** Nobody has an id once they are deleted: then the texts tell. */
function isSamePerson(a, b) {
  if (a.person_id != null || b.person_id != null) return a.person_id === b.person_id
  const [one, two] = [a, b].map((i) => i.after ?? i.before)
  return ['name', 'gender', 'kind', 'parent_name'].every((field) => one[field] === two[field])
}

const ACTIONS = { add: 'add', delete: 'delete', order: 'order' }
function actionOf({ action, before, after }) {
  if (ACTIONS[action]) return ACTIONS[action]
  if (isMoved(before, after)) return 'move'
  if (before.name !== after.name || before.gender !== after.gender) return 'change'
  // A change always asks for something: here for another hidden father of the same name.
  return action === 'readd' ? 'resubmit' : 'move'
}

/**
 * The changes of a request, in the order they were asked for.
 * @returns {RequestLine[]}
 */
export function requestLines(t, request) {
  const { items } = request
  const standsAs = (i) => (i.action === 'change' && i.result === 'declined' ? i.before : (i.after ?? i.before))
  const people = new Map(items.filter((i) => i.person_id != null && i.action !== 'order').map((i) => [i.person_id, standsAs(i)]))
  const isHead = (state) =>
    state.parent_id != null || request.family_id != null
      ? state.parent_id === request.family_id
      : state.parent_name === request.family_name
  const stateOf = (state) => state && {
    name: state.name,
    gender: state.gender,
    kind: state.kind,
    parentName: state.parent_name,
    parentKind: motherOrFather(people.get(state.parent_id)) ?? parentKindOf(state),
    ofHead: isHead(state),
    childrenCount: 0,
  }
  /**
   * The panel puts back only its own rows, and somebody new stands where their
   * father is, whichever panel they were added in. A mother who is not in the
   * request is most often a wife of this family: then it is this one, and so it
   * is when nobody knows whether the parent is a mother.
   */
  const familyOf = (item, { kind, parent_id: id, parent_name: name, parent_kind: parentKind }) => {
    if (id == null) return null
    const own = item.family_id == null ? null : { id: item.family_id, name: item.family_name }
    if (id === own?.id) return own
    const parent = people.get(id)
    if (parent?.kind === 'wife') return familyOf(item, parent)
    const isFather = !!parent || parentKind === 'person' || kind === 'wife' // a wife stands under her husband
    return isFather || !own ? { id, name } : own
  }
  const correctIn = (item) => {
    const isBrought = item.action === 'add' || item.action === 'readd'
    const isOfHead = item.person_id != null && item.person_id === item.family_id
    if (isBrought && !isOfHead) return familyOf(item, item.after)
    return item.family_id == null ? null : { id: item.family_id, name: item.family_name }
  }
  const lineOf = (item) => {
    const isOrder = item.action === 'order'
    return {
      key: String(item.id),
      action: actionOf(item),
      name: (item.before ?? item.after).name,
      isHead: !isOrder && item.person_id != null && item.person_id === item.family_id,
      // The old order is that of the database: next to the tree it would mislead.
      was: isOrder ? null : stateOf(item.before),
      now: isOrder ? { order: (item.after.order ?? []).map((p) => p.name) } : stateOf(item.after),
      notes: item.action === 'readd' ? [t('requests.wasDeclined')] : [],
      result: item.result,
      familyId: item.family_id,
      familyName: item.family_name,
      itemIds: [item.id],
      correctIn: correctIn(item),
    }
  }

  // Somebody new who is also to be deleted: the deletion wins, as it does on
  // the server, unless it was declined or cannot be done.
  const isOut = (item) => item.result === 'declined' || !!item.blocked
  const ofPerson = (item, actions) => items.find((i) => actions.includes(i.action) && isSamePerson(i, item))
  const lines = []
  for (const item of items) {
    const isNew = item.action === 'add' || item.action === 'readd'
    const deletion = isNew && ofPerson(item, ['delete'])
    if (deletion && !isOut(deletion)) continue
    const brought = item.action === 'delete' && ofPerson(item, ['add', 'readd'])
    if (brought && item.result === 'declined' && brought.result === 'declined') continue
    const line = lineOf(item)
    if (brought && !isOut(item)) {
      line.notes.push(t(brought.action === 'add' ? 'requests.newHere' : 'requests.wasDeclined'))
      line.itemIds.unshift(brought.id)
    }
    lines.push(line)
  }
  return lines
}

/** @returns {{ id: number|null, name: string, lines: RequestLine[] }[]} in the order of the first line of each */
export function byFamily(lines) {
  const groups = []
  for (const line of lines) {
    const found = groups.find((g) => g.id === line.familyId && g.name === line.familyName)
    if (found) found.lines.push(line)
    else groups.push({ id: line.familyId, name: line.familyName, lines: [line] })
  }
  return groups
}

/** The families to open with `?from` so that all that was declined is there again, each once. */
export function familiesToCorrect(lines) {
  const families = lines.filter((l) => l.result === 'declined' && l.correctIn).map((l) => l.correctIn)
  return families.filter((f, i) => families.findIndex((g) => g.id === f.id) === i)
}

/** Names of those whom a withdrawal of the request deletes. */
export const newPeople = (request) =>
  request.items.filter((i) => i.action === 'add' && i.person_id != null).map((i) => i.after.name)

const TONES = { open: 'edit', accepted: 'add', partial: 'add', declined: 'delete' }

/** @returns {{ text: string, tone: 'add'|'edit'|'delete' }} the tones are those of the `--mark-*` colours */
export function requestStatus(t, request) {
  const tone = TONES[request.status]
  if (request.status !== 'partial') return { text: t(`requests.status.${request.status}`), tone }
  const lines = requestLines(t, request)
  const n = lines.filter((l) => l.result === 'accepted').length
  // Only the first half of «add and delete» was declined: all there is to see is done.
  if (n === lines.length) return { text: t('requests.status.accepted'), tone }
  return { text: t('requests.status.partial', { n, total: lines.length }), tone }
}

const KK_MONTHS = ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан']

/** «18 декабря», with the year if asked for. Chromium has no Kazakh months: Intl gives «M12 18» there. */
function dayOf(date, locale, withYear) {
  if (locale === 'kk') {
    const day = `${date.getDate()} ${KK_MONTHS[date.getMonth()]}`
    return withYear ? `${date.getFullYear()} жылғы ${day}` : day
  }
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }).format(date)
}

/** «Отправлено сегодня, 14:20» or «Отправлено 18 декабря»; '' for a broken date. */
export function sentAt(t, locale, value, now = new Date()) {
  const date = new Date(value || NaN)
  if (Number.isNaN(date.getTime())) return ''
  if (date.toDateString() === now.toDateString()) {
    const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date)
    return t('requests.sentToday', { time })
  }
  return t('requests.sentOn', { date: dayOf(date, locale, date.getFullYear() !== now.getFullYear()) })
}
