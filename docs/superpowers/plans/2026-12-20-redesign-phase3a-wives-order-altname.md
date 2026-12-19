# Этап 3a: жена как мать ветки, порядок рождения, другое имя — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Жена — запись с пометкой «мать ветки», не считается коленом; порядок детей задаётся вручную; «другое имя» вынесено из скобок; данные прода переведены по утверждённому списку.

**Architecture:** Три поля в `persons` (`kind`, `sort_order`, `alt_name`), структура дерева не меняется. Бэкенд хранит, валидирует, сортирует детей и даёт эндпоинт порядка; номера колен и группировка по матерям считаются на фронтенде одним правилом («колено только у не-жён»).

**Tech Stack:** Go 1.22 + Gin + sqlx + PostgreSQL 17; Vue 3.5 + Pinia + vue-i18n 9 + Vite 5; Vitest + happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-20-redesign-phase3a-wives-order-altname-design.md` (утверждена вместе со списком имён).

## Global Constraints

- Правило видимости `access='public' AND status='published'` (иначе — автор, `person_editors`, admin/staff) в каждом новом и изменённом запросе, в обоих вариантах `*Public`/`*ForUser`.
- Миграции только вверх: новые файлы `003_wife_order_altname.sql`, `004_split_alt_names.sql`; применённые (`001`, `002`) не редактируются.
- `kind` ∈ {`person`, `wife`}, по умолчанию `person`; `sort_order` — `INTEGER NULL`, меньше = старше; `alt_name` — `TEXT NULL`, ≤ 255 символов, пустая строка → `NULL`.
- Порядок детей во всех ответах: `ORDER BY sort_order NULLS LAST, name`.
- Порядок детей меняет статус записей никогда; `kind`/`alt_name` — обычная правка (статус пересчитывается только при смене `access` не-админом, как сейчас).
- Миграции порядок жён не ставят (решение владельца).
- Запись без поля `kind` (старый кэш, старые тесты) считается `person`.
- i18n-ключи во всех трёх локалях (`en`, `ru`, `kk`); CSP без `unsafe-eval` (`__INTLIFY_JIT_COMPILATION__: true` остаётся); `utils/storage.js` вместо `localStorage`.
- Бэкенд-тесты — моки репозиториев; при новом методе репозитория обновить интерфейс в `services/person.go` и моки в `*_test.go`.
- Коммиты с трейлером `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; не пушить.

## Review Focus

1. Поиск по `alt_name` без скобок вокруг `OR` открывает скрытые записи анонимам: условие должно быть `(LOWER(name) LIKE $1 OR LOWER(COALESCE(alt_name,'')) LIKE $1) AND <видимость>` — тест в Задаче 1, ручная проверка в Задаче 3.
2. Запрос порядка с чужим, скрытым или повторённым id — 400 и ничего не меняется; не-редактор — 403 — тесты в Задаче 2.
3. Запись без `kind` (кэш до выкладки) — считается обычным человеком, номера колен не сдвигаются — тесты в Задаче 4.
4. Жена выбрана в дереве напрямую (`/tree/:wifeId`) и жена без детей — дерево не пустое, выбран муж, подпись выделена; «сыновей пока нет» — тесты в Задаче 5.
5. Дети жён ещё не загружены — число у пилюли отца не показывает неверное число (показывает `null`, пока все группы не загружены) — тест в Задаче 5.

---

### Task 1: Бэкенд — поля, валидация, сортировка, поиск

**Files:**
- Create: `backend/migrations/003_wife_order_altname.sql`
- Modify: `backend/internal/models/person.go`, `backend/internal/handlers/dto.go`, `backend/internal/handlers/person.go` (Create/Update + коды ошибок), `backend/internal/services/person.go` (Create/Update), `backend/internal/repository/person_repo.go` (Create, Update, Search, SearchForUser, GetChildren, GetChildrenForUser)
- Test: `backend/internal/services/person_test.go`, `backend/internal/repository/person_repo_sql_test.go` (новый, проверка текста SQL)

**Interfaces:**
- Produces: `models.Person` — `Kind string \`json:"kind" db:"kind"\``, `SortOrder *int \`json:"sort_order" db:"sort_order"\``, `AltName *string \`json:"alt_name" db:"alt_name"\``; `CreatePersonParams`/`UpdatePersonParams` — `Kind` (`string` / `*string`), `AltName *string`; константы `KindPerson = "person"`, `KindWife = "wife"` в `services`; ошибки-строки `"wife must have a parent"`, `"parent cannot be a wife"`, `"wife cannot have wives"`, `"invalid kind"`, `"alt_name too long"` → HTTP 400.

- [ ] **Step 1: Миграция 003.** `ALTER TABLE persons ADD COLUMN kind TEXT NOT NULL DEFAULT 'person' CHECK (kind IN ('person','wife'))`, `ADD COLUMN sort_order INTEGER`, `ADD COLUMN alt_name TEXT`; `CREATE INDEX idx_persons_parent_sort ON persons(parent_id, sort_order)`; `UPDATE persons SET kind='wife' WHERE name ILIKE '%жұбайы%' AND parent_id IS NOT NULL`.
- [ ] **Step 2: Падающие тесты сервиса** (`person_test.go`, моки по образцу существующих):
  - `TestCreate_WifeWithoutParent` → ошибка `"wife must have a parent"`, `Create` репозитория не вызван.
  - `TestCreate_WifeUnderWife` (родитель `Kind:"wife"`) → `"parent cannot be a wife"`.
  - `TestUpdate_ToWife_WithWifeChildren` (у записи есть ребёнок-жена) → `"wife cannot have wives"`.
  - `TestCreate_InvalidKind` (`"husband"`) → `"invalid kind"`; `TestCreate_AltNameTooLong` (256 рун) → `"alt_name too long"`; `TestCreate_EmptyAltNameBecomesNil`.
  - `TestUpdate_ParentChange_ResetsSortOrder`: было `SortOrder=&3`, новый `ParentID` ≠ старому → в `repo.Update` приходит `SortOrder == nil`; тот же родитель → `SortOrder` сохраняется.
  - `TestUpdate_KindAndAltName_KeepStatus`: не-админ меняет `kind`/`alt_name` у `public/published` → статус остаётся `published`.
- [ ] **Step 3: Падающий тест SQL** `person_repo_sql_test.go`: вынести тексты запросов поиска и детей в пакетные константы (`searchPublicSQL`, `searchForUserSQL`, `childrenSQL`, `childrenForUserSQL`) и проверить: оба поисковых содержат `(LOWER(name) LIKE LOWER($1) OR LOWER(COALESCE(alt_name, '')) LIKE LOWER($1))` и после него условие видимости; оба запроса детей содержат `ORDER BY sort_order NULLS LAST, name`.
- [ ] **Step 4: Запустить** `cd backend && go test ./internal/services ./internal/repository` → FAIL.
- [ ] **Step 5: Реализовать.** Поля модели и DTO (`kind`, `alt_name` в Create/Update; `sort_order` в DTO нет); `Create` в репозитории пишет `kind`, `alt_name`; `Update` пишет `kind`, `alt_name`, `sort_order`; валидация в сервисе (родителя брать `repo.GetByID`, детей — `repo.GetChildren`); маппинг новых ошибок на 400 в хендлере. Пустой `Kind` в Create → `person`.
- [ ] **Step 6: Запустить** `cd backend && go build ./... && go vet ./... && go test ./...` → PASS.
- [ ] **Step 7: Commit** `feat(persons): kind, sort order and alt name fields`.

### Task 2: Бэкенд — эндпоинт порядка детей

**Files:**
- Modify: `backend/internal/services/person.go`, `backend/internal/repository/person_repo.go`, `backend/internal/handlers/person.go`, `backend/cmd/server/main.go`
- Test: `backend/internal/services/person_test.go`

**Interfaces:**
- Consumes: Task 1 (`SortOrder`, порядок детей в `GetChildren*`).
- Produces: `PUT /api/persons/:id/children/order` (группа `personsAuth`), тело `{"ids":[int]}`, ответ 200 — упорядоченные видимые дети (как `GET /persons/:id/children`). Сервис `ReorderChildren(parentID int, ids []int, userID int, role string) ([]models.Person, error)`; репозиторий `SetChildOrder(parentID int, ordered []int, cleared []int) error` (одна транзакция). Ошибки: `"person not found"` → 404, `"not authorized to edit this person"` → 403, `"invalid child order"` → 400.

- [ ] **Step 1: Падающие тесты:**
  - `TestReorder_ParentNotFound` → `"person not found"`.
  - `TestReorder_NotEditor` → `"not authorized to edit this person"`, `SetChildOrder` не вызван.
  - `TestReorder_ForeignId` (id не среди видимых детей) → `"invalid child order"`, `SetChildOrder` не вызван.
  - `TestReorder_DuplicateId` → `"invalid child order"`.
  - `TestReorder_HiddenChildUntouched`: видимые [5,6,7], скрытый 8 (не возвращается `GetChildrenForUser`), ids=[7,5] → `SetChildOrder(parent, [7,5], [6])` — 8 ни в одном списке.
  - `TestReorder_AdminSeesAll`: admin использует `GetChildren`, не `GetChildrenForUser`.
  - `TestReorder_DoesNotTouchStatus`: `Update`/`Publish` репозитория не вызываются.
- [ ] **Step 2: Запустить** `go test ./internal/services -run TestReorder` → FAIL.
- [ ] **Step 3: Реализовать.** Сервис: `GetByID` → `canEdit` → видимые дети (как `GetChildren`) → проверка → `SetChildOrder` → вернуть дети заново. Репозиторий: в транзакции `UPDATE persons SET sort_order=$1 WHERE id=$2 AND parent_id=$3` по позициям (1..n) и `SET sort_order=NULL` для `cleared`; `updated_at` не трогать. Хендлер + маршрут.
- [ ] **Step 4: Запустить** `go build ./... && go vet ./... && go test ./...` → PASS.
- [ ] **Step 5: Commit** `feat(persons): reorder children endpoint`.

### Task 3: Миграция 004 и ручная проверка миграций

**Files:**
- Create: `backend/migrations/004_split_alt_names.sql`, `backend/internal/migrate/data_migration_test.go`

**Interfaces:**
- Consumes: Task 1 (колонки), спецификация раздел «Данные» (список).

- [ ] **Step 1: Падающий тест** `data_migration_test.go`: читает `../../migrations/004_split_alt_names.sql`; проверяет ровно 42 оператора `UPDATE persons SET`, каждый оканчивается `WHERE id = <n> AND name = '<…>';`; набор id = 4 жены (103, 107, 108, 109) + 38 id из списка «Разделить»; ни один из 9 id «оставить как есть» (102, 915, 1951, 1996, 2044, 1473, 1329, 1323, 1256) не встречается; нет `sort_order`.
- [ ] **Step 2: Запустить** `cd backend && go test ./internal/migrate` → FAIL.
- [ ] **Step 3: Написать 004.** Для каждой строки списка: `UPDATE persons SET name = '<до скобки, обрезано>', alt_name = <'внутри скобок'|NULL> WHERE id = <id> AND name = '<текущее имя точно>';`. Жёны: 103 → `Күнбөпе`, NULL; 107 `Жүзбике (Жүзке жұбайы)` → `Жүзбике`, `Жүзке`; 108 → `Бейбіт`, NULL; 109 `Ешіге(Ешенай жұбайы)` → `Ешіге`, `Ешенай`. Значения — строго из спецификации; апострофов в именах нет.
- [ ] **Step 4: Запустить** тест → PASS.
- [ ] **Step 5: Ручная проверка на локальной базе** (`make db`, затем `make backend` применяет миграции): (a) пустая база — 003 и 004 применяются без ошибок; (b) вставить записи `103 'Күнбөпе(жұбайы)'` (с родителем), `1012 'Сақаба(Шаңия)'`, `915 'Монбай(Би)'`, `126 'Другое имя'` до применения 003/004 (на свежей базе: применить 001–002, вставить, затем запустить сервер) → после: 103 `kind='wife'`, имя `Күнбөпе`; 1012 `Сақаба`/`Шаңия`; 915 без изменений; 126 без изменений; (c) поиск `GET /api/persons/search?q=Шаңия` анонимно находит 1012, а приватная запись с `alt_name` совпадающим не находится. Команды и вывод — в отчёт. Если Docker недоступен — отчитаться `BLOCKED` по этому шагу, остальное сдать.
- [ ] **Step 6: Commit** `feat(migrations): split alt names and clean wife names (approved list)`.

### Task 4: Фронтенд — правило колен, линия, «Как мы связаны» (чистые функции)

**Files:**
- Modify: `frontend/src/utils/lineage.js`, `frontend/src/utils/relation.js`
- Test: `frontend/src/__tests__/lineage.spec.js`, `frontend/src/__tests__/relation.spec.js`

**Interfaces:**
- Produces:
  - `isWife(person): boolean` (`person?.kind === 'wife'`) в `lineage.js`.
  - `generationNumbers(line): (number|null)[]` — номер колена по позиции; `null` у жены; счёт только по не-жёнам.
  - `collapseLineage(line, opts)` — элементы `{type:'node', person, gen: number|null}` и `{type:'gap', count}`; `count` = число скрытых **не-жён**; правило свёртки (`max/head/tail`) считает узлы-не-жёны, жена прилипает к следующему за ней сыну (скрыта вместе с ним или показана вместе с ним).
  - `computeRelation(lineA, lineB)` — сначала убирает жён из обеих линий, запоминая у сына мать: каждый элемент `rows` получает `aMother`/`bMother` (`Person|null`) для ячейки; результат `common` получает `lcaMother: Person|null` — мать, если первые узлы под общим предком в обеих линиях — сыновья одной жены; `gen`, `lcaGen`, `downA`, `downB` — по линиям без жён. Остальная форма результата не меняется.

- [ ] **Step 1: Падающие тесты** (данные — реальная ветка):
  - линия `Алаш … Машан, 18.Жанжігіт, Күнбөпе(wife), Байғазы, ЕСЕНТАЙ, Дүтбай, Кәрібай, Сеңге, Сақаба` → `generationNumbers` заканчивается `…, 6, null, 7, 8, 9, 10, 11, 12`.
  - та же линия без поля `kind` у всех → номера 1..13 (обратная совместимость).
  - `collapseLineage` на линии из 13 узлов с женой (12 не-жён): первые 3, `gap.count === 3`, последние 6 не-жён (жена показана, если её сын в хвосте), у жены `gen === null`.
  - `computeRelation`: Байғазы и Барғана (сыновья Күнбөпе) → `kind:'common'`, `lca` = 18.Жанжігіт, `lcaGen 6`, `lcaMother` = Күнбөпе; Байғазы и Жанторы (сын Жүзбике) → `lcaMother === null`; Сақаба и Дауыл (общий Байғазы) → `lcaGen 7`, `downA 5`, `downB 6`; строка Байғазы в таблице Сақаба–Жанторы имеет `aMother` Күнбөпе.
- [ ] **Step 2: Запустить** `cd frontend && npx vitest run src/__tests__/lineage.spec.js src/__tests__/relation.spec.js` → FAIL.
- [ ] **Step 3: Реализовать** по Interfaces.
- [ ] **Step 4: Запустить** весь `npx vitest run` → PASS (профиль и «Как мы связаны» пока используют старые поля — поведение для записей без жён не меняется).
- [ ] **Step 5: Commit** `feat(utils): generations skip wives`.

### Task 5: Дерево — жена как подпись группы

**Files:**
- Modify: `frontend/src/utils/treeAccordion.js`, `frontend/src/utils/treeLayout.js`, `frontend/src/stores/tree.js` (`fetchNodeChildren`), `frontend/src/views/TreePage.vue`, `frontend/src/components/tree/TreeCanvas.vue`, `frontend/src/components/tree/SelectedCard.vue`, `frontend/src/i18n/index.js`
- Create: `frontend/src/components/tree/MotherLabel.vue`
- Test: `frontend/src/__tests__/treeAccordion.spec.js`, `treeLayout.spec.js`, `treeStore.spec.js`, `treePage.spec.js`

**Interfaces:**
- Consumes: Task 4 `isWife`.
- Produces:
  - `computeVisibleNodes(...)` — жена даёт узел `{ id, kind: 'mother', depth: <как у сыновей>, parentId: <муж>, label, person, selected: boolean, empty: boolean }`; её дети получают `depth` = глубина мужа + 1, `parentId` = муж, `motherId` = id жены. Порядок внутри группы мужа: сначала прямые дети-не-жёны, затем для каждой жены (в порядке прихода с сервера) — её узел-подпись и её дети. `depth` везде = число не-жён выше. Число у мужа `childCount` = сумма сыновей по группам, `null`, если дети мужа или любой его жены ещё не загружены.
  - Параметр `selectedId`: если выбранная запись — жена, эффективно выбран её муж (`kind:'selected'` у мужа), а у её подписи `selected: true`; `pathIds` возвращается для эффективного выбора.
  - `collapseBeforeDepth` сравнивает с `depth`, `collapsedIds` — все id пути с `depth < k` (включая жён между ними).
  - `layoutAccordion` — узел `mother` занимает строку высотой `LAYOUT.motherH` (новая константа, 22) вместо `rowStep`, ширина — по тексту; рёбра к узлам `mother` не строятся (рёбра мужа идут к сыновьям).
  - `nextFocusId` пропускает узлы `mother`.
  - `fetchNodeChildren(parentId)` после загрузки детей вызывает себя для каждого ребёнка-жены с `has_children` (не повторяя уже загруженных).
  - `MotherLabel.vue` — props `node`; ссылка на `/person/:id` с текстом `t('tree.motherOf', { name })` («{name} — мать ветки»), при `node.empty` вторая строка `t('tree.noSonsYet')` («сыновей пока нет»), при `node.selected` — та же обводка, что у узла пути.
  - `SelectedCard` при выбранной жене показывает её (имя, бейдж «мать ветки», ссылка на профиль), а не мужа.

- [ ] **Step 1: Падающие тесты:**
  - `treeAccordion`: выбран Байғазы → видимы 12 сыновей 18.Жанжігіт с depth = depth(Жанжігіт)+1, 4 узла `mother` в порядке сервера, Байғазы `selected`, Күнбөпе-подпись не `selected`; у Жанжігіт `childCount === 12`; если дети Ешіге не загружены → `childCount === null`.
  - выбрана Күнбөпе (`selectedId=103`) → `selected` у 18.Жанжігіт, `selected:true` у подписи Күнбөпе, видны все группы.
  - жена без детей → узел `mother` с `empty:true`.
  - запись без `kind` → дерево как раньше (существующие тесты не меняются).
  - `treeLayout`: подпись занимает `motherH` по вертикали, сыновья под ней; рёбер с `to` = id жены нет; `nextFocusId('ArrowDown')` с последнего сына Күнбөпе → первый сын Жүзбике.
  - `treeStore`: `fetchNodeChildren(96)` загружает `/persons/96/children` и затем `/persons/103/children` … для жён с `has_children`.
  - `treePage`: `/tree/103` — в DOM выбрана пилюля 18.Жанжігіт, подпись Күнбөпе с классом выбранной, карточка показывает Күнбөпе.
- [ ] **Step 2: Запустить** эти спеки → FAIL.
- [ ] **Step 3: Реализовать** по Interfaces; подписи колонок «N колено» берут `depth + 1` (без изменений).
- [ ] **Step 4: Запустить** весь `npx vitest run` и `npm run build` → PASS.
- [ ] **Step 5: Commit** `feat(tree): wife as branch-mother label above her sons`.

### Task 6: Профиль — колено, мать ветки, дети по матерям, другое имя

**Files:**
- Modify: `frontend/src/views/PersonProfile.vue`, `frontend/src/components/profile/LineageCard.vue`, `frontend/src/components/profile/PersonChips.vue` (если нужна группа), `frontend/src/i18n/index.js`
- Test: `frontend/src/__tests__/personProfile.spec.js`

**Interfaces:**
- Consumes: Task 4 (`generationNumbers`, `collapseLineage`, `isWife`), Task 5 (`fetchNodeChildren` грузит детей жён).
- Produces: ключи `profile.alsoKnownAs` («также: {alt}»), `profile.throughMother` («через мать: {name}»), `profile.branchMother` («мать ветки»), `profile.childrenOfMother` («{name}: дети» — kk/en аналогично; точную форму «-ден» не делаем), `profile.sons` (заголовок у жены «Сыновья · {n}»).

- [ ] **Step 1: Падающие тесты** (моки `api.get` по URL, как в существующей спеке):
  - Сақаба с женой в линии → заголовок «12 колено»; в линии строка «через мать: Күнбөпе» без номера; «жүз › род» не содержит жён.
  - запись с `alt_name: 'Шаңия'` → под именем «также: Шаңия»; без `alt_name` строки нет.
  - профиль жены (103) → бейдж «мать ветки», нет «N колено», дети — секция «Сыновья · 3».
  - профиль 18.Жанжігіт → четыре группы с заголовками-ссылками на жён, внутри — сыновья; прямые сыновья (без матери) — первой группой без заголовка; секция «Дети · 12».
  - братья Байғазы → Барғана и Елқазы (сыновья той же матери), жёны в братьях не появляются.
- [ ] **Step 2: Запустить** → FAIL.
- [ ] **Step 3: Реализовать.** Загрузку детей жён для групп — через `getChildren` каждой жены параллельно, с тем же счётчиком устаревания, что у списка детей.
- [ ] **Step 4: Запустить** весь `npx vitest run` и `npm run build` → PASS.
- [ ] **Step 5: Commit** `feat(profile): branch mothers, honest generation, alt name`.

### Task 7: Правка — другое имя, галочка «жена», панель порядка детей

**Files:**
- Modify: `frontend/src/components/PersonForm.vue`, `frontend/src/views/PersonProfile.vue` (пункт меню «⋯ → Порядок детей»), `frontend/src/stores/tree.js`, `frontend/src/i18n/index.js`
- Create: `frontend/src/components/profile/ChildOrderPanel.vue`
- Test: `frontend/src/__tests__/childOrderPanel.spec.js`, `frontend/src/__tests__/personForm.parent.spec.js`, `frontend/src/__tests__/treeStore.spec.js`

**Interfaces:**
- Consumes: Task 2 (эндпоинт), Task 6 (меню профиля, группы).
- Produces:
  - store `saveChildOrder(parentId: number, ids: number[]): Promise<boolean>` — `PUT /persons/:id/children/order`; при успехе обновляет `sort_order` у детей и переставляет их в `persons` в порядке ответа (дети `parentId` удаляются из массива и вставляются заново по ответу); при ошибке — `false`, store не меняется.
  - `ChildOrderPanel.vue` — props `parent` (Person), `groups: {title: string|null, parentId: number, children: Person[]}[]`; кнопки ↑/↓ (`aria-label` из `profile.moveUp`/`profile.moveDown`, недоступны на краях); «Сохранить порядок» отправляет `saveChildOrder` только для изменённых групп; ошибка — `profile.orderFailed` и кнопка повтора, порядок в панели сохраняется; закрытие — Esc и «Отмена» (`useModalKeys`).
  - Пункт меню «Порядок детей» — когда `canEditPerson` и видимых детей ≥ 2 (у отца с жёнами — считаются жёны + прямые дети, и панель содержит группу жён+прямых детей одним списком и по группе сыновей каждой жены).
  - `PersonForm`: поле `alt_name` (метка `personForm.altName`, подсказка `personForm.altNameHint`); галочка `personForm.isWife` с подсказкой `personForm.isWifeHint`; галочка недоступна, если родитель не выбран или выбранный родитель — жена; отправляются `alt_name` (пустое → `null`) и `kind`.
  - Ключи: `profile.childOrder` «Порядок детей», `profile.olderFirst` «Старший — первым», `profile.saveOrder` «Сохранить порядок», `profile.orderFailed` «Не удалось сохранить порядок», `profile.moveUp` «Выше», `profile.moveDown` «Ниже», `personForm.altName` «Другое имя», `personForm.altNameHint` «Прозвище, второе имя — необязательно», `personForm.isWife` «Жена — мать ветки», `personForm.isWifeHint` «Её дети — сыновья мужа. Она не считается коленом.».

- [ ] **Step 1: Падающие тесты:**
  - панель: ↓ у первого → порядок меняется; ↑ у первого и ↓ у последнего — `disabled`; «Сохранить» вызывает `PUT /persons/96/children/order` с `{ids:[…]}` только для изменённой группы; ошибка → сообщение, список прежний, повтор отправляет снова.
  - store `saveChildOrder`: порядок детей в `buildChildrenByParentId(persons)` после успеха = ответ сервера; при ошибке `persons` не изменён.
  - форма: без родителя галочка `disabled`; родитель-жена → `disabled`; отмеченная галочка и «Шаңия» → в `createPerson` уходят `kind:'wife'`, `alt_name:'Шаңия'`; пустое другое имя → `alt_name:null`.
  - меню профиля: «Порядок детей» есть у редактора при ≥ 2 детях, нет у анонима.
- [ ] **Step 2: Запустить** → FAIL.
- [ ] **Step 3: Реализовать.**
- [ ] **Step 4: Запустить** весь `npx vitest run` и `npm run build` → PASS.
- [ ] **Step 5: Commit** `feat(edit): alt name, wife flag, children order panel`.

### Task 8: «Как мы связаны» и поиск

**Files:**
- Modify: `frontend/src/views/RelationPage.vue`, `frontend/src/components/relation/RelationTable.vue`, `frontend/src/components/SearchBar.vue`, `frontend/src/components/shell/SearchOverlay.vue`, `frontend/src/views/SearchView.vue`, `frontend/src/i18n/index.js`
- Test: `frontend/src/__tests__/relationPage.spec.js`, `frontend/src/__tests__/searchBar.spec.js`, `frontend/src/__tests__/shellDialogs.spec.js`

**Interfaces:**
- Consumes: Task 4 `computeRelation` (`lcaMother`, `aMother`, `bMother`), `isWife`.
- Produces: ключи `relation.motherNote` («мать: {name}»), `relation.viaMother` («мать — {name}»), `relation.wifeOf` («жена {name}»), `relation.motherOfLine` («{a} — мать ветки, из которой {b}»); общий форматтер `displayName(person)` в `utils/lineage.js` → `"Сақаба (Шаңия)"` при `alt_name`, иначе имя.

- [ ] **Step 1: Падающие тесты:**
  - Сақаба (1012) и Дауыл (610) с Күнбөпе в общей линии → «8 колено» больше не встречается; общий предок Байғазы «7 колено»; под ячейкой Байғазы нет пометки (жена выше общего предка — в таблице не показывается).
  - Байғазы и Барғана → заголовок «… через 18.Жанжігіт», под ним «мать — Күнбөпе».
  - A = Күнбөпе, B = Сақаба → строка «Күнбөпе — мать ветки, из которой Сақаба»; A = Күнбөпе, B = Жанторы → в заголовке «Күнбөпе (жена 18.Жанжігіт)».
  - поиск: результат с `alt_name` показывает «Сақаба (Шаңия)» в `SearchBar`, оверлее и на странице поиска.
- [ ] **Step 2: Запустить** → FAIL.
- [ ] **Step 3: Реализовать.**
- [ ] **Step 4: Запустить** весь `npx vitest run` и `npm run build` → PASS.
- [ ] **Step 5: Commit** `feat(relation,search): branch mothers and alt names`.

### Task 9: Проверка контролёром

- [ ] **Step 1:** `cd backend && go build ./... && go vet ./... && go test ./...`; `cd frontend && npx vitest run && npm run build`; `grep -o 'new Function\|eval(' dist/assets/*.js` пусто.
- [ ] **Step 2:** Локальный стек с публичными данными прода: `make db`; загрузить публичный `/api/tree` прода (только чтение) в локальную базу скриптом в scratchpad (вставка с теми же id и `parent_id`, `access='public'`, `status='published'`) **до** применения 003/004, затем `make backend` и `make frontend`.
- [ ] **Step 3:** Глазами, светлая/тёмная тема, 1440 и 390: `/tree/1012` (колонки до 12 колена, группы по матерям у 18.Жанжігіт), `/tree/103` (выбран муж, подпись выделена), `/person/1012` («12 колено», «также: Шаңия», «через мать»), `/person/96` (группы), `/relation?a=1012&b=610` (Байғазы — 7 колено), панель «Порядок детей» у 96 (под админом локальной базы), поиск «Шаңия».
- [ ] **Step 4:** Превью сборки с CSP прода — без ошибок CSP.
