/**
 * family.js
 *
 * Pure draft of a family for the family panel: the head, the wives and the
 * children as rows to edit, and the list of changes to send to
 * PUT /api/families/:id. What is saved at once and what waits for a moderator
 * follows PlanFamily of the backend (services/family_plan.go).
 */

/**
 * @typedef {{ id: number, name?: string } | { key: string }} Ref  an existing
 *   person, or a new row of the draft
 *
 * @typedef {Object} Row
 * @property {string} key  'p12' for person 12, 'n1' for a new one
 * @property {number|null} id
 * @property {string} name  as typed
 * @property {'m'|'f'} gender
 * @property {'person'|'wife'} kind
 * @property {string|null} parentKey  key of the mother or of the head
 * @property {boolean} isPrivate
 * @property {boolean} deleted
 * @property {boolean} resubmit  a rejected person is submitted again as they are
 * @property {Ref|null} movedTo  the new father when he is not in the family
 * @property {boolean} locked  read only
 * @property {object|null} was  the person as the server has them (FamilyMember
 *   with `parentKey`), null for a new one
 *
 * @typedef {Object} Outsider  someone not in the family whom its changes
 *   concern: a child of a deleted person, or anyone the open request names
 * @property {string} name
 * @property {number|null} parentId
 * @property {Ref|null} toRef  the new father
 * @property {string} [access]  with `status`: as the server has them. Without
 * @property {string} [status]  them the person counts as published.
 * The rest comes from the open request, so spread the old entry when another
 * father is chosen: gender, kind, parentName, newName, newGender, deleted.
 *
 * @typedef {Object} Draft
 * @property {Row} head  a Row too: the open request may be about the head
 * @property {Row[]} rows  wives, children, then new rows; those of one parent
 *   and kind are in the order to show
 * @property {Map<number, Outsider>} outside
 * @property {string} source
 * @property {string} version  `base` of the save
 * @property {boolean} onlyPrivate
 * @property {Map<string, { live: string[], asked: string[]|null }>} orders  by
 *   the parent whose rows were moved: the rows as they stood, and as the open
 *   request asks for them
 * @property {object} family  the answer of the server it was made of
 * @property {number} lastNew
 *
 * @typedef {Object} Line  one change «было → стало», without any UI text
 * @property {string} key  the row; for 'order' the parent, who may have
 *   another line of their own
 * @property {'add'|'change'|'move'|'delete'|'order'|'resubmit'} action  'move'
 *   may change the name and the gender as well
 * @property {string} name  as everyone knows the person; of a new one, the new
 * @property {LineState|null} was  null for 'add'
 * @property {LineState|null} now  null for 'delete'
 * @property {string[]} notes  'duplicate': a namesake in the family;
 *   'private': only the author sees the new person; 'children_stay': the
 *   renamed person has children; 'resubmit': the edit submits a rejected
 *   person again
 *
 * @typedef {{ name: string, gender: string, kind: string, parentName: string|null, childrenCount: number }
 *   | { order: string[] }} LineState  the second form is for 'order': names
 */

const MAX_NAME = 255

const keyOf = (id) => (id == null ? null : `p${id}`)
const refKey = (ref) => ref.key ?? keyOf(ref.id)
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
const wivesFirst = (list) => [...list.filter(isWife), ...list.filter((p) => !isWife(p))]
/** The children of the parent as the server has them, in its order. */
const standing = (family, parentKey) =>
  [...family.wives, ...family.children].filter((m) => keyOf(m.parent_id) === parentKey).map((m) => keyOf(m.id))
/** The rows that are to be children of the parent, in their present order. */
const keysUnder = (draft, parentKey) => wivesFirst(draft.rows.filter((r) => parentOf(r) === parentKey)).map((r) => r.key)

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
    deleted: false,
    resubmit: false,
    movedTo: null,
    locked: member.locked,
    was: { ...member, parentKey },
  }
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
    rows: [...family.wives, ...family.children].map(rowOf),
    outside: new Map(),
    source: family.request?.source ?? '',
    version: family.version,
    onlyPrivate: family.only_private,
    orders: new Map(),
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
    const row = rows.get(keyOf(item.person_id))
    if (!row) draft.outside.set(item.person_id, outsiderOf(item))
    else if (item.action === 'delete') row.deleted = true
    else layChange(draft, row, item)
  }
  for (const item of changes) layOrder(draft, item)
}

/** The parent the change asks for; null when it does not, or they are not seen any more. */
const askedParent = ({ before, after }) =>
  after?.parent_id != null && after.parent_id !== before.parent_id ? { id: after.parent_id, name: after.parent_name ?? '' } : null

function layChange(draft, row, item) {
  const { before, after } = item
  if (after.name !== before.name) row.name = after.name
  if (after.gender !== before.gender) row.gender = after.gender
  const parent = askedParent(item)
  if (!parent) return
  const key = keyOf(parent.id)
  if (inFamily(draft, key)) row.parentKey = key
  else row.movedTo = parent
}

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
  const stood = standing(draft.family, parentKey)
  const came = keysUnder(draft, parentKey).filter((k) => !stood.includes(k))
  draft.orders.set(parentKey, { live: [...stood, ...came], asked })
  arrange(draft, parentKey, asked)
}

/** Puts the rows of the parent in the order of the keys, the others after them. */
function arrange(draft, parentKey, keys) {
  const slots = []
  draft.rows.forEach((r, i) => parentOf(r) === parentKey && slots.push(i))
  const place = (r) => (keys.includes(r.key) ? keys.indexOf(r.key) : keys.length)
  const sorted = slots.map((i) => draft.rows[i]).sort((a, b) => place(a) - place(b))
  slots.forEach((slot, i) => {
    draft.rows[slot] = sorted[i]
  })
}

/** Puts back what a moderator declined, if the person is still as it was then. */
function layDeclined(draft, items) {
  const rows = rowsByKey(draft)
  const asBefore = (row, before) =>
    !!before && before.name === row.was.name && before.gender === row.was.gender && keyOf(before.parent_id) === row.was.parentKey
  const deleted = []
  for (const item of items) {
    const row = rows.get(keyOf(item.person_id))
    if (!row || row.locked || item.action === 'order' || isEdited(row)) continue
    if (item.action === 'add' || item.action === 'readd') row.resubmit = isRejected(row.was)
    else if (!asBefore(row, item.before)) continue
    else if (item.action === 'change') layChange(draft, row, item)
    else {
      row.deleted = true
      deleted.push(row)
    }
  }
  // A child that stays keeps the mother as well, so ask until nobody is blocked.
  const blocked = () => deleted.find((r) => r.deleted && deleteBlock(draft, r.key) > 0)
  for (let row = blocked(); row; row = blocked()) row.deleted = false
  for (const item of items) {
    const key = keyOf(item.person_id)
    if (item.action !== 'order' || draft.orders.has(key)) continue
    if (same(standing(draft.family, key), (item.before?.order ?? []).map((p) => keyOf(p.id)))) layOrder(draft, item)
  }
}

const isPublic = (p) => p.access === 'public'
const isRejected = (p) => isPublic(p) && p.status === 'rejected'

/**
 * The new person cannot be public: the father or the mother is not.
 * @param {Draft} draft
 * @param {Row} row
 */
export function mustBePrivate(draft, row) {
  if (draft.onlyPrivate) return true
  const mother = draft.rows.find((r) => r.key === row.parentKey)
  return !!mother && (mother.isPrivate || (!mother.id && mustBePrivate(draft, mother)))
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
    deleted: false,
    resubmit: false,
    movedTo: null,
    locked: false,
    was: null,
  }
  row.isPrivate = mustBePrivate(draft, row)
  draft.rows.push(row)
  return row.key
}

/**
 * Moves the row up (-1) or down (1) among those of the same parent and kind
 * who stay there.
 * @returns {boolean} false when there is nowhere to move
 */
export function moveRow(draft, key, step) {
  const row = draft.rows.find((r) => r.key === key)
  const near = draft.rows.filter(
    (r) => r.parentKey === row.parentKey && r.kind === row.kind && !r.deleted && parentOf(r) === r.parentKey,
  )
  const at = near.findIndex((r) => r.key === key)
  const other = at < 0 ? undefined : near[at + step]
  if (!other) return false

  const known = draft.orders.get(row.parentKey) ?? { live: [], asked: null }
  const came = keysUnder(draft, row.parentKey).filter((k) => !known.live.includes(k))
  draft.orders.set(row.parentKey, { ...known, live: [...known.live, ...came] })

  const indexOf = (k) => draft.rows.findIndex((r) => r.key === k)
  const [moved] = draft.rows.splice(indexOf(key), 1)
  draft.rows.splice(indexOf(other.key) + (step > 0 ? 1 : 0), 0, moved)
  return true
}

/**
 * The label of the row. A rejected person who is submitted again is still
 * 'rejected', a new one only the author will see is 'private'.
 * @returns {'new'|'changed'|'moved'|'deleted'|'pending'|'rejected'|'private'|null}
 */
export function rowState(draft, row) {
  if (row.deleted) return 'deleted'
  if (!row.id) return row.isPrivate || mustBePrivate(draft, row) ? 'private' : 'new'
  if (parentOf(row) !== row.was.parentKey) return 'moved'
  if (clean(row.name) !== clean(row.was.name) || row.gender !== row.was.gender) return 'changed'
  if (row.isPrivate) return 'private'
  return row.was.status === 'published' ? null : row.was.status
}

/**
 * Children with the name of another child of the head, by any mother. Only new,
 * renamed and not yet reviewed ones are marked: of two old namesakes nobody is
 * a mistake of the author.
 * @returns {Map<string, { key: string, n: number }>} the namesake and their
 *   number among the children of the same mother
 */
export function duplicates(draft) {
  const found = new Map()
  const kids = draft.rows.filter((r) => !isWife(r) && !r.deleted && clean(r.name) && inFamily(draft, parentOf(r)))
  const isFresh = (r) => !r.id || r.was.in_request || clean(r.name) !== clean(r.was.name)
  kids.forEach((row, i) => {
    if (!isFresh(row)) return
    const other = kids.find((r, j) => j !== i && (j < i || !isFresh(r)) && fold(r.name) === fold(row.name))
    if (!other) return
    const list = draft.rows.filter((r) => !isWife(r) && r.parentKey === other.parentKey)
    found.set(row.key, { key: other.key, n: list.findIndex((r) => r.key === other.key) + 1 })
  })
  return found
}

/**
 * Everyone the save knows of, by key, as it will leave them: the family and the
 * people outside it. Empty new rows are not there unless somebody is put under.
 */
function peopleOf(draft) {
  const people = new Map()
  const outside = [...draft.outside].map(([id, o]) => ({ id, ...o }))
  const parents = new Set([
    ...draft.rows.filter((r) => !r.deleted && clean(r.name)).map(parentOf),
    ...outside.filter((o) => o.toRef).map((o) => refKey(o.toRef)),
  ])
  for (const row of allRows(draft)) {
    if (!row.id && (row.deleted || (!clean(row.name) && !parents.has(row.key)))) continue
    const was = row.was ?? { access: row.isPrivate || mustBePrivate(draft, row) ? 'private' : 'public', status: 'pending' }
    people.set(row.key, {
      key: row.key,
      added: !row.id,
      name: clean(row.name),
      gender: row.gender,
      kind: row.kind,
      parent: parentOf(row),
      parentName: row.movedTo?.name,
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
    const { gender = 'm', parentName } = o
    const parent = keyOf(o.parentId)
    people.set(keyOf(o.id), {
      key: keyOf(o.id),
      added: false,
      name: clean(o.newName ?? o.name),
      gender: o.newGender ?? gender,
      kind: o.kind ?? 'person',
      parent: o.toRef ? refKey(o.toRef) : parent,
      parentName: o.toRef ? o.toRef.name : parentName,
      gone: !!o.deleted,
      resubmit: false,
      was: { name: clean(o.name), gender, parent, parentName },
      access: o.access ?? 'public',
      status: o.status ?? 'published',
      inRequest: !!o.in_request,
      wasPublic: !!o.was_public,
      childrenCount: o.children_count ?? 0,
    })
  }
  bringRejected(people)
  return people
}

const isMoved = (p) => !p.added && p.parent !== p.was.parent
const isRenamed = (p) => !p.added && (p.name !== p.was.name || p.gender !== p.was.gender)
const isChanged = (p) => p.added || p.gone || p.resubmit || isMoved(p) || isRenamed(p)
const isPublished = (p) => !p.added && isPublic(p) && p.status === 'published'

/**
 * A public person can be submitted only together with a rejected father, mother
 * or mother's husband: those are submitted again too.
 */
function bringRejected(people) {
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
  const known = [...people.values()]
  const left = known.filter((p) => !p.gone && p.parent === key).length
  const row = rowsByKey(draft).get(key)
  if (!row?.id) return left
  const kids = kidsOf?.(row.id)
  const undecided = kids
    ? kids.filter((k) => !people.has(keyOf(k.id))).length
    : Math.max(0, row.was.children_count - known.filter((p) => p.was && p.was.parent === key).length)
  return left + undecided
}

/** Keys in the order to ask for, or null when nothing has to be asked. */
function orderOf(draft, people, parentKey) {
  const parent = people.get(parentKey)
  if (!parent || parent.gone) return null
  const children = childrenOf(people, parentKey)
  const keys = children.map((p) => p.key)
  if (keys.length < 2) return null
  const { live, asked } = draft.orders.get(parentKey)
  const common = (list) => list.filter((k) => keys.includes(k))
  const isIn = (list) => same(common(list), keys.filter((k) => list.includes(k)))
  // The request may ask for what looks like the order there is, as long as that
  // one is only by the alphabet. Once all have their places it asks for nothing.
  const hasPlace = (p) => p.added || (p.was.parent === parentKey && p.place != null)
  const stillAsked = asked && common(asked).length > 1 && isIn(asked) && !children.every(hasPlace)
  return stillAsked || !isIn(live) ? keys : null
}

const childrenOf = (people, parentKey) => wivesFirst([...people.values()].filter((p) => p.parent === parentKey && !p.gone))

/** All the changes in the order to send: people, then orders. */
function stepsOf(draft) {
  const people = peopleOf(draft)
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
 * @returns {object[]} FamilyChange[]
 */
export function toChanges(draft) {
  const { people, changed, orders } = stepsOf(draft)
  // The server itself submits a rejected head again for a new public child.
  const isUnderHead = (p) => p.parent === draft.head.key || people.get(p.parent)?.parent === draft.head.key
  const headComes = !draft.head.resubmit && changed.some((p) => p.added && isPublic(p) && isUnderHead(p))
  const isImplied = (p) => headComes && p.key === draft.head.key && p.resubmit && !isMoved(p) && !isRenamed(p)
  return [
    ...changed.filter((p) => !isImplied(p)).map(changeOf),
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
  const { people, changed, orders } = stepsOf(draft)
  const { waits, orderWaits } = reviewOf(people, staff)
  const namesakes = duplicates(draft)
  const headFather = draft.family.path?.find((p) => p.id === draft.head.was.parent_id)
  const nameOf = (key, fallback) => {
    const p = people.get(key)
    return (p && (p.was?.name || p.name)) || fallback || (key === draft.head.was.parentKey && headFather?.name) || null
  }
  const stateOf = (p, at) => ({
    name: at.name,
    gender: at.gender,
    kind: p.kind,
    parentName: nameOf(at.parent, at.parentName),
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
      was: p.was ? stateOf(p, p.was) : null,
      now: p.gone ? null : stateOf(p, p),
      notes: notesOf(p, action),
    }
    ;(waits(p) ? review : direct).push(line)
  }
  for (const { parentKey, keys } of orders) {
    const names = (list) => list.map((k) => nameOf(k)).filter(Boolean)
    const line = {
      key: parentKey,
      action: 'order',
      name: nameOf(parentKey),
      was: { order: names(draft.orders.get(parentKey).live) },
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

const PARENT = { of: parentOf, was: (r) => r.was.parentKey, copy: (to, { parentKey, movedTo }) => Object.assign(to, { parentKey, movedTo }) }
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
  fresh.rows.push(...draft.rows.filter((r) => !r.id && !r.deleted).map((r) => ({ ...r })))
  const rows = rowsByKey(fresh)
  const oldRows = rowsByKey(draft)
  const baseRows = rowsByKey(base)
  const hasLeft = (key) => oldRows.has(key) && !rows.has(key)

  for (const row of fresh.rows) {
    if (row.id) continue
    if (hasLeft(row.parentKey)) {
      row.parentKey = fresh.head.key
      conflicts.add(row.key)
    }
    if (mustBePrivate(fresh, row)) row.isPrivate = true
  }
  for (const row of allRows(draft)) {
    if (row.id) mergeRow(row, baseRows.get(row.key), rows.get(row.key), { hasLeft, conflicts })
  }
  mergeOutside(draft, base, fresh, { hasLeft, conflicts })
  mergeOrders(draft, base, fresh, conflicts)
  for (const row of allRows(fresh)) {
    if (row.deleted && row.id && deleteBlock(fresh, row.key) > 0) conflicts.add(row.key)
  }
  if (clean(draft.source) !== clean(base.source)) fresh.source = draft.source
  return { draft: fresh, conflicts }
}

function mergeRow(row, from, to, { hasLeft, conflicts }) {
  if (!to) {
    if (isEdited(row)) conflicts.add(row.key)
    return
  }
  const isMine = PARTS.some((part) => part.of(row) !== part.of(from)) || row.deleted !== from.deleted || row.resubmit !== from.resubmit
  if (to.locked) {
    if (isMine) conflicts.add(row.key)
    return
  }
  const live = { name: to.was.name, gender: to.was.gender, parentKey: to.was.parentKey, movedTo: null }
  for (const part of PARTS) {
    // Put back by the author means «as it is», whatever that is now.
    if (part.of(row) !== part.of(from)) part.copy(to, part.of(row) === part.was(row) ? live : row)
    if (part.was(to) !== part.was(row) && part.of(to) !== part.was(to)) conflicts.add(row.key)
  }
  if (hasLeft(parentOf(to))) {
    PARENT.copy(to, live)
    conflicts.add(row.key)
  }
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
  const ask = (d, key) => (d.orders.has(key) ? orderOf(d, peopleOf(d), key) : null)
  for (const key of draft.orders.keys()) {
    if (!rowsByKey(fresh).has(key)) continue
    const mine = ask(draft, key)
    if (same(mine, ask(base, key))) continue
    const live = standing(fresh.family, key)
    const asked = fresh.orders.get(key)?.asked ?? null
    arrange(fresh, key, live) // as it is now, the rest after
    fresh.orders.set(key, { live: keysUnder(fresh, key), asked })
    if (!mine) continue
    arrange(fresh, key, keysUnder(draft, key))
    const before = standing(draft.family, key)
    if (!same(before.filter((k) => live.includes(k)), live.filter((k) => before.includes(k)))) conflicts.add(key)
  }
}
