import { compareSiblings } from './treeUtils'

/**
 * family.js
 *
 * Pure draft of a family for the family panel: the head, the wives and the
 * children as rows to edit, and the list of changes to send to
 * PUT /api/families/:id. What is saved at once and what waits for a moderator
 * follows PlanFamily of the backend (services/family_plan.go).
 */

/**
 * @typedef {{ id: number, name?: string, access?: string, status?: string } | { key: string }} Ref
 *   an existing person, or a new row of the draft. Give access and status of
 *   someone who is not in the family: nobody public can be put under a private one
 *
 * @typedef {Object} Row
 * @property {string} key  'p12' for person 12, 'n1' for a new one
 * @property {number|null} id
 * @property {string} name  as typed
 * @property {'m'|'f'} gender
 * @property {'person'|'wife'} kind
 * @property {string|null} parentKey  key of the mother or of the head
 * @property {boolean} isPrivate  of a new row, the switch «видно только мне»;
 *   mustBePrivate says when it is closed
 * @property {boolean} forced  isPrivate was set by the rules, not by the author
 * @property {boolean} deleted
 * @property {boolean} resubmit  a rejected person is submitted again as they are
 * @property {Ref|null} movedTo  the new father when he is not the head: the row
 *   is still shown where it was. Use setParent to change it or parentKey
 * @property {{ key: string, parentKey: string, movedTo: Ref|null, order?: string[]|null }[]} movedFor
 *   the moves made so that somebody (key) can be deleted, oldest first, with
 *   the place before each, and the rows there if they stood in an order made by
 *   hand: restoreRow goes back there
 * @property {boolean} locked  read only
 * @property {object|null} was  the person as the server has them (FamilyMember
 *   with `parentKey`), null for a new one
 *
 * @typedef {Object} Outsider  someone not in the family whom its changes
 *   concern: a child of a deleted person, or anyone the open request names
 * @property {string} name
 * @property {number|null} parentId
 * @property {Ref|null} toRef  the new father
 * @property {{ key: string, toRef: Ref|null }[]} [movedFor]  as of a Row
 * @property {string} [access]  with `status`: as the server has them. Without
 * @property {string} [status]  them the person counts as published.
 * The rest comes from the open request or from moveKids: gender, kind,
 * parentName, parentKind, newName, newGender, deleted, in_request, was_public, children_count.
 *
 * @typedef {Object} Draft
 * @property {Row} head  a Row too: the open request may be about the head
 * @property {Row[]} rows  wives, children, then new rows; those of one parent
 *   and kind are in the order to show
 * @property {Map<number, Outsider>} outside
 * @property {string} source
 * @property {string} version  `base` of the save
 * @property {boolean} onlyPrivate
 * @property {Map<string, string[]|null>} orders  by the parent whose rows were
 *   moved by hand: the order that the open request asks for, if it does
 * @property {{ name: string, action: string, parent?: { id: number, name: string } }[]} skipped
 *   declined changes that could not be put back, and waiting moves to somebody
 *   who is not seen any more, with the actions of Line. `parent`: a new person
 *   who stands under somebody outside this family and is to be corrected there
 * @property {object} family  the answer of the server it was made of
 * @property {number} lastNew
 *
 * @typedef {Object} Line  one change «было → стало», without any UI text
 * @property {string} key  the row; for 'order' the parent, who may have
 *   another line of their own
 * @property {'add'|'change'|'move'|'delete'|'order'|'resubmit'} action  'move'
 *   may change the name and the gender as well
 * @property {string} name  as everyone knows the person; of a new one, the new
 * @property {boolean} [isHead]  about the head of the family
 * @property {LineState|null} was  null for 'add'
 * @property {LineState|null} now  null for 'delete'
 * @property {string[]} notes  'duplicate': a namesake in the family;
 *   'private': only the author sees the new person; 'children_stay': the
 *   renamed person has people below, now.childrenCount of them; 'resubmit': the
 *   edit submits a rejected person again
 *
 * @typedef {{ name: string, gender: string, kind: string, parentName: string|null, parentKind?: 'wife'|'person', ofHead: boolean, childrenCount: number }
 *   | { order: string[] }} LineState  the second form is for 'order': names.
 *   parentKind: 'wife' when the parent is the mother, if it is known.
 *   ofHead: the parent is the head of the family, whom the title names.
 *   childrenCount: visible people right below, wives as well as children
 */

const MAX_NAME = 255

const keyOf = (id) => (id == null ? null : `p${id}`)
/** Key of the person a Ref names, also one of the server; null for an empty one. */
export const refKey = (ref) => ref?.key ?? keyOf(ref?.id)
const refOf = (key) => (key[0] === 'p' ? { id: Number(key.slice(1)) } : { key })

/** Trims what the server trims: String.trim differs in U+0085 and U+FEFF. */
const clean = (name) => (name ?? '').replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
const fold = (name) => clean(name).normalize('NFC').toLowerCase()

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const allRows = (draft) => [draft.head, ...draft.rows]
const rowsByKey = (draft) => new Map(allRows(draft).map((r) => [r.key, r]))
/** Key of the parent the row is to have. */
const parentOf = (row) => (row.movedTo ? refKey(row.movedTo) : row.parentKey)
const isWife = (p) => p.kind === 'wife'
/** parentKind of a LineState: what the person is to their children; undefined if it is not known. */
export const motherOrFather = (p) => (p?.kind ? (isWife(p) || p.gender === 'f' ? 'wife' : 'person') : undefined)
/** The same of the parent whom a state of an item names. */
export const parentKindOf = (state) => motherOrFather({ kind: state.parent_kind, gender: state.parent_gender })
const wivesFirst = (list) => [...list.filter(isWife), ...list.filter((p) => !isWife(p))]
/** The children of the parent in the order of the server, which a state of an item keeps as well. */
const sentUnder = (family, parentKey) => [...family.wives, ...family.children].filter((m) => keyOf(m.parent_id) === parentKey)
/** Keys of the children of the parent as they stand in the tree and in the panel. */
const standing = (family, parentKey) => wivesFirst(sentUnder(family, parentKey).sort(compareSiblings)).map((m) => keyOf(m.id))
/** The rows shown under the parent, in their present order. */
const shownUnder = (draft, parentKey) => wivesFirst(draft.rows.filter((r) => r.parentKey === parentKey))

function rowOf(member) {
  const parentKey = keyOf(member.parent_id)
  return {
    key: keyOf(member.id),
    id: member.id,
    name: member.name,
    gender: member.gender,
    kind: member.kind,
    parentKey,
    isPrivate: member.access === 'private',
    forced: false,
    deleted: false,
    resubmit: false,
    movedTo: null,
    movedFor: [],
    locked: member.locked,
    was: { ...member, parentKey },
  }
}

/**
 * The members in the order of the panel: the wives, the children of each, the
 * rest. Siblings stand as in the tree: the collation of the database may know
 * no Kazakh alphabet.
 */
function inOrder(family) {
  const wives = [...family.wives].sort(compareSiblings)
  const ids = [...wives.map((w) => w.id), family.head.id]
  const group = (p) => ids.indexOf(p.parent_id)
  return [...wives, ...[...family.children].sort((a, b) => group(a) - group(b) || compareSiblings(a, b))]
}

/**
 * The children of the parent still stand as they did. Without places they go by
 * the alphabet, whichever it is: then only who they are counts.
 */
function standsAs(family, parentKey, keys) {
  const now = sentUnder(family, parentKey)
  const nowKeys = now.map((m) => keyOf(m.id))
  if (now.some((m) => m.sort_order != null)) return same(nowKeys, keys)
  return same(nowKeys.sort(), [...keys].sort())
}

const isEdited = (row) =>
  row.deleted || row.resubmit || clean(row.name) !== clean(row.was.name) || row.gender !== row.was.gender || parentOf(row) !== row.was.parentKey

/**
 * @param {object} family  answer of GET /api/families/:id
 * @param {{ declined?: object[] }} [options]  items of a decided request to put
 *   back into the draft where they still apply; only rows of this family are
 * @returns {Draft}
 */
export function buildDraft(family, { declined = [] } = {}) {
  const draft = {
    head: rowOf(family.head),
    rows: inOrder(family).map(rowOf),
    outside: new Map(),
    source: family.request?.source ?? '',
    version: family.version,
    onlyPrivate: family.only_private,
    orders: new Map(),
    skipped: [],
    family,
    lastNew: 0,
  }
  layOpen(draft, family.changes)
  if (declined.length) layDeclined(draft, declined.filter((item) => item.result !== 'accepted'))
  return draft
}

/** Puts the waiting changes of the open request over the family. */
function layOpen(draft, changes) {
  const rows = rowsByKey(draft)
  for (const item of changes) {
    if (item.person_id == null || item.action === 'order') continue
    if (asksForUnseen(item)) draft.skipped.push({ name: item.before.name, action: 'move' })
    const row = rows.get(keyOf(item.person_id))
    if (!row) draft.outside.set(item.person_id, outsiderOf(item))
    else if (item.action === 'delete') row.deleted = true
    else layChange(draft, row, item)
  }
  for (const item of changes) layOrder(draft, item)
  markMovedFor(draft)
}

/** Nobody can be deleted before the children have left: their moves are for that. */
function markMovedFor(draft) {
  const rows = rowsByKey(draft)
  const isDeleted = (key) => !!rows.get(key)?.deleted
  for (const row of draft.rows) {
    const { parentKey } = row.was
    if (isDeleted(parentKey) && parentOf(row) !== parentKey) row.movedFor = [{ key: parentKey, parentKey, movedTo: null }]
  }
  for (const out of draft.outside.values()) {
    const key = keyOf(out.parentId)
    if (isDeleted(key) && out.toRef) out.movedFor = [{ key, toRef: null }]
  }
}

/** The parent the change asks for; null when it does not, or they are not seen any more. */
const askedParent = ({ before, after }) =>
  after?.parent_id != null && after.parent_id !== before.parent_id
    ? { id: after.parent_id, name: after.parent_name ?? '', ...(after.parent_kind && { kind: after.parent_kind, gender: after.parent_gender }) }
    : null
/** It asked for a new father whom the author does not see any more. */
const asksForUnseen = ({ before, after }) => before?.parent_id != null && !!after && after.parent_id == null

function layChange(draft, row, item) {
  const { before, after } = item
  if (after.name !== before.name) row.name = after.name
  if (after.gender !== before.gender) row.gender = after.gender
  const parent = askedParent(item)
  if (!parent) return
  const key = keyOf(parent.id)
  relocate(draft, row, inFamily(draft, key) ? { parentKey: key } : { movedTo: parent })
}

/** Changes the parent of the row and finds the place for it there. */
function relocate(draft, row, { parentKey = row.parentKey, movedTo = null, movedFor = [] }) {
  const byHand = isByHand(draft, parentKey)
  Object.assign(row, { parentKey, movedTo, movedFor })
  settle(draft, row, byHand)
}

/**
 * Puts the row where the server will have it. In an order made by hand that is
 * its old place when it is back there, else the last one.
 */
function settle(draft, row, byHand) {
  const at = draft.rows.findIndex((r) => r.key === row.key)
  if (at < 0) return // the head
  if (!byHand) {
    arrange(draft, row.parentKey, untouched(draft, row.parentKey, shownUnder(draft, row.parentKey)))
    return
  }
  const [moved] = draft.rows.splice(at, 1)
  const asked = draft.orders.get(row.parentKey)
  const order = asked?.includes(row.key) ? asked : standing(draft.family, row.parentKey)
  const place = order.indexOf(row.key)
  const indexOf = (key) => draft.rows.findIndex((r) => r.key === key && r.parentKey === row.parentKey)
  const before = order.slice(0, Math.max(place, 0)).reverse().map(indexOf).find((i) => i >= 0)
  const after = place < 0 ? undefined : order.slice(place + 1).map(indexOf).find((i) => i >= 0)
  draft.rows.splice(before != null ? before + 1 : (after ?? draft.rows.length), 0, moved)
}

/**
 * The rows under the parent stand as the author or the open request wants.
 * Empty and deleted ones count: they have their places, if somebody wants them back.
 */
function isByHand(draft, parentKey) {
  if (!draft.orders.has(parentKey)) return false
  const shown = shownUnder(draft, parentKey)
  const keys = shown.map((r) => r.key)
  if (!same(keys, untouched(draft, parentKey, shown)) || orderOf(draft, peopleOf(draft), parentKey)) return true
  // So few may be left that the order asked for does not show, until one comes back.
  const asked = draft.orders.get(parentKey)
  return !!asked && agree(asked, keys) && !agree(asked, standing(draft.family, parentKey))
}

/** Those who are in both lists go in the same order. */
const agree = (a, b) => same(a.filter((k) => b.includes(k)), b.filter((k) => a.includes(k)))

/** The children of the head and of his wives are the family. */
const inFamily = (draft, parentKey) =>
  parentKey === draft.head.key || draft.rows.some((r) => r.key === parentKey && isWife(r))

function outsiderOf(item) {
  const { before, after } = item
  const out = {
    name: before.name,
    gender: before.gender,
    kind: before.kind,
    parentId: before.parent_id,
    parentName: before.parent_name,
    parentKind: parentKindOf(before),
    toRef: askedParent(item),
  }
  if (item.action === 'delete') out.deleted = true
  else {
    if (after.name !== before.name) out.newName = after.name
    if (after.gender !== before.gender) out.newGender = after.gender
  }
  return out
}

function layOrder(draft, item) {
  const parentKey = keyOf(item.person_id)
  if (item.action !== 'order' || !inFamily(draft, parentKey)) return
  const asked = (item.after.order ?? []).map((p) => keyOf(p.id))
  draft.orders.set(parentKey, asked)
  arrange(draft, parentKey, asked)
}

/** Puts the rows of the parent in the order of the keys, the others after them. */
function arrange(draft, parentKey, keys) {
  const slots = []
  draft.rows.forEach((r, i) => r.parentKey === parentKey && slots.push(i))
  const place = (r) => (keys.includes(r.key) ? keys.indexOf(r.key) : keys.length)
  const sorted = slots.map((i) => draft.rows[i]).sort((a, b) => place(a) - place(b))
  slots.forEach((slot, i) => {
    draft.rows[slot] = sorted[i]
  })
}

/**
 * Puts back what a moderator declined, if the person is still as they were
 * then. The rest goes to `skipped`, but for what is as asked by now and what the
 * open request asks for itself.
 */
function layDeclined(draft, items) {
  const rows = rowsByKey(draft)
  const isAs = (row, state) =>
    !!state && state.name === row.was.name && state.gender === row.was.gender && keyOf(state.parent_id) === row.was.parentKey
  const isAsked = (row, item) => {
    if (item.action === 'delete') return row.deleted
    const { before, after } = item
    const parent = askedParent(item)
    return (
      !row.deleted &&
      !asksForUnseen(item) &&
      (after.name === before.name || clean(after.name) === clean(row.name)) &&
      (after.gender === before.gender || after.gender === row.gender) &&
      (!parent || keyOf(parent.id) === parentOf(row))
    )
  }
  const skip = (item) => {
    const { before, after } = item
    const isMove = asksForUnseen(item) || (before && askedParent(item))
    const names = { add: 'add', readd: 'resubmit', change: isMove ? 'move' : 'change' }
    const skipped = { name: (before ?? after).name, action: names[item.action] ?? item.action }
    const isBrought = item.action === 'add' || item.action === 'readd'
    // Nobody stands anywhere who is gone: they have to be added again.
    if (isBrought && item.person_id != null && after.parent_id != null && after.parent_name && !inFamily(draft, keyOf(after.parent_id))) {
      skipped.parent = { id: after.parent_id, name: after.parent_name }
    } else if (!isBrought && item.person_id != null && item.family_id != null && item.family_id !== draft.head.id && !rows.has(keyOf(item.person_id))) {
      // Asked in another family of the request: its panel puts it back.
      skipped.parent = { id: item.family_id, name: item.family_name }
    }
    draft.skipped.push(skipped)
  }
  const deleted = []
  for (const item of items) {
    if (item.action === 'order') continue
    const row = rows.get(keyOf(item.person_id))
    if (!row || row.locked) skip(item)
    else if (item.action === 'add' || item.action === 'readd') row.resubmit = isRejected(row.was)
    else if (isAs(row, item.after)) continue
    else if (isEdited(row)) {
      if (!isAsked(row, item)) skip(item)
    } else if (!isAs(row, item.before)) skip(item)
    else if (item.action === 'delete') {
      row.deleted = true
      deleted.push({ row, item })
    } else {
      const parent = askedParent(item)
      const canGo = !asksForUnseen(item) && (!parent || canMoveRow(draft, row, parent))
      if (!canGo) skip(item)
      // The name and the gender still apply without the move.
      layChange(draft, row, canGo ? item : { ...item, after: { ...item.after, parent_id: null } })
    }
  }
  // A child that stays keeps the mother as well, so ask until nobody is blocked.
  const blocked = () => deleted.find(({ row }) => row.deleted && deleteBlock(draft, row.key) > 0)
  for (let found = blocked(); found; found = blocked()) {
    found.row.deleted = false
    skip(found.item)
  }
  for (const item of items) {
    if (item.action !== 'order') continue
    const key = keyOf(item.person_id)
    const ids = (state) => (state?.order ?? []).map((p) => keyOf(p.id))
    const now = standing(draft.family, key)
    if (same(now, ids(item.after)) || same(draft.orders.get(key), ids(item.after))) continue
    if (!draft.orders.has(key) && inFamily(draft, key) && standsAs(draft.family, key, ids(item.before))) layOrder(draft, item)
    else skip(item)
  }
  markMovedFor(draft)
}

const isPublic = (p) => p.access === 'public'
const isRejected = (p) => isPublic(p) && p.status === 'rejected'

/** The person can be seen only by the author: as saved, as chosen, or by the rules. */
const isSecret = (draft, row) => (row.id ? row.isPrivate : (row.isPrivate && !row.forced) || mustBePrivate(draft, row))

/** Nobody public can be put under this parent. A wife's children are her husband's family. */
function takesOnlyPrivate(draft, parentKey, ref) {
  const parent = rowsByKey(draft).get(parentKey)
  if (inFamily(draft, parentKey)) return draft.onlyPrivate || isSecret(draft, parent)
  return parent ? isSecret(draft, parent) : ref?.access === 'private'
}

/**
 * The new person cannot be public: the father or the mother is not.
 * @param {Draft} draft
 * @param {Row} row
 */
export function mustBePrivate(draft, row) {
  return takesOnlyPrivate(draft, parentOf(row), row.movedTo)
}

/** Sets the private switch of the new rows by the rules, or gives it back. */
function followRules(draft) {
  for (const row of draft.rows) {
    if (row.id) continue
    if (!mustBePrivate(draft, row)) {
      if (row.forced) row.isPrivate = false
      row.forced = false
    } else if (!row.isPrivate) {
      row.isPrivate = true
      row.forced = true
    }
  }
}

/** @returns {string} key of the new empty row */
export function addRow(draft, { kind = 'person', parentKey }) {
  const row = {
    key: `n${++draft.lastNew}`,
    id: null,
    name: '',
    gender: kind === 'wife' ? 'f' : 'm',
    kind,
    parentKey,
    isPrivate: false,
    forced: false,
    deleted: false,
    resubmit: false,
    movedTo: null,
    movedFor: [],
    locked: false,
    was: null,
  }
  const byHand = isByHand(draft, parentKey)
  draft.rows.push(row)
  settle(draft, row, byHand)
  followRules(draft)
  return row.key
}

/**
 * Sets «видно только мне» of a new row; the new rows under it follow.
 * @returns {boolean} false when the rules decide, or the person is saved already
 */
export function setPrivate(draft, key, isOn) {
  const row = draft.rows.find((r) => r.key === key)
  if (!row || row.id || mustBePrivate(draft, row)) return false
  row.isPrivate = isOn
  row.forced = false
  followRules(draft)
  return true
}

const refFrom = (draft, parent) =>
  typeof parent === 'string' ? { ...refOf(parent), name: rowsByKey(draft).get(parent)?.name } : parent

/** The person, a row or not, can be put under the parent as far as the draft knows. */
function canMove(draft, { key, kind, isPublic: mustSee, parentKey }, ref) {
  const rows = rowsByKey(draft)
  const target = refKey(ref)
  const parent = rows.get(target)
  if (parent?.deleted) return false
  if (target === parentKey) return true
  if (parent?.locked) return false
  if (kind === 'wife' && [parent, ref].some((p) => p && (p.kind === 'wife' || p.gender === 'f'))) return false
  const seen = new Set()
  for (let up = target; up && !seen.has(up); up = rows.has(up) ? parentOf(rows.get(up)) : null) {
    if (up === key) return false
    seen.add(up)
  }
  return !mustSee || !takesOnlyPrivate(draft, target, ref)
}

const canMoveRow = (draft, row, ref) =>
  !row.deleted &&
  !row.locked &&
  canMove(draft, { key: row.key, kind: row.kind, isPublic: !!row.id && isPublic(row.was), parentKey: row.was?.parentKey }, ref)

/**
 * Puts the row under another mother or the head of this family, or under
 * someone else. Under the parent the server has, the row is as if never moved.
 * @param {Draft} draft
 * @param {string} key
 * @param {string|Ref} parent  key of a row or of the head, or a Ref
 * @returns {boolean} false, and nothing is done, when the server would refuse it
 */
export function setParent(draft, key, parent) {
  const row = draft.rows.find((r) => r.key === key)
  const ref = refFrom(draft, parent)
  if (!row || !canMoveRow(draft, row, ref)) return false
  const target = refKey(ref)
  if (target === parentOf(row)) return true
  relocate(draft, row, inFamily(draft, target) ? { parentKey: target } : { parentKey: row.was?.parentKey, movedTo: ref })
  followRules(draft)
  return true
}

/**
 * Moves the children of someone who is to be deleted, all or none. People
 * outside the family who are on their way there in this draft go along.
 * @param {Draft} draft
 * @param {string} key
 * @param {object[]} kids  rows of the draft, or people with the fields of
 *   FamilyMember, access and status above all
 * @param {string|Ref} parent  as for setParent
 * @returns {boolean} false, and nobody is moved, when one of them cannot be
 */
export function moveKids(draft, key, kids, parent) {
  const rows = rowsByKey(draft)
  const from = rows.get(key)
  const ref = refFrom(draft, parent)
  if (!from || refKey(ref) === key) return false
  const coming = [...draft.outside]
    .filter(([id, o]) => o.toRef && !o.deleted && refKey(o.toRef) === key && !kids.some((k) => k.id === id))
    .map(([id, o]) => ({ ...o, id }))
  const all = [...kids, ...coming].map((kid) => ({ kid, row: rows.get(kid.key ?? keyOf(kid.id)) }))
  const canGo = ({ kid, row }) =>
    row
      ? canMoveRow(draft, row, ref)
      : !kid.locked && canMove(draft, { key: keyOf(kid.id), kind: kid.kind, isPublic: kid.access !== 'private' }, ref)
  if (!all.every(canGo)) return false
  const order = isByHand(draft, key) ? shownUnder(draft, key).map((r) => r.key) : null
  // Choosing another father again is still the same move.
  const withStep = (steps, step) => (steps.some((s) => s.key === key) ? steps : [...steps, { key, ...step }])
  for (const { kid, row } of all) {
    if (row) {
      const { movedFor, parentKey, movedTo } = row
      if (parentOf(row) === refKey(ref)) continue
      setParent(draft, row.key, ref)
      row.movedFor = withStep(movedFor, { parentKey, movedTo, order })
      continue
    }
    const { name, gender, kind, access, status, in_request, was_public, children_count } = kid
    const old = draft.outside.get(kid.id)
    const parentId = kid.parent_id ?? (old ? old.parentId : from.id) // null: the author does not see the father
    draft.outside.set(kid.id, {
      ...old,
      ...{ name, gender, kind, access, status, in_request, was_public, children_count },
      parentId,
      parentName: parentId === from.id ? from.was.name : old?.parentName,
      parentKind: parentId === from.id ? motherOrFather(from.was) : old?.parentKind,
      toRef: ref,
      movedFor: withStep(old?.movedFor ?? [], { toRef: old?.toRef ?? null }),
    })
  }
  return true
}

/**
 * Takes a deletion back together with the moves made for it, and those that
 * came after them for other deletions.
 * @returns {boolean} false for an unknown key
 */
export function restoreRow(draft, key) {
  const row = rowsByKey(draft).get(key)
  if (!row) return false
  row.deleted = false
  const stepOf = (p) => (p.movedFor ?? []).findIndex((s) => s.key === key)
  for (const kid of draft.rows.filter((r) => stepOf(r) >= 0)) {
    const at = stepOf(kid)
    const { parentKey, movedTo, order } = kid.movedFor[at]
    relocate(draft, kid, { parentKey, movedTo, movedFor: kid.movedFor.slice(0, at) })
    if (order && parentKey === key) arrange(draft, key, order)
  }
  for (const [id, out] of [...draft.outside]) {
    const at = stepOf(out)
    if (at < 0) continue
    out.toRef = out.movedFor[at].toRef
    out.movedFor = out.movedFor.slice(0, at)
    if (!out.toRef && !out.deleted && out.newName == null && out.newGender == null) draft.outside.delete(id)
  }
  followRules(draft)
  return true
}

/** The next row up (-1) or down (1) among those of the same parent and kind who stay there. */
function neighbour(draft, row, step) {
  const near = draft.rows.filter(
    (r) => r.parentKey === row.parentKey && r.kind === row.kind && !r.deleted && parentOf(r) === r.parentKey,
  )
  const at = near.findIndex((r) => r.key === row.key)
  return at < 0 ? undefined : near[at + step]
}

/** moveRow would move the row. */
export function canStep(draft, key, step) {
  const row = draft.rows.find((r) => r.key === key)
  return !!row && !!neighbour(draft, row, step)
}

/**
 * Moves the row up (-1) or down (1) among those of the same parent and kind
 * who stay there.
 * @returns {boolean} false when there is nowhere to move
 */
export function moveRow(draft, key, step) {
  const row = draft.rows.find((r) => r.key === key)
  const other = row && neighbour(draft, row, step)
  if (!other) return false

  if (!draft.orders.has(row.parentKey)) draft.orders.set(row.parentKey, null)
  const indexOf = (k) => draft.rows.findIndex((r) => r.key === k)
  const [moved] = draft.rows.splice(indexOf(key), 1)
  draft.rows.splice(indexOf(other.key) + (step > 0 ? 1 : 0), 0, moved)
  return true
}

/**
 * Who puts the children of the parent in order: nobody, they go by the
 * alphabet; the author in this draft; or somebody before.
 * @returns {'alphabet'|'moved'|'set'}
 */
export function orderState(draft, parentKey) {
  if (draft.family.children.some((m) => keyOf(m.parent_id) === parentKey && m.sort_order != null)) return 'set'
  return isByHand(draft, parentKey) ? 'moved' : 'alphabet'
}

/**
 * The label of the row. A rejected person who is submitted again is still
 * 'rejected', a new one only the author will see is 'private'.
 * @returns {'new'|'changed'|'moved'|'deleted'|'pending'|'rejected'|'private'|null}
 */
export function rowState(draft, row) {
  if (row.deleted) return 'deleted'
  if (!row.id) return isSecret(draft, row) ? 'private' : 'new'
  if (parentOf(row) !== row.was.parentKey) return 'moved'
  if (clean(row.name) !== clean(row.was.name) || row.gender !== row.was.gender) return 'changed'
  if (row.isPrivate) return 'private'
  return row.was.status === 'published' ? null : row.was.status
}

/**
 * Children with the name of another child of the head, by any mother.
 * @returns {Map<string, { key: string, n: number }>} the first namesake and
 *   their number among the children of the same mother
 */
export function duplicates(draft) {
  const found = new Map()
  const kids = draft.rows.filter((r) => !isWife(r) && !r.deleted && clean(r.name) && inFamily(draft, parentOf(r)))
  for (const row of kids) {
    const other = kids.find((r) => r.key !== row.key && fold(r.name) === fold(row.name))
    if (!other) continue
    const list = draft.rows.filter((r) => !isWife(r) && r.parentKey === other.parentKey)
    found.set(row.key, { key: other.key, n: list.findIndex((r) => r.key === other.key) + 1 })
  }
  return found
}

/**
 * New people whose father or mother is neither the head nor a wife: once they
 * are saved this family does not show them, and its version stays as it was.
 * @returns {{ name: string, parent: { id: number, name: string } }[]}
 */
export function addedElsewhere(draft) {
  const people = peopleOf(draft)
  const found = []
  for (const person of people.values()) {
    if (!person.added) continue
    let top = person // of the new people above
    while (people.get(top.parent)?.added) top = people.get(top.parent)
    if (inFamily(draft, top.parent)) continue
    found.push({ name: person.name, parent: { id: refOf(top.parent).id, name: nameOf(draft, top.parent) || clean(top.parentName) } })
  }
  return found
}

/** Names of the new wives that a saved wife has too: `duplicates` is only about children. */
export function knownWives(draft) {
  const wives = draft.rows.filter((r) => isWife(r) && !r.deleted && clean(r.name))
  return wives.filter((r) => !r.id && wives.some((w) => w.id && fold(w.name) === fold(r.name))).map((r) => clean(r.name))
}

/**
 * Everyone the save knows of, by key, as it will leave them: the family and the
 * people outside it. Empty new rows are not there unless somebody is put under.
 */
function peopleOf(draft, staff = false) {
  const people = new Map()
  const outside = [...draft.outside].map(([id, o]) => ({ id, ...o }))
  const parents = new Set([
    ...draft.rows.filter((r) => !r.deleted && clean(r.name)).map(parentOf),
    ...outside.filter((o) => o.toRef).map((o) => refKey(o.toRef)),
  ])
  for (const row of allRows(draft)) {
    if (!row.id && (row.deleted || (!clean(row.name) && !parents.has(row.key)))) continue
    const was = row.was ?? { access: isSecret(draft, row) ? 'private' : 'public', status: 'pending' }
    people.set(row.key, {
      key: row.key,
      added: !row.id,
      name: clean(row.name),
      gender: row.gender,
      kind: row.kind,
      parent: parentOf(row),
      parentName: row.movedTo?.name,
      parentKind: motherOrFather(row.movedTo),
      gone: row.deleted,
      resubmit: row.resubmit && isRejected(was),
      was: row.id && { name: clean(was.name), gender: was.gender, parent: was.parentKey },
      access: was.access,
      status: was.status,
      inRequest: !!was.in_request,
      wasPublic: !!was.was_public,
      place: was.sort_order,
      childrenCount: was.children_count ?? 0,
    })
  }
  for (const o of outside) {
    const { gender = 'm' } = o
    // The family is complete: whoever was under the head or a wife when the
    // request was sent and is no row now has another parent, we do not know whom.
    const hasLeft = o.parentId != null && inFamily(draft, keyOf(o.parentId))
    const parent = hasLeft ? null : keyOf(o.parentId)
    const parentName = hasLeft ? null : o.parentName
    people.set(keyOf(o.id), {
      key: keyOf(o.id),
      added: false,
      name: clean(o.newName ?? o.name),
      gender: o.newGender ?? gender,
      kind: o.kind ?? 'person',
      parent: o.toRef ? refKey(o.toRef) : parent,
      parentName: o.toRef ? o.toRef.name : parentName,
      parentKind: o.toRef ? motherOrFather(o.toRef) : o.parentKind,
      gone: !!o.deleted,
      resubmit: false,
      was: { name: clean(o.name), gender, parent, parentName, parentKind: hasLeft ? undefined : o.parentKind },
      access: o.access ?? 'public',
      status: o.status ?? 'published',
      inRequest: !!o.in_request,
      wasPublic: !!o.was_public,
      childrenCount: o.children_count ?? 0,
    })
  }
  if (!staff) bringRejected(people, draft.head.key) // a save of staff submits nobody
  return people
}

const isMoved = (p) => !p.added && p.parent !== p.was.parent
const isRenamed = (p) => !p.added && (p.name !== p.was.name || p.gender !== p.was.gender)
const isChanged = (p) => p.added || p.gone || p.resubmit || isMoved(p) || isRenamed(p)
const isPublished = (p) => !p.added && isPublic(p) && p.status === 'published'

function isBelow(people, p, key) {
  const seen = new Set()
  for (let up = people.get(p.parent); up && !seen.has(up); up = people.get(up.parent)) {
    if (up.key === key) return true
    seen.add(up)
  }
  return false
}

/**
 * A public person can be submitted only together with a rejected father, mother
 * or mother's husband: those are submitted again too. The head is with anyone new
 * below him, however far: so does the server.
 */
function bringRejected(people, headKey) {
  const bring = (p) => {
    if (!p || !isRejected(p) || isChanged(p)) return
    p.resubmit = true
    withParents(p)
  }
  const withParents = (p) => {
    const parent = people.get(p.parent)
    bring(parent)
    if (parent && isWife(parent)) bring(people.get(parent.parent))
  }
  for (const p of [...people.values()]) {
    if (isPublic(p) && !p.gone && (p.added || isMoved(p) || (isRejected(p) && isChanged(p)))) withParents(p)
    if (p.added && isPublic(p) && isBelow(people, p, headKey)) bring(people.get(headKey))
  }
}

/**
 * How many visible children and wives, saved or new, would be left under the
 * person; 0: they can be deleted.
 * @param {Draft} draft
 * @param {string} key
 * @param {(id: number) => ({ id: number }[]|null|undefined)} [kidsOf]  the
 *   visible children with wives, if loaded; else they are only counted
 */
export function deleteBlock(draft, key, kidsOf) {
  const people = peopleOf(draft)
  const row = rowsByKey(draft).get(key)
  const known = [...people.values()]
  if (!row?.id || inFamily(draft, key)) return known.filter((p) => !p.gone && p.parent === key).length

  const come = known.filter((p) => !p.gone && p.parent === key && (p.added || isMoved(p))).length
  const isDecided = (p) => !!p && (p.gone || (isMoved(p) && p.parent !== key))
  const kids = kidsOf?.(row.id)
  const left = kids
    ? kids.filter((k) => !isDecided(people.get(keyOf(k.id)))).length
    : Math.max(0, row.was.children_count - known.filter((p) => p.was && p.was.parent === key && isDecided(p)).length)
  return come + left
}

/**
 * Those who would be left under the person, as moveKids takes them.
 * @param {object[]} [loaded]  the visible children with wives, if any of them
 *   are not in the family
 */
export function kidsToMove(draft, key, loaded = []) {
  const people = peopleOf(draft)
  const rows = draft.rows.filter((r) => !r.deleted && parentOf(r) === key && people.has(r.key))
  const isFree = (p) => !p || (!p.gone && p.parent === key)
  return [...rows, ...loaded.filter((k) => !rowsByKey(draft).has(keyOf(k.id)) && isFree(people.get(keyOf(k.id))))]
}

/**
 * Marks the row as deleted; an empty new one goes at once, and so do the empty
 * ones under it.
 * @returns {boolean} false, and nothing is done, while somebody is below (deleteBlock)
 */
export function deleteRow(draft, key, kidsOf) {
  const row = draft.rows.find((r) => r.key === key)
  if (!row || row.locked || deleteBlock(draft, key, kidsOf) > 0) return false
  const isEmpty = (r) => !r.id && !clean(r.name)
  draft.rows = draft.rows.filter((r) => r.parentKey !== key || !isEmpty(r))
  if (isEmpty(row) && !draft.rows.some((r) => r.parentKey === key)) draft.rows = draft.rows.filter((r) => r.key !== key)
  else row.deleted = true
  return true
}

/** The server lets the author delete the person; an editor cannot, unless everyone sees or saw them. */
export function mayDelete(row, { staff = false } = {}) {
  if (row.locked) return false
  return staff || !row.id || row.was.owner || row.was.was_public || (isPublic(row.was) && row.was.status === 'published')
}

/** The name everyone knows the person by, a row or not; of a new one, as typed. */
export function nameOf(draft, key) {
  const person = rowsByKey(draft).get(key) ?? [...draft.outside].find(([id]) => keyOf(id) === key)?.[1]
  return clean(person?.was?.name ?? person?.name)
}

/**
 * Forgets what the draft does with somebody outside the family: there is no row
 * to undo it in.
 * @returns {boolean} false when there is no such person
 */
export const dropOutsider = (draft, key) => key?.[0] === 'p' && draft.outside.delete(refOf(key).id)

/**
 * The parents whose children the changes are about, former and new.
 * @param {Draft} draft
 * @param {{ staff?: boolean, created?: Object<string, number> }} [options]
 *   created: ids of the new people by key, from the answer to the save
 * @returns {number[]}
 */
export function affectedParents(draft, { staff = false, created = {} } = {}) {
  const { changed, orders } = stepsOf(draft, staff)
  const keys = [...changed.flatMap((p) => [p.was?.parent, p.parent]), ...orders.map((o) => o.parentKey)]
  const ids = keys.filter(Boolean).map((key) => (key[0] === 'p' ? refOf(key).id : created[key]))
  return [...new Set(ids.filter((id) => id != null))]
}

/** Keys in the order to ask for, or null when nothing has to be asked. */
function orderOf(draft, people, parentKey) {
  const parent = people.get(parentKey)
  if (!parent || parent.gone) return null
  const children = childrenOf(people, parentKey)
  const keys = children.map((p) => p.key)
  if (keys.length < 2) return null
  const asked = draft.orders.get(parentKey)
  // The request may ask for what looks like the order there is, as long as that
  // one is only by the alphabet. Once all have their places it asks for nothing.
  const hasPlace = (p) => p.added || (p.was.parent === parentKey && p.place != null)
  const stillAsked = asked?.filter((k) => keys.includes(k)).length > 1 && agree(asked, keys) && !children.every(hasPlace)
  return stillAsked || !same(keys, untouched(draft, parentKey, children)) ? keys : null
}

/**
 * Keys of the children, rows or people, as the server will place them when
 * nobody moves a row: those who were there, new ones, then those who come.
 */
function untouched(draft, parentKey, children) {
  const stood = standing(draft.family, parentKey)
  const members = inOrder(draft.family).map((m) => keyOf(m.id))
  const at = (list, key) => (list.includes(key) ? list.indexOf(key) : list.length)
  const rank = ({ key }) => {
    if (stood.includes(key)) return [0, stood.indexOf(key)]
    return key[0] === 'n' ? [1, Number(key.slice(1))] : [2, at(members, key)]
  }
  const ranked = children.map(({ key, kind }) => ({ key, kind, rank: rank({ key }) }))
  return wivesFirst(ranked.sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1])).map((p) => p.key)
}

const childrenOf = (people, parentKey) => wivesFirst([...people.values()].filter((p) => p.parent === parentKey && !p.gone))

/** All the changes in the order to send: people, then orders. */
function stepsOf(draft, staff) {
  const people = peopleOf(draft, staff)
  const changed = [...people.values()].filter(isChanged)
  const orders = [...draft.orders.keys()]
    .map((parentKey) => ({ parentKey, keys: orderOf(draft, people, parentKey) }))
    .filter((o) => o.keys)
  return { people, changed, orders }
}

function changeOf(p) {
  if (p.added) {
    return { op: 'add', key: p.key, parent: refOf(p.parent), name: p.name, gender: p.gender, kind: p.kind, private: !isPublic(p) }
  }
  const { id } = refOf(p.key)
  if (p.gone) return { op: 'delete', id }
  const change = { op: 'change', id }
  if (isMoved(p)) change.parent = refOf(p.parent)
  if (p.name !== p.was.name) change.name = p.name
  if (p.gender !== p.was.gender) change.gender = p.gender
  return change
}

/**
 * The changes to send, those of the open request included: the server forgets
 * a waiting change that is not sent again.
 * @param {Draft} draft
 * @param {{ staff?: boolean }} [options]
 * @returns {object[]} FamilyChange[]
 */
export function toChanges(draft, { staff = false } = {}) {
  const { changed, orders } = stepsOf(draft, staff)
  return [
    ...changed.map(changeOf),
    ...orders.map(({ parentKey, keys }) => ({ op: 'order', parent: refOf(parentKey), children: keys.map(refOf) })),
  ]
}

/** Who waits for a moderator: `decide` and `orderMode` of PlanFamily. */
function reviewOf(people, staff) {
  const all = [...people.values()]
  // In the author's request once the save is done. `asking`: the question comes
  // back when people are moved under each other.
  const joins = (p, asking) => !!p && (p.inRequest || (p.added && isPublic(p)) || (isChanged(p) && resubmits(p, asking)))
  const resubmits = (p, asking = []) => {
    if (p.added || p.gone || !isPublic(p) || isPublished(p)) return false
    if (isRejected(p)) return true
    return isMoved(p) && !asking.includes(p) && joins(people.get(p.parent), [...asking, p])
  }
  const waits = (p) => {
    if (staff) return false
    if (p.gone) return isPublished(p) || p.wasPublic || childLeavesLater(p)
    if (p.added) return isPublic(p)
    return isPublished(p) || resubmits(p)
  }
  const childLeavesLater = (parent) =>
    all.some((p) => p.was && p.was.parent === parent.key && (p.gone ? waits(p) : isMoved(p) && isPublished(p)))
  const orderWaits = (key) => !staff && all.some((p) => isPublished(p) && (p.was.parent === key || p.parent === key))
  return { waits, orderWaits }
}

/**
 * The changes to show before they are sent.
 * @param {Draft} draft
 * @param {{ staff?: boolean }} [options]
 * @returns {{ review: Line[], direct: Line[] }} what goes to a moderator and
 *   what is saved at once
 */
export function summary(draft, { staff = false } = {}) {
  const { people, changed, orders } = stepsOf(draft, staff)
  const { waits, orderWaits } = reviewOf(people, staff)
  const namesakes = duplicates(draft)
  const headFather = draft.family.path?.find((p) => p.id === draft.head.was.parent_id)
  const shownName = (key, fallback) => {
    const p = people.get(key)
    return (p && (p.was?.name || p.name)) || fallback || (key === draft.head.was.parentKey && headFather?.name) || null
  }
  const stateOf = (p, at) => ({
    name: at.name,
    gender: at.gender,
    kind: p.kind,
    parentName: shownName(at.parent, at.parentName),
    parentKind: motherOrFather(people.get(at.parent)) ?? at.parentKind,
    ofHead: at.parent === draft.head.key,
    childrenCount: p.childrenCount,
  })
  const actionOf = (p) => {
    if (p.added) return 'add'
    if (p.gone) return 'delete'
    if (isMoved(p)) return 'move'
    return isRenamed(p) ? 'change' : 'resubmit'
  }
  const notesOf = (p, action) => {
    if (p.gone) return []
    const notes = []
    if (namesakes.has(p.key)) notes.push('duplicate')
    if (p.added && !isPublic(p)) notes.push('private')
    if (p.was && p.name !== p.was.name && p.childrenCount > 0) notes.push('children_stay')
    if (isRejected(p) && action !== 'resubmit') notes.push('resubmit')
    return notes
  }

  const review = []
  const direct = []
  for (const p of changed) {
    const action = actionOf(p)
    const line = {
      key: p.key,
      action,
      name: p.was ? p.was.name : p.name,
      isHead: p.key === draft.head.key || undefined,
      was: p.was ? stateOf(p, p.was) : null,
      now: p.gone ? null : stateOf(p, p),
      notes: notesOf(p, action),
    }
    ;(waits(p) ? review : direct).push(line)
  }
  for (const { parentKey, keys } of orders) {
    const names = (list) => list.map((k) => shownName(k)).filter(Boolean)
    const line = {
      key: parentKey,
      action: 'order',
      name: shownName(parentKey),
      was: { order: names(standing(draft.family, parentKey)) },
      now: { order: names(keys) },
      notes: [],
    }
    ;(orderWaits(parentKey) ? review : direct).push(line)
  }
  return { review, direct }
}

/**
 * Rows that cannot be sent. An empty new row is no fault, it is left out.
 * @returns {Map<string, 'nameRequired'|'nameTooLong'>}
 */
export function validate(draft) {
  const faults = new Map()
  for (const p of peopleOf(draft).values()) {
    if (p.gone) continue
    if (!p.name) faults.set(p.key, 'nameRequired')
    else if ([...p.name].length > MAX_NAME) faults.set(p.key, 'nameTooLong') // characters, as the server counts
  }
  return faults
}

/** There is something to lose: the draft is not what the server has already. */
export function isDirty(draft) {
  const saved = buildDraft(draft.family)
  return clean(draft.source) !== clean(saved.source) || !same(toChanges(draft), toChanges(saved))
}

const PARENT = {
  of: parentOf,
  was: (r) => r.was.parentKey,
  copy: (to, { parentKey, movedTo, movedFor }) => Object.assign(to, { parentKey, movedTo, movedFor }),
}
/** Parts of a row that are merged each on its own. */
const PARTS = [
  { of: (r) => clean(r.name), was: (r) => clean(r.was.name), copy: (to, { name }) => Object.assign(to, { name }) },
  { of: (r) => r.gender, was: (r) => r.was.gender, copy: (to, { gender }) => Object.assign(to, { gender }) },
  PARENT,
]

/**
 * Puts the author's edits over a newer family. Where both changed the same, the
 * edit stays and `was` is new.
 * @param {Draft} draft
 * @param {object} freshFamily
 * @returns {{ draft: Draft, conflicts: Set<string> }} conflicts: keys of the
 *   rows to look at again; a person who is gone has no row any more, and the
 *   key of a head or a wife may be about the order of the children
 */
export function rebase(draft, freshFamily) {
  const fresh = buildDraft(freshFamily)
  const base = buildDraft(draft.family) // what the author began with
  const conflicts = new Set()
  fresh.lastNew = draft.lastNew
  const isListed = (s) => draft.skipped.some((x) => x.name === s.name && x.action === s.action)
  fresh.skipped = [...draft.skipped, ...fresh.skipped.filter((s) => !isListed(s))]
  fresh.rows.push(...draft.rows.filter((r) => !r.id && !r.deleted).map((r) => ({ ...r })))
  const rows = rowsByKey(fresh)
  const oldRows = rowsByKey(draft)
  const baseRows = rowsByKey(base)
  const hasLeft = (key) => oldRows.has(key) && !rows.has(key)

  for (const row of fresh.rows) {
    if (row.id) continue
    if (hasLeft(parentOf(row))) {
      row.movedTo = null
      conflicts.add(row.key)
    }
    if (hasLeft(row.parentKey)) row.parentKey = fresh.head.key
  }
  for (const row of allRows(draft)) {
    if (row.id) mergeRow(row, baseRows.get(row.key), rows.get(row.key), { fresh, hasLeft, conflicts })
  }
  mergeOutside(draft, base, fresh, { hasLeft, conflicts })
  mergeOrders(draft, base, fresh, conflicts)
  followRules(fresh)
  for (const row of allRows(fresh)) {
    if (row.deleted && row.id && deleteBlock(fresh, row.key) > 0) conflicts.add(row.key)
  }
  if (clean(draft.source) !== clean(base.source)) fresh.source = draft.source
  return { draft: fresh, conflicts }
}

function mergeRow(row, from, to, { fresh, hasLeft, conflicts }) {
  if (!to) {
    if (isEdited(row)) conflicts.add(row.key)
    return
  }
  const isMine = PARTS.some((part) => part.of(row) !== part.of(from)) || row.deleted !== from.deleted || row.resubmit !== from.resubmit
  if (to.locked) {
    if (isMine) conflicts.add(row.key)
    return
  }
  const live = { name: to.was.name, gender: to.was.gender, parentKey: to.was.parentKey, movedTo: null, movedFor: [] }
  for (const part of PARTS) {
    // Put back by the author means «as it is», whatever that is now.
    if (part.of(row) !== part.of(from)) part.copy(to, part.of(row) === part.was(row) ? live : row)
    if (part.was(to) !== part.was(row) && part.of(to) !== part.was(to)) conflicts.add(row.key)
  }
  if (hasLeft(parentOf(to))) {
    PARENT.copy(to, live)
    conflicts.add(row.key)
  }
  if (parentOf(to) !== to.was.parentKey && isPublic(to.was) && takesOnlyPrivate(fresh, parentOf(to), to.movedTo)) conflicts.add(row.key)
  if (row.deleted !== from.deleted) to.deleted = row.deleted
  if (row.resubmit !== from.resubmit) to.resubmit = row.resubmit && isRejected(to.was)
  if (to.deleted && PARTS.some((part) => part.was(to) !== part.was(row))) conflicts.add(row.key)
}

function mergeOutside(draft, base, fresh, { hasLeft, conflicts }) {
  for (const id of new Set([...base.outside.keys(), ...draft.outside.keys()])) {
    const mine = draft.outside.get(id)
    if (same(mine, base.outside.get(id))) continue
    if (!mine) {
      fresh.outside.delete(id)
      continue
    }
    // Nobody can say where such a person is now, and a save that names one who
    // is gone would be refused without a row to show for it.
    const lost = [keyOf(mine.parentId), mine.toRef && refKey(mine.toRef)].find((key) => key && hasLeft(key))
    if (lost) conflicts.add(lost)
    else if (!rowsByKey(fresh).has(keyOf(id))) fresh.outside.set(id, { ...mine })
  }
}

function mergeOrders(draft, base, fresh, conflicts) {
  const byHand = (d, key) => (isByHand(d, key) ? shownUnder(d, key).map((r) => r.key) : null)
  for (const { key } of [fresh.head, ...fresh.rows.filter(isWife)]) {
    const live = standing(fresh.family, key)
    const mine = byHand(draft, key)
    if (!same(mine, byHand(base, key))) {
      if (mine && !fresh.orders.has(key)) fresh.orders.set(key, null)
      arrange(fresh, key, mine ?? untouched(fresh, key, shownUnder(fresh, key)))
    } else arrange(fresh, key, fresh.orders.get(key) ?? untouched(fresh, key, shownUnder(fresh, key)))
    // Asked for by the author or by the open request, it would replace what
    // somebody else has put in order since.
    const before = standing(draft.family, key)
    if (!agree(before, live) && fresh.orders.has(key) && orderOf(fresh, peopleOf(fresh), key)) conflicts.add(key)
  }
}
