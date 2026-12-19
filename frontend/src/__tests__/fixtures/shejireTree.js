/**
 * Shared fixture: a small Shejire tree used by accordion/layout/store tests.
 *
 *   Алаш(1)
 *   ├─ Орта жүз(2)
 *   │  ├─ Керей(4)
 *   │  │  └─ Сақаба(6)
 *   │  │     └─ 18 children, ids 100–117 (leaves)
 *   │  └─ Арғын(5)            has_children (children not loaded)
 *   └─ Ұлы жүз(3)             has_children (children not loaded)
 *   4455(9)                   second root, no children
 *
 * `loadedParentIds` = parents whose children were fetched: 1, 2, 4, 6.
 * Array order is the display order: siblings are sorted by sort_order, then
 * name (buildChildrenByParentId), so Керей/Арғын carry a manual order.
 */

const base = { access: 'public', status: 'published', created_by: 1 }

const mk = (id, name, parent_id, has_children = false, extra = {}) => ({
  id,
  name,
  parent_id,
  has_children,
  ...base,
  ...extra,
})

export const GRANDCHILD_IDS = Array.from({ length: 18 }, (_, i) => 100 + i)

export const persons = [
  mk(1, 'Алаш', null, true),
  mk(2, 'Орта жүз', 1, true),
  mk(3, 'Ұлы жүз', 1, true),
  mk(4, 'Керей', 2, true, { sort_order: 1 }),
  mk(5, 'Арғын', 2, true, { sort_order: 2 }),
  mk(6, 'Сақаба', 4, true),
  ...GRANDCHILD_IDS.map((id) => mk(id, `Сақаба ${id}`, 6, false)),
  mk(9, '4455', null, false),
]

export const loadedParentIds = new Set([1, 2, 4, 6])
