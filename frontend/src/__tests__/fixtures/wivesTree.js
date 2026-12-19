/**
 * Fixture: a husband with four wives (branch mothers), each with three sons.
 *
 *   Машан(95)
 *   └─ 18.Жанжігіт(96)
 *      ├─ Күнбөпе(103)  wife, sort 1 — Байғазы(201), Барғана(202), Елқазы(203)
 *      ├─ Жүзбике(107)  wife, sort 2 — Жанторы(204), Байторы(205), Елторы(206)   (sons by sort_order)
 *      ├─ Бейбіт(110)   wife, sort 3 — Қойкелді(207), Қойсоймас(208), Қоймын(209)    (sons by sort_order)
 *      └─ Ешіге(113)    wife, sort 4 — Жанбыл(210), Жанболат(211), Сайболат(212)     (sons by sort_order)
 *
 * The array is deliberately NOT in display order (wives by name, sons of
 * Жүзбике by name): buildChildrenByParentId sorts by sort_order, then name.
 * `loadedParentIds` = 95, 96 and every wife.
 */

const base = { access: 'public', status: 'published', created_by: 1 }

const mk = (id, name, parent_id, extra = {}) => ({
  id,
  name,
  parent_id,
  has_children: false,
  ...base,
  ...extra,
})
const wife = (id, name, sort_order) => mk(id, name, 96, { kind: 'wife', sort_order, has_children: true })

export const WIFE_IDS = [103, 107, 110, 113]
export const SON_IDS = [201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 211, 212]

export const persons = [
  mk(95, 'Машан', null, { has_children: true }),
  mk(96, '18.Жанжігіт', 95, { has_children: true }),
  wife(110, 'Бейбіт', 3),
  wife(113, 'Ешіге', 4),
  wife(107, 'Жүзбике', 2),
  wife(103, 'Күнбөпе', 1),
  mk(201, 'Байғазы', 103, { has_children: true }),
  mk(202, 'Барғана', 103, { has_children: true }),
  mk(203, 'Елқазы', 103),
  mk(205, 'Байторы', 107, { sort_order: 2, has_children: true }),
  mk(206, 'Елторы', 107, { sort_order: 3 }),
  mk(204, 'Жанторы', 107, { sort_order: 1, has_children: true }),
  mk(207, 'Қойкелді', 110, { sort_order: 1, has_children: true }),
  mk(208, 'Қойсоймас', 110, { sort_order: 2 }),
  mk(209, 'Қоймын', 110, { sort_order: 3 }),
  mk(210, 'Жанбыл', 113, { sort_order: 1, has_children: true }),
  mk(211, 'Жанболат', 113, { sort_order: 2 }),
  mk(212, 'Сайболат', 113, { sort_order: 3 }),
]

export const loadedParentIds = new Set([95, 96, ...WIFE_IDS])
