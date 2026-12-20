import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import {
  addRow,
  affectedParents,
  buildDraft,
  canStep,
  deleteBlock,
  deleteRow,
  dropOutsider,
  duplicates,
  isDirty,
  addedElsewhere,
  knownWives,
  kidsToMove,
  mayDelete,
  moveKids,
  moveRow,
  mustBePrivate,
  nameOf,
  orderState,
  rebase,
  refKey,
  restoreRow,
  rowState,
  setParent,
  setPrivate,
  summary,
  toChanges,
  validate,
} from '../utils/family.js'

const person = (id, name, extra = {}) => ({
  id,
  name,
  alt_name: null,
  parent_id: 1,
  kind: 'person',
  gender: 'm',
  sort_order: null,
  access: 'public',
  status: 'published',
  children_count: 0,
  mine: false,
  owner: false,
  locked: false,
  in_request: false,
  was_public: false,
  note: null,
  ...extra,
})
const wife = (id, name, extra = {}) => person(id, name, { kind: 'wife', gender: 'f', ...extra })
const own = { mine: true, owner: true }
const pending = { ...own, status: 'pending', in_request: true }
const rejected = { ...own, status: 'rejected', note: 'why' }
const hidden = { ...own, access: 'private' }

/** Сақаба (1): wives Айша (2) and Бану (3), children of both and of no mother. */
const family = (extra = {}) => ({
  head: person(1, 'Сақаба', { parent_id: 90, children_count: 4 }),
  wives: [wife(2, 'Айша', { children_count: 2 }), wife(3, 'Бану', { children_count: 1 })],
  children: [
    person(10, 'Абай', { parent_id: 2 }),
    person(11, 'Берік', { parent_id: 2, children_count: 2 }),
    person(12, 'Рахым', { parent_id: 3 }),
    person(13, 'Ғани'),
    person(14, 'Дос'),
  ],
  generation: 12,
  path: [{ id: 90, name: 'Сеңге', alt_name: null }],
  only_private: false,
  can_edit_head: false,
  request: null,
  changes: [],
  version: 'v1',
  ...extra,
})
const withChild = (id, extra, rest = {}) => {
  const f = family(rest)
  f.children = f.children.map((c) => (c.id === id ? { ...c, ...extra } : c))
  return f
}

const state = (p, extra = {}) => ({
  name: p.name,
  gender: p.gender,
  kind: p.kind,
  parent_id: p.parent_id,
  parent_name: null,
  sort_order: null,
  status: '',
  note: null,
  ...extra,
})
let itemId = 0
const item = (action, p, after, extra = {}) => ({
  id: ++itemId,
  action,
  family_id: 1,
  family_name: 'Сақаба',
  person_id: p.id,
  before: state(p),
  after: after && state(p, after),
  result: null,
  ...extra,
})
const kid = (id) => family().children.find((c) => c.id === id)
const orderItem = (parent, was, wanted) =>
  item('order', parent, { order: wanted.map((id) => ({ id, name: '' })) }, {
    before: state(parent, { order: was.map((id) => ({ id, name: '' })) }),
  })

const row = (draft, key) => draft.rows.find((r) => r.key === key)
const keys = (draft, parentKey) => draft.rows.filter((r) => r.parentKey === parentKey).map((r) => r.key)
const named = (draft, name, where = { parentKey: 'p1' }) => {
  const key = addRow(draft, where)
  row(draft, key).name = name
  return key
}
const lines = (list) => list.map((l) => [l.action, l.key])

describe('buildDraft', () => {
  it('the rows stand as in the tree: the server sorts by bytes, with Қ after Т', () => {
    const draft = buildDraft(family({
      wives: [],
      children: [person(10, 'Рахым', { sort_order: 1 }), person(11, 'Жанболат'), person(12, 'Марат'), person(13, 'Қасым'), person(14, 'Әлихан')],
    }))
    expect(draft.rows.map((r) => r.name)).toEqual(['Рахым', 'Әлихан', 'Жанболат', 'Қасым', 'Марат'])
    expect(toChanges(draft)).toEqual([])
  })

  it('turns the family into rows, wives first', () => {
    const d = buildDraft(family())
    expect(d.head).toMatchObject({ key: 'p1', id: 1, name: 'Сақаба' })
    expect(d.rows.map((r) => r.key)).toEqual(['p2', 'p3', 'p10', 'p11', 'p12', 'p13', 'p14'])
    expect(row(d, 'p10')).toMatchObject({
      id: 10, name: 'Абай', gender: 'm', kind: 'person', parentKey: 'p2',
      isPrivate: false, deleted: false, resubmit: false, movedTo: null, locked: false,
    })
    expect(row(d, 'p10').was).toMatchObject({ name: 'Абай', parentKey: 'p2', status: 'published' })
    expect(d).toMatchObject({ version: 'v1', source: '', onlyPrivate: false })
    expect(toChanges(d)).toEqual([])
    expect(isDirty(d)).toBe(false)
  })

  it('lays the open request over the family', () => {
    const changes = [item('change', kid(10), { name: 'Абайқан' }), item('delete', kid(14), null)]
    const d = buildDraft(family({ request: { id: 5, source: 'Кітап' }, changes }))
    expect(rowState(d, row(d, 'p10'))).toBe('changed')
    expect(rowState(d, row(d, 'p14'))).toBe('deleted')
    expect(d.source).toBe('Кітап')
    expect(isDirty(d)).toBe(false)
    expect(toChanges(d)).toEqual([{ op: 'change', id: 10, name: 'Абайқан' }, { op: 'delete', id: 14 }])
  })

  it('asks only for what the request asks, over what others changed since', () => {
    const changes = [item('change', kid(10), { name: 'Абайқан' })]
    const d = buildDraft(withChild(10, { gender: 'f' }, { changes }))
    expect(toChanges(d)).toEqual([{ op: 'change', id: 10, name: 'Абайқан' }])
  })

  it('brings back moves: to another mother, to another father, of the head', () => {
    const changes = [
      item('change', kid(10), { parent_id: 3, parent_name: 'Бану' }),
      item('change', kid(13), { parent_id: 70, parent_name: 'Құмар' }),
      item('change', family().head, { parent_id: 71, parent_name: 'Біләл' }),
    ]
    const d = buildDraft(family({ changes }))
    expect(row(d, 'p10')).toMatchObject({ parentKey: 'p3', movedTo: null })
    expect(row(d, 'p13')).toMatchObject({ parentKey: 'p1', movedTo: { id: 70, name: 'Құмар' } })
    expect(rowState(d, row(d, 'p10'))).toBe('moved')
    expect(rowState(d, row(d, 'p13'))).toBe('moved')
    expect(toChanges(d)).toEqual([
      { op: 'change', id: 1, parent: { id: 71 } },
      { op: 'change', id: 10, parent: { id: 3 } },
      { op: 'change', id: 13, parent: { id: 70 } },
    ])
  })

  it('leaves out a new father who can no longer be seen', () => {
    const d = buildDraft(family({ changes: [item('change', kid(10), { name: 'Абайқан', parent_id: null })] }))
    expect(toChanges(d)).toEqual([{ op: 'change', id: 10, name: 'Абайқан' }])
  })

  it('says where a declined new person stands now, but not of one who is gone', () => {
    const under = { parent_id: 50, parent_name: 'Ерболат' }
    const add = (id, name) => item('add', person(id, name, under), under, { result: 'declined' })
    const d = buildDraft(family(), { declined: [add(51, 'Жиен'), add(null, 'Жоқ')] })
    expect(d.skipped).toEqual([{ name: 'Жиен', action: 'add', parent: { id: 50, name: 'Ерболат' } }, { name: 'Жоқ', action: 'add' }])
  })

  it('sends a declined change of another family of the request to that family', () => {
    const there = { family_id: 50, family_name: 'Ерболат', result: 'declined' }
    const declined = [
      item('delete', person(51, 'Нәби', { parent_id: 50 }), null, there),
      item('change', person(52, 'Риза', { parent_id: 50 }), { name: 'Риза Жаңа' }, there),
    ]
    expect(buildDraft(family(), { declined }).skipped).toEqual([
      { name: 'Нәби', action: 'delete', parent: { id: 50, name: 'Ерболат' } },
      { name: 'Риза', action: 'change', parent: { id: 50, name: 'Ерболат' } },
    ])
  })

  it('does not send a change of somebody gone or hidden to another family', () => {
    const there = { family_id: 50, family_name: 'Ерболат', result: 'declined', person_id: null }
    const declined = [item('change', person(52, 'Риза', { parent_id: 50 }), { name: 'Риза Жаңа' }, there)]
    expect(buildDraft(family(), { declined }).skipped).toEqual([{ name: 'Риза', action: 'change' }])
  })

  it('keeps people of the request who are not in the family', () => {
    const grandson = person(20, 'Немере', { parent_id: 11 })
    const changes = [
      item('delete', kid(11), null),
      item('change', grandson, { parent_id: 13, parent_name: 'Ғани', name: 'Немерe' }),
      item('change', person(21, 'Бала', { parent_id: 11 }), { parent_id: 70, parent_name: 'Құмар' }),
      item('delete', person(22, 'Кеткен', { parent_id: 77 }), null),
      item('change', person(null, 'Жоқ', { parent_id: 11 }), { name: 'Бар' }),
    ]
    const d = buildDraft(family({ changes }))
    expect(d.outside.get(21)).toMatchObject({ name: 'Бала', parentId: 11, toRef: { id: 70, name: 'Құмар' } })
    expect([...d.outside.keys()]).toEqual([20, 21, 22])
    expect(toChanges(d)).toEqual([
      { op: 'delete', id: 11 },
      { op: 'change', id: 20, parent: { id: 13 }, name: 'Немерe' },
      { op: 'change', id: 21, parent: { id: 70 } },
      { op: 'delete', id: 22 },
    ])
    expect(isDirty(d)).toBe(false)
  })

  it('tells a father from a mother outside the family as the request does', () => {
    const uncle = { parent_id: 70, parent_name: 'Құмар', parent_kind: 'person', parent_gender: 'm' }
    const aunt = { parent_id: 71, parent_name: 'Ажар', parent_kind: 'person', parent_gender: 'f' }
    const bala = person(21, 'Бала')
    const changes = [item('change', kid(13), uncle), item('change', bala, aunt, { before: state(bala, uncle) })]
    const lines = summary(buildDraft(family({ changes }))).review
    expect(lines.map((l) => [l.was.parentKind, l.now.parentKind])).toEqual([['person', 'person'], ['person', 'wife']])
  })

  it('keeps the order asked for, of the head and of a wife', () => {
    const f = family()
    const changes = [
      orderItem(f.head, [2, 3, 13, 14], [3, 2, 14, 13]),
      orderItem(f.wives[0], [10, 11], [11, 10]),
      orderItem(wife(99, 'Бөтен'), [1, 2], [2, 1]),
    ]
    const d = buildDraft(family({ changes }))
    expect(keys(d, 'p1')).toEqual(['p3', 'p2', 'p14', 'p13'])
    expect(keys(d, 'p2')).toEqual(['p11', 'p10'])
    expect(isDirty(d)).toBe(false)
    expect(toChanges(d)).toEqual([
      { op: 'order', parent: { id: 1 }, children: [{ id: 3 }, { id: 2 }, { id: 14 }, { id: 13 }] },
      { op: 'order', parent: { id: 2 }, children: [{ id: 11 }, { id: 10 }] },
    ])
  })

  it('keeps an asked order that equals the alphabet, with those who came since at the end', () => {
    const changes = [orderItem(family().wives[0], [10, 11], [10, 11])]
    const d = buildDraft(family({ changes }))
    expect(toChanges(d)).toEqual([{ op: 'order', parent: { id: 2 }, children: [{ id: 10 }, { id: 11 }] }])
    const f = family({ changes: [orderItem(family().wives[0], [10, 11], [11, 10])] })
    f.children.unshift(person(9, 'Аян', { parent_id: 2 }))
    expect(toChanges(buildDraft(f))[0].children).toEqual([{ id: 11 }, { id: 10 }, { id: 9 }])
  })
})

describe('a waiting move to a father who is not seen any more', () => {
  const gone = { parent_id: null, parent_name: 'Құмар' }
  const open = (...changes) => family({ request: { id: 5 }, changes })

  it('is listed for the author, the rename of the same item stays', () => {
    const d = buildDraft(open(item('change', kid(10), { ...gone, name: 'Абайхан' })))
    expect(d.skipped).toEqual([{ name: 'Абай', action: 'move' }])
    expect(toChanges(d)).toEqual([{ op: 'change', id: 10, name: 'Абайхан' }])
    const left = buildDraft(open(item('change', person(20, 'Немере', { parent_id: 14 }), gone)))
    expect(left.skipped).toEqual([{ name: 'Немере', action: 'move' }])
    expect(buildDraft(open(item('change', kid(10), { name: 'Абайхан' }), item('delete', kid(14), null))).skipped).toEqual([])
  })

  it('is listed after a rebase as well, once', () => {
    const d = buildDraft(open(item('change', kid(10), { parent_id: 70, parent_name: 'Құмар' })))
    const fresh = open(item('change', kid(10), gone))
    const again = rebase(d, fresh).draft
    expect(again.skipped).toEqual([{ name: 'Абай', action: 'move' }])
    expect(rebase(again, fresh).draft.skipped).toHaveLength(1)
  })
})

describe('declined changes', () => {
  it('puts them back only where nothing has changed since', () => {
    const declined = [
      item('change', kid(10), { name: 'Абайқан' }),
      item('change', { ...kid(13), name: 'Ескі' }, { name: 'Жаңа' }),
      item('change', kid(12), { gender: 'f' }, { result: 'accepted' }),
      item('delete', kid(14), null),
    ]
    const d = buildDraft(family(), { declined })
    expect(toChanges(d)).toEqual([{ op: 'change', id: 10, name: 'Абайқан' }, { op: 'delete', id: 14 }])
    expect(isDirty(d)).toBe(true)
  })

  it('names what it cannot put back', () => {
    const declined = [
      item('delete', kid(11), null),
      item('change', person(20, 'Немере', { parent_id: 11 }), { parent_id: 13, parent_name: 'Ғани' }),
      item('add', person(21, 'Шөбере', { parent_id: 20 }), {}, { before: null }),
      item('change', { ...kid(13), name: 'Ескі' }, { name: 'Жаңа' }),
      item('change', { ...kid(14), name: 'Ескі' }, { name: 'Дос' }),
      item('change', kid(10), { name: 'Абайқан' }),
      orderItem(family().wives[0], [10, 11, 99], [11, 10, 99]),
    ]
    const d = buildDraft(family(), { declined })
    expect(d.skipped).toEqual([
      { name: 'Немере', action: 'move' },
      { name: 'Шөбере', action: 'add' },
      { name: 'Ескі', action: 'change' },
      { name: 'Берік', action: 'delete' },
      { name: 'Айша', action: 'order' },
    ])
    expect(toChanges(d)).toEqual([{ op: 'change', id: 10, name: 'Абайқан' }])
    expect(rebase(d, family()).draft.skipped).toHaveLength(5)
    expect(buildDraft(family()).skipped).toEqual([])
  })

  it('names a move to a father who cannot be seen any more', () => {
    const only = buildDraft(family(), { declined: [item('change', kid(10), { parent_id: null })] })
    expect(toChanges(only)).toEqual([])
    expect(only.skipped).toEqual([{ name: 'Абай', action: 'move' }])
    const both = buildDraft(family(), { declined: [item('change', kid(10), { parent_id: null, name: 'Абайқан' })] })
    expect(toChanges(both)).toEqual([{ op: 'change', id: 10, name: 'Абайқан' }])
    expect(both.skipped).toEqual([{ name: 'Абай', action: 'move' }])
  })

  it('names what the open request has replaced, not what it asks for itself', () => {
    const changes = [
      item('change', kid(10), { name: 'Жаңа' }),
      item('change', kid(12), { parent_id: 2, parent_name: 'Айша' }),
      item('delete', kid(14), null),
      item('change', kid(13), { parent_id: 3, parent_name: 'Бану' }),
    ]
    const declined = [
      item('delete', kid(10), null),
      item('change', kid(12), { parent_id: 2, parent_name: 'Айша' }),
      item('delete', kid(14), null),
      item('change', kid(13), { parent_id: 2, parent_name: 'Айша' }),
    ]
    const d = buildDraft(family({ changes }), { declined })
    expect(d.skipped).toEqual([{ name: 'Абай', action: 'delete' }, { name: 'Ғани', action: 'move' }])
    expect(isDirty(d)).toBe(false)
  })

  it('names an order that the open request has replaced', () => {
    const w = family().wives[0]
    const f = () => {
      const x = family({ changes: [orderItem(w, [10, 11, 15], [15, 10, 11])] })
      x.children.push(person(15, 'Ержан', { parent_id: 2 }))
      return x
    }
    expect(buildDraft(f(), { declined: [orderItem(w, [10, 11, 15], [11, 10, 15])] }).skipped).toEqual([{ name: 'Айша', action: 'order' }])
    expect(buildDraft(f(), { declined: [orderItem(w, [10, 11, 15], [15, 10, 11])] }).skipped).toEqual([])
  })

  it('does not put a public child under a wife who has become private', () => {
    const wives = [family().wives[0], wife(3, 'Бану', { ...hidden, children_count: 1 })]
    const declined = [item('change', kid(10), { parent_id: 3, parent_name: 'Бану', gender: 'f' })]
    const d = buildDraft(family({ wives }), { declined })
    expect(toChanges(d)).toEqual([{ op: 'change', id: 10, gender: 'f' }])
    expect(d.skipped).toEqual([{ name: 'Абай', action: 'move' }])
  })

  it('does not delete someone who still has children', () => {
    const d = buildDraft(family(), { declined: [item('delete', kid(11), null), item('delete', family().wives[1], null)] })
    expect(toChanges(d)).toEqual([])
  })

  it('deletes a wife together with her children', () => {
    const d = buildDraft(family(), { declined: [item('delete', family().wives[1], null), item('delete', kid(12), null)] })
    expect(toChanges(d)).toEqual([{ op: 'delete', id: 3 }, { op: 'delete', id: 12 }])
  })

  it('puts back an order of the same children', () => {
    const f = family()
    expect(toChanges(buildDraft(f, { declined: [orderItem(f.wives[0], [10, 11], [11, 10])] }))).toHaveLength(1)
    expect(toChanges(buildDraft(f, { declined: [orderItem(f.wives[0], [11, 10], [10, 11])] }))).toEqual([])
  })

  it('submits rejected people again, the head too', () => {
    const f = withChild(13, rejected)
    f.head = { ...f.head, ...rejected }
    const declined = [item('add', f.head, {}, { before: null }), item('readd', kid(13), {}), item('add', kid(14), {}, { before: null })]
    const d = buildDraft(f, { declined })
    expect(row(d, 'p13').resubmit).toBe(true)
    expect(row(d, 'p14').resubmit).toBe(false)
    expect(rowState(d, row(d, 'p13'))).toBe('rejected')
    expect(toChanges(d)).toEqual([{ op: 'change', id: 1 }, { op: 'change', id: 13 }])
  })

  it('does not replace what a newer request asks', () => {
    const changes = [item('change', kid(10), { name: 'Жаңа' })]
    const d = buildDraft(family({ changes }), { declined: [item('change', kid(10), { name: 'Ескі' })] })
    expect(row(d, 'p10').name).toBe('Жаңа')
  })
})

describe('an order in a family nobody has put in order: the database has Қ after Т, the tree before', () => {
  const names = { 10: 'Абай', 11: 'Рахым', 12: 'Қасым' }
  // As the server sends them: by bytes.
  const kids = (extra = {}) => [10, 11, 12].map((id) => person(id, names[id], { ...extra[id] }))
  const byBytes = (extra = {}, rest = {}) => family({ wives: [], children: kids(extra), ...rest })
  const head = family().head

  it('a declined order is put back', () => {
    const d = buildDraft(byBytes(), { declined: [orderItem(head, [10, 11, 12], [12, 10, 11])] })
    expect(d.skipped).toEqual([])
    expect(keys(d, 'p1')).toEqual(['p12', 'p10', 'p11'])
    expect(toChanges(d)).toEqual([{ op: 'order', parent: { id: 1 }, children: [{ id: 12 }, { id: 10 }, { id: 11 }] }])
  })

  it('also when one was renamed since, the alphabet alone has moved them', () => {
    const f = byBytes()
    f.children = [person(11, 'Арман'), person(10, 'Әбіш'), person(12, 'Қасым')]
    const d = buildDraft(f, { declined: [orderItem(head, [10, 11, 12], [12, 10, 11])] })
    expect(d.skipped).toEqual([])
    expect(keys(d, 'p1')).toEqual(['p12', 'p10', 'p11'])
  })

  it('not when somebody came, or put them in order meanwhile', () => {
    const declined = [orderItem(head, [10, 11, 12], [12, 10, 11])]
    const skipped = [{ name: 'Сақаба', action: 'order' }]
    const came = byBytes()
    came.children = [...came.children, person(15, 'Ұлан')]
    expect(buildDraft(came, { declined }).skipped).toEqual(skipped)
    const ordered = byBytes({ 11: { sort_order: 1 }, 10: { sort_order: 2 }, 12: { sort_order: 3 } })
    ordered.children = [ordered.children[1], ordered.children[0], ordered.children[2]]
    expect(buildDraft(ordered, { declined }).skipped).toEqual(skipped)
  })

  it('with places for some of them the rest is compared as the database has it', () => {
    const f = byBytes({ 10: { sort_order: 1 } })
    const d = buildDraft(f, { declined: [orderItem(head, [10, 11, 12], [12, 10, 11])] })
    expect(d.skipped).toEqual([])
    expect(keys(d, 'p1')).toEqual(['p12', 'p10', 'p11'])
  })

  it('an order that waits is shown and sent again, and a rebase makes no conflict of the collation', () => {
    const f = () => byBytes({}, { request: { id: 4 }, changes: [orderItem(head, [10, 11, 12], [12, 10, 11])] })
    const d = buildDraft(f())
    expect(keys(d, 'p1')).toEqual(['p12', 'p10', 'p11'])
    expect(isDirty(d)).toBe(false)
    row(d, 'p10').name = 'Абайхан'
    const { draft: next, conflicts } = rebase(d, { ...f(), version: 'v2' })
    expect(conflicts.size).toBe(0)
    expect(keys(next, 'p1')).toEqual(['p12', 'p10', 'p11'])
    expect(toChanges(next).map((c) => c.op)).toEqual(['change', 'order'])
  })

  it('what the author has put in order by hand survives a rebase', () => {
    const d = buildDraft(byBytes())
    expect(keys(d, 'p1')).toEqual(['p10', 'p12', 'p11'])
    moveRow(d, 'p12', -1)
    const { draft: next, conflicts } = rebase(d, { ...byBytes(), version: 'v2' })
    expect(conflicts.size).toBe(0)
    expect(keys(next, 'p1')).toEqual(['p12', 'p10', 'p11'])
    moveRow(next, 'p12', 1)
    expect(toChanges(next)).toEqual([])
  })
})

describe('toChanges', () => {
  it('sends only what was changed, trimmed', () => {
    const d = buildDraft(family())
    row(d, 'p10').name = '  Абайқан '
    row(d, 'p11').name = ' Берік '
    row(d, 'p12').gender = 'f'
    row(d, 'p14').deleted = true
    expect(toChanges(d)).toEqual([
      { op: 'change', id: 10, name: 'Абайқан' },
      { op: 'change', id: 12, gender: 'f' },
      { op: 'delete', id: 14 },
    ])
    expect(isDirty(d)).toBe(true)
    row(d, 'p10').name = 'Абай'
    row(d, 'p12').gender = 'm'
    row(d, 'p14').deleted = false
    expect(isDirty(d)).toBe(false)
  })

  it('names new people by key, children of a new wife too', () => {
    const d = buildDraft(family())
    const w = named(d, 'Жаңа', { kind: 'wife', parentKey: 'p1' })
    const c = named(d, 'Бала', { parentKey: w })
    row(d, c).gender = 'f'
    row(d, 'p13').parentKey = w
    expect(toChanges(d)).toEqual([
      { op: 'add', key: 'n1', parent: { id: 1 }, name: 'Жаңа', gender: 'f', kind: 'wife', private: false },
      { op: 'change', id: 13, parent: { key: 'n1' } },
      { op: 'add', key: 'n2', parent: { key: 'n1' }, name: 'Бала', gender: 'f', kind: 'person', private: false },
    ])
  })

  it('skips empty new rows but not an existing one that was emptied', () => {
    const d = buildDraft(family())
    addRow(d, { parentKey: 'p1' })
    named(d, ' \u00a0 ')
    expect(toChanges(d)).toEqual([])
    expect(isDirty(d)).toBe(false)
    expect(validate(d).size).toBe(0)
    row(d, 'p10').name = '   '
    expect([...validate(d)]).toEqual([['p10', 'nameRequired']])
    expect(isDirty(d)).toBe(true)
  })

  it('wants a name for a new wife who already has children', () => {
    const d = buildDraft(family())
    const w = addRow(d, { kind: 'wife', parentKey: 'p1' })
    addRow(d, { parentKey: w })
    expect(validate(d).size).toBe(0)
    named(d, 'Бала', { parentKey: w })
    expect([...validate(d)]).toEqual([[w, 'nameRequired']])
  })

  it('forgets a new row that was deleted', () => {
    const d = buildDraft(family())
    row(d, named(d, 'Артық')).deleted = true
    expect(toChanges(d)).toEqual([])
  })

  it('counts characters, not UTF-16 units', () => {
    const d = buildDraft(family())
    row(d, 'p10').name = ` ${'😀'.repeat(255)} `
    expect(validate(d).size).toBe(0)
    const key = named(d, 'ә'.repeat(256))
    expect([...validate(d)]).toEqual([[key, 'nameTooLong']])
  })

  it('moves children of a deleted person who are not in the family', () => {
    const d = buildDraft(family())
    const key = named(d, 'Жаңа')
    row(d, 'p11').deleted = true
    d.outside.set(20, { name: 'Немере', parentId: 11, toRef: { key } })
    d.outside.set(21, { name: 'Бала', parentId: 11, toRef: { id: 70, name: 'Құмар' } })
    expect(toChanges(d)).toEqual([
      { op: 'delete', id: 11 },
      { op: 'add', key, parent: { id: 1 }, name: 'Жаңа', gender: 'm', kind: 'person', private: false },
      { op: 'change', id: 20, parent: { key } },
      { op: 'change', id: 21, parent: { id: 70 } },
    ])
  })

  it('drops a change of the request that was taken back', () => {
    const d = buildDraft(family({ changes: [item('change', kid(10), { name: 'Абайқан' })] }))
    row(d, 'p10').name = 'Абай'
    expect(toChanges(d)).toEqual([])
    expect(isDirty(d)).toBe(true)
  })

  it('works on a reactive draft', () => {
    const d = reactive(buildDraft(family({ changes: [item('change', kid(10), { name: 'Абайқан' })] })))
    expect(isDirty(d)).toBe(false)
    expect(moveRow(d, 'p14', -1)).toBe(true)
    named(d, 'Жаңа')
    expect(toChanges(d).map((c) => c.op)).toEqual(['change', 'add', 'order'])
    expect(rebase(d, family()).conflicts.size).toBe(0)
  })

  it('moves and restores on a reactive draft', () => {
    const d = reactive(buildDraft(family()))
    moveKids(d, 'p2', d.rows.filter((r) => r.parentKey === 'p2'), 'p3')
    moveKids(d, 'p14', [person(20, 'Немере', { parent_id: 14 })], 'p1')
    row(d, 'p2').deleted = true
    expect(toChanges(d).map((c) => [c.op, c.id])).toEqual([['delete', 2], ['change', 10], ['change', 11], ['change', 20]])
    restoreRow(d, 'p2')
    restoreRow(d, 'p14')
    expect(isDirty(d)).toBe(false)
    expect(keys(d, 'p2')).toEqual(['p10', 'p11'])
  })
})

describe('isDirty', () => {
  it('sees the source', () => {
    const d = buildDraft(family({ request: { id: 5, source: null } }))
    d.source = ' '
    expect(isDirty(d)).toBe(false)
    d.source = 'Кітап'
    expect(isDirty(d)).toBe(true)
  })
})

describe('order', () => {
  it('is not sent for a new child alone', () => {
    const d = buildDraft(withChild(13, { sort_order: 1 }))
    named(d, 'Жаңа')
    expect(toChanges(d).map((c) => c.op)).toEqual(['add'])
  })

  it('names the wives first, then all the remaining children of the parent', () => {
    const d = buildDraft(family())
    const child = named(d, 'Жаңа')
    const w = named(d, 'Гүл', { kind: 'wife', parentKey: 'p1' })
    addRow(d, { parentKey: 'p1' })
    row(d, 'p13').deleted = true
    row(d, 'p10').parentKey = 'p1'
    d.outside.set(20, { name: 'Немере', parentId: 11, toRef: { id: 1, name: 'Сақаба' } })
    expect(moveRow(d, child, -1)).toBe(true)
    expect(toChanges(d).filter((c) => c.op === 'order')).toEqual([
      { op: 'order', parent: { id: 1 }, children: [{ id: 2 }, { id: 3 }, { key: w }, { id: 10 }, { key: child }, { id: 14 }, { id: 20 }] },
    ])
  })

  it('moves among rows of the same parent and kind only, past those who leave', () => {
    const d = buildDraft(family())
    expect(moveRow(d, 'p2', -1)).toBe(false)
    expect(moveRow(d, 'p999', 1)).toBe(false)
    expect(moveRow(d, 'p3', 1)).toBe(false)
    expect(moveRow(d, 'p12', -1)).toBe(false)
    expect(isDirty(d)).toBe(false)
    const key = named(d, 'Жаңа')
    row(d, 'p14').deleted = true
    expect(moveRow(d, 'p14', -1)).toBe(false)
    expect(moveRow(d, key, -1)).toBe(true)
    expect(keys(d, 'p1')).toEqual(['p2', 'p3', key, 'p13', 'p14'])
  })

  it('is forgotten when the rows are moved back', () => {
    const d = buildDraft(family())
    moveRow(d, 'p13', 1)
    moveRow(d, 'p13', -1)
    expect(isDirty(d)).toBe(false)
    const key = named(d, 'Жаңа')
    moveRow(d, key, -1)
    expect(toChanges(d).at(-1).children).toEqual([{ id: 2 }, { id: 3 }, { id: 13 }, { key }, { id: 14 }])
  })

  it('of the request is dropped when the rows are moved back', () => {
    const d = buildDraft(family({ changes: [orderItem(family().wives[0], [10, 11], [11, 10])] }))
    moveRow(d, 'p10', -1)
    expect(toChanges(d)).toEqual([])
    expect(isDirty(d)).toBe(true)
  })
})

describe('order of the request that is in force already', () => {
  const asked = [orderItem(family().wives[0], [10, 11], [10, 11])]
  const placed = (extra = {}) => {
    const f = withChild(10, { sort_order: 1 }, extra)
    f.children[1].sort_order = 2
    return f
  }

  it('is not asked for again', () => {
    expect(toChanges(buildDraft(placed({ changes: asked })))).toEqual([])
  })

  it('is asked for while someone moves in', () => {
    const moved = item('change', kid(12), { parent_id: 2, parent_name: 'Айша' })
    const order = orderItem(family().wives[0], [10, 11], [10, 11, 12])
    expect(toChanges(buildDraft(placed({ changes: [moved, order] }))).map((c) => c.op)).toEqual(['change', 'order'])
  })
})

describe('rowState', () => {
  it('names the states of people nobody has touched', () => {
    const d = buildDraft(withChild(10, pending))
    expect(rowState(d, row(d, 'p10'))).toBe('pending')
    expect(rowState(d, row(d, 'p11'))).toBe(null)
    const r = buildDraft(withChild(10, rejected))
    expect(rowState(r, row(r, 'p10'))).toBe('rejected')
    const p = buildDraft(withChild(10, hidden))
    expect(rowState(p, row(p, 'p10'))).toBe('private')
  })

  it('tells a new public row from one only the author sees', () => {
    const d = buildDraft(family())
    const key = named(d, 'Жаңа')
    expect(rowState(d, row(d, key))).toBe('new')
    row(d, key).isPrivate = true
    expect(rowState(d, row(d, key))).toBe('private')
  })
})

describe('what is not seen in this family after a save', () => {
  it('addedElsewhere: new people under somebody who is neither the head nor a wife', () => {
    const d = buildDraft(family())
    named(d, 'Осында')
    const away = named(d, ' Ерболат ')
    setParent(d, away, { id: 70, name: 'Құмар' })
    const bride = named(d, 'Гүл', { kind: 'wife', parentKey: 'p1' })
    named(d, 'Гүлдің баласы', { parentKey: bride })
    setParent(d, bride, { id: 71, name: 'Білал' })
    const grandson = named(d, 'Немере')
    setParent(d, grandson, 'p11')
    setParent(d, 'p14', { id: 70, name: 'Құмар' }) // saved already: the family shows it
    expect(addedElsewhere(d)).toEqual([
      { name: 'Гүл', parent: { id: 71, name: 'Білал' } },
      { name: 'Ерболат', parent: { id: 70, name: 'Құмар' } },
      { name: 'Гүлдің баласы', parent: { id: 71, name: 'Білал' } },
      { name: 'Немере', parent: { id: 11, name: 'Берік' } },
    ])
    row(d, away).deleted = true
    expect(addedElsewhere(d).map((p) => p.name)).not.toContain('Ерболат')
  })

  it('knownWives: new wives with the name of one who is there; children are not asked about', () => {
    const d = buildDraft(family())
    const key = named(d, ' айша ', { kind: 'wife', parentKey: 'p1' })
    named(d, 'Гүл', { kind: 'wife', parentKey: 'p1' })
    named(d, 'Бану')
    expect(knownWives(d)).toEqual(['айша'])
    expect(duplicates(d).has(key)).toBe(false)
    row(d, key).deleted = true
    expect(knownWives(d)).toEqual([])
  })
})

describe('duplicates', () => {
  it('compares children of all mothers, in any case, and numbers the namesake', () => {
    const f = family()
    f.children.push(person(15, 'Әли', { parent_id: 3 }))
    const d = buildDraft(f)
    const key = named(d, ' рахым ', { parentKey: 'p2' })
    const second = named(d, 'ӘЛИ')
    expect([...duplicates(d)]).toEqual([
      ['p15', { key: second, n: 3 }],
      ['p12', { key, n: 3 }],
      [key, { key: 'p12', n: 2 }],
      [second, { key: 'p15', n: 1 }],
    ])
  })

  it('marks both namesakes, old ones too', () => {
    const d = buildDraft(withChild(13, { name: 'Абай' }))
    const first = named(d, 'Жаңа')
    const second = named(d, 'жаңа')
    expect([...duplicates(d)]).toEqual([
      ['p10', { key: 'p13', n: 1 }],
      ['p13', { key: 'p10', n: 1 }],
      [first, { key: second, n: 4 }],
      [second, { key: first, n: 3 }],
    ])
  })

  it('leaves out wives, those who leave and empty rows', () => {
    const d = buildDraft(family())
    named(d, 'Айша')
    addRow(d, { parentKey: 'p1' })
    addRow(d, { parentKey: 'p1' })
    named(d, 'Рахым')
    row(d, 'p12').deleted = true
    named(d, 'Дос')
    row(d, 'p14').movedTo = { id: 70, name: 'Құмар' }
    expect(duplicates(d).size).toBe(0)
  })
})

describe('deleteBlock', () => {
  const kids = [{ id: 20 }, { id: 21 }]

  it('counts the children nobody has decided about', () => {
    const d = buildDraft(family())
    expect(deleteBlock(d, 'p14', () => [])).toBe(0)
    expect(deleteBlock(d, 'p11', () => kids)).toBe(2)
    expect(deleteBlock(d, 'p11', () => null)).toBe(2)
    d.outside.set(20, { name: 'Немере', parentId: 11, toRef: { id: 13 } })
    expect(deleteBlock(d, 'p11', () => kids)).toBe(1)
    d.outside.set(21, { name: 'Бала', parentId: 11, toRef: { id: 13 } })
    expect(deleteBlock(d, 'p11', () => kids)).toBe(0)
    expect(deleteBlock(d, 'p11')).toBe(0)
  })

  it('knows the children of a wife from the rows', () => {
    const d = buildDraft(family())
    expect(deleteBlock(d, 'p2')).toBe(2)
    row(d, 'p10').deleted = true
    row(d, 'p11').parentKey = 'p3'
    expect(deleteBlock(d, 'p2')).toBe(0)
    addRow(d, { parentKey: 'p2' })
    expect(deleteBlock(d, 'p2')).toBe(0)
    named(d, 'Жаңа', { parentKey: 'p2' })
    expect(deleteBlock(d, 'p2')).toBe(1)
  })

  it('counts those who are being moved to the person', () => {
    const d = buildDraft(family())
    row(d, 'p13').movedTo = { id: 14, name: 'Дос' }
    expect(deleteBlock(d, 'p14', () => [])).toBe(1)
  })
})

describe('privacy', () => {
  it('makes all the new ones private under a private head', () => {
    const f = family({ only_private: true })
    f.head = { ...f.head, ...hidden }
    const d = buildDraft(f)
    expect(d.onlyPrivate).toBe(true)
    const key = named(d, 'Жаңа', { parentKey: 'p2' })
    expect(row(d, key).isPrivate).toBe(true)
    row(d, key).isPrivate = false
    expect(mustBePrivate(d, row(d, key))).toBe(true)
    expect(toChanges(d)[0].private).toBe(true)
  })

  it('follows a wife only the author sees, a new one too', () => {
    const d = buildDraft(family({ wives: [wife(2, 'Айша', { ...hidden, children_count: 2 }), wife(3, 'Бану', { children_count: 1 })] }))
    expect(row(d, named(d, 'Бір', { parentKey: 'p2' })).isPrivate).toBe(true)
    const w = named(d, 'Гүл', { kind: 'wife', parentKey: 'p1' })
    const c = named(d, 'Екі', { parentKey: w })
    expect(mustBePrivate(d, row(d, c))).toBe(false)
    row(d, w).isPrivate = true
    expect(toChanges(d).map((x) => x.private)).toEqual([true, true, true])
  })
})

describe('a rejected head', () => {
  const rejectedHead = (id, extra) => {
    const f = withChild(id, extra)
    f.head = { ...f.head, ...rejected }
    return f
  }

  it('is submitted again with a child', () => {
    const d = buildDraft(rejectedHead(13, rejected))
    row(d, 'p13').resubmit = true
    expect(toChanges(d)).toEqual([{ op: 'change', id: 1 }, { op: 'change', id: 13 }])
    expect(lines(summary(d, {}).review)).toEqual([['resubmit', 'p1'], ['resubmit', 'p13']])
  })

  it('is submitted again when a public person moves under him or his wife', () => {
    const d = buildDraft(rejectedHead(13, {}))
    row(d, 'p13').parentKey = 'p2'
    expect(toChanges(d)).toEqual([{ op: 'change', id: 1 }, { op: 'change', id: 13, parent: { id: 2 } }])
  })

  it('is submitted again with a new public child, and not with a private one', () => {
    const d = buildDraft(rejectedHead(13, {}))
    const key = named(d, 'Жаңа')
    expect(toChanges(d).map((c) => c.op)).toEqual(['change', 'add'])
    expect(lines(summary(d, {}).review)).toEqual([['resubmit', 'p1'], ['add', key]])
    // Staff submit nobody: the server refuses the child, and the draft does not promise otherwise.
    expect(lines(summary(d, { staff: true }).direct)).toEqual([['add', key]])
    expect(toChanges(d, { staff: true }).map((c) => c.op)).toEqual(['add'])
    row(d, key).isPrivate = true
    expect(summary(d, {}).review).toEqual([])
  })

  it('is submitted again with a new grandchild too, as the server does', () => {
    const d = buildDraft(rejectedHead(13, {}))
    setParent(d, named(d, 'Жаңа'), { id: 13, name: 'Ғани' })
    expect(lines(summary(d, {}).review)).toEqual([['resubmit', 'p1'], ['add', 'n1']])
  })

  it('brings a rejected wife as well', () => {
    const f = rejectedHead(13, {})
    f.wives[0] = { ...f.wives[0], ...rejected }
    const d = buildDraft(f)
    named(d, 'Жаңа', { parentKey: 'p2' })
    expect(toChanges(d).map((c) => [c.op, c.id])).toEqual([['change', 1], ['change', 2], ['add', undefined]])
  })
})

describe('summary', () => {
  it('tells what is saved at once from what waits for a moderator', () => {
    const f = withChild(14, pending)
    f.children.push(person(15, 'Өзім', hidden))
    const d = buildDraft(f)
    const open = named(d, 'Жаңа')
    const secret = named(d, 'Құпия')
    row(d, secret).isPrivate = true
    row(d, 'p10').name = 'Абайқан'
    row(d, 'p14').name = 'Досжан'
    row(d, 'p15').deleted = true
    const s = summary(d, { staff: false })
    expect(lines(s.review)).toEqual([['change', 'p10'], ['add', open]])
    expect(lines(s.direct)).toEqual([['change', 'p14'], ['delete', 'p15'], ['add', secret]])
    const all = summary(d, { staff: true })
    expect(all.review).toEqual([])
    expect(all.direct).toHaveLength(5)
  })

  it('gives plain values and codes of notes', () => {
    const d = buildDraft(family())
    row(d, 'p11').name = 'Берікбол'
    row(d, 'p12').parentKey = 'p2'
    row(d, 'p13').movedTo = { id: 70, name: 'Құмар' }
    const key = named(d, 'абай')
    row(d, key).isPrivate = true
    const { review, direct } = summary(d, {})
    expect(review).toEqual([
      {
        key: 'p11', action: 'change', name: 'Берік', notes: ['children_stay'],
        was: { name: 'Берік', gender: 'm', kind: 'person', parentName: 'Айша', parentKind: 'wife', ofHead: false, childrenCount: 2 },
        now: { name: 'Берікбол', gender: 'm', kind: 'person', parentName: 'Айша', parentKind: 'wife', ofHead: false, childrenCount: 2 },
      },
      expect.objectContaining({ key: 'p12', action: 'move', was: expect.objectContaining({ parentName: 'Бану' }), now: expect.objectContaining({ parentName: 'Айша' }) }),
      expect.objectContaining({ key: 'p13', action: 'move', now: expect.objectContaining({ parentName: 'Құмар' }) }),
    ])
    expect(direct).toEqual([
      {
        key, action: 'add', name: 'абай', was: null, notes: ['duplicate', 'private'],
        now: { name: 'абай', gender: 'm', kind: 'person', parentName: 'Сақаба', parentKind: 'person', ofHead: true, childrenCount: 0 },
      },
    ])
  })

  it('names the order and the people outside the family', () => {
    const d = buildDraft(family())
    moveRow(d, 'p11', -1)
    row(d, 'p14').deleted = true
    d.outside.set(20, { name: 'Немере', parentId: 14, toRef: { id: 13 } })
    expect(summary(d, {}).review).toEqual([
      expect.objectContaining({ key: 'p14', action: 'delete', name: 'Дос', now: null }),
      expect.objectContaining({
        key: 'p20', action: 'move', name: 'Немере',
        was: expect.objectContaining({ parentName: 'Дос' }), now: expect.objectContaining({ parentName: 'Ғани' }),
      }),
      { key: 'p2', action: 'order', name: 'Айша', was: { order: ['Абай', 'Берік'] }, now: { order: ['Берік', 'Абай'] }, notes: [] },
    ])
  })

  it('an order waits while a published child is listed or waits to leave', () => {
    const f = family()
    f.children = [
      person(13, 'Ғани', pending), person(14, 'Дос', pending), person(10, 'Абай', { parent_id: 2 }),
      person(15, 'Өзім', { ...hidden, parent_id: 2 }), person(16, 'Екі', { ...hidden, parent_id: 2 }),
    ]
    f.wives = [wife(2, 'Айша', pending)]
    const d = buildDraft(f)
    moveRow(d, 'p14', -1)
    expect(lines(summary(d, {}).direct)).toEqual([['order', 'p1']])
    moveRow(d, 'p16', 1)
    row(d, 'p10').deleted = true
    expect(lines(summary(d, {}).review)).toEqual([['delete', 'p10'], ['order', 'p2']])
  })

  it('a deletion waits when the person was public or a child leaves only by request', () => {
    const f = withChild(13, { ...hidden, was_public: true })
    f.wives[0] = { ...f.wives[0], ...pending, in_request: false }
    const d = buildDraft(f)
    for (const key of ['p13', 'p2', 'p10', 'p11']) row(d, key).deleted = true
    expect(lines(summary(d, {}).review)).toEqual([['delete', 'p2'], ['delete', 'p10'], ['delete', 'p11'], ['delete', 'p13']])
    const e = buildDraft(withChild(14, { ...pending, children_count: 1 }))
    row(e, 'p14').deleted = true
    e.outside.set(20, { name: 'Немере', parentId: 14, toRef: { id: 13 }, access: 'private', status: 'published' })
    expect(summary(e, {}).review).toEqual([])
    e.outside.get(20).access = 'public'
    expect(lines(summary(e, {}).review)).toEqual([['delete', 'p14'], ['move', 'p20']])
  })

  it('a pending person joins the request under someone from it', () => {
    const d = buildDraft(withChild(13, { ...pending, in_request: false }))
    row(d, 'p13').parentKey = 'p2'
    expect(lines(summary(d, {}).direct)).toEqual([['move', 'p13']])
    row(d, 'p13').parentKey = named(d, 'Гүл', { kind: 'wife', parentKey: 'p1' })
    expect(lines(summary(d, {}).review)[0]).toEqual(['move', 'p13'])
  })

  it('an edit of a rejected person submits them again', () => {
    const d = buildDraft(withChild(13, rejected))
    row(d, 'p13').name = 'Ғалым'
    expect(summary(d, {}).review).toEqual([expect.objectContaining({ action: 'change', notes: ['resubmit'] })])
    expect(summary(d, { staff: true }).direct).toHaveLength(1)
  })
})

describe('someone who has left the family', () => {
  // Child 16 was under wife 2 when the request was sent; now they are elsewhere.
  const gone = person(16, 'Кеткен', { parent_id: 2 })
  const changes = () => [item('change', gone, { name: 'Кетпен' }), orderItem(family().wives[0], [10, 11, 16], [11, 10, 16])]

  it('is neither in the order nor in the way of a deletion', () => {
    const d = buildDraft(family({ changes: changes() }))
    expect(toChanges(d)).toEqual([
      { op: 'change', id: 16, name: 'Кетпен' },
      { op: 'order', parent: { id: 2 }, children: [{ id: 11 }, { id: 10 }] },
    ])
    expect(deleteBlock(d, 'p2')).toBe(2)
    row(d, 'p10').deleted = true
    row(d, 'p11').deleted = true
    expect(deleteBlock(d, 'p2')).toBe(0)
  })

  it('is in the order where the request puts them', () => {
    const back = item('change', gone, { parent_id: 3, parent_name: 'Бану' })
    const order = orderItem(family().wives[1], [12], [12, 16])
    const d = buildDraft(family({ changes: [back, order] }))
    expect(toChanges(d)).toEqual([
      { op: 'change', id: 16, parent: { id: 3 } },
      { op: 'order', parent: { id: 3 }, children: [{ id: 12 }, { id: 16 }] },
    ])
  })

  it('does not hold a child who has no children any more', () => {
    const d = buildDraft(family({ changes: [item('change', person(20, 'Немере', { parent_id: 14 }), { name: 'Жаңа' })] }))
    expect(deleteBlock(d, 'p14')).toBe(0)
    expect(deleteBlock(d, 'p14', () => [])).toBe(0)
    expect(deleteBlock(d, 'p14', () => [{ id: 20 }])).toBe(1)
  })
})

describe('setParent', () => {
  it('moves to another mother, last, and back to the first place', () => {
    const d = buildDraft(family())
    expect(setParent(d, 'p10', 'p3')).toBe(true)
    expect(keys(d, 'p3')).toEqual(['p12', 'p10'])
    expect(toChanges(d)).toEqual([{ op: 'change', id: 10, parent: { id: 3 } }])
    expect(setParent(d, 'p10', { id: 2 })).toBe(true)
    expect(keys(d, 'p2')).toEqual(['p10', 'p11'])
    expect(isDirty(d)).toBe(false)
  })

  it('moves out of the family and back', () => {
    const d = buildDraft(family())
    setParent(d, 'p10', 'p3')
    const ref = { id: 70, name: 'Құмар', access: 'public', status: 'published' }
    expect(setParent(d, 'p10', ref)).toBe(true)
    expect(row(d, 'p10')).toMatchObject({ parentKey: 'p2', movedTo: ref })
    expect(keys(d, 'p2')).toEqual(['p10', 'p11'])
    expect(toChanges(d)).toEqual([{ op: 'change', id: 10, parent: { id: 70 } }])
    expect(setParent(d, 'p10', 'p1')).toBe(true)
    expect(row(d, 'p10')).toMatchObject({ parentKey: 'p1', movedTo: null })
    setParent(d, 'p10', 'p2')
    expect(isDirty(d)).toBe(false)
  })

  it('sends the order on the screen when someone left, came back and was moved', () => {
    const f = family()
    f.children.push(person(15, 'Ержан', { parent_id: 2 }))
    const d = buildDraft(f)
    setParent(d, 'p10', 'p3')
    moveRow(d, 'p11', 1)
    moveRow(d, 'p11', -1)
    setParent(d, 'p10', 'p2')
    expect(isDirty(d)).toBe(false)
    moveRow(d, 'p10', 1)
    moveRow(d, 'p10', 1)
    expect(keys(d, 'p2')).toEqual(['p11', 'p15', 'p10'])
    expect(toChanges(d)).toEqual([{ op: 'order', parent: { id: 2 }, children: [{ id: 11 }, { id: 15 }, { id: 10 }] }])
  })

  it('shows new rows before those who were moved, as the server will place them', () => {
    const d = buildDraft(family())
    setParent(d, 'p10', 'p3')
    const first = named(d, 'Бір', { parentKey: 'p3' })
    const second = addRow(d, { parentKey: 'p3' })
    expect(keys(d, 'p3')).toEqual(['p12', first, second, 'p10'])
    expect(toChanges(d).some((c) => c.op === 'order')).toBe(false)
    moveRow(d, second, -1) // still empty, but placed by hand
    const third = named(d, 'Үш', { parentKey: 'p3' })
    expect(keys(d, 'p3')).toEqual(['p12', second, first, 'p10', third])
    expect(toChanges(d).at(-1)).toEqual({ op: 'order', parent: { id: 3 }, children: [{ id: 12 }, { key: first }, { id: 10 }, { key: third }] })
    const r = rebase(d, family())
    expect(keys(r.draft, 'p3')).toEqual(keys(d, 'p3'))
  })

  it('goes back to the place the request asks for', () => {
    const d = buildDraft(family({ changes: [orderItem(family().wives[0], [10, 11], [11, 10])] }))
    setParent(d, 'p11', 'p1')
    setParent(d, 'p11', 'p2')
    expect(keys(d, 'p2')).toEqual(['p11', 'p10'])
    expect(isDirty(d)).toBe(false)
  })

  it('makes a new row private only as long as the rules want it, or the author', () => {
    const d = buildDraft(family({ wives: [wife(2, 'Айша', { ...hidden, children_count: 2 }), wife(3, 'Бану', { children_count: 1 })] }))
    const key = named(d, 'Жаңа', { parentKey: 'p2' })
    expect(row(d, key).isPrivate).toBe(true)
    setParent(d, key, 'p3')
    expect(row(d, key).isPrivate).toBe(false)
    setParent(d, key, { id: 70, name: 'Құмар', access: 'private', status: 'published' })
    expect(toChanges(d)[0]).toMatchObject({ parent: { id: 70 }, private: true })
    setParent(d, key, 'p3')
    row(d, key).isPrivate = true
    setParent(d, key, 'p2')
    setParent(d, key, 'p3')
    expect(row(d, key).isPrivate).toBe(true)
  })

  it('follows a new mother who becomes public again', () => {
    const d = buildDraft(family())
    const w = named(d, 'Гүл', { kind: 'wife', parentKey: 'p1' })
    row(d, w).isPrivate = true
    const c = named(d, 'Бала', { parentKey: w })
    row(d, w).isPrivate = false
    expect(toChanges(d).map((x) => x.private)).toEqual([false, false])
    expect(rowState(d, row(d, c))).toBe('new')
  })

  it('refuses what the server would', () => {
    const d = buildDraft(family({ wives: [wife(2, 'Айша', { children_count: 2 }), wife(3, 'Бану', { ...hidden, children_count: 1 })] }))
    expect(setParent(d, 'p10', 'p3')).toBe(false)
    expect(setParent(d, 'p10', { id: 70, name: 'Құмар', access: 'private' })).toBe(false)
    expect(setParent(d, 'p2', 'p3')).toBe(false)
    expect(setParent(d, 'p10', { id: 10 })).toBe(false)
    expect(setParent(d, 'n9', 'p2')).toBe(false)
    row(d, 'p14').deleted = true
    expect(setParent(d, 'p10', { id: 14 })).toBe(false)
    expect(isDirty(d)).toBe(true)
    row(d, 'p14').deleted = false
    expect(isDirty(d)).toBe(false)
    setParent(d, 'p12', 'p1')
    row(d, 'p3').deleted = true
    expect(setParent(d, 'p12', 'p3')).toBe(false)
    row(d, 'p3').deleted = false
    setParent(d, 'p10', { id: 11, name: 'Берік' })
    expect(setParent(d, 'p11', { id: 10 })).toBe(false)
    expect(setParent(d, 'p12', 'p3')).toBe(true) // a public child who is there already
  })
})

describe('moveKids and restoreRow', () => {
  it('leaves the waiting move of someone whose father is not seen as it was', () => {
    const grandson = person(20, 'Немере', { parent_id: null })
    const d = buildDraft(family({ request: { id: 5 }, changes: [item('change', grandson, { parent_id: 14, parent_name: 'Дос' })] }))
    const before = toChanges(d)
    expect(moveKids(d, 'p14', [], 'p13')).toBe(true)
    expect(d.outside.get(20)).toMatchObject({ parentId: null, toRef: { id: 13 } })
    row(d, 'p14').deleted = true
    expect(deleteBlock(d, 'p14')).toBe(0)
    restoreRow(d, 'p14')
    expect(toChanges(d)).toEqual(before)
    expect(d.outside.get(20)).toMatchObject({ parentId: null, toRef: { id: 14 }, movedFor: [] })
    expect(isDirty(d)).toBe(false)
  })

  const grandsons = [
    person(20, 'Немере', { parent_id: 11 }),
    person(21, 'Құпия', { ...hidden, parent_id: 11 }),
  ]

  it('moves grandchildren as what they are', () => {
    const d = buildDraft(family())
    expect(moveKids(d, 'p11', grandsons, { id: 70, name: 'Құмар' })).toBe(true)
    expect(deleteBlock(d, 'p11', () => grandsons)).toBe(0)
    row(d, 'p11').deleted = true
    const s = summary(d, {})
    expect(lines(s.review)).toEqual([['delete', 'p11'], ['move', 'p20']])
    expect(lines(s.direct)).toEqual([['move', 'p21']])
    expect(s.review[1]).toMatchObject({ was: { parentName: 'Берік' }, now: { parentName: 'Құмар' } })
    expect(restoreRow(d, 'p11')).toBe(true)
    expect(d.outside.size).toBe(0)
    expect(isDirty(d)).toBe(false)
  })

  it('moves the rows of a wife, new ones too, and puts them back', () => {
    const d = buildDraft(family())
    const key = named(d, 'Жаңа', { parentKey: 'p2' })
    expect(moveKids(d, 'p2', [{ id: 10 }, { id: 11 }, row(d, key)], 'p3')).toBe(true)
    expect(keys(d, 'p3')).toEqual(['p12', key, 'p10', 'p11'])
    expect(deleteBlock(d, 'p2')).toBe(0)
    row(d, 'p2').deleted = true
    setParent(d, 'p11', 'p1') // now the author's own wish
    restoreRow(d, 'p2')
    expect(keys(d, 'p2')).toEqual(['p10', key])
    expect(toChanges(d).map((c) => [c.op, c.id])).toEqual([['add', undefined], ['change', 11]])
  })

  it('moves all or nobody', () => {
    const d = buildDraft(family())
    const secret = { id: 70, name: 'Құмар', access: 'private', status: 'published' }
    expect(moveKids(d, 'p11', [grandsons[1], grandsons[0]], secret)).toBe(false)
    expect(moveKids(d, 'p11', grandsons, { id: 11 })).toBe(false)
    expect(moveKids(d, 'p11', grandsons, { id: 20 })).toBe(false)
    expect(moveKids(d, 'n9', grandsons, 'p1')).toBe(false)
    expect(d.outside.size).toBe(0)
    expect(moveKids(d, 'p11', [grandsons[1]], secret)).toBe(true)
  })

  it('undoes the moves of the open request with its deletion, not a rename', () => {
    const changes = [
      item('delete', family().wives[1], null),
      item('change', kid(12), { parent_id: 2, parent_name: 'Айша' }),
      item('delete', kid(11), null),
      item('change', grandsons[0], { parent_id: 13, parent_name: 'Ғани', name: 'Жаңа' }),
    ]
    const d = buildDraft(family({ changes }))
    expect(keys(d, 'p2')).toEqual(['p10', 'p11', 'p12'])
    restoreRow(d, 'p3')
    restoreRow(d, 'p11')
    expect(toChanges(d)).toEqual([{ op: 'change', id: 20, name: 'Жаңа' }])
    const r = rebase(d, family({ version: 'v2', changes }))
    expect(toChanges(r.draft)).toEqual(toChanges(d))
  })

  it('leaves alone a move that was not made for the deletion', () => {
    const changes = [item('change', person(20, 'Немере', { parent_id: 14 }), { parent_id: 13, parent_name: 'Ғани' })]
    const asked = [{ op: 'change', id: 20, parent: { id: 13 } }]
    const d = buildDraft(family({ changes }))
    row(d, 'p14').deleted = true
    restoreRow(d, 'p14')
    expect(toChanges(d)).toEqual(asked)
    // Another father was chosen for the deletion: back to the one of the request.
    moveKids(d, 'p14', [person(20, 'Немере', { parent_id: 14 })], 'p1')
    moveKids(d, 'p14', [person(20, 'Немере', { parent_id: 14 })], { id: 70, name: 'Құмар', access: 'public' })
    expect(toChanges(d)).toEqual([{ op: 'change', id: 20, parent: { id: 70 } }])
    restoreRow(d, 'p14')
    expect(toChanges(d)).toEqual(asked)
    expect(isDirty(d)).toBe(false)
  })

  for (const order of [['p3', 'p2'], ['p2', 'p3']]) {
    it(`undoes two chained deletions of wives, ${order.join(' then ')}`, () => {
      const d = buildDraft(family())
      moveKids(d, 'p3', [{ id: 12 }], 'p2')
      row(d, 'p3').deleted = true
      moveKids(d, 'p2', d.rows.filter((r) => r.parentKey === 'p2'), 'p1')
      row(d, 'p2').deleted = true
      expect(keys(d, 'p1')).toEqual(['p2', 'p3', 'p13', 'p14', 'p10', 'p11', 'p12'])
      order.forEach((key) => restoreRow(d, key))
      expect(keys(d, 'p3')).toEqual(['p12'])
      expect(keys(d, 'p2')).toEqual(['p10', 'p11'])
      expect(toChanges(d)).toEqual([])
    })

    it(`undoes two chained deletions of brothers, ${order.join(' then ')}`, () => {
      const [first, second] = order[0] === 'p3' ? ['p14', 'p13'] : ['p13', 'p14']
      const d = buildDraft(withChild(14, { children_count: 1 }))
      moveKids(d, 'p14', [person(20, 'Немере', { parent_id: 14 })], 'p13')
      row(d, 'p14').deleted = true
      expect(deleteBlock(d, 'p13', () => [])).toBe(1)
      // Nobody shows the panel who is on the way to 13: they go along.
      expect(moveKids(d, 'p13', [], 'p1')).toBe(true)
      expect(deleteBlock(d, 'p13', () => [])).toBe(0)
      row(d, 'p13').deleted = true
      expect(summary(d, {}).review.find((l) => l.key === 'p20').was.parentName).toBe('Дос')
      restoreRow(d, first)
      restoreRow(d, second)
      expect(d.outside.size).toBe(0)
      expect(toChanges(d)).toEqual([])
    })
  }

  it('puts back an order made by hand, whoever was deleted in between', () => {
    const d = buildDraft(family())
    moveRow(d, 'p10', 1)
    const asked = toChanges(d)
    row(d, 'p10').deleted = true
    moveKids(d, 'p2', [{ id: 11 }], 'p3')
    row(d, 'p2').deleted = true
    restoreRow(d, 'p2')
    restoreRow(d, 'p10')
    expect(keys(d, 'p2')).toEqual(['p11', 'p10'])
    expect(toChanges(d)).toEqual(asked)
  })

  it('puts back a child who was deleted after the move', () => {
    const d = buildDraft(family())
    moveKids(d, 'p3', [{ id: 12 }], 'p2')
    row(d, 'p3').deleted = true
    row(d, 'p12').deleted = true
    restoreRow(d, 'p3')
    restoreRow(d, 'p12')
    expect(toChanges(d)).toEqual([])
  })

  it('keeps the new name that the request asks for', () => {
    const changes = [item('delete', kid(11), null), item('change', grandsons[0], { name: 'Жаңа', parent_id: 13 })]
    const d = buildDraft(family({ changes }))
    moveKids(d, 'p11', grandsons.slice(0, 1), 'p1')
    expect(toChanges(d)[1]).toEqual({ op: 'change', id: 20, parent: { id: 1 }, name: 'Жаңа' })
  })
})

describe('rebase', () => {
  it('keeps the order of new rows under a wife without children, saved or new', () => {
    const f = () => family({ wives: [...family().wives, wife(4, 'Гүл')] })
    const d = buildDraft(f())
    const w = named(d, 'Жаңа жена', { kind: 'wife', parentKey: 'p1' })
    for (const parentKey of ['p4', w]) {
      named(d, 'аа', { parentKey })
      moveRow(d, named(d, 'яя', { parentKey }), -1)
    }
    const r = rebase(d, f())
    expect(toChanges(r.draft).filter((c) => c.op === 'order')).toHaveLength(2)
    expect(toChanges(r.draft)).toEqual(toChanges(d))
    expect(r.conflicts.size).toBe(0)
  })

  it('marks an order of the open request that somebody else has overtaken', () => {
    const f = (order) => {
      const x = family({ changes: [orderItem(family().wives[0], [10, 11, 15], [15, 10, 11])] })
      const own = { 10: 'Абай', 11: 'Берік', 15: 'Ержан' }
      x.children = [...order.map((id, i) => person(id, own[id], { parent_id: 2, sort_order: i + 1 })), kid(12), kid(13), kid(14)]
      return x
    }
    const d = buildDraft(f([10, 11, 15]))
    expect(rebase(d, f([10, 11, 15])).conflicts.size).toBe(0)
    const r = rebase(d, f([11, 10, 15]))
    expect(toChanges(r.draft)[0].children).toEqual([{ id: 15 }, { id: 10 }, { id: 11 }])
    expect([...r.conflicts]).toEqual(['p2'])
    expect(rebase(d, f([15, 10, 11])).conflicts.size).toBe(0)
  })

  it('keeps my name over another rename of the same row and marks it', () => {
    const d = buildDraft(family())
    row(d, 'p10').name = 'Абайқан'
    row(d, 'p11').gender = 'f'
    const f = family({ version: 'v2' })
    f.children[0].name = 'Абайдулла'
    f.children[1].name = 'Берікбол'
    f.children[4].name = 'Досжан'
    const r = rebase(d, f)
    expect(r.draft.version).toBe('v2')
    expect(row(r.draft, 'p10')).toMatchObject({ name: 'Абайқан', was: { name: 'Абайдулла' } })
    expect(row(r.draft, 'p11')).toMatchObject({ name: 'Берікбол', gender: 'f' })
    expect(row(r.draft, 'p14').name).toBe('Досжан')
    expect([...r.conflicts]).toEqual(['p10'])
  })

  it('has no conflict when both made the same change', () => {
    const d = buildDraft(family())
    row(d, 'p10').name = 'Абайқан'
    const r = rebase(d, withChild(10, { name: 'Абайқан' }))
    expect(r.conflicts.size).toBe(0)
    expect(isDirty(r.draft)).toBe(false)
  })

  it('lets go of a deleted person and keeps my new rows', () => {
    const d = buildDraft(family())
    row(d, 'p14').name = 'Досжан'
    const child = named(d, 'Жаңа', { parentKey: 'p3' })
    const empty = addRow(d, { parentKey: 'p1' })
    row(d, 'p13').parentKey = 'p3'
    const f = family()
    f.wives.pop()
    f.children = f.children.filter((c) => ![12, 14].includes(c.id))
    const r = rebase(d, f)
    expect(row(r.draft, 'p14')).toBeUndefined()
    expect(row(r.draft, child)).toMatchObject({ name: 'Жаңа', parentKey: 'p1' })
    expect(row(r.draft, empty)).toBeTruthy()
    expect(row(r.draft, 'p13').parentKey).toBe('p1')
    expect([...r.conflicts].sort()).toEqual([child, 'p13', 'p14'].sort())
    expect(addRow(r.draft, { parentKey: 'p1' })).toBe('n3')
  })

  it('marks what was already saved as a duplicate', () => {
    const d = buildDraft(family())
    const key = named(d, 'Жаңа')
    const f = family()
    f.children.push(person(50, 'Жаңа', pending))
    expect(duplicates(rebase(d, f).draft).get(key)).toEqual({ key: 'p50', n: 3 })
  })

  it('keeps what I took back of the request and takes what came into it', () => {
    const first = item('change', kid(10), { name: 'Абайқан' })
    const second = item('change', kid(12), { name: 'Рахымжан' })
    const d = buildDraft(family({ changes: [first, second] }))
    row(d, 'p10').name = 'Абай'
    const third = item('change', kid(13), { gender: 'f' })
    const r = rebase(d, withChild(10, { name: 'Абайдулла' }, { changes: [first, second, third] }))
    expect(toChanges(r.draft)).toEqual([{ op: 'change', id: 12, name: 'Рахымжан' }, { op: 'change', id: 13, gender: 'f' }])
    expect(r.conflicts.size).toBe(0)
  })

  it('marks a move to a mother whom only the author sees by now', () => {
    const d = buildDraft(family())
    setParent(d, 'p10', 'p3')
    const r = rebase(d, family({ wives: [family().wives[0], wife(3, 'Бану', { ...hidden, children_count: 1 })] }))
    expect([...r.conflicts]).toEqual(['p10'])
  })

  it('lets go of my edits of a person who is now read only', () => {
    const d = buildDraft(family())
    row(d, 'p10').name = 'Абайқан'
    const r = rebase(d, withChild(10, { locked: true, in_request: true }))
    expect(row(r.draft, 'p10').name).toBe('Абай')
    expect([...r.conflicts]).toEqual(['p10'])
  })

  it('marks a deletion when the person has changed or got a child', () => {
    const d = buildDraft(family())
    row(d, 'p13').deleted = true
    row(d, 'p14').deleted = true
    const f = withChild(13, { name: 'Ғалым' })
    f.children[4].children_count = 1
    const r = rebase(d, f)
    expect(row(r.draft, 'p13').deleted).toBe(true)
    expect([...r.conflicts].sort()).toEqual(['p13', 'p14'])
  })

  it('keeps the order, the moves outside the family and the source', () => {
    const d = buildDraft(family())
    const key = named(d, 'Жаңа')
    moveRow(d, key, -1)
    d.source = 'Кітап'
    row(d, 'p11').deleted = true
    d.outside.set(20, { name: 'Немере', parentId: 11, toRef: { key } })
    d.outside.set(21, { name: 'Бала', parentId: 11, toRef: { id: 70, name: 'Құмар' } })
    const f = family()
    f.children.push(person(50, 'Ерке'))
    const r = rebase(d, f)
    expect(r.draft.source).toBe('Кітап')
    expect(toChanges(r.draft).slice(-3)).toEqual([
      { op: 'change', id: 20, parent: { key } },
      { op: 'change', id: 21, parent: { id: 70 } },
      { op: 'order', parent: { id: 1 }, children: [{ id: 2 }, { id: 3 }, { id: 13 }, { key }, { id: 14 }, { id: 50 }] },
    ])
    expect(r.conflicts.size).toBe(0)
    expect(d.rows).toHaveLength(8)
  })

  it('marks the parent whose children somebody else has put in another order', () => {
    const d = buildDraft(family())
    moveRow(d, 'p11', -1)
    const f = family()
    f.children.push(person(9, 'Ян', { parent_id: 2 }))
    expect(rebase(d, f).conflicts.size).toBe(0)
    const other = family()
    other.children = [person(17, 'Ояз', { parent_id: 2 }), ...other.children]
    expect(rebase(d, other).conflicts.size).toBe(0)
    other.children.forEach((c) => { c.sort_order = { 11: 1, 10: 2, 17: 3 }[c.id] ?? null })
    moveRow(d, 'p11', 1)
    named(d, 'Жаңа', { parentKey: 'p2' })
    moveRow(d, 'n1', -1)
    expect([...rebase(d, other).conflicts]).toEqual(['p2'])
  })

  it('drops moves of the children of someone who is gone', () => {
    const d = buildDraft(family())
    row(d, 'p11').deleted = true
    d.outside.set(20, { name: 'Немере', parentId: 11, toRef: { id: 13 } })
    const f = family()
    f.children = f.children.filter((c) => c.id !== 11)
    const r = rebase(d, f)
    expect(toChanges(r.draft)).toEqual([])
    expect([...r.conflicts]).toEqual(['p11'])
  })
})

describe('helpers of the panel', () => {
  it('setPrivate: the children of a new wife follow her, and the rules win', () => {
    const d = buildDraft(family())
    const w = named(d, 'Кербез', { kind: 'wife', parentKey: 'p1' })
    const c = named(d, 'Ержан', { parentKey: w })
    expect(setPrivate(d, w, true)).toBe(true)
    expect([row(d, w).isPrivate, row(d, c).isPrivate]).toEqual([true, true])
    expect(setPrivate(d, c, false)).toBe(false)
    expect(setPrivate(d, w, false)).toBe(true)
    expect(row(d, c).isPrivate).toBe(false)
    expect(setPrivate(d, 'p10', true)).toBe(false)
  })

  it('deleteRow: marks, refuses while somebody is below, drops empty rows', () => {
    const d = buildDraft(family())
    expect(deleteRow(d, 'p10')).toBe(true)
    expect(rowState(d, row(d, 'p10'))).toBe('deleted')
    expect(deleteRow(d, 'p11')).toBe(false)
    expect(deleteRow(d, 'p3')).toBe(false)
    const empty = addRow(d, { parentKey: 'p3' })
    setParent(d, 'p12', 'p1')
    expect(deleteRow(d, 'p3')).toBe(true)
    expect(row(d, empty)).toBeUndefined()
    const typed = named(d, 'Ержан')
    deleteRow(d, typed)
    expect(row(d, typed).deleted).toBe(true)
    const blank = addRow(d, { parentKey: 'p1' })
    deleteRow(d, blank)
    expect(row(d, blank)).toBeUndefined()
  })

  it('deleteRow keeps an unnamed new wife as long as a row is shown under her', () => {
    const d = buildDraft(family())
    const w = addRow(d, { kind: 'wife', parentKey: 'p1' })
    const c = named(d, 'Ержан', { parentKey: w })
    expect(deleteRow(d, w)).toBe(false)
    setParent(d, c, { id: 70, name: 'Құмар' })
    expect(deleteRow(d, w)).toBe(true)
    expect(row(d, w).deleted).toBe(true)
    // After a rebase she is not there, the child still is.
    const { draft } = rebase(d, family({ version: 'v2' }))
    expect(row(draft, c)).toMatchObject({ parentKey: 'p1', movedTo: { id: 70 } })
  })

  it('canStep tells where moveRow goes', () => {
    const d = buildDraft(family())
    expect(['p10', 'p11'].map((k) => [canStep(d, k, -1), canStep(d, k, 1)])).toEqual([[false, true], [true, false]])
    d.rows.find((r) => r.key === 'p11').deleted = true
    expect(canStep(d, 'p10', 1)).toBe(false)
    expect(canStep(d, 'p99', 1)).toBe(false)
  })

  it('kidsToMove: the rows there and the loaded who are not decided yet', () => {
    const d = buildDraft(family())
    const loaded = [person(20, 'Немере', { parent_id: 14 }), person(21, 'Шөбере', { parent_id: 14 })]
    setParent(d, 'p13', 'p14')
    const c = named(d, 'Ержан')
    setParent(d, c, 'p14')
    const ids = () => kidsToMove(d, 'p14', loaded).map((k) => k.key ?? k.id)
    expect(ids()).toEqual(['p13', c, 20, 21])
    moveKids(d, 'p14', [loaded[0]], 'p1')
    expect(ids()).toEqual(['p13', c, 21])
    expect(moveKids(d, 'p14', kidsToMove(d, 'p14', loaded), 'p1')).toBe(true)
    expect(ids()).toEqual([])
    expect(deleteBlock(d, 'p14', () => loaded)).toBe(0)
  })

  it('moveKids leaves everybody when one of the people may only be read', () => {
    const d = buildDraft(family())
    expect(moveKids(d, 'p14', [person(20, 'Немере', { parent_id: 14, locked: true })], 'p1')).toBe(false)
    expect(d.outside.size).toBe(0)
  })

  it('mayDelete: an editor cannot delete what only the author and they see', () => {
    const rowWith = (extra) => buildDraft(withChild(14, extra)).rows.find((r) => r.key === 'p14')
    expect(mayDelete(rowWith({}))).toBe(true)
    expect(mayDelete(rowWith({ ...hidden, owner: false }))).toBe(false)
    expect(mayDelete(rowWith({ ...hidden, owner: false }), { staff: true })).toBe(true)
    expect(mayDelete(rowWith({ ...hidden, owner: false, was_public: true }))).toBe(true)
    expect(mayDelete(rowWith(pending))).toBe(true)
    expect(mayDelete(rowWith({ locked: true }))).toBe(false)
  })

  it('orderState: by the alphabet, put in order by hand, ordered already', () => {
    const d = buildDraft(family())
    expect(orderState(d, 'p2')).toBe('alphabet')
    named(d, 'Ержан', { parentKey: 'p2' })
    expect(orderState(d, 'p2')).toBe('alphabet')
    moveRow(d, 'p10', 1)
    expect(orderState(d, 'p2')).toBe('moved')
    const f = withChild(10, { sort_order: 1 })
    expect(orderState(buildDraft(f), 'p2')).toBe('set')
    expect(orderState(buildDraft(f), 'p1')).toBe('alphabet')
  })

  it('nameOf finds rows, the head and people outside; refKey reads the ref of an error', () => {
    const d = buildDraft(family())
    moveKids(d, 'p14', [person(20, 'Немере', { parent_id: 14 })], 'p1')
    row(d, 'p10').name = 'Абайхан'
    expect(['p1', 'p10', 'p20', 'p99'].map((k) => nameOf(d, k))).toEqual(['Сақаба', 'Абай', 'Немере', ''])
    expect(nameOf(d, named(d, ' Ержан '))).toBe('Ержан')
    expect([{ id: 3 }, { key: 'n1' }, {}, null].map(refKey)).toEqual(['p3', 'n1', null, null])
    expect(dropOutsider(d, 'p20')).toBe(true)
    expect(dropOutsider(d, 'p10')).toBe(false)
    expect(deleteBlock(d, 'p14')).toBe(0)
    expect(d.outside.size).toBe(0)
  })

  it('affectedParents: the former and the new ones, with the ids of new people', () => {
    const d = buildDraft(family())
    setParent(d, 'p10', { id: 70, name: 'Құмар' })
    row(d, 'p12').name = 'Рахымжан'
    const w = named(d, 'Кербез', { kind: 'wife', parentKey: 'p1' })
    named(d, 'Ержан', { parentKey: w })
    expect(affectedParents(d, { created: { [w]: 200, n2: 201 } }).sort((a, b) => a - b)).toEqual([1, 2, 3, 70, 200])
    const o = buildDraft(family())
    moveRow(o, 'p13', 1)
    expect(affectedParents(o)).toEqual([1])
  })

  it('a line says whether the parent is the mother', () => {
    const d = buildDraft(family())
    setParent(d, 'p10', 'p1')
    const [line] = summary(d).review
    expect([line.was.parentKind, line.now.parentKind]).toEqual(['wife', 'person'])
  })

  it('a new one under somebody else is told from those of the head', () => {
    const d = buildDraft(family())
    const parentOf = (key) => {
      const { parentName, parentKind, ofHead } = summary(d).review.find((l) => l.key === key).now
      return [parentName, parentKind, ofHead]
    }
    const [own, far, child, girls] = ['А', 'Ә', 'Б', 'В'].map((name) => named(d, name))
    setParent(d, far, { id: 70, name: 'Құмар', kind: 'person', gender: 'm' })
    setParent(d, child, 'p13')
    const girl = named(d, 'Қыз')
    row(d, girl).gender = 'f'
    setParent(d, girls, girl)
    expect([own, far, child, girls].map(parentOf)).toEqual([
      ['Сақаба', 'person', true], ['Құмар', 'person', false], ['Ғани', 'person', false], ['Қыз', 'wife', false],
    ])
  })
})
