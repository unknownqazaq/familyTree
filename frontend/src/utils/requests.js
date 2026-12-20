/**
 * requests.js — pure helpers of change requests: «Мои заявки» and the
 * moderator's card. A request is that of GET /api/requests.
 */
import { motherOrFather } from './family'

/**
 * @typedef {import('./family').Line & {
 *   result: 'accepted'|'declined'|null, familyId: number|null, familyName: string, itemIds: number[]
 * }} RequestLine  its notes are in words; `itemIds`: one line may stand for two items
 */

/** An id is not given for somebody who is not seen, so the names count then. */
const isSameParent = (a, b) =>
  a.parent_id === b.parent_id && (a.parent_id != null || a.parent_name === b.parent_name)

const ACTIONS = { add: 'add', delete: 'delete', order: 'order' }
function actionOf({ action, before, after }) {
  if (ACTIONS[action]) return ACTIONS[action]
  if (!isSameParent(before, after)) return 'move'
  if (before.name !== after.name || before.gender !== after.gender) return 'change'
  return action === 'readd' ? 'resubmit' : 'change'
}

/**
 * The changes of a request, in the order they were asked for.
 * @returns {RequestLine[]}
 */
export function requestLines(t, request) {
  const { items } = request
  const people = new Map(
    items.filter((i) => i.person_id != null && i.action !== 'order').map((i) => [i.person_id, i.after ?? i.before]),
  )
  const isHead = (state) =>
    state.parent_id != null || request.family_id != null
      ? state.parent_id === request.family_id
      : state.parent_name === request.family_name
  const stateOf = (state) => state && {
    name: state.name,
    gender: state.gender,
    kind: state.kind,
    parentName: state.parent_name,
    parentKind: motherOrFather(people.get(state.parent_id)),
    ofHead: isHead(state),
    childrenCount: 0,
  }
  const lineOf = (item) => {
    const isOrder = item.action === 'order'
    return {
      key: String(item.id),
      action: actionOf(item),
      name: (item.before ?? item.after).name,
      // The old order is that of the database: next to the tree it would mislead.
      was: isOrder ? null : stateOf(item.before),
      now: isOrder ? { order: (item.after.order ?? []).map((p) => p.name) } : stateOf(item.after),
      notes: item.action === 'readd' ? [t('requests.wasDeclined')] : [],
      result: item.result,
      familyId: item.family_id,
      familyName: item.family_name,
      itemIds: [item.id],
    }
  }

  // Somebody new who is also to be deleted: the deletion wins, as it does on
  // the server, unless it was declined.
  const ofPerson = (item, actions) =>
    item.person_id == null ? undefined : items.find((i) => i.person_id === item.person_id && actions.includes(i.action))
  const lines = []
  for (const item of items) {
    const isNew = item.action === 'add' || item.action === 'readd'
    const deletion = isNew && ofPerson(item, ['delete'])
    if (deletion && deletion.result !== 'declined') continue
    const brought = item.action === 'delete' && ofPerson(item, ['add', 'readd'])
    if (brought && item.result === 'declined' && brought.result === 'declined') continue
    const line = lineOf(item)
    if (brought && item.result !== 'declined') {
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
