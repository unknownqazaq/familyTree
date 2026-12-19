# Редизайн, этап 1 (стиль, каркас, дерево): план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** заменить визуальную систему, каркас и страницу дерева фронтенда Shejire на дизайн из спеки: бирюзовые токены, шапка с выдвижным меню, горизонтальное дерево-«аккордеон» в духе tumalas. Бэкенд не меняется.

**Architecture:** вся логика дерева — в чистых функциях:
- модель видимых узлов — `utils/treeAccordion.js`;
- раскладка, подгонка и клавиатура — `utils/treeLayout.js`;
- права и метки — `utils/permissions.js`.

Компоненты только рисуют результат. Догрузку ветки делает новое действие `loadFocus` в `stores/tree.js` на существующих эндпоинтах. Токены — CSS-переменные в `src/styles/`. Старые `--c-*` временно получают значения новых через алиасы, к концу этапа алиасы удаляются.

**Tech Stack:** Vue 3 (script setup), Pinia, Vue Router 4, vue-i18n 9, Vite 5, Vitest + happy-dom, `@fontsource/golos-text`.

**Spec:** `docs/superpowers/specs/2026-12-19-redesign-phase1-shell-tree-design.md`. Читать вместе с планом. Макеты: https://claude.ai/artifact/WFMAMV845gWTjDRfoDVcBM, ряд «Основа: подход tumalas.kz».

## Global Constraints

- **Бэкенд, миграции и nginx не трогаются.** Данные только из `/tree/roots`, `/persons/:id`, `/persons/:id/children`, `/persons/search`, `/tree/path/:from/:to`, `POST/PUT/DELETE /persons`.
- **CSP прода:** `script-src 'self' 'unsafe-inline'; font-src 'self'`. Без eval-зависимых библиотек. `__INTLIFY_JIT_COMPILATION__: true` в `vite.config.js` остаётся. Шрифты и стили только локальные, Google Fonts нельзя.
- **i18n:** локали в `src/i18n/index.js` называются `en`, `ru`, `kk`. Каждый новый ключ — во все три. Новый и переписанный код не содержит строк в обход i18n. Старые обходы в `PersonProfile.vue` и `PersonForm.vue` не трогать.
- `utils/storage.js` (`safeGetItem`/`safeSetItem`) вместо `localStorage`.
- **Зависимости:**
  - добавляется только `@fontsource/golos-text` (решение плана: woff2 попадают в бандл и отдаются с нашего домена);
  - удаляются неиспользуемые `vis-network` и `vis-data`.
- **Палитра светлой темы** (значения из спеки):
  - фон `#ffffff`, вторичный фон `#f6f8f7`, разделители `#e7ecea`;
  - текст `#12201e` / `#4b5d59` / `#6b7d79`;
  - акцент `#1d5c57`, наведение `#14403d`;
  - FAB `#d98a2b`;
  - узел с детьми `#d6e9e3` / текст `#12332f`;
  - узел без детей: белый, рамка `#d4dedb`, текст `#4b5d59`;
  - узел на пути: белый, рамка 2px акцентом;
  - выбранный: заливка акцентом, белый текст;
  - связи `#b9c7c3`.
- **Тёмная тема:** оттенки подбирает исполнитель, контраст текста ≥ 4.5:1.
- **Размеры:**
  - радиусы: пилюля = h/2, карточки 14px, поля и кнопки 10px;
  - шапка 60px (на телефоне ≤ 640px — 56px);
  - пилюля высотой 32, вертикальный шаг 40.
- **Видимость.** Пилюля публичной опубликованной записи не показывает ни id, ни доступ. Остальные видимые записи несут метку:
  - `status=pending` → «на проверке»;
  - `status=rejected` → «отклонено»;
  - иначе `access=private` → «личное».
- **Права в карточке:**
  - «Изменить» — `created_by === user.id`, staff или admin;
  - «Удалить» — `created_by === user.id` или admin;
  - «Добавить ребёнка» — любой вошедший.
- **Ни одна функция прода не пропадает:** «найти путь» переезжает на `/path`; добавление, правка и удаление остаются.
- **Ветка:** `redesign/phase1-shell-tree` от `main`. Коммиты с trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

Ниже то, что спека подразумевает, но легко упустить. За каждый пункт отвечает указанная задача, и в ней есть тест на него.

1. **`/tree/:id` с несуществующим или чужим приватным id** (API отдаёт 404/403). Ожидание: видны корни, в карточке «Человек не найден», без вечного индикатора. Тест — Task 4 (`loadFocus` → `null`), реакция страницы — Task 8.
2. **Очень длинное имя** (40+ символов, «Күнбөпе (жұбайы)», CAPS). Ожидание: ширина пилюли не больше 240, текст обрезается многоточием, полное имя — в `title` и карточке. Тест — Task 3 (`estimatePillWidth`).
3. **Выбран человек с 18 детьми.** Ожидание: дети не перекрывают друг друга и соседние группы, подгонка держит в кадре выбранного и центр группы детей. Тест — Task 3.
4. **Быстрые клики:** выбрать A, затем B до того, как догрузится A. Ожидание: в `persons` нет дублей id, подгонка применяется только для последнего выбора. Тесты — Task 4 (параллельные `loadFocus`) и Task 8 (счётчик `focusSeq`).
5. **Удаление выбранного человека.** Ожидание: он и его загруженные потомки пропадают из стора, URL уходит на `/tree/:parentId` (у корня — на `/tree`). Тест — Task 8 (`afterDeleteRoute`).

---

### Task 0: Ветка и документы

**Files:**
- Modify: `.gitignore` (добавить `.superpowers/` и `.DS_Store`)
- Add: `docs/superpowers/specs/2026-12-19-redesign-phase1-shell-tree-design.md`, этот план

- [ ] **Step 1:** создать ветку и закоммитить:
  ```bash
  git checkout -b redesign/phase1-shell-tree
  ```
  Затем `git add .gitignore docs/superpowers` и `git commit -m "docs: redesign phase 1 spec and plan"`.
- [ ] **Step 2:** проверить, что `git status --short` не показывает `.superpowers/` и `.DS_Store`.

---

### Task 1: Токены, шрифт, база, проверка ключей i18n

**Files:**
- Create: `frontend/src/styles/tokens.css` — токены светлой и тёмной темы.
- Create: `frontend/src/styles/base.css` — сброс, `body`, типографика, общие классы `.btn`, `.btn-primary`, `.btn-ghost`, `.btn-danger`, `.card`, `.field`, `.badge`, видимый `:focus-visible`.
- Create: `frontend/src/styles/legacy-aliases.css` — старые `--c-*` как ссылки на новые токены. Удаляется в Task 9.
- Modify: `frontend/src/main.js` — импорт `@fontsource/golos-text/{400,500,600,700}.css`, затем трёх CSS-файлов.
- Modify: `frontend/src/App.vue` — удалить весь блок `<style>` с Apple-токенами. Глобальные стили, которые там есть помимо токенов, перенести в `base.css`.
- Modify: `frontend/package.json` — `npm i @fontsource/golos-text` и `npm uninstall vis-network vis-data`.
- Modify: `frontend/src/composables/useTheme.js` — тема по умолчанию светлая (`saved ? saved === 'dark' : false`).
- Test: `frontend/src/__tests__/i18n.keys.spec.js`.

**Interfaces:**
- Produces: имена токенов. Позже используются только они:
  - `--bg`, `--bg-2`, `--line`;
  - `--text`, `--text-2`, `--text-3`;
  - `--accent`, `--accent-hover`, `--accent-contrast`;
  - `--fab`;
  - `--node-branch-bg`, `--node-branch-text`;
  - `--node-leaf-bg`, `--node-leaf-border`, `--node-leaf-text`;
  - `--node-path-border`, `--edge`;
  - `--danger`, `--warn`;
  - `--radius-card: 14px`, `--radius-field: 10px`;
  - `--shadow-1`, `--shadow-2`;
  - `--font: 'Golos Text', system-ui, sans-serif`;
  - `--header-h: 60px` (56px при `max-width: 640px`).
- Темы задаются через `[data-theme="light"]` / `[data-theme="dark"]` на `<html>`, это уже делает `useTheme`.
- Produces: `flattenKeys(obj, prefix = ''): string[]` — экспортируется из теста или из `src/i18n/keys.js`.

- [ ] **Step 1: Написать тест паритета ключей**

```js
import { messages } from '../i18n/index.js'
it('en, ru, kk have identical key sets', () => {
  const en = flattenKeys(messages.en).sort()
  expect(flattenKeys(messages.ru).sort()).toEqual(en)
  expect(flattenKeys(messages.kk).sort()).toEqual(en)
})
```

Если `messages` не экспортируется, добавить `export` к константе `messages` в `i18n/index.js`.

- [ ] **Step 2:** запустить `cd frontend && npx vitest run src/__tests__/i18n.keys.spec.js`. Если тест падает на существующих ключах, это старые пробелы: дописать недостающие переводы и добиться PASS.
- [ ] **Step 3:** создать три CSS-файла и подключить их в `main.js`. Каждому старому имени из `App.vue` (`--c-bg`, `--c-text-2`, `--c-primary`, `--c-indigo`, `--c-gold` и т.д.) в `legacy-aliases.css` назначить ближайший новый токен. Индиго, золото и синий становятся `--accent`.
- [ ] **Step 4:** `npm run build` проходит. Проверить, что в `dist/assets` есть `*.woff2`:
  ```bash
  ls dist/assets | grep -c woff2
  ```
  Ожидается > 0.
- [ ] **Step 5:** проверить на глаз через `npm run dev`. Страницы светлые, бирюзовые, шрифт Golos. Строка «әғқңөұүһі ӘҒҚҢӨҰҮҺІ» в поле поиска рисуется Golos без подмены глифов (DevTools → Rendered Fonts).
- [ ] **Step 6:** `npx vitest run` — всё зелёное. Коммит `feat(ui): design tokens, Golos Text, i18n key parity test`.

---

### Task 2: Модель «аккордеона», права, метки

**Files:**
- Create: `frontend/src/utils/treeAccordion.js`
- Create: `frontend/src/utils/permissions.js`
- Test: `frontend/src/__tests__/treeAccordion.spec.js`, `frontend/src/__tests__/permissions.spec.js`

**Interfaces:**
- Consumes: `buildPersonById`, `buildChildrenByParentId`, `buildRootIds` из `utils/treeUtils.js`.
- Produces (`treeAccordion.js`):
  - `buildPathIds(selectedId: number|null, personById: Map): number[]` — от корня к выбранному включительно. `[]`, если выбранного нет в карте. Обрыв на цикле или отсутствующем родителе: путь начинается с последнего найденного предка.
  - `computeVisibleNodes({ personById, childrenByParentId, rootIds, loadedParentIds: Set<number>, selectedId: number|null, collapseBeforeDepth = 0 }): { pathIds: number[], nodes: VisibleNode[] }`
  - `VisibleNode = { id: number|'collapsed', label: string, depth: number, parentId: number|'collapsed'|null, kind: 'selected'|'path'|'branch'|'leaf'|'collapsed', childCount: number|null, hasChildren: boolean, person: object|null, collapsedIds?: number[] }`
- Produces (`permissions.js`):
  - `visibilityBadge(person): 'pending'|'rejected'|'private'|null`
  - `canEditPerson(person, user): boolean`
  - `canDeletePerson(person, user): boolean`
  - `canAddChild(isAuthenticated): boolean`

**Правила `computeVisibleNodes`** (из спеки):
- Глубина 0 — все `rootIds`.
- «Открытые» узлы: `pathIds`, а если выбора нет — все корни. Дети каждого открытого узла на глубине d стоят на глубине d+1 в порядке `childrenByParentId`.
- `kind`:
  - `selected` — выбранный;
  - `path` — остальные узлы пути;
  - `branch` — `has_children === true` или есть загруженные дети;
  - иначе `leaf`.
- `childCount` = длина списка детей, если `loadedParentIds.has(id)`, иначе `null`.
- При `collapseBeforeDepth = k > 0` (и `k < pathIds.length`):
  - узлы глубин `< k` убираются;
  - добавляется узел `{ id: 'collapsed', kind: 'collapsed', depth: k - 1, parentId: null, collapsedIds: pathIds.slice(0, k), label: '<имя pathIds[0]> › … › <имя pathIds[k-1]>' }`; при k = 1 — просто имя;
  - у узлов глубины k `parentId = 'collapsed'`.

- [ ] **Step 1: Написать тесты.** Фикстура: Алаш(1) → {Орта жүз(2), Ұлы жүз(3)}; 2 → {Керей(4), Арғын(5)}; 4 → {Сақаба(6)}; 6 → 18 детей (ids 100–117, `has_children=false`); второй корень 4455(9). Помечено загруженным: 1, 2, 4, 6.
  - `buildPathIds(6)` → `[1,2,4,6]`; `buildPathIds(999)` → `[]`.
  - Без выбора: глубина 0 = `[1,9]`, глубина 1 = `[2,3]`, узлов глубины 2 нет.
  - `selectedId=6`:
    - глубина 0 = `[1,9]`, глубина 1 = `[2,3]`, глубина 2 = `[4,5]`, глубина 3 = `[6]`, глубина 4 — 18 узлов;
    - kind: 6 → `selected`; 1, 2, 4 → `path`; 3 → `branch`, если `has_children`; 100 → `leaf`;
    - `childCount` у 6 = 18, у 3 = `null`.
  - `collapseBeforeDepth=2`, `selectedId=6`:
    - нет узлов глубины 0 и 1;
    - есть `collapsed`: `depth=1`, `collapsedIds=[1,2]`, label `'Алаш › … › Орта жүз'`;
    - у узлов 4 и 5 `parentId='collapsed'`.
- [ ] **Step 2:** тесты прав и меток:
  - `visibilityBadge({access:'public',status:'published'})` → `null`;
  - `{status:'pending'}` → `'pending'`; `{status:'rejected'}` → `'rejected'`;
  - `{access:'private',status:'published'}` → `'private'`;
  - `canEditPerson`: `true` для создателя, staff и admin; `false` для чужого `user` и для `null`;
  - `canDeletePerson`: `true` для создателя и admin; `false` для staff-не-создателя.
- [ ] **Step 3:** прогнать `npx vitest run src/__tests__/treeAccordion.spec.js src/__tests__/permissions.spec.js` — FAIL (модулей нет).
- [ ] **Step 4:** реализовать функции.
- [ ] **Step 5:** тесты PASS. Коммит `feat(tree): accordion visibility model, permissions and badges`.

---

### Task 3: Раскладка, подгонка, клавиатура

**Files:**
- Create: `frontend/src/utils/treeLayout.js`
- Test: `frontend/src/__tests__/treeLayout.spec.js`

**Interfaces:**
- Consumes: `VisibleNode` из Task 2.
- Produces:
  - `LAYOUT = { pillH: 32, rowStep: 40, colGap: 56, pad: 24, minPillW: 72, maxPillW: 240 }`
  - `estimatePillWidth(label: string, childCount: number|null, hasChildren: boolean): number`
    - формула: `round(label.length * 7.4 + 28)`;
    - плюс `12 + digits(childCount) * 7.4`, если `childCount != null`;
    - иначе плюс `12`, если `hasChildren`;
    - результат обрезается до `[72, 240]`.
  - `layoutAccordion(nodes: VisibleNode[]): { nodes: PlacedNode[], edges: Edge[], columns: Column[], bounds: Box }`
    - `PlacedNode = VisibleNode & { x, y, w, h }`, где `y` — центр пилюли;
    - `Edge = { from, to, d }`;
    - `Column = { depth, x, w }`;
    - `Box = { x, y, w, h }`.
  - `chooseCollapseDepth(columns: Column[], pathLength: number, viewportWidth: number, minScale: number): number`
  - `focusBox(layout, selectedId): Box`
  - `fitToBox(box: Box, viewport: {width, height}, insets: {top, right, bottom, left}, limits = { minScale: 0.75, maxScale: 1.25 }, anchor?: {x, y}): { scale, panX, panY }`
  - `nextFocusId(key: 'ArrowLeft'|'ArrowRight'|'ArrowUp'|'ArrowDown', currentId, placedNodes): id|null`

**Алгоритм `layoutAccordion`** (решение плана):
1. Ширина колонки = максимум `estimatePillWidth` её узлов. Колонки идут по возрастанию `depth` (первая может начинаться не с 0). `x` накапливается с отступом `pad` и шагом `w + colGap`.
2. Первая колонка — узлы подряд, `y = i * rowStep`.
3. Каждая следующая колонка состоит из групп по `parentId`. Группы идут в порядке `y` родителя.
   - Желаемое начало группы: `parentY - (n-1)/2 * rowStep`.
   - Фактическое начало: `max(желаемое, конецПредыдущейГруппы + rowStep)`.
4. Сдвинуть всё так, чтобы минимальный `y - pillH/2` был равен `pad`.
5. Ребро:
   ```js
   d = `M${px+pw},${py} C${mx},${py} ${mx},${cy} ${cx},${cy}`, mx = (px+pw+cx)/2
   ```

**Остальные функции:**
- **`chooseCollapseDepth`** возвращает наименьшее `k ∈ [0, pathLength-1]` такое, что `(сумма w колонок с depth ≥ k + colGap*(их число-1) + (k>0 ? 160 + colGap : 0) + 2*pad) * minScale ≤ viewportWidth`. Если такого нет, возвращает `pathLength-1`.
- **`focusBox`** — рамка вокруг узлов с kind `path`/`selected`/`collapsed` и детей выбранного. Без выбранного — `bounds`.
- **`fitToBox`**:
  - `scale = clamp(min(availW/box.w, availH/box.h), minScale, maxScale)`;
  - центр рамки совпадает с центром свободной области;
  - если масштаб упёрся в `minScale` и задан `anchor`, по центру ставится `anchor`.

- [ ] **Step 1: Написать тесты**
  - `estimatePillWidth('Әли', null, false)` → 72.
  - Имя из 60 символов → 240.
  - `estimatePillWidth('Сақаба', 18, true)` больше, чем `estimatePillWidth('Сақаба', null, false)`.
  - Фикстура Task 2 с `selectedId=6`:
    - у 18 детей попарно разные `y` с шагом ровно 40;
    - центр группы (среднее `y`) равен `y` узла 6, если сверху нет помех;
    - ни одна пара узлов одной колонки не ближе 40 по `y`.
  - Без выбора, две открытые группы в колонке 1 (дети корня 1 и корня 9 по 3 ребёнка): группы не пересекаются.
  - `edges` содержит ребро `{from:6, to:100}`, `d` начинается с `M${x6+w6},`.
  - `columns.map(c => c.depth)` равно `[0,1,2,3,4]`.
  - `chooseCollapseDepth`:
    - ширина 2000, `minScale` 0.75 → 0;
    - ширина 390 → значение `> 0` и `≤ pathLength-1`.
  - `fitToBox({x:0,y:0,w:400,h:200}, {width:800,height:400}, нули)`:
    - `scale` = 1.25 (упор в max);
    - `panX = (800 - 400*1.25)/2`.
  - `fitToBox` с рамкой 4000×4000, `anchor {x:100, y:100}`, вьюпорт 800×400:
    - `scale` = 0.75;
    - `panX = 400 - 100*0.75`, `panY = 200 - 100*0.75`.
  - `nextFocusId`:
    - `'ArrowLeft'` от 100 → 6;
    - `'ArrowRight'` от 6 → ребёнок с минимальным `y`;
    - `'ArrowDown'` от первого ребёнка → второй;
    - `'ArrowUp'` от первого → `null`.
- [ ] **Step 2:** `npx vitest run src/__tests__/treeLayout.spec.js` — FAIL.
- [ ] **Step 3:** реализовать функции.
- [ ] **Step 4:** тесты PASS. Коммит `feat(tree): accordion layout, viewport fit, keyboard navigation`.

---

### Task 4: Догрузка ветки `loadFocus`

**Files:**
- Modify: `frontend/src/stores/tree.js` — новое действие `loadFocus`, экспорт из стора.
- Test: `frontend/src/__tests__/treeStore.focus.spec.js` (`vi.mock('../api')`, `setActivePinia(createPinia())`).

**Interfaces:**
- Consumes: существующие `loadAncestorChain(id)`, `fetchNodeChildren(id)`, `persons`, `loadedParentIds`; `buildPersonById`, `buildPathIds`.
- Produces: `loadFocus(personId: number): Promise<object|null>`.
  1. `await loadAncestorChain(personId)`.
  2. Если человека нет в `persons` — вернуть `null`.
  3. Иначе `await Promise.all(buildPathIds(personId, personById).map(fetchNodeChildren))` и вернуть объект человека из `persons`.
  4. Ошибки отдельных `fetchNodeChildren` не прерывают остальных (`Promise.allSettled`).

- [ ] **Step 1: Написать тесты.** Мок `api.get` отвечает по URL: `/persons/6` → Сақаба (parent 4), `/persons/4` → (parent 2) и т.д. `/persons/:id/children` → списки из фикстуры Task 2.
  - `loadFocus(6)` после пустого `persons`:
    - в `persons` есть 1, 2, 4, 6 и все 18 детей;
    - `loadedParentIds` содержит 1, 2, 4, 6;
    - результат — объект с `id 6`.
  - `/persons/999` отвечает 404 → `loadFocus(999)` возвращает `null` без исключения.
  - `/persons/2/children` отвечает 500 → `loadFocus(6)` всё равно грузит детей 4 и 6 и возвращает человека.
  - `await Promise.all([loadFocus(6), loadFocus(5)])` → в `persons` нет повторяющихся `id`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** реализовать. Если тест на дубли падает из-за гонки в `loadAncestorChain`, добавить в неё такой же фильтр `existingIds` при слиянии, как в `fetchNodeChildren`.
- [ ] **Step 4:** PASS, плюс `npx vitest run` целиком. Коммит `feat(tree-store): loadFocus loads ancestors with their children`.

---

### Task 5: Каркас — шапка, меню, поиск

**Files:**
- Create: `frontend/src/stores/ui.js`
- Create: `frontend/src/utils/menu.js`; Test: `frontend/src/__tests__/menu.spec.js`
- Create: `frontend/src/components/shell/AppHeader.vue`
- Create: `frontend/src/components/shell/AppDrawer.vue`
- Create: `frontend/src/components/shell/SearchOverlay.vue`
- Modify: `frontend/src/App.vue` — `AppHeader` + `AppDrawer` + `SearchOverlay` + `RouterView`. `AppFooter` только если `!route.meta.fullscreen`.
- Modify: `frontend/src/router/index.js` — `meta: { fullscreen: true }` у `tree` и `tree-person`.
- Modify: `frontend/src/components/AppFooter.vue` — перевести на новые токены.
- Modify: `frontend/src/i18n/index.js` — ключи из таблицы ниже.
- Delete: `frontend/src/components/NavBar.vue`

**Interfaces:**
- Produces (`stores/ui.js`, setup store `useUiStore`):
  - `drawerOpen: Ref<boolean>`, `searchOpen: Ref<boolean>`;
  - `breadcrumb: Ref<Array<{id:number|'collapsed', name:string}>>`;
  - `openSearch()`, `closeSearch()`, `toggleDrawer()`, `setBreadcrumb(items)`.
- Produces (`utils/menu.js`): `buildMenuItems({ isAuthenticated, isStaff, isAdmin }): Array<{ key: string, to: string, labelKey: string }>`. Порядок:

  | key | to | labelKey | условие |
  |---|---|---|---|
  | `tree` | `/tree` | `nav.tree` | — |
  | `path` | `/path` | `nav.path` | — |
  | `add` | `/person/new` | `nav.addPerson` | вошёл |
  | `moderation` | `/moderation` | `nav.moderation` | staff/admin |
  | `admin` | `/admin` | `nav.admin` | admin |
  | `settings` | `/settings` | `nav.settings` | вошёл |
  | `about` | `/about` | `nav.about` | — |

  Тема, вход/регистрация и выход рисуются в `AppDrawer` отдельно, не из этой функции.

**Поведение:**
- **`AppHeader`:**
  - слева ≡ (`aria-label=nav.menu`, `aria-expanded`) и логотип `nav.brand` → `/`;
  - по центру хлебные крошки из `ui.breadcrumb` (каждая — ссылка на `/tree/:id`, последняя без ссылки). Если элементов больше 5: первый › … › последние 3;
  - справа выбор языка (логика `localeValue` переносится из `NavBar` как есть, включая сохранение через `safeSetItem`), иконка поиска (`ui.openSearch()`), аватар-инициал → `/settings` или кнопка «Войти»;
  - при ширине ≤ 640px крошки уходят отдельной полосой 36px под шапку;
  - высота `var(--header-h)`, шапка `position: sticky`.
- **`AppDrawer`:**
  - выезжает слева, 300px (на телефоне 86vw), фон затемняется;
  - закрывается по Esc, по клику на фон и при смене маршрута;
  - пункты из `buildMenuItems`, затем переключатель темы (`useTheme`), затем «Выйти» (`authStore.logout()` и `router.push('/')`) или «Войти / Регистрация».
- **`SearchOverlay`:**
  - модальный слой с полем, автофокус;
  - ввод от 2 символов вызывает `treeStore.searchPersons(q)` с задержкой 250ms;
  - результаты — `treeStore.searchResults`, кликабельные;
  - клик по результату → `router.push('/tree/' + id)` и `closeSearch()`;
  - Esc закрывает; если результатов нет — `search.noResults`.

- [ ] **Step 1:** тест `buildMenuItems`:
  - для гостя ключи `['tree','path','about']`;
  - для пользователя `['tree','path','add','settings','about']`;
  - для staff дополнительно `moderation` после `add`;
  - для admin — `moderation` и `admin`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** реализовать `menu.js`, PASS.
- [ ] **Step 4:** реализовать `ui.js`, три компонента, правки `App.vue` и роутера, i18n. Удалить `NavBar.vue`.
- [ ] **Step 5:** `npx vitest run` (в том числе паритет ключей) и `npm run build` — зелёные.
- [ ] **Step 6:** проверить на глаз (`npm run dev`, 1440px и 390px):
  - меню открывается и закрывается всеми тремя способами;
  - смена языка сохраняется после перезагрузки;
  - поиск «Сақаба» ведёт на `/tree/<id>`;
  - на `/tree` нет подвала, на `/about` он есть.
- [ ] **Step 7:** коммит `feat(shell): header, drawer menu, global search overlay`.

---

### Task 6: Страница «Как мы связаны» (`/path`)

**Files:**
- Create: `frontend/src/views/PathPage.vue`
- Modify: `frontend/src/router/index.js` — `{ path: '/path', name: 'path', component: () => import('../views/PathPage.vue') }`.

**Interfaces:**
- Consumes: `SearchBar` (`@select(person)`), `PathView` (`:path`, `@node-click(id)`), `treeStore.findPath(fromId, toId)`, `treeStore.pathResult`, ключи `search.pathLabel`, `search.fromPlaceholder`, `search.toPlaceholder`, `tree.findPath`, `tree.pathSelectBoth`.

**Поведение:**
- Форма и логика переносятся из текущего `TreePage.vue` без изменений: `onFromSelect`, `onToSelect`, `findPath`, `pathError`.
- Клик по узлу результата → `router.push('/tree/' + id)`.
- `onUnmounted` сбрасывает `treeStore.pathResult = null`.
- Заголовок страницы — `nav.path`.

- [ ] **Step 1:** реализовать.
- [ ] **Step 2:** проверить на глаз: путь между двумя людьми из разных колен строится, клик по узлу открывает дерево на нём.
- [ ] **Step 3:** `npm run build` зелёный. Коммит `feat(path): move path finder to its own page`.

---

### Task 7: Холст дерева — пилюли, связи, жесты, клавиатура

**Files:**
- Create: `frontend/src/components/tree/TreePill.vue`
- Create: `frontend/src/components/tree/TreeCanvas.vue`

**Interfaces:**
- Consumes: `layoutAccordion` (результат), `fitToBox`, `focusBox`, `nextFocusId` из Task 3; `visibilityBadge` из Task 2; `useViewportGestures({ viewportRef, isInteractionEnabled })` — его `panX`, `panY`, `zoomScale` и обработчики.
- **`TreePill`:**
  - props: `node: PlacedNode`, `focused: boolean`;
  - emits: `select(id)`, `focus(id)`;
  - корень — `<button>` с `aria-label` = полное имя, плюс `tree.generation` и число детей;
  - `title` = полное имя; ширина `node.w`, `text-overflow: ellipsis`;
  - справа число детей или «›» (если `childCount == null && hasChildren`);
  - метка `tree.badge.<pending|rejected|private>`, если `visibilityBadge` не `null`;
  - вид по `node.kind`, только через токены.
- **`TreeCanvas`:**
  - props: `layout`, `selectedId`, `insets: {top,right,bottom,left}`;
  - emits: `select(id)`, `expand-collapsed(collapsedIds)`;
  - `defineExpose({ fit() })`.

**Поведение `TreeCanvas`:**
- Вьюпорт на весь родитель, `overflow: hidden`. Сцена с `transform: translate(panX,panY) scale(zoomScale)`.
- Слой SVG с `path` для каждого `edge` (`stroke: var(--edge)`, 1.5px). Над колонками подписи `tree.generation` с `n = depth + 1` (`position: sticky` не нужен, подписи часть сцены).
- Пилюли позиционируются абсолютно: `left = x`, `top = y - h/2`.
- `fit()` = `fitToBox(focusBox(layout, selectedId), размерВьюпорта, insets, limits, anchor = центр выбранного)`, затем запись в `panX/panY/zoomScale`.
- `fit()` вызывается в `watch(layout)` после `nextTick`. Анимация `transform` 250ms, отключена при `prefers-reduced-motion: reduce`.
- Клик по пилюле игнорируется, если `Date.now() < suppressNodeClickUntil` (после перетаскивания).
- Клик по `collapsed` → `expand-collapsed`, иначе `select`.
- **Клавиатура.** Roving tabindex: у сфокусированного (по умолчанию выбранного) `tabindex=0`, у остальных `-1`. `keydown` стрелок → `nextFocusId` → `.focus()` на кнопке. Enter и Space — нативный клик кнопки.

- [ ] **Step 1:** реализовать оба компонента.
- [ ] **Step 2:** временно смонтировать `TreeCanvas` на фикстуре из Task 2 в `TreePage` (или сразу сделать Task 8) и проверить на глаз:
  - кривые соединяют правый край родителя с левым краем ребёнка;
  - перетаскивание и колесо работают;
  - Tab попадает на выбранного, стрелки ходят по дереву.
- [ ] **Step 3:** коммит `feat(tree): canvas with pills, bezier edges, gestures, keyboard`. Коммит идёт вместе с Task 8, если временный монтаж не делался.

---

### Task 8: Страница дерева — сборка, карточка, FAB, удаление

**Files:**
- Rewrite: `frontend/src/views/TreePage.vue`
- Create: `frontend/src/components/tree/SelectedCard.vue`
- Create: `frontend/src/components/tree/TreeFab.vue`
- Create: `frontend/src/components/tree/TreeLegend.vue`
- Create: `frontend/src/components/ui/ConfirmDialog.vue`
- Create: `frontend/src/utils/share.js`; Test: `frontend/src/__tests__/share.spec.js`
- Create: `frontend/src/utils/treeNav.js`; Test: `frontend/src/__tests__/treeNav.spec.js`
- Modify: `frontend/src/views/EditPerson.vue` — поддержка `?parent=`.
- Modify: `frontend/src/components/PersonForm.vue` — prop `initialParent`.
- Delete:
  - `components/TreeView.vue`, `components/TreeNode.vue`;
  - `composables/useTreeLayout.js`, `composables/useTreeViewModal.js`;
  - `__tests__/treeView.modal.spec.js`;
  - `components/tree/{TreeMinimap,TreeSidePanel,ZoomControls,PathResult}.vue`;
  - `components/PersonCard.vue`.

  Перед удалением каждого файла — `grep -rn "<ИмяФайла>" frontend/src`, ссылок быть не должно. `buildD3HierarchyInput` и прочее в `treeUtils.js` остаются (покрыты тестами).

**Interfaces:**
- Consumes: Tasks 2–5, 7; `treeStore.fetchRoots`, `loadFocus`, `deletePerson`, `removePersonFromStore`, `persons`, `loadedParentIds`, `loading`; `authStore.isAuthenticated`, `authStore.user`; `ui.setBreadcrumb`, `ui.openSearch`.
- Produces:
  - `shareLink(url: string, title: string, nav = navigator): Promise<'shared'|'copied'|'failed'>`. Если есть `nav.share`, вызывает его (отмена пользователем → `'failed'`). Иначе `nav.clipboard.writeText`. Иначе `'failed'`.
  - `afterDeleteRoute(person): { name: 'tree-person', params: { id: person.parent_id } } | { name: 'tree' }`.
  - `SHEET_H = 168` (экспорт из `treeNav.js`) — высота листа на телефоне, используется в `insets.bottom`.
- **`SelectedCard`:**
  - props: `person`, `generation: number`, `childCount: number|null`, `canEdit`, `canDelete`, `canAdd`, `error: string|null`;
  - emits: `delete`;
  - ссылки «Профиль» → `/person/:id`, «Добавить ребёнка» → `/person/new?parent=:id`;
  - меню «⋯» содержит «Изменить» → `/person/:id/edit` и «Удалить» → emit.
- **`TreeFab`:**
  - props: `hasSelection`;
  - emits: `search`, `share`, `center`;
  - без выбора есть только «Найти»;
  - раскрытие с подписями, Esc закрывает, `aria-expanded`.
- **`ConfirmDialog`:**
  - props: `open`, `title`, `message`, `confirmLabel`, `danger`, `busy`;
  - emits: `confirm`, `cancel`;
  - `role="dialog"`, `aria-modal`, Esc → cancel, фокус на «Отмена».

**Поведение `TreePage`:**
- **Монтирование:** `await fetchRoots()`. Затем, если есть `route.params.id`, — `select(Number(id))`.
- **`watch(() => route.params.id)`** → `select(id | null)`.
- **`select(id)`:**
  - `const seq = ++focusSeq`;
  - `person = id ? await loadFocus(id) : null`;
  - если `seq !== focusSeq`, выйти;
  - `notFound = id && !person`.
- **Вычисления:**
  - `model = computeVisibleNodes({ …, selectedId: person?.id ?? null, collapseBeforeDepth })`;
  - `layout0 = layoutAccordion(model.nodes)`;
  - `collapseBeforeDepth = chooseCollapseDepth(layout0.columns, model.pathIds.length, viewportWidth, 0.75)`, затем `layout` пересчитывается;
  - клик по `collapsed` сбрасывает `collapseBeforeDepth` в 0 до следующего выбора.
- **Хлебные крошки:** `ui.setBreadcrumb(model.pathIds → {id, name})`. В `onUnmounted` — `setBreadcrumb([])`.
- **Клик по пилюле** → `router.replace({ name: 'tree-person', params: { id } })`. Клик по узлу пути работает так же, поэтому всё ниже него сворачивается само.
- **`insets`:**
  - десктоп: `{ top: 32, right: 380, bottom: 24, left: 24 }` (справа карточка 340 + отступы);
  - телефон (`matchMedia('(max-width: 640px)')`): `{ top: 16, right: 16, bottom: SHEET_H + 16, left: 16 }`.
- **Удаление:** `ConfirmDialog` (`tree.deleteConfirmTitle`, `tree.deleteConfirmText` с `{name}`). Подтверждение → `deletePerson(id)` → `removePersonFromStore(id)` → `router.replace(afterDeleteRoute(person))`. Ошибка 403 → `treeMap.forbidden`, иначе `tree.deleteFailed`, в диалоге.
- **Состояния:**
  - `treeStore.loading` и пустые `persons` → индикатор;
  - пустое дерево → `tree.empty` и, для вошедшего, ссылка `tree.addFirst` → `/person/new`;
  - `notFound` → карточка с `tree.notFound`, видны корни;
  - пока идёт `select` (флаг `focusLoading`), уже загруженное дерево остаётся на экране, а в карточке — тонкая полоса загрузки `role="progressbar"`.
- **FAB:**
  - `search` → `ui.openSearch()`;
  - `share` → `shareLink(origin + '/tree/' + id, person.name)`, затем тост `tree.shareCopied` / `tree.shareFailed` (2 секунды, `role="status"`);
  - `center` → `canvasRef.fit()`.
- **Раскладка экрана:** высота `calc(100dvh - var(--header-h))`, на телефоне минус полоса крошек 36px. Легенда снизу слева, скрыта ≤ 640px.

**Поддержка `?parent=` в `EditPerson` и `PersonForm`:**
- В `EditPerson` в режиме создания `route.query.parent` (целое > 0) → `fetchPerson` → `parentPerson`, передаётся в `<PersonForm :initial-parent="parentPerson">`.
- В `PersonForm` новый prop `initialParent: { type: Object, default: null }`. `watch` с `immediate` ставит `selectedParent` и `form.parent_id`.
- После успешного создания с `?parent=` — `router.push('/tree/' + parent)`, иначе `/tree` как сейчас.

- [ ] **Step 1: Тесты `share.spec.js`:**
  - `nav = { share: vi.fn().mockResolvedValue() }` → `'shared'`;
  - `share` отклоняется → `'failed'`;
  - нет `share`, есть `clipboard.writeText` → `'copied'` и вызов с `url`;
  - нет ни того, ни другого → `'failed'`.
- [ ] **Step 2: Тесты `treeNav.spec.js`:**
  - `afterDeleteRoute({ id: 6, parent_id: 4 })` → `{ name: 'tree-person', params: { id: 4 } }`;
  - `afterDeleteRoute({ id: 1, parent_id: null })` → `{ name: 'tree' }`.
- [ ] **Step 3:** FAIL, реализовать `share.js` и `treeNav.js`, PASS.
- [ ] **Step 4:** реализовать компоненты, `TreePage`, правки `EditPerson`/`PersonForm`, i18n. Удалить старые файлы (после grep).
- [ ] **Step 5:** `npx vitest run` и `npm run build` — зелёные.
- [ ] **Step 6:** проверить на глаз, локально с копией данных или против dev-бэкенда (`make dev`). На десктопе 1440px:
  - `/tree/<id Сақабы>` — путь от Алаша, братья на каждом колене, 14 детей Сақабы, подписи колен;
  - клик по ребёнку перестраивает дерево;
  - клик по предку сворачивает ниже;
  - «Поделиться» копирует ссылку;
  - удаление своей тестовой записи уводит на родителя.

  На 390px:
  - дерево сразу под шапкой и полосой крошек;
  - лист снизу не закрывает выбранного;
  - щипок масштабирует.

  Дополнительно:
  - `/tree/999999` — «Человек не найден», корни видны;
  - быстрые клики по двум детям подряд — дерево и URL на последнем.
- [ ] **Step 7:** коммит `feat(tree): tumalas-style accordion tree page`.

**Ключи i18n Tasks 5–8** (ru / kk / en). Значения `nav.brand` меняются на «Шежіре» / «Шежіре» / «Shejire».

| Ключ | ru | kk | en |
|---|---|---|---|
| `nav.menu` | Меню | Мәзір | Menu |
| `nav.path` | Как мы связаны | Туыстық байланыс | How we're related |
| `nav.search` | Найти | Іздеу | Search |
| `nav.about` | О проекте | Жоба туралы | About |
| `nav.theme` | Тёмная тема | Қараңғы тақырып | Dark theme |
| `search.noResults` | Никого не нашли | Ешкім табылмады | Nobody found |
| `search.overlayPlaceholder` | Имя человека | Адамның есімі | Person's name |
| `tree.generation` | {n} колено | {n}-буын | Generation {n} |
| `tree.childrenCount` | Детей: {n} | Балалары: {n} | Children: {n} |
| `tree.badge.pending` | на проверке | тексерілуде | pending |
| `tree.badge.rejected` | отклонено | қабылданбады | rejected |
| `tree.badge.private` | личное | жеке | private |
| `tree.actions.profile` | Профиль | Профиль | Profile |
| `tree.actions.addChild` | Добавить ребёнка | Бала қосу | Add child |
| `tree.actions.more` | Ещё | Тағы | More |
| `tree.actions.edit` | Изменить | Өзгерту | Edit |
| `tree.actions.delete` | Удалить | Жою | Delete |
| `tree.fab.open` | Действия | Әрекеттер | Actions |
| `tree.fab.share` | Поделиться линией | Тармақпен бөлісу | Share lineage |
| `tree.fab.center` | К выбранному | Таңдалғанға | To selected |
| `tree.shareCopied` | Ссылка скопирована | Сілтеме көшірілді | Link copied |
| `tree.shareFailed` | Не удалось поделиться | Бөлісу мүмкін болмады | Could not share |
| `tree.legend.branch` | есть дети | балалары бар | has children |
| `tree.legend.leaf` | нет детей | баласы жоқ | no children |
| `tree.legend.path` | линия | тармақ | lineage |
| `tree.notFound` | Человек не найден или скрыт | Адам табылмады немесе жасырын | Person not found or hidden |
| `tree.deleteConfirmTitle` | Удалить запись? | Жазбаны жою керек пе? | Delete record? |
| `tree.deleteConfirmText` | «{name}» будет удалён, его дети станут корнями. | «{name}» жойылады, оның балалары түбірге айналады. | "{name}" will be deleted; their children become roots. |
| `tree.deleteFailed` | Не удалось удалить | Жою мүмкін болмады | Could not delete |
| `tree.showAncestors` | Показать предков | Ата-бабаларды көрсету | Show ancestors |

Ключи `nav.about` и `search.noResults` могут уже существовать: тогда переиспользовать их, не дублировать.

---

### Task 9: Остальные страницы на новых токенах, удаление алиасов

**Files:**
- Modify: `views/{HomeView,AboutView,SearchView,LoginView,RegisterView,SettingsView,AdminPanel,ModerationView,PersonProfile,EditPerson}.vue`
- Modify: `components/{PersonForm,SearchBar,PathView,AppFooter}.vue`, `components/profile/*`, `components/search/*`, `components/ui/*`
- Delete: `frontend/src/styles/legacy-aliases.css` и его импорт.

**Interfaces:**
- Consumes: токены и классы из Task 1.

**Что меняется:**
- Структура шаблонов и логика не меняются (спека: «только перекрашиваются»).
- Заменяются только `var(--c-*)` → новые токены, захардкоженные цвета → токены, локальные стили кнопок, полей и карточек → общие классы из `base.css`.
- Убрать «стеклянные» `backdrop-filter`, индиго-градиенты и орбы, у которых нет токена.

- [ ] **Step 1:** заменить по файлам.
- [ ] **Step 2:** проверить, что старых имён и цветов не осталось:
  ```bash
  grep -rn "var(--c-" frontend/src
  grep -rniE "#0a84ff|#007aff|#6366f1|#4f46e5|rgba\(10, ?132, ?255|rgba\(99, ?102, ?241" frontend/src
  ```
  Обе команды должны ничего не вывести.
- [ ] **Step 3:** удалить `legacy-aliases.css`. `npm run build` зелёный.
- [ ] **Step 4:** проверить на глаз каждую страницу в светлой и тёмной теме на 1440px и 390px. Нет нечитаемого текста и белого на белом, формы входа, добавления и настроек работают.
- [ ] **Step 5:** коммит `style: move all pages to the new design tokens`.

---

### Task 10: Итоговая проверка

- [ ] **Step 1:** `make test` — Go и Vitest зелёные.
  ```bash
  cd backend && go build ./... && go vet ./...
  cd frontend && npm run build
  ```
  Ошибок нет.
- [ ] **Step 2: eval в бандле.**
  ```bash
  grep -c "new Function\|eval(" frontend/dist/assets/*.js
  ```
  Сравнить с тем же числом, собранным на `main` (`git stash` не нужен: собрать `main` в отдельном worktree). Новых вхождений быть не должно.
- [ ] **Step 3: продовый CSP.** `make dev` (nginx с CSP на :80). Открыть `/`, `/tree`, `/tree/<id>`, `/path`, `/login`. В консоли браузера нет ошибок CSP, шрифт Golos загружен (вкладка Network, `*.woff2` с нашего хоста).
- [ ] **Step 4: критерии спеки.**
  - На десктопе `/tree/<id Сақабы>` показывает путь от Алаша, братьев на каждом колене и 14 детей.
  - На 390px дерево видно сразу.
  - «Найти путь», добавление (в том числе «Добавить ребёнка» с заполненным родителем), правка и удаление работают.
  - Переключение kk/ru/en не показывает «сырых» ключей на шапке, меню и дереве.
- [ ] **Step 5:** пройти Review Focus 1–5 руками на запущенном приложении.
- [ ] **Step 6:** спросить владельца, пушить ли ветку и открывать ли PR (сам план не пушит).
