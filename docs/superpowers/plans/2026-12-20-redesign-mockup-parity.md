# Доводка редизайна до макетов — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** прод выглядит и ведёт себя как доски холста (дерево по `P3TreeA`; карточка, FAB и шапка по `TumTree`; поиск по `TumSearch`; профиль по `ProfileB`+`P3Profile`; «Как мы связаны» по `RelationB`), а сервер отдаёт для этого `children_count`, `descendants_count` и обогащённый поиск.

**Architecture:**
- **Бэкенд.** Новый тип `repository.Viewer` задаёт правило видимости в одном месте. Через него считаются числа детей и потомков и строится поиск: отец, колено, путь, фильтры. Миграций нет.
- **Фронтенд.** Раскладка дерева (`treeLayout.js`) переходит на колонки одной ширины, связи-скобки и полосы. Компоненты дерева, поиска, профиля и «Как мы связаны» перерисовываются по доскам.

**Tech Stack:** Go 1.22, Gin, sqlx, lib/pq, PostgreSQL 17; Vue 3.5, Pinia, vue-i18n 9, Vitest + happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-20-redesign-mockup-parity-design.md`

**Макеты:**
- Доски лежат на холсте https://claude.ai/artifact/WFMAMV845gWTjDRfoDVcBM, в файлах `project/<Board>.dc.html`.
- Локальные копии: `/private/tmp/claude-502/s/351487684569/scratchpad/canvas/project/`. Если их нет, скачать через `Artifact` `read` с `paths`.
- Каждая задача фронтенда начинается с чтения своих досок. Значения в плане взяты из них, но доска главнее плана.

## Global Constraints

- **Правило видимости.** Видно всем: `access='public' AND status='published'`. Иначе видно создателю (`created_by`), людям из `person_editors` и admin/staff.
- **Новые числа и имена.** Каждое новое число и каждое новое имя в ответе API считается только по видимым вызывающему записям. Обход вниз и вверх не проходит через невидимую запись.
- **Миграции.** Новых нет; применённые не трогать.
- **Совместимость.** Новые поля необязательны:
  - старый фронтенд работает с новым бэкендом;
  - новый фронтенд без `children_count` показывает «›»;
  - без `descendants_count` в карточке нет «· N потомков»;
  - без `path` и `father` у результата поиска нет второй строки.
- **i18n.**
  - Каждый новый ключ добавляется в `en`, `ru` и `kz` (`frontend/src/i18n/index.js`).
  - Множественное число делается через существующие `pluralRules` и формат `a | b | c`.
  - Строк в обход i18n нет.
- **Хранилище.** Только `utils/storage.js`, прямого `localStorage` нет.
- **CSP.** Без eval; `__INTLIFY_JIT_COMPILATION__: true` остаётся.
- **Зависимости.** Новых npm-зависимостей нет.
- **Цвета.** Всё через CSS-переменные; для светлой темы значения взяты с досок:
  - фон холста и бумажных страниц `#f6f8f7`;
  - полоса колонки `rgba(29,92,87,0.045)`;
  - связь `#b9c9c4`, толщина 2;
  - рамка «нет детей» `#cfdcd8`;
  - пунктир матери `#9aaca8`;
  - плашка FAB `#12201e`;
  - круг FAB `#2f7d74`;
  - метка дубля `#a15c12` на фоне `#fffaf2`.
  - Тёмная тема получает свои значения в тех же переменных, контраст текста ≥ 4.5:1.
- **Шаг дерева.** Пилюля высотой 32, шаг строк 38.
- **Карточка выбранного.** Ширина 210.
- **Окно поиска.** Ширина 820.
- **Сетка профиля.** `300px minmax(0,1fr)`, контент 1160.
- **Коммиты** заканчиваются строкой `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Скрытый ребёнок у публичного родителя.** Аноним видит число без него, автор скрытого — с ним. Тест — в задаче 1.
2. **Муж со скрытой женой.** Её сыновья не входят ни в `children_count`, ни в `descendants_count` для анонима. Тест — в задаче 1.
3. **Скрытый предок в цепочке результата поиска.** В `path` только предки ниже него, `generation = null`, имени скрытого нигде нет. Тест — в задаче 2.
4. **Старый бэкенд без `children_count`.** Пилюля с `has_children` показывает «›», а не «0» и не пусто. Тест — в задаче 3.
5. **Имя длиннее `maxPillW` в колонке одной ширины.** Ширина колонки = `maxPillW`, имя обрезано многоточием, число детей видно. Тест — в задаче 3.

---

## Подготовка БД для тестов бэкенда (задачи 1–2)

Тесты репозитория с реальной БД запускаются только при заданной переменной окружения `TEST_DATABASE_URL`. Без неё они `t.Skip`, поэтому CI без БД остаётся зелёным.

Локально используется одноразовый контейнер:

```bash
docker run -d --name familytree-parity-db -e POSTGRES_PASSWORD=parity -p 55433:5432 postgres:17-alpine
export TEST_DATABASE_URL='postgres://postgres:parity@localhost:55433/postgres?sslmode=disable'
```

**Схема.** Хелпер `openTestDB(t)` в `backend/internal/repository/testdb_test.go`:
- создаёт свежую схему `t_<random>`;
- ставит `search_path` на неё;
- применяет `../../migrations/*.sql` через `migrate`;
- в `t.Cleanup` удаляет схему.

**Ограничение.** Контейнер `shared-postgres` на 5432 принадлежит пользователю — не трогать.

---

### Задача 1: `Viewer`, `children_count`, `descendants_count`

**Files:**
- Create: `backend/internal/repository/viewer.go`
- Create: `backend/internal/repository/counts.go`
- Create: `backend/internal/repository/testdb_test.go`
- Create: `backend/internal/repository/counts_test.go`
- Modify: `backend/internal/models/person.go` — поля:
  - `ChildrenCount *int` с тегами `json:"children_count,omitempty" db:"-"`;
  - `DescendantsCount *int` с тегами `json:"descendants_count,omitempty" db:"-"`.
- Modify: `backend/internal/repository/person_repo.go` — `setHasChildren` заменяется на `setCounts(persons, v Viewer)` во всех списочных методах. Viewer берётся по варианту метода:
  - `*Public` → `PublicViewer()`;
  - `*ForUser(userID)` → `UserViewer(userID)`;
  - `GetChildren` (вызывается для admin/staff) → `AllViewer()`.
- Modify: `backend/internal/services/person.go` — интерфейс `PersonRepository` получает `Counts(id int, v repository.Viewer) (children, descendants int, err error)`. `Get` после проверки доступа заполняет оба поля и `HasChildren` по viewer вызывающего: admin/staff → `AllViewer()`, `userID>0` → `UserViewer`, иначе `PublicViewer()`.
- Modify: mocks в `backend/internal/services/*_test.go`.

**Interfaces:**
- Produces:

```go
type Viewer struct{ UserID int; All bool }
func PublicViewer() Viewer
func UserViewer(id int) Viewer
func AllViewer() Viewer
// VisibleCond returns a SQL boolean for table alias `a`, using placeholder $n for the user id
// ("TRUE" when All; the public predicate when UserID==0). Callers append v.UserID to args only when it uses $n.
func (v Viewer) VisibleCond(a string, n int) (cond string, usesArg bool)
func ViewerFor(userID int, role string) Viewer // admin/staff → All, userID>0 → User, else Public
func (r *PersonRepository) setCounts(persons []models.Person, v Viewer) // sets ChildrenCount and HasChildren
func (r *PersonRepository) Counts(id int, v Viewer) (children, descendants int, err error)
```

**Правило счёта:**
- **`children_count(P)`** = число видимых детей `P` с `kind='person'` плюс число видимых детей каждой видимой жены `P` (`kind='wife'`). Если `P` сама жена, у неё нет детей-жён, и формула работает без исключений.
- **`descendants_count(P)`** = число видимых записей `kind='person'` в поддереве `P`. Обход рекурсивный и идёт только через видимые записи; жёны проходятся, но не считаются.
- **Запросы.** `setCounts` делает один запрос на весь список: `parent_id = ANY($1)` через `pq.Array`, `GROUP BY`, сумма двух веток через `UNION ALL`.

- [ ] **Step 1: Тесты счёта** в `counts_test.go`. Каждый строит дерево вставками через `Create` с явными `access`, `status` и `kind`. Пример, на котором стоят тесты:
  - публичный `root`;
  - его дети: `a` (public), `hid` (private, создатель user 7), жена `w` (public);
  - у `w` двое сыновей: `s1` (public) и `s2` (pending);
  - у `a` один ребёнок `a1`.

```go
func TestCounts_PublicExcludesHidden(t *testing.T) // Counts(root, PublicViewer()) == (2 /*a + s1*/, 3 /*a, a1, s1*/)
func TestCounts_CreatorSeesOwn(t *testing.T)       // Counts(root, UserViewer(7)) children == 3 (a, hid, s1)
func TestCounts_AllViewer(t *testing.T)            // Counts(root, AllViewer()) == (4, 5)
func TestCounts_HiddenWifeHidesHerSons(t *testing.T) // w private by user 9: PublicViewer children(root)==1, descendants==2
func TestSetCounts_List(t *testing.T)              // GetChildrenForUser(root, 0)… child a: ChildrenCount==1, HasChildren; w: ChildrenCount==1
func TestSetCounts_HasChildrenFollowsVisibility(t *testing.T) // parent whose only child is private: HasChildren==false for PublicViewer
```

- [ ] **Step 2:** Запустить `cd backend && TEST_DATABASE_URL=… go test ./internal/repository -run 'Counts' -v`. Ожидается FAIL: `Counts` не определён.
- [ ] **Step 3:** Написать `viewer.go`, `counts.go` и поля модели, подключить `setCounts` в репозитории. В сервисе `Get` вызывает `Counts` через `ViewerFor(userID, role)`. Тест сервиса с моком проверяет, что `Get` пробрасывает оба числа: `TestGet_SetsCounts`.
- [ ] **Step 4:** Проверка: `go build ./... && go vet ./... && go test ./...` — сначала без `TEST_DATABASE_URL` (DB-тесты должны дать skip), потом с ним. Ожидается PASS.
- [ ] **Step 5:** Коммит `feat(api): children and descendant counts that follow visibility`.

---

### Задача 2: поиск с отцом, коленом, путём и фильтрами

**Files:**
- Create: `backend/internal/repository/search.go`
- Create: `backend/internal/repository/search_test.go`
- Modify: `backend/internal/models/person.go` — добавить `SearchResult{ models.Person; Father *PersonRef json:"father"; Generation *int json:"generation"; Path []PersonRef json:"path" }` и `PersonRef{ID int json:"id"; Name string json:"name"; AltName *string json:"alt_name"}`.
- Modify: `backend/internal/services/person.go` — `Search` возвращает `[]models.SearchResult`. Интерфейс репозитория: `SearchV2` заменяет `Search` и `SearchForUser` (старые SQL-константы и `person_repo_sql_test.go` обновить или удалить).
- Modify: `backend/internal/handlers/person.go` — `SearchPersons` читает `q`, `father`, `zhuz_id`, `ru_id`. Если и `q`, и `father` пусты, ответ 400 `search query required`. Нечисловой `zhuz_id` или `ru_id` даёт 400 `invalid filter`. Лимит 20.

**Interfaces:**
- Consumes: `Viewer`, `ViewerFor`, `setCounts` из задачи 1.
- Produces:

```go
type SearchParams struct{ Q, Father string; ZhuzID, RuID *int; Limit int }
func (r *PersonRepository) SearchV2(p SearchParams, v Viewer) ([]models.SearchResult, error)
func (s *PersonService) Search(p repository.SearchParams, userID int, role string) ([]models.SearchResult, error)
```

JSON одного результата: поля `Person` (включая `children_count`), плюс `father`, `generation`, `path`.

**Семантика:**
- **`q`** ищет по `name` и `alt_name` без учёта регистра, как сейчас.
- **Отец** — ближайший предок с `kind='person'`. Для сына жены это муж (родитель жены). Для самой жены «отцом» в ответе считается её муж, а фронтенд пишет «жена {муж}».
- **`father`** — подстрока `name` или `alt_name` отца без учёта регистра.
- **`zhuz_id` / `ru_id`** — результат должен быть потомком этой записи. Если сама запись невидима вызывающему, результат пустой, без ошибки.
- **Цепочка предков** — рекурсивный CTE от результатов вверх, идёт только через видимые записи:
  - `path` — имена видимых не-жён от колена 2 до отца включительно; запись колена 1 (корень) в путь не входит;
  - `generation` = число не-жён в полной цепочке + 1, но только если цепочка дошла до корня без невидимых;
  - иначе `generation` = `null`, а `path` начинается с первого видимого ниже разрыва.
- **Порядок** результатов: по `generation NULLS LAST`, затем по имени. Путь строится одним запросом на весь список.

- [ ] **Step 1: Тесты** в `search_test.go`. Пример:
  - цепочка `Алаш`(1) › `Орта жүз`(2) › `Керей`(3) › `Сеңге`(4) › жена `Күн` › `Сақаба`(5) › `Құсайын`;
  - второй `Құсайын` под `Сақаба`;
  - третий `Құсайын` под `Бүркіт`(4) в ветке `Найман`(3).

```go
func TestSearch_FatherSkipsWife(t *testing.T)     // Q "Сақаба": Father.Name=="Сеңге", Generation==5, Path names == [Орта жүз, Керей, Сеңге]
func TestSearch_ByFather(t *testing.T)            // Q "құсайын", Father "сақаба": 2 results, both Father.ID == Сақаба
func TestSearch_FatherOnly(t *testing.T)          // Q "", Father "бүркіт": 1 result
func TestSearch_RuFilter(t *testing.T)            // Q "құсайын", RuID=Керей: 2 results
func TestSearch_HiddenAncestor(t *testing.T)      // Керей private by user 9; PublicViewer, Q "Сақаба": Generation==nil, Path == [Сеңге]; no "Керей" anywhere in JSON
func TestSearch_FilterByHiddenRu(t *testing.T)    // same, RuID=Керей, PublicViewer: 0 results, nil error
func TestSearch_AltName(t *testing.T)             // alt_name "Шаңия" found by Q "шаң"
```

В `backend/internal/handlers` добавить тест хендлера с моком: пустые `q` и `father` дают 400, `zhuz_id=x` даёт 400.

- [ ] **Step 2:** Запуск `go test ./internal/repository -run Search -v`. Ожидается FAIL.
- [ ] **Step 3:** Реализовать `search.go`, сервис и хендлер; удалить ставшие ненужными SQL-константы поиска.
- [ ] **Step 4:** `go build ./... && go vet ./... && go test ./...` — без БД и с `TEST_DATABASE_URL`. Ожидается PASS.
- [ ] **Step 5:** Коммит `feat(api): search with father, generation, path and filters`.

---

### Задача 3: раскладка дерева по «Дереву A»

**Доски:** `P3TreeA`.

**Files:**
- Modify: `frontend/src/utils/treeLayout.js`
- Modify: `frontend/src/utils/treeAccordion.js`
- Modify: `frontend/src/components/tree/TreeCanvas.vue`
- Modify: `frontend/src/components/tree/TreePill.vue`
- Modify: `frontend/src/components/tree/MotherLabel.vue`
- Modify: `frontend/src/assets/*` (CSS-переменные)
- Test: `frontend/src/__tests__/treeLayout.spec.js`, `treeAccordion.spec.js` и спеки компонентов дерева.

**Interfaces:**
- Consumes: `person.children_count` (задача 1, необязательное).
- Produces: `layoutAccordion(nodes, options)` возвращает `{ nodes, edges, columns, bounds }`.
  - Каждый узел-пилюля получает `w === column.w`.
  - `edges` — массив `{ from, to, d }`, где `d` — ортогональный путь из `M`/`H`/`V`: `M{px+pw},{py} H{mid} V{cy} H{cx}`, без `C`.
  - `columns` — массив `{ depth, x, w, band: boolean }`, где `band = (index % 2 === 0)`.
  - `LAYOUT.rowStep` = 38.
  - Новая константа `LAYOUT.groupGap` = 19 — отступ перед второй и следующими группами матерей в колонке.

**Детали:**
- **`childCount` в `treeAccordion`:** `person.children_count`, если поле есть. Иначе прежнее правило по загруженным спискам. Если и его нет — `null`.
- **`TreePill`:**
  - `justify-content: space-between`;
  - имя 14px с многоточием;
  - справа число (12px, opacity .75) и «›», если `hasChildren` и узел не раскрыт;
  - `title` с полным именем.
- **`TreeCanvas`:**
  - рисует полосы колонок (`band:true` залиты `--tree-band`) на всю высоту видимой области;
  - подписи «N колено» в одной строке у верхнего края, следуют за сдвигом по X, по Y прибиты к верху (top 14, 12px, 600);
  - номер берётся из тех же данных, что сейчас.
- **`MotherLabel`:** имя в пилюле с пунктирной рамкой (`padding 2px 8px; border-radius 10px; border 1px dashed var(--mother-border)`), рядом текст `tree.branchMotherSuffix`: ru «— мать ветки», kz «— бұтақ анасы», en «— branch mother».

- [ ] **Step 1: Тесты:**

```js
it('gives every pill in a column the column width') // two siblings 'Ай' and 'Жанжігіт': both w === columns[1].w
it('caps the column at maxPillW and keeps the count') // label of 80 chars: w === LAYOUT.maxPillW; TreePill renders .pill__count
it('draws orthogonal edges') // every edges[i].d matches /^M[\d.]+,[\d.]+ H[\d.]+ V[\d.]+ H[\d.]+$/
it('bands every other column') // columns.map(c => c.band) deep equals [true,false,true,…]
it('steps rows by 38') // second sibling y - first sibling y === 38
it('separates mother groups by groupGap') // first son of 2nd wife top - last son of 1st wife bottom === 38 - 32 + 19 + motherH… (assert against LAYOUT constants, not literals)
it('uses children_count when present') // person {children_count: 7, has_children: true}, children not loaded: node.childCount === 7
it('falls back to › without children_count') // has_children true, no count, not loaded: childCount === null; TreePill shows chevron
```

- [ ] **Step 2:** `cd frontend && npx vitest run src/__tests__/treeLayout.spec.js src/__tests__/treeAccordion.spec.js`. Ожидается FAIL.
- [ ] **Step 3:** Реализовать по деталям выше. Старые спеки, которые проверяли кривые и ширину по содержимому, переписать под новое поведение, ничего не удалять молча.
- [ ] **Step 4:** `npx vitest run && npm run build`. Ожидается PASS.
- [ ] **Step 5:** Коммит `feat(tree): columns, bands and brackets as in the tree mockup`.

---

### Задача 4: карточка выбранного и лист на телефоне

**Доски:** `TumTree` (карточка), `TumPhone` (лист).

**Files:**
- Modify: `frontend/src/components/tree/SelectedCard.vue`
- Modify: `frontend/src/views/TreePage.vue`
- Modify: `frontend/src/stores/tree.js` — при выборе человека его запись перечитывается через `GET /persons/:id`, чтобы получить `descendants_count`. Значение кладётся в существующую запись и не сбрасывает кэш дерева.
- Modify: `frontend/src/views/PersonProfile.vue` — если открыт с `#children`, прокрутка к разделу детей.
- Modify: `frontend/src/i18n/index.js`
- Test: спека `SelectedCard` и спека `TreePage`.

**Interfaces:**
- Consumes: `descendants_count` (задача 1).
- Produces: пропсы `SelectedCard`:
  - новые `descendantCount: Number|null` и `altName: String|null`;
  - событие `descendants` → ведёт на `/person/:id#children`;
  - событие `add` (`Добавить ребёнка`) остаётся в меню «⋯».

**Вид:**
- **Десктоп.** Карточка: ширина 210, right 24, top 20, padding 16, radius 14, тень `0 8px 24px rgba(18,32,30,.08)`.
  - Имя 18px/700.
  - Строка 1: «также {alt} · {N} колено» (части через « · », «также» только при `alt_name`; у жены вместо колена значок «мать ветки», как сейчас).
  - Строка 2: «{N детей} · {M потомков}».
  - Кнопки столбиком на всю ширину: `Профиль` (залитая), `Изменить потомков` (с рамкой, видна, если `canAdd`).
- **Телефон.** Лист:
  - строка «Имя» + «{alt} · {N детей}»;
  - кнопки в ряд: `Профиль` (flex 1, залитая), `Потомки` (flex 1, с рамкой), `↗` (46px, `aria-label` «Поделиться линией», вызывает то же, что FAB).

**Ключи i18n:**

| Ключ | en | ru | kz |
|---|---|---|---|
| `tree.childrenN` | `{n} child \| {n} children` | `{n} ребёнок \| {n} ребёнка \| {n} детей` | `{n} бала` |
| `tree.descendantsN` | `{n} descendant \| {n} descendants` | `{n} потомок \| {n} потомка \| {n} потомков` | `{n} ұрпақ` |
| `tree.alsoKnown` | `also {name}` | `также {name}` | `сондай-ақ {name}` |
| `tree.editDescendants` | `Edit descendants` | `Изменить потомков` | `Ұрпақтарын өзгерту` |
| `tree.descendantsShort` | `Descendants` | `Потомки` | `Ұрпақтары` |

- [ ] **Step 1: Тесты:**

```js
it('shows alt name and generation on one line') // person {name:'Сақаба', alt_name:'Шаңия'}, generation 12, ru: text contains 'также Шаңия · 12 колено'
it('pluralises children and descendants in ru') // childCount 14, descendantCount 53: '14 детей · 53 потомка'; childCount 1: '1 ребёнок'
it('hides the descendants half while unknown') // descendantCount null: no '·' after children text
it('stacks Profile (primary) above Edit descendants') // buttons order ['Профиль','Изменить потомков'], first has primary class
it('hides Edit descendants without canAdd')
it('phone sheet has Profile, Descendants and share') // viewport 390: three buttons, share has aria-label
```

- [ ] **Step 2:** Запуск спек `SelectedCard` и `TreePage`. Ожидается FAIL.
- [ ] **Step 3:** Реализация.
- [ ] **Step 4:** `npx vitest run && npm run build`. Ожидается PASS.
- [ ] **Step 5:** Коммит `feat(tree): selected card as in the mockup`.

---

### Задача 5: шапка, путь, язык, FAB, легенда

**Доски:** `TumTree`, `TumPhone`.

**Files:**
- Modify: `frontend/src/components/shell/AppHeader.vue`
- Modify: `frontend/src/components/tree/TreeFab.vue`
- Modify: `frontend/src/components/tree/TreeLegend.vue`
- Modify: `frontend/src/views/TreePage.vue` — передаёт номер колена выбранного для полосы пути на телефоне.
- Create: `frontend/src/utils/crumbs.js`
- Test: `frontend/src/__tests__/crumbs.spec.js` и спеки `AppHeader`, `TreeFab`, `TreeLegend`.

**Interfaces:**
- Produces: `compactCrumbs(items: {id,label}[], head = 3, tail = 2): ({id,label}|{gap:true})[]`.
  - Если `items.length <= head + tail + 1`, возвращает все.
  - Иначе первые `head`, затем `{gap:true}`, затем последние `tail`.

**Вид:**
- **Логотип** — цвет `--accent`.
- **Язык.** Кнопки «ҚАЗ · РУС · ENG» вместо `select`.
  - Активная — жирная, с `aria-current="true"`.
  - Ниже 600px — одна кнопка с текущим кодом, по нажатию следующий язык.
  - Ключи: `nav.langKk` «ҚАЗ», `nav.langRu` «РУС», `nav.langEn` «ENG» во всех трёх локалях.
- **Путь:**
  - на десктопе — в шапке через `compactCrumbs`;
  - на телефоне — полоса 36px под шапкой, фон `--bg-secondary`, справа «{N} колено»;
  - текущее звено жирным, цветом `--accent`.
- **FAB:**
  - закрытая главная кнопка показывает иконку меню (три полосы), а не «+»; открытая — «×»;
  - пункты: подпись-плашка `--fab-label-bg` (`#12201e`) с белым текстом, radius 8, padding 4×10; круг 44px с заливкой `--fab-item-bg` (`#2f7d74`) и белой иконкой.
- **Легенда:** без рамки и фона, 12px, `--text-secondary`.

- [ ] **Step 1: Тесты:**

```js
it('keeps short paths whole') // compactCrumbs of 6 items → 6 items, no gap
it('folds long paths to head 3, gap, tail 2') // 10 items → labels [1,2,3,'…',9,10]
it('renders language as text buttons with the active one marked') // AppHeader: 3 buttons ҚАЗ/РУС/ENG, active has aria-current
it('switches locale on click and stores it via storage.js')
it('shows generation in the phone crumb strip') // prop generation 12 at 390px: strip text ends with '12 колено'
it('FAB closed shows menu icon, not plus') // no '+' text; aria-label from existing key
it('legend has no card frame') // root element has no border/background class
```

- [ ] **Step 2:** Запуск. Ожидается FAIL.
- [ ] **Step 3:** Реализация.
- [ ] **Step 4:** `npx vitest run && npm run build`. Ожидается PASS.
- [ ] **Step 5:** Коммит `feat(shell): header, crumbs, language, FAB and legend as in the mockup`.

---

### Задача 6: окно поиска

**Доски:** `TumSearch`.

**Files:**
- Modify: `frontend/src/components/shell/SearchOverlay.vue`
- Modify: `frontend/src/components/search/SearchResultCard.vue`
- Modify: `frontend/src/stores/search.js`
- Create: `frontend/src/utils/searchResults.js`
- Modify: `frontend/src/i18n/index.js`
- Test: `frontend/src/__tests__/searchResults.spec.js`, `searchStore.spec.js`, спеки `SearchOverlay` и `SearchResultCard`.

**Interfaces:**
- Consumes: ответ поиска (задача 2) — массив `{...person, father, generation, path}`. Параметры запроса `q`, `father`, `zhuz_id`, `ru_id`. Списки жүзов и родов: `GET /tree/roots` → дети первого корня → дети выбранного жүза.
- Produces:

```js
// utils/searchResults.js
export function fatherTally(results): { name: string, count: number }[]   // by father.name, count desc then name (localeCompare 'kk')
export function duplicateIds(results): Set<number>   // ids sharing (name, father.id) with another result; father null never counts
// stores/search.js (setup store) state: query, father, zhuzId, ruId, results, loading, error, zhuzList, ruList
// actions: search() (debounced 250ms by the component), loadZhuz(), selectZhuz(id) (clears ruId, loads ruList), selectRu(id), setFather(name)
```

**Вид:**
- **Окно.** Модальное, 820px по центру, top 92, padding 28, radius 18, затемнение `rgba(18,32,30,.4)`; на телефоне — на весь экран.
- **Заголовок** — `search.title` «Найти человека», кнопка × справа.
- **Поля** — сетка из четырёх: Жүз (select), Род (select, `disabled` без жүза), Имя (input, фокус при открытии), Имя отца (input, placeholder `search.fatherHint` «уточнит поиск»). На телефоне — столбиком.
- **Строка итога:** «Найдено {n} · ищет и по вариантам имени» и справа «Отец: » + `fatherTally`. Каждое имя — кнопка, которая вызывает `setFather(name)`; при `count > 1` показывается «×{count}».
- **Карточка результата:**
  - **Имя** (16/700), рядом серым:
    - «сын {отец}» (`search.sonOf`) или «жена {муж}» (`search.wifeOf`), если `kind==='wife'`;
    - « · {N} колено», если `generation`;
    - « · {N детей}» (`tree.childrenN`) или «нет детей» (`search.noChildren`), если `children_count === 0`.
  - **Путь:** вторая строка, `path` через « › », 12px `--text-tertiary`.
  - **Дубль.** Если id в `duplicateIds`: справа `search.maybeDuplicate` «два с одним отцом — проверить дубль» (11px 600 `--warn-text`), фон `--warn-bg`.
- **Подсказка внизу:** `search.clickHint`.
- **Клавиатура.** ↑/↓ двигают выделение, Enter выбирает; список с `role="listbox"`.
- **Ключи** в трёх локалях: `search.title`, `search.zhuz`, `search.ru`, `search.name`, `search.fatherName`, `search.fatherHint`, `search.found`, `search.fatherTally`, `search.sonOf`, `search.wifeOf`, `search.noChildren`, `search.maybeDuplicate`, `search.clickHint`, `search.anyZhuz`, `search.anyRu`.

- [ ] **Step 1: Тесты:**

```js
it('tallies fathers by frequency') // fathers Сақаба, Сақаба, Бүркітбай → [{name:'Сақаба',count:2},{name:'Бүркітбай',count:1}]
it('flags same name with same father as duplicates') // two Құсайын with father.id 5 → both ids; a third with father 6 → not
it('never flags results without a father')
it('sends q, father, zhuz_id, ru_id') // store.search() with all set → api.get called with params {q:'Құсайын', father:'Сақаба', zhuz_id:2, ru_id:3}
it('searches by father alone') // query '' father 'Сақаба' → request sent
it('selecting a zhuz clears ru and loads its rus')
it('card shows son-of, generation, children and path') // ru: 'сын Сақаба · 13 колено · 11 детей', path 'Орта жүз › Керей › Сақаба'
it('card says wife of for a wife')
it('card without path or father still renders the name') // old backend shape
it('clicking a father name in the tally fills the father field and searches')
```

- [ ] **Step 2:** Запуск. Ожидается FAIL.
- [ ] **Step 3:** Реализация.
- [ ] **Step 4:** `npx vitest run && npm run build`. Ожидается PASS.
- [ ] **Step 5:** Коммит `feat(search): search window with filters, father and path`.

---

### Задача 7: профиль

**Доски:** `ProfileB`, `P3Profile`, `ProfilePhone`.

**Files:**
- Modify: `frontend/src/views/PersonProfile.vue`
- Modify: `frontend/src/components/profile/LineageCard.vue`
- Modify: `frontend/src/i18n/index.js`
- Test: спеки профиля.

**Interfaces:**
- Consumes: то, что профиль уже грузит (отец из линии), и `displayName`.
- Produces: ничего нового для других задач.

**Вид:**
- **Страница.** Фон `--bg-secondary`, контент 1160 по центру, padding 28 0, сетка `300px minmax(0,1fr)`, gap 24.
- **Левая колонка** — `LineageCard` с заголовком `profile.lineOf` «Линия рода · {name}».
- **Правая колонка** — карточки сверху вниз: имя, дети или группы по матерям, братья, справка. Карточки: белые, рамка `--border` (`#e7ecea`), radius 16.
- **Карточка имени:**
  - `h1` 32px и «{N} колено» серым;
  - строка `profile.alsoAndPath` «также: {alt} · {путь жүз › род › …}»: «также» только при `alt_name`; путь — колена 2–4, как сейчас;
  - строка `profile.sonOf` «Сын {отец}» или `profile.wifeOf` «жена {муж}», с путём через « · », как на доске `ProfileB`; у корня строки нет;
  - кнопки: «Открыть в дереве» (залитая), «Как мы связаны с…», «Поделиться», «⋯».
- **Раздел детей** получает `id="children"` (цель кнопки из задачи 4).
- **Ниже 900px** — одна колонка в порядке: карточка имени → линия рода → дети → братья → справка. Вид сверяется с `ProfilePhone`.

- [ ] **Step 1: Тесты:**

```js
it('puts the lineage column beside the name card, not under it') // grid root has 2 direct children: aside.lineage and .profile__main; name card is inside .profile__main
it('titles the lineage with the person name') // 'Линия рода · Сақаба'
it('shows son-of line') // person 1012 with father Сеңге: 'Сын Сеңге'
it('shows wife-of for a wife')
it('has an anchor for children') // #children exists
```

- [ ] **Step 2:** Запуск. Ожидается FAIL.
- [ ] **Step 3:** Реализация.
- [ ] **Step 4:** `npx vitest run && npm run build`. Ожидается PASS.
- [ ] **Step 5:** Коммит `feat(profile): layout as in the profile mockup`.

---

### Задача 8: «Как мы связаны» и порядок детей

**Доски:** `RelationB`, `RelationPhone`, `P3Edit`.

**Files:**
- Modify: `frontend/src/components/relation/RelationTable.vue`
- Modify: `frontend/src/views/RelationPage.vue`
- Modify: `frontend/src/components/profile/ChildOrderPanel.vue`
- Modify: `frontend/src/i18n/index.js`
- Test: спеки `RelationTable` и `ChildOrderPanel`.

**Вид:**
- **Страница** — фон `--bg-secondary`.
- **Таблица.** Шапка «Колено | Линия {A} | Линия {B}» на `--bg-secondary`, строки с разделителем `--border`.
  - Строка общего предка залита `--node-kid-bg` (`#d6e9e3`) на всю ширину. В ней «{имя} — общий предок» (`relation.commonAncestor`), жирным, с начала колонки линий.
  - Строки «через мать» остаются строками таблицы.
- **Кнопки** под таблицей: «Поделиться» (залитая), «Открыть в дереве», «Выбрать других людей».
- **Телефон** — по доске `RelationPhone`.
- **`ChildOrderPanel`:**
  - у первой жены в списке «Жёны» метка `order.baibishe` (ru «бәйбіше», kz «бәйбіше», en «senior wife»), обновляется при перестановке;
  - подзаголовок `order.hint` «Старший — первым. Сохраняется сразу для всех детей».

- [ ] **Step 1: Тесты:**

```js
it('renders a table header with both line names') // th texts ['Колено','Линия Сақаба (Шаңия)','Линия Дауыл']
it('fills the common ancestor row across the table') // that tr has class --ancestor and one cell spanning the lines
it('marks the first wife as baibishe and moves the mark on reorder')
it('shows the order hint')
```

- [ ] **Step 2:** Запуск. Ожидается FAIL.
- [ ] **Step 3:** Реализация.
- [ ] **Step 4:** `npx vitest run && npm run build`. Ожидается PASS.
- [ ] **Step 5:** Коммит `feat(relation): table as in the mockup; baibishe mark in child order`.

---

### Задача 9: сверка с макетами и выкладка (контроллер)

- [ ] Полный прогон:
  - `cd backend && go build ./... && go vet ./... && go test ./...` — без БД и с `TEST_DATABASE_URL`;
  - `cd frontend && npx vitest run && npm run build`;
  - `grep -r "eval(" dist` — пусто.
- [ ] Локальный стек проверяется на снимке прода (как в этапе 3a): бэкенд против копии данных, Vite.
- [ ] Светлая тема, 1440. Каждая страница сравнивается со своей доской на холсте:
  - `/tree/1012`, `/tree/110` ↔ `P3TreeA`, `TumTree`;
  - поиск «Құсайын» ↔ `TumSearch`;
  - `/person/1012`, `/person/96` ↔ `ProfileB`, `P3Profile`;
  - `/relation?a=1012&b=610` ↔ `RelationB`;
  - порядок детей у 96 ↔ `P3Edit`.
  - Каждое оставшееся расхождение исправляется или записывается с причиной.
- [ ] Телефон 390 — через эмуляцию устройства в DevTools; тёмная тема на дереве.
- [ ] PR, CI зелёный, слияние в main.
- [ ] Бэкап базы прода, rsync, `up -d --build backend frontend`, `nginx -t` и restart.
- [ ] Проверка на проде: `children_count` в `/api/persons/96/children`; поиск с `father`; скриншоты страниц рядом с досками.
