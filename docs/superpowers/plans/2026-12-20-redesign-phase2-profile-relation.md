# Redesign phase 2: profile and «Как мы связаны» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the person profile (lineage column, children, siblings, notes, actions) and replace `/path` with a shareable «Как мы связаны» page that shows the common ancestor and both lines in a generation table.

**Architecture:** Pure helpers (`utils/lineage.js`, `utils/relation.js`) compute the line, its collapsed form and the relation table from store data. `stores/tree.js` `loadAncestorChain` reports how a chain ended. `views/PersonProfile.vue` and the new `views/RelationPage.vue` render the results with small components; no backend change.

**Tech Stack:** Vue 3.5 `<script setup>`, Pinia, Vue Router 4, vue-i18n 9 (composition, JIT), Vitest + happy-dom + @vue/test-utils.

**Spec:** `docs/superpowers/specs/2026-12-20-redesign-phase2-profile-relation-design.md`

## Global Constraints

- Branch `redesign/phase2-profile-relation` (from `redesign/phase1-shell-tree`). Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- No backend, SQL or migration changes. Data only from `/persons/:id`, `/persons/:id/children`, `/persons/search`, `/tree/roots`.
- CSP has no `unsafe-eval`: no eval-dependent code; keep `__INTLIFY_JIT_COMPILATION__: true`.
- Every new i18n key in all three locales `en`, `ru`, `kk` (`src/i18n/index.js`); `i18n.keys.spec.js` (parity) and `i18n.usage.spec.js` (every `t('…')` exists) must pass. No user-visible strings outside i18n in new or rewritten code.
- `utils/storage.js` instead of `localStorage`. No new npm dependencies.
- Styles only via tokens and shared classes from phase 1 (`styles/tokens.css`, `styles/base.css`: `.btn`, `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.card`, `.badge`, `.badge-public`, `.badge-private`); light and dark themes; `--text-3` never for body text on `--bg-2`.
- Pills reuse the tree look: has children → `--node-branch-bg`/`--node-branch-text` + «›»; no children → outline (`--line`, `--text-2`).
- One layout per screen: desktop and phone differ only by CSS (breakpoint 768px), never by a second template.
- Visibility badges via `visibilityBadge()` from `utils/permissions.js`; action rights via `canEditPerson`, `canAddChild`.
- Share via `shareLink(url, title, navigator, { preferShare: isPhone })` from `utils/share.js`; toast only for `'copied'` and `'failed'` (same as `TreePage`).
- `cd frontend && npx vitest run` and `npm run build` pass at the end of every task.

## Review Focus

1. A line cut by a hidden ancestor or a network error must not show wrong generation numbers or claim «no common ancestor» on a network failure — Task 1 (status), Task 2 (`complete` flag), Task 5/6 tests.
2. Fast clicks between profiles (A → B before A's data lands) must never show A's children under B — Task 5 test `ignores stale responses after :id change`.
3. Opening `/relation?a=X&b=Y` directly (shared link, cold store) must fill both names and show the table without user input — Task 6 test `restores both people from the query`.
4. Garbage in the query (`?a=abc`, `?a=999999`, only `b`) must not crash: invalid id = empty field; unknown id = «Человек не найден или скрыт» at that field — Task 6 test.
5. Russian plurals: 1 колено, 2 колена, 5 колен, 11 колен, 21 колено; «2 записи найдено» — Task 3 test.

---

### Task 1: Chain status in the store; drop `findPath`

**Files:**
- Modify: `frontend/src/stores/tree.js` (`loadAncestorChain`, `loadFocus`, remove `findPath`, `pathResult`)
- Test: `frontend/src/__tests__/treeStore.spec.js` (add), `frontend/src/__tests__/treeStore.focus.spec.js` (must stay green)

**Interfaces:**
- Produces: `loadAncestorChain(personId: number): Promise<'root'|'hidden'|'error'>` — `'root'` when the walk reached a node with `parent_id == null` (or an already-loaded node whose own chain is complete, see below); `'hidden'` when a request answered 404; `'error'` on any other failure (network, 5xx). The store keeps whatever it loaded in every case.
- Already-loaded shortcut: when the walk stops on a node that is already in `persons`, the result is computed by walking `parent_id` through the store: reaches `parent_id == null` → `'root'`; reaches an id not in the store → the status remembered for that chain end (keep a `Map<number, 'hidden'|'error'>` of ids whose fetch failed, `chainEndStatus`), defaulting to `'error'`. A later successful fetch of that id deletes it from the map.
- `loadFocus` keeps its current return value and behaviour.
- Removed: `findPath`, `pathResult` (and from the store's returned object).

- [ ] **Step 1: Write failing tests** in `treeStore.spec.js` (mock `api.get` as the existing tests do):
  - `loadAncestorChain returns 'root' when the chain reaches a root` — 3→2→1(parent null): result `'root'`, all three in `persons`.
  - `returns 'hidden' on a 404 in the middle` — 3→2, `/persons/2` rejects with `{ response: { status: 404 } }`: result `'hidden'`, only 3 in `persons`.
  - `returns 'error' on a network failure` — rejects with `new Error('Network Error')`: `'error'`.
  - `uses the store for already-loaded ancestors` — 2 and 1 preloaded (1 is a root), load 3: one request, result `'root'`.
  - `remembers how a cut chain ended` — first call ends `'hidden'` at 2; second `loadAncestorChain(3)` (3 now loaded) makes no request and returns `'hidden'`.
- [ ] **Step 2:** `cd frontend && npx vitest run src/__tests__/treeStore.spec.js` → the new tests FAIL.
- [ ] **Step 3:** Implement in `stores/tree.js`. `findPath`/`pathResult` stay until Task 6 (the old `PathPage` still uses them).
- [ ] **Step 4:** `npx vitest run` → all green (including `treeStore.focus.spec.js`, `treePage.spec.js`).
- [ ] **Step 5:** Commit `feat(store): report how an ancestor chain ended`.

### Task 2: Lineage and relation helpers

**Files:**
- Create: `frontend/src/utils/lineage.js`, `frontend/src/utils/relation.js`
- Test: `frontend/src/__tests__/lineage.spec.js`, `frontend/src/__tests__/relation.spec.js`

**Interfaces:**
- Consumes: `buildPathIds(id, personById)` from `utils/treeAccordion.js`, `buildPersonById(persons)` from `utils/treeUtils.js`.
- Produces:
  - `buildLineage(personId: number, personById: Map): Person[]` — root-most loaded ancestor first, the person last; `[]` if the person is not in the map.
  - `collapseLineage(line: Person[], { max = 10, head = 3, tail = 6 } = {}): Item[]` where `Item = { type: 'node', person: Person, gen: number } | { type: 'gap', count: number }`. `gen` = index + 1. If `line.length <= max` → all nodes. Otherwise first `head` nodes, one gap with `count = line.length - head - tail`, last `tail` nodes (gens keep their real numbers).
  - `computeRelation(lineA: Person[], lineB: Person[]): Relation` where lines run root → person and
    `Relation = { kind: 'same' } | { kind: 'none' } | { kind: 'ancestor', ancestor: 'a'|'b', distance: number, rows: Row[] } | { kind: 'common', lca: Person, lcaGen: number, downA: number, downB: number, rows: Row[] }`,
    `Row = { gen: number, a: Person|null, b: Person|null }`.
    Rules: same last id → `same`. LCA = last index `i` with `lineA[i].id === lineB[i].id` (lines start at the same root; if `lineA[0].id !== lineB[0].id` → `none`). If the LCA is A itself → `ancestor` with `ancestor: 'a'`, `distance = lineB.length - lineA.length`, rows from A's gen to B's gen with only `b` filled except the first row (`a: A, b: A`). Symmetric for B. Otherwise `common`: `lcaGen = i + 1`, `downA = lineA.length - 1 - i`, `downB = lineB.length - 1 - i`, `rows` = one row per gen from `lcaGen + 1` to `max(lineA.length, lineB.length)` with `a = lineA[gen-1] ?? null`, `b = lineB[gen-1] ?? null`.
    Generation numbers are positions in the line; callers pass only complete lines (status `'root'`) when they want numbers.

- [ ] **Step 1: Failing tests** (`lineage.spec.js`): `buildLineage` on fixture 1→2→4→6 returns ids `[1,2,4,6]`; unknown id → `[]`. `collapseLineage`: 10 nodes → 10 items, all `node`; 13 nodes → items `[n1,n2,n3,{gap,count:4},n8…n13]` with `gen` 8..13 on the tail; 11 nodes → gap count 2.
- [ ] **Step 2: Failing tests** (`relation.spec.js`) with plain objects `{id, name}`:
  - `common ancestor` — A line ids `[1,2,3,5,7]`, B `[1,2,4,6,8,9]`: `kind 'common'`, `lca.id 2`, `lcaGen 2`, `downA 3`, `downB 4`, rows gens 3..6, row gen 6 = `{a: null, b: {id: 9}}`.
  - `same person` — both `[1,2]` → `same`.
  - `A is an ancestor of B` — A `[1,2]`, B `[1,2,3,4]` → `{kind:'ancestor', ancestor:'a', distance:2}`, rows gens 2..4, first row `a.id === b.id === 2`.
  - `B is an ancestor of A` — mirrored → `ancestor: 'b'`.
  - `different roots` — A `[1,2]`, B `[9,10]` → `none`.
  - `empty line` — A `[]` → `none`.
- [ ] **Step 3:** `npx vitest run src/__tests__/lineage.spec.js src/__tests__/relation.spec.js` → FAIL.
- [ ] **Step 4:** Implement both files.
- [ ] **Step 5:** Tests → PASS; full `npx vitest run` green.
- [ ] **Step 6:** Commit `feat(utils): lineage collapse and relation table helpers`.

### Task 3: i18n plurals and PersonForm translations

**Files:**
- Modify: `frontend/src/i18n/index.js`, `frontend/src/views/SearchView.vue`, `frontend/src/components/PersonForm.vue`
- Test: `frontend/src/__tests__/i18n.plural.spec.js` (create); `personForm.parent.spec.js`, `editPerson.spec.js` must stay green

**Interfaces:**
- Produces: `pluralRules.ru` registered in `createI18n`; plural keys usable as `t('key', n)` / `t('key', { n }, n)`:
  - `plural.generations`: ru `'{n} колено | {n} колена | {n} колен'`, kk `'{n} буын'`, en `'{n} generation | {n} generations'`.
  - `search.recordsFound` becomes plural: ru `'{n} запись найдена | {n} записи найдено | {n} записей найдено'`, kk `'{n} жазба табылды'`, en `'{n} record found | {n} records found'`; `SearchView.vue` calls it with the count instead of concatenating.
- ru rule (exact): `(choice) => { const n = Math.abs(choice) % 100, n1 = n % 10; if (n > 10 && n < 20) return 2; if (n1 === 1) return 0; if (n1 >= 2 && n1 <= 4) return 1; return 2 }`.
- `PersonForm.vue`: every `isRu ? … : isKk ? … : …` becomes `t('personForm.<field>.<label|hint|…>')` with the exact current strings as values in each locale; the variables `isRu`/`isKk` disappear. No structural change.

- [ ] **Step 1: Failing tests** (`i18n.plural.spec.js`, mount-free: `import i18n from '../i18n'`; set `i18n.global.locale.value`): ru `plural.generations` for 1, 2, 5, 11, 21, 22 → `'1 колено'`, `'2 колена'`, `'5 колен'`, `'11 колен'`, `'21 колено'`, `'22 колена'`; ru `search.recordsFound` for 2 → `'2 записи найдено'`, 5 → `'5 записей найдено'`; en 1 → `'1 generation'`, 3 → `'3 generations'`; kk 3 → `'3 буын'`. Plus `PersonForm has no locale branches`: read the file text (`fs.readFileSync`) and `expect(src).not.toMatch(/isRu|isKk/)`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npx vitest run` green.
- [ ] **Step 5:** Commit `feat(i18n): plural rules, translated person form`.

### Task 4: `SearchBar` with optional v-model

**Files:**
- Modify: `frontend/src/components/SearchBar.vue`
- Test: `frontend/src/__tests__/searchBar.spec.js` (create)

**Interfaces:**
- Produces: `SearchBar` props `placeholder` (as now) and optional `modelValue: String` (default `undefined`); emits `select(person)` (as now) and `update:modelValue(text)` on input and on select. When `modelValue` is provided, the field shows it and follows external changes; when not, behaviour is identical to today. Results come from the value returned by the search, not from the shared `treeStore.searchResults` after an await: change `stores/tree.js` `searchPersons` to `return` the applied results array, or `null` when superseded (it currently returns nothing); `SearchBar` ignores `null`.

- [ ] **Step 1: Failing tests:** `shows modelValue and follows changes` (mount with `modelValue: 'Сеңге'`, input value; `setProps({ modelValue: 'Дауыл' })` → input value updates); `emits update:modelValue on typing`; `without modelValue keeps local text` (type, value stays); `ignores a superseded search` (`searchPersons` stub resolves `null` → no result list shown).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** green (header search overlay and `PersonForm` tests untouched and green).
- [ ] **Step 5:** Commit `feat(search-bar): optional v-model, ignore superseded results`.

### Task 5: Profile page

**Files:**
- Rewrite: `frontend/src/views/PersonProfile.vue`
- Create: `frontend/src/components/profile/LineageCard.vue`, `frontend/src/components/profile/PersonChips.vue`
- Delete: `frontend/src/components/profile/ProfileHeader.vue`, `frontend/src/components/profile/RelationshipCard.vue` (grep: no other importers)
- Modify: `frontend/src/i18n/index.js` (keys under `profile.*`)
- Test: `frontend/src/__tests__/personProfile.spec.js` (create)

**Interfaces:**
- Consumes: Task 1 `loadAncestorChain` status; Task 2 `buildLineage`, `collapseLineage`; Task 3 `plural.generations`; `visibilityBadge`, `canEditPerson`, `canAddChild`, `shareLink`; store `fetchPerson(id)`, `getChildren(id)`, `persons`.
- `PersonChips` props: `people: Person[]`; renders `<ul>` of `<router-link :to="'/person/' + p.id">` pills (`has_children` → branch look + «›»).
- `LineageCard` props: `items: Item[]` (from `collapseLineage`), `status: 'loading'|'root'|'hidden'|'error'`, `currentId: number`; emits `expand`, `retry`. `status 'hidden'` → first row «Выше — скрытые записи» (`profile.lineHiddenAbove`) and no gen numbers; `'error'` → `profile.lineFailed` + retry button; `'loading'` → skeleton rows.
- Page loading order (spec «Порядок загрузки»): `fetchPerson(id)` → then in parallel, each guarded by a request number `seq` captured at start: children (`getChildren(id)`), siblings (`getChildren(person.parent_id)` minus self; no parent → no section), line (`loadAncestorChain(id)` → status; line = `buildLineage(id, buildPersonById(treeStore.persons))`). Reload on `route.params.id` change (`watch` with `immediate: true`), not only `onMounted`.
- Header: `<h1>` name; generation `t('tree.generation', { n })` only when status `'root'`; `designation` if set; «жүз › род» = names of `line[1..3]` joined with « › » (only when status `'root'` and line length > 1); badge; buttons «Открыть в дереве» → `/tree/:id`, «Как мы связаны с…» → `/relation?a=:id`, «Поделиться» (`shareLink(location.origin + '/person/' + id, name, …)`); «⋯» menu (button `aria-haspopup="menu"`) with «Изменить» if `canEditPerson`, «Добавить ребёнка» → `/person/new?parent=:id` if `canAddChild`; no menu when both false.
- Sections: «Дети · N» (`profile.children` with count), empty → `profile.noChildren` («Детей в шежіре нет»); «Братья · N» (`profile.siblings`); «Справка и история» (`reference`, `history` with `white-space: pre-line`), empty → `profile.noInfo` («Сведений пока нет») + «Изменить» link when `canEditPerson`; children/siblings fetch error → `profile.listFailed` + retry.
- Not found → `tree.notFound` + router-link «К дереву» (`profile.toTree`) to `/tree`.
- Layout: grid `300px minmax(0,1fr)` ≥ 769px; single column below, line card after the header card.

- [ ] **Step 1: Failing tests** (mount with real Pinia, `api.get` mocked per URL; i18n plugin; router with `/person/:id`, `/tree/:id`, `/relation`, `/person/:id/edit`, `/person/new`):
  - `renders name, generation and line` — chain 84 Алаш → 86 Орта жүз → 88 Керей → 89 Абақ → 125 ЕСЕНТАЙ (5 nodes, root): `h1` «ЕСЕНТАЙ», text contains «5 колено», line shows 5 names, «Орта жүз › Керей › Абақ».
  - `collapses a long line` — 13-node chain: line shows 3 + «ещё 4» + 6; clicking the gap shows 13.
  - `siblings exclude the person` — parent's children [A, B, self] → siblings list A, B only.
  - `no children message`.
  - `hidden ancestor` — `/persons/<parent>` → 404: no «колено» text, «Выше — скрытые записи» shown.
  - `line network error shows retry` — reject with network error: `profile.lineFailed` text; click retry calls the chain again.
  - `menu by rights` — anonymous: no «⋯»; creator (`created_by === user.id`): «Изменить» and «Добавить ребёнка».
  - `ignores stale responses after :id change` — person 1 children resolve after navigating to 2: list shows 2's children only.
  - `not found` — `/persons/999` → 404: «Человек не найден или скрыт» and link to `/tree`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** green; `npm run build` OK.
- [ ] **Step 5:** Commit `feat(profile): lineage column, siblings, children and actions`.

### Task 6: «Как мы связаны» page

**Files:**
- Create: `frontend/src/views/RelationPage.vue`, `frontend/src/components/relation/RelationTable.vue`
- Modify: `frontend/src/router/index.js` (`/relation` route, `/path` → `{ path: '/path', redirect: to => ({ path: '/relation', query: to.query }) }`), `frontend/src/utils/menu.js` (`{ key: 'relation', to: '/relation', labelKey: 'nav.path' }` in place of `path`), `frontend/src/__tests__/menu.spec.js` (key `relation`), `frontend/src/stores/tree.js` (remove `findPath`, `pathResult`), `frontend/src/i18n/index.js` (`relation.*`; remove keys only `PathPage`/`PathView` used)
- Delete: `frontend/src/views/PathPage.vue`, `frontend/src/components/PathView.vue`
- Test: `frontend/src/__tests__/relationPage.spec.js` (create)

**Interfaces:**
- Consumes: Tasks 1, 2, 3, 4.
- Query: `a`, `b` parsed as positive integers (`/^\d+$/` → `Number`, anything else → `null`); reuse `parseId` if `TreePage.vue` already exports a helper, else add `parseId(value): number|null` to `utils/treeNav.js` with a unit test. Selecting a person: `router.replace({ query: { ...route.query, a|b: id } })`. Swap: replace with `{ a: b, b: a }` (missing ones omitted). «Выбрать других людей»: `router.replace({ query: {} })`.
- Field names: from `treeStore.persons` or `fetchPerson(id)`; not found → field empty + `tree.notFound` under it.
- Compute when both ids present: `Promise.all([loadAncestorChain(a), loadAncestorChain(b)])` with a `seq` guard; any `'error'` → `relation.loadFailed` + retry; else `computeRelation(buildLineage(a), buildLineage(b))`; if result `none` and either status is `'hidden'` the same `none` message applies (spec: «среди видимых записей»). Generation numbers in the table only when both statuses are `'root'`; otherwise the «Колено» column shows «—».
- Messages (keys, ru values): `relation.title` «Как мы связаны»; `relation.first` «Первый человек»; `relation.second` «Второй человек»; `relation.swap` «Поменять местами»; `relation.searching` «Ищем общего предка…»; `relation.headline` «{a} и {b} — родственники через {lca}»; `relation.summary` «Общий предок — {lca}, {gen}. {a} ниже него на {downA}, {b} — на {downB}.» where `{gen}` = `t('tree.generation', { n })` and `{downA}`/`{downB}` = `t('plural.generations', n)`; `relation.same` «Это один и тот же человек»; `relation.ancestor` «{x} — предок {y}, на {n} выше» (`{n}` = plural generations); `relation.none` «Общего предка среди видимых записей нет»; `relation.loadFailed` «Не удалось загрузить линию»; `relation.colGen` «Колено»; `relation.colLine` «Линия {name}»; `relation.lcaRow` «{name} — общий предок»; `relation.share` «Поделиться»; `relation.openTree` «Открыть в дереве»; `relation.reset` «Выбрать других людей». kk and en translations written by the implementer in the same style.
- `nav.path` labels stay (ru «Как мы связаны», en “How we're related”); set kk to «Қалай туыспыз». Add a `.sr-only` utility to `styles/base.css` if it does not exist.
- `RelationTable` props: `relation` (Task 2 `Relation` of kind `common` or `ancestor`), `nameA`, `nameB`, `showGen: boolean`, `aId`, `bId`; renders a real `<table>` with `<caption class="sr-only">`, header row, LCA row (`colspan="2"`), one row per `Row`; A and B cells highlighted (accent fill, `--accent-contrast` text); names are router-links to `/person/:id`; cells `text-overflow: ellipsis` with `title`.
- Share: `shareLink(origin + '/relation?a=' + a + '&b=' + b, t('relation.title'), …)`.

- [ ] **Step 1: Failing tests:**
  - `restores both people from the query` — cold store, `/relation?a=1012&b=610` with mocked chains (1012: 84→86→88→89→92→96→103→110→125→926→930→952→1012; 610: 84→…→110→123→294→301→606→607→610): both inputs filled, headline «Сақаба(Шаңия) и Дауыл — родственники через Байғазы», summary contains «8 колено», «на 5 колен», «на 6 колен»; table has 6 body rows after the LCA row.
  - `one id only` — `?a=1012`: first field filled, no table, no error.
  - `invalid and unknown ids` — `?a=abc&b=999999` (999999 → 404): no crash; second field shows «Человек не найден или скрыт».
  - `same person` and `ancestor` messages.
  - `network error shows retry` — a chain request rejects with network error: `relation.loadFailed`, retry re-runs.
  - `swap exchanges the query` — click swap → `route.query` `{a:'610', b:'1012'}`.
  - `/path redirects to /relation keeping the query`.
  - `menu has relation instead of path` (menu.spec updated).
- [ ] **Step 2:** FAIL. **Step 3:** Implement; delete old files; remove `findPath`/`pathResult`. **Step 4:** green; `npm run build` OK; `grep -rn "findPath\|PathView\|PathPage" src` → nothing.
- [ ] **Step 5:** Commit `feat(relation): how we are related page replaces /path`.

### Task 7: Final verification (controller)

- [ ] `cd backend && go build ./... && go vet ./... && go test ./...`; `cd frontend && npx vitest run && npm run build`.
- [ ] `grep -o 'new Function\|eval(' frontend/dist/assets/*.js` → nothing.
- [ ] Prod-CSP preview (`vite preview` with the prod CSP header, `/api` proxied read-only to prod): `/person/1012`, `/person/84`, `/relation?a=1012&b=610`, `/path` → no CSP errors.
- [ ] Visual check, light and dark, 1440px and 390px: profile of 1012 (line collapsed and expanded, children 14, siblings 4), relation 1012 ↔ 610, relation with a second-root person (`none`), same person.
- [ ] Spec criteria and Review Focus 1–5 walked through.
