/**
 * requestReview.js — pure helpers of the moderator's card of a change request
 * (GET /api/admin/requests): which changes can be accepted together, and what
 * to say of each. The server has judged every item: `blocked`, `needs`, `warnings`.
 */
import { parentKindOf } from './family'
import { isWife } from './lineage'
import { roleKey } from './moderation'
import { parentText, requestLines } from './requests'

/** @typedef {Set<number>} Picked  ids of the ticked items */

const isBrought = (item) => item.action === 'add' || item.action === 'readd'
const hasChanged = (item) => item.warnings.includes('changed')
/** The deletion that stands for the item on the card: somebody new who is also to be deleted. */
const deletionOf = (items, item) =>
  isBrought(item) && item.person_id != null ? items.find((i) => i.action === 'delete' && !i.blocked && i.person_id === item.person_id) : undefined

/** The other way round: what the deletion stands for. */
const broughtOf = (items, item) =>
  item.action === 'delete' && !item.blocked && item.person_id != null ? items.find((i) => isBrought(i) && i.person_id === item.person_id) : undefined

/** Ticks the item and all it needs. @returns {Picked} */
export function pick(items, picked, id) {
  const byId = new Map(items.map((i) => [i.id, i]))
  const out = new Set(picked)
  const queue = [id]
  const taken = new Set()
  while (queue.length) {
    const next = queue.pop()
    if (taken.has(next)) continue
    taken.add(next)
    out.add(next)
    queue.push(...(byId.get(next)?.needs ?? []))
  }
  return out
}

/** Leaves only those whose needs are all ticked too. @returns {Picked} */
function settled(items, picked) {
  const out = new Set(picked)
  for (let size = -1; size !== out.size; ) {
    size = out.size
    for (const item of items) if (item.needs.some((id) => !out.has(id))) out.delete(item.id)
  }
  return out
}

/** Takes the tick off the item and off all that needs it. @returns {Picked} */
export function unpick(items, picked, id) {
  const out = new Set(picked)
  out.delete(id)
  return settled(items, out)
}

/**
 * The moderator puts the tick of the item on or takes it off. `along`: those
 * that lost theirs only along with another; once all they need is ticked again,
 * so are they. What was unticked by hand stays so.
 * @returns {{ picked: Picked, along: Set<number> }}
 */
export function toggleTick(items, picked, along, id, isOn) {
  if (!isOn) {
    const out = unpick(items, picked, id)
    const lost = [...picked].filter((i) => i !== id && !out.has(i))
    return { picked: out, along: new Set([...along, ...lost]) }
  }
  const out = settled(items, new Set([...pick(items, picked, id), ...along]))
  return { picked: out, along: new Set([...along].filter((i) => !out.has(i))) }
}

/** All that can be accepted, but for what has changed since and what needs that. @returns {Picked} */
export function firstPicks(items) {
  const free = items.filter((i) => !i.blocked)
  return settled(free, new Set(free.filter((i) => !hasChanged(i) && !deletionOf(items, i)).map((i) => i.id)))
}

/**
 * What the moderator has looked at in an item. A parent called otherwise is
 * still the same one; an id of an item may come back with another wish.
 */
function contentOf(item) {
  const of = (s) => s && [s.name, s.gender, s.kind, s.parent_id ?? s.parent_name, s.order?.map((p) => p.id)]
  const { action, before, after, now, texts, blocked } = item
  return [action, of(before), of(after), of(now), Object.entries(texts).sort(), hasChanged(item), !!blocked]
}

/** Warnings that make a moderator think again when they appear. */
const ALARMS = ['namesake', 'hidden_father']

/** Somebody new who is also to be deleted is one line: a change in either half is one of both. */
function seenOf(items, item) {
  const halves = [item, deletionOf(items, item) ?? broughtOf(items, item)].filter(Boolean)
  return {
    content: JSON.stringify(halves.map(contentOf)),
    alarms: ALARMS.filter((w) => halves.some((i) => i.warnings.includes(w))),
  }
}

/** The items of a fresh card that are new or not as the moderator saw them. @returns {Set<number>} */
export function newsOf(was, now) {
  const seen = new Map(was.map((i) => [i.id, seenOf(was, i)]))
  const isNew = (item) => {
    const before = seen.get(item.id)
    const { content, alarms } = seenOf(now, item)
    return before?.content !== content || alarms.some((w) => !before.alarms.includes(w))
  }
  return new Set(now.filter(isNew).map((i) => i.id))
}

/** The moderator's ticks over a card that was read again. What is news has none: they have not agreed to it. @returns {Picked} */
export function keepPicks(was, now, picked) {
  const news = newsOf(was, now)
  const isKept = (item) => !item.blocked && !deletionOf(now, item) && !news.has(item.id) && picked.has(item.id)
  return settled(now, new Set(now.filter(isKept).map((i) => i.id)))
}

/** What to send: somebody new who is deleted is accepted as well, if he can be. @returns {number[]} */
export function toAccept(items, picked) {
  const isWanted = (item) => !item.blocked && picked.has((deletionOf(items, item) ?? item).id)
  const all = settled(items, new Set(items.filter(isWanted).map((i) => i.id)))
  return items.map((i) => i.id).filter((id) => all.has(id))
}

/** The answer of the server counts items. One that a deletion stands for is not on the card and not missed. */
export function outcomeOf(status, items, accept) {
  const isDone = (item) => accept.includes(item.id) || accept.includes(deletionOf(items, item)?.id)
  return status === 'partial' && items.every(isDone) ? 'accepted' : status
}

const BLOCKED = ['gone', 'parent_gone', 'cycle', 'has_children', 'invalid', 'needs']
const TEXTS = { alt_name: 'moderation.field.altName', designation: 'labels.designation', reference: 'labels.reference', history: 'labels.history' }
const NAMES_AT = 5

/**
 * @typedef {import('./requests').RequestLine & {
 *   id: number, blocked: string, warnings: string[], together: string,
 *   texts: { label: string, text: string }[],
 *   links: { to: string, text: string }[]
 * }} ReviewLine  `id`: the item that the tick is of; `blocked`: why it has no
 *   tick, in words; `together`: names of those it needs
 */

/** The lines of the card, as the author sees them in «Мои заявки». @returns {ReviewLine[]} */
export function reviewLines(t, request) {
  const lines = requestLines(t, request)
  const byId = new Map(request.items.map((i) => [i.id, i]))
  const namesOf = (ids, own) => {
    const names = [...new Set(lines.filter((l) => l !== own && l.itemIds.some((id) => ids.includes(id))).map((l) => l.name))]
    const shown = names.slice(0, NAMES_AT).join(', ')
    return names.length > NAMES_AT ? t('requests.withdrawMore', { names: shown, n: names.length - NAMES_AT }) : shown
  }
  return lines.map((line) => {
    const id = Number(line.key)
    const item = byId.get(id)
    const stuck = item.needs.filter((n) => byId.get(n)?.blocked)
    return {
      ...line,
      id,
      blocked: item.blocked ? blockedText(t, item, namesOf(stuck, line)) : '',
      // «Changed since» explains a tick taken away; what cannot be ticked says why itself,
      // but for one blocked by another change: that does not say how this one has changed.
      warnings: item.warnings.filter((w) => !(item.blocked && item.blocked !== 'needs' && w === 'changed')).map((w) => warningText(t, w, item)).filter(Boolean),
      together: item.blocked ? '' : namesOf(item.needs, line),
      texts: Object.entries(TEXTS).filter(([field]) => item.texts[field]).map(([field, label]) => ({ label: t(label), text: item.texts[field] })),
      links: linksOf(t, item, line),
    }
  })
}

function blockedText(t, { blocked }, names) {
  return t(`moderation.request.blocked.${BLOCKED.includes(blocked) ? blocked : 'invalid'}`, { names })
}

function warningText(t, warning, item) {
  const state = item.after ?? item.before
  switch (warning) {
    case 'namesake': return t(isWife(state) ? 'moderation.request.namesakeWife' : 'moderation.request.namesake', { name: state.name })
    // Wives may be among them: they are not called children.
    case 'children_stay': return t('change.childrenStay', { n: item.children_count })
    case 'hidden_father': return t('moderation.request.hiddenFather')
    case 'changed': return changedText(t, item)
  }
  return ''
}

const parentIn = (t, state) =>
  state.parent_name
    ? parentText(t, { kind: state.kind, parentName: state.parent_name, parentKind: parentKindOf(state) })
    : t('change.noParent')

/** What of a person can differ, and how it is said. */
const ASPECTS = [
  { of: (s) => s.name, say: (t, s) => s.name },
  { of: (s) => `${s.kind} ${s.gender}`, say: (t, s) => t(roleKey(s)) },
  { of: (s) => s.parent_id, say: parentIn },
]

/** «При отправке было X, сейчас Y, просят Z», only of what is asked for. */
function changedText(t, item) {
  const { action, before, after, now } = item
  const left = isBrought(item) ? after : before
  if (!left || !now) return ''
  if (action === 'order') {
    const names = (state) => (state.order ?? []).map((p) => p.name).join(', ') || '—'
    return t('moderation.request.changedSince', { was: names(left), now: names(now), asked: names(after) })
  }
  const aspects = ASPECTS.filter(({ of }) => of(left) !== of(now) && (action !== 'change' || of(left) !== of(after)))
  const say = (state) => aspects.map((a) => a.say(t, state)).join(', ')
  if (action === 'change') return t('moderation.request.changedSince', { was: say(left), now: say(now), asked: say(after) })
  return t(action === 'delete' ? 'moderation.request.changedDelete' : 'moderation.request.changedNew', { was: say(left), now: say(now) })
}

/** The person, and a parent whom the title of the family does not name. */
function linksOf(t, item, line) {
  const links = []
  if (item.person_id != null) links.push({ to: `/person/${item.person_id}`, text: t('moderation.request.page', { name: line.name }) })
  const isPlaced = isBrought(item) || line.action === 'move'
  const { parent_id: parent, parent_name: name } = item.after ?? {}
  // A parent who is gone or hidden from all has nothing to show in the tree.
  if (isPlaced && parent != null && name && parent !== item.family_id && !line.isHead && item.blocked !== 'parent_gone') {
    links.push({ to: `/tree/${parent}`, text: t('moderation.request.inTree', { name }) })
  }
  return links
}

/** Those whose children a decision may have changed: for the tree that is kept in memory. */
export function touchedParents(request) {
  const ids = request.items.flatMap((i) => [i.before, i.after, i.now].map((s) => s?.parent_id).concat(i.action === 'order' ? i.person_id : []))
  return [...new Set(ids.filter((id) => id != null))]
}
