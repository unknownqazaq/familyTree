# Панель семьи и заявки, шаг 1: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Любой вошедший правит семью целиком в панели над деревом и отправляет одну заявку; модератор принимает её целиком или частично; автор видит ответ в «Мои заявки».

**Architecture:** Новые дети сразу создаются в `persons` как `pending`, остальные изменения лежат в `change_items`. Что делать с каждым изменением (сразу, в заявку, отказать), решает чистая функция `PlanFamily` в `services`; репозиторий читает семью, сверяет версию, вызывает эту функцию и исполняет план в одной транзакции. Фронтенд держит черновик в чистых функциях `utils/family.js`, панель живёт в `TreePage` на своём маршруте.

**Tech Stack:** Go 1.22, Gin, sqlx, PostgreSQL 17; Vue 3.5, Pinia, vue-i18n 9, Vitest + happy-dom. Новых зависимостей нет.

**Spec:** `docs/superpowers/specs/2026-12-20-family-panel-requests-design.md`. Этот план закрывает шаг 1 раздела «Выпуск». Шаг 2 (`/person/new`, закрытие `POST /persons`, человек без отца, блок порядка в профиле, Excel) получит свой план после выпуска шага 1.

## Global Constraints

- Ветка `feat/family-panel`, рабочая папка `/Users/zhanserik_rakhmet/Projects/familyTree-family-panel`. Не пушить. Трейлер коммитов: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Видно всем только `access='public' AND status='published'`; иначе создателю, `person_editors`, staff, admin. Любой новый запрос чтения берёт условие из `Viewer.VisibleCond`.
- Миграция только `008_change_requests.sql`, старые не трогать. `persons` не меняется.
- Имя до 255 знаков, «Откуда сведения» до 500, ответ модератора до 500 (`maxModerationNote`), до 300 изменений за раз. Считать руны, края обрезать.
- Ошибки автору не раскрывают скрытых людей и чужих заявок.
- Строки блокируются так: `pg_advisory_xact_lock(moveLock)`, глава семьи `FOR UPDATE`, затем остальные затронутые по возрастанию id.
- Тексты в `i18n/index.js` на трёх языках: `en`, `ru`, `kk`. Цвета только токенами. Обе темы. На телефоне (до 640 px) размер нажатия 44 px.
- CSP: ничего, что требует eval. `utils/storage.js` вместо `localStorage`.
- База для тестов своя, общий Postgres на 5432 не трогать:
  `docker run --rm -d --name familytree-test-pg -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55432:5432 postgres:17-alpine`,
  `export TEST_DATABASE_URL='postgres://postgres:postgres@localhost:55432/postgres?sslmode=disable'`.
- В конце каждой задачи бэкенда: `cd backend && go vet ./... && go test ./...`; фронтенда: `cd frontend && npx vitest run && npm run build`.

## Review Focus

1. Ответ сервера потерялся, человек нажал «Отправить» ещё раз: вторая отправка получает 409, новые люди не создаются дважды, строки в панели помечены «дубль?» (Task 4, 8).
2. Два модератора решают одну заявку одновременно: второй получает 409, ничего не применено дважды (Task 6).
3. Пустая новая строка или имя из пробелов: пустая новая строка молча не отправляется, стёртое имя существующего человека показывает ошибку у строки (Task 7).
4. Отца семьи удалили старой кнопкой, пока заявка ждала: карточка открывается и объясняет, остальная очередь работает (Task 6).
5. Сеть упала, сессия кончилась или идёт восстановление из копии (503): набранное в панели остаётся (Task 8).

## Файлы

| Файл | За что отвечает |
|---|---|
| `backend/migrations/008_change_requests.sql` | таблицы заявок |
| `backend/internal/models/family.go`, `request.go` | типы семьи, плана, заявки |
| `backend/internal/repository/family.go` | чтение семьи и её версия |
| `backend/internal/repository/family_save.go` | исполнение плана |
| `backend/internal/repository/requests.go` | списки, отзыв, «прочитано», замок записи в заявке |
| `backend/internal/repository/request_decide.go` | карточки модератора и решение |
| `backend/internal/services/family_plan.go` | правила: `PlanFamily` (чистая) |
| `backend/internal/services/family.go` | `FamilyService` |
| `backend/internal/handlers/family.go` | HTTP |
| `frontend/src/utils/family.js` | черновик, операции, сводка |
| `frontend/src/utils/requests.js` | строки заявки для показа |
| `frontend/src/stores/requests.js` | число новых ответов |
| `frontend/src/components/family/*.vue` | `FamilyPanel`, `FamilyRow`, `FamilyReview`, `MoveDialog` |
| `frontend/src/components/requests/ChangeLine.vue` | одно изменение «было → стало» (проверка, мои заявки, модератор) |
| `frontend/src/views/MyRequestsView.vue` | «Мои заявки» |
| `frontend/src/components/moderation/RequestCard.vue` | карточка заявки |

---

### Task 1: Таблицы и замок на запись в открытой заявке

**Files:**
- Create: `backend/migrations/008_change_requests.sql`, `backend/internal/repository/requests.go`, `backend/internal/repository/requests_test.go`
- Modify: `repository/moderation.go` (`Update`, `decide`, `ModerationCounts`, `GetPending`), `repository/deletion.go` (`Delete`, `DeleteUnpublished`, `RequestDelete`, `ApproveDelete`), `models/person.go`, `models/moderation.go`, `services/person.go` (`Get`, `Update`, `Delete`, интерфейс), `services/person_test.go` (мок), `handlers/person.go`, `handlers/admin.go` (`answerDecision`)

**Interfaces:**
- Produces: `var repository.ErrInRequest = errors.New("person in request")`; `func inOpenRequest(q sqlx.Queryer, personID int) (bool, error)`; `func (r *PersonRepository) InOpenRequest(id int) (bool, error)`; `Person.InRequest bool` (`json:"in_request,omitempty"`); `ModerationCounts.Requests int` (`json:"requests"`).

Схема:

```sql
CREATE TABLE change_requests (
    id SERIAL PRIMARY KEY,
    family_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
    family_name TEXT NOT NULL,
    author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    source TEXT,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open','accepted','partial','declined','withdrawn')),
    note TEXT,
    decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    decided_at TIMESTAMP,
    seen_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX change_requests_one_open ON change_requests (author_id, family_id) WHERE status = 'open';
CREATE TABLE change_items (
    id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES change_requests(id) ON DELETE CASCADE,
    family_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
    family_name TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('add','readd','change','delete','order')),
    person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL, -- 'order': чьи дети
    before JSONB,
    after JSONB,
    result TEXT CHECK (result IN ('accepted','declined'))
);
CREATE INDEX change_items_request ON change_items (request_id);
CREATE INDEX change_items_person ON change_items (person_id);
```

«Запись в открытой заявке» = есть `change_items` с `action IN ('add','readd')` в заявке `open`. Опубликованных людей замок не касается никогда.

- [ ] **Step 1: Тесты с базой** в `requests_test.go` (фикстура `modFx`; помощник `(f *modFx) request(author, family int, status string) int` и `(f *modFx) item(request, family int, action string, person int) int` вставляют строки прямо SQL):
  - `TestInRequest_PageCannotMoveHideOrDelete`: `pending` человек с открытым `add`. `Update` с новым `ParentID`, с `Access='private'`, с `Kind='wife'` → `ErrInRequest` и при `Staff: true`; `Delete`, `DeleteUnpublished` → `ErrInRequest`; `Update` только `Name`, `Gender`, `History` → `nil`.
  - `TestInRequest_LeavesTheOldQueue`: тот же человек не попадает в `GetPending`, `ModerationCounts()` даёт `Pending == 0, Requests == 1`; `Publish` и `Reject` → `ErrPersonChanged`.
  - `TestInRequest_ClosedRequestAndPublishedAreFree`: заявка `declined` не запирает; опубликованный человек с открытым `change` переносится и удаляется как раньше.
- [ ] **Step 2:** `go test ./internal/repository -run TestInRequest -v` → FAIL (нет `ErrInRequest`).
- [ ] **Step 3: Миграция и код.** В `Update` проверка после чтения `old` под блокировкой; в путях удаления после блокировки строки; `decide` получает `AND NOT EXISTS (…)`. `PersonService.Get` ставит `InRequest` рядом с `DeletionRequested`. `Update` и `Delete` сервиса пропускают `ErrInRequest` наверх без замены текста; обработчики отвечают `409 {"error":"person in request"}`.
- [ ] **Step 4: Тест сервиса** `TestUpdate_InRequestIsPassedThrough` на моке: `errors.Is(err, repository.ErrInRequest)`.
- [ ] **Step 5:** все тесты бэкенда проходят. Коммит `feat(requests): tables, and a lock on people of an open request`.

---

### Task 2: Чтение семьи

**Files:**
- Create: `backend/internal/models/family.go`, `models/request.go`, `repository/family.go`, `repository/family_test.go`, `services/family.go`, `handlers/family.go`
- Modify: `backend/cmd/server/main.go`

**Interfaces:**
- Produces (`models`):

```go
type Family struct {
	Head        FamilyMember   `json:"head"`
	Wives       []FamilyMember `json:"wives"`
	Children    []FamilyMember `json:"children"` // главы и видимых жён; мать — parent_id
	Generation  *int           `json:"generation"`
	Path        []PersonRef    `json:"path"`
	OnlyPrivate bool           `json:"only_private"` // глава приватный
	CanEditHead bool           `json:"can_edit_head"`
	Request     *RequestRef    `json:"request"` // открытая заявка автора, куда уйдут изменения
	Changes     []RequestItem  `json:"changes"` // его открытые change/delete/order об этой семье
	Version     string         `json:"version"`
}
type FamilyMember struct {
	ID, ParentID…            // id, name, alt_name, parent_id, kind, gender, sort_order, access, status
	ChildrenCount int    `json:"children_count"` // видимые прямые, вместе с жёнами
	Mine          bool   `json:"mine"`       // создатель или редактор
	Owner         bool   `json:"owner"`      // создатель
	Locked        bool   `json:"locked"`     // только чтение
	InRequest     bool   `json:"in_request"`
	WasPublic     bool   `json:"was_public"` // person_once_public; только для Mine и staff
	Note          *string `json:"note"`      // причина отказа; только для Mine
}
type RequestRef struct{ ID int; FamilyID *int; FamilyName string; Source *string }
type ItemState struct { // before/after/now
	Name, Gender, Kind string; ParentID *int; ParentName *string; SortOrder *int
	Status string; Note *string          // только before у readd
	Order []PersonRef `json:"order,omitempty"` // только у order
}
type RequestItem struct {
	ID int; Action string; FamilyID *int; FamilyName string; PersonID *int
	Before, After *ItemState; Result *string
}
```

  `func (r *PersonRepository) GetFamily(id int, v Viewer) (*models.Family, error)`; внутренний `loadFamily(q sqlx.Ext, id int, v Viewer) (*models.Family, error)` для Task 4; `repository.ErrNotVisible`.
  `type FamilyService struct{…}`, `NewFamilyService(repo FamilyRepository) *FamilyService`, `(s *FamilyService) Get(id, userID int, role string) (*models.Family, error)`.
  `GET /api/families/:id` в группе с `AuthMiddleware`.

Правила:
- id жены с видимым мужем даёт семью мужа; муж не виден — глава она сама, `wives` пуст.
- `Locked`: запись не опубликована, не `Mine` и смотрит не staff; для staff — запись из чьей-то открытой заявки.
- `Request`: заявка, в которой сам глава `add`/`readd`; иначе открытая заявка автора с `family_id` = глава. Для staff всегда `nil`, `Changes` пуст.
- `Changes`: открытые `change`/`delete`/`order` этого автора, где `family_id` = глава или `person_id` — кто-то из семьи.
- `Version`: hex SHA-256 от JSON того, что видит вызывающий: id, имя, пол, вид, родитель, порядок, доступ, статус, `children_count` всех членов и id с `after` его `Changes`. `updated_at` не входит: правка истории на странице не должна сбрасывать панель.

- [ ] **Step 1: Тесты с базой** (пользователь 7 — автор записей фикстуры, 8 — посторонний, `PublicViewer`, `AllViewer`):
  - `TestFamily_WivesChildrenOrder`: муж, жёны с `sort_order` 2 и 1, дети у жены и без матери → порядок `sort_order NULLS LAST, name`, `parent_id` детей указывает на мать; `GetFamily(жена)` возвращает ту же семью.
  - `TestFamily_HiddenPeople`: приватный и `pending` ребёнок автора 7 не видны 8 и не входят в `children_count` и `Version`: версия для 8 одинакова до и после их добавления; глава не виден → `ErrNotVisible`; приватный муж публичной жены → глава она.
  - `TestFamily_LockedMineOwner`: редактор видит `Mine && !Owner`; staff видит человека из открытой заявки `Locked && InRequest`; чужая заявка не видна автору 7 ни в `Request`, ни в `Changes`.
  - `TestFamily_RequestOfNewHead`: глава — `add` в заявке семьи деда → `Request.ID` этой заявки.
- [ ] **Step 2:** `go test ./internal/repository -run TestFamily -v` → FAIL.
- [ ] **Step 3: Реализация.** `children_count`, колено и линия — через имеющиеся `VisibleCond` и запрос предков из `search.go` (видимая линия, а не `places`).
- [ ] **Step 4: Обработчик:** невидимый и несуществующий дают один и тот же ответ, что и `GET /persons/:id` для невидимого (сверить с `handlers/person.go`). Тест `TestGetFamily_HiddenLooksLikeMissing` в `handlers/family_test.go` на моке.
- [ ] **Step 5:** всё проходит. Коммит `feat(requests): read a family as one thing`.

---

### Task 3: Правила: что сразу, что в заявку

**Files:**
- Create: `backend/internal/services/family_plan.go`, `services/family_plan_test.go`
- Modify: `models/family.go`

**Interfaces:**
- Consumes: `models.Family` (Task 2).
- Produces:

```go
// models
type Ref struct { ID int `json:"id,omitempty"`; Key string `json:"key,omitempty"` } // Key: новый человек этого сохранения
type FamilyChange struct {
	Op       string  `json:"op"` // add | change | delete | order
	ID       int     `json:"id"`  // change, delete
	Key      string  `json:"key"` // add
	Parent   *Ref    `json:"parent"` // add: отец или мать; change: только при переносе; order: чьи дети
	Name     *string `json:"name"`
	Gender   *string `json:"gender"`
	Kind     string  `json:"kind"`    // add
	Private  bool    `json:"private"` // add
	Children []Ref   `json:"children"` // order: все видимые дети этого родителя по порядку, жёны первыми
}
type FamilyPlan struct {
	Steps []PlanStep
}
type PlanStep struct {
	Change FamilyChange // нормализованная: имя обрезано, пол задан
	Mode   string       // direct | request | readd
	Access, Status string // для add
}
// services
type Actor struct{ UserID int; Staff bool }
type Outside map[int]models.FamilyMember // видимые люди вне семьи, на которых ссылаются изменения, и дети удаляемых
func PlanFamily(f *models.Family, out Outside, ops []models.FamilyChange, who Actor) (models.FamilyPlan, error)
type FamilyError struct{ Code string; Ref models.Ref }
func (e *FamilyError) Error() string { return e.Code }
```

Таблица решений (не staff):

| Изменение | Режим |
|---|---|
| add, `Private` | `direct`, `private`/`published` |
| add публичный | `request`, `public`/`pending` |
| change/delete опубликованного | `request` |
| change своей приватной или `pending` | `direct`; если новый родитель — `add` этого плана или запись с `InRequest`, то `readd` |
| change своей `rejected` (в том числе без полей) | `readd` |
| delete своей неопубликованной | `direct`; `WasPublic` → `request` |
| order | `request`, если среди детей есть опубликованный, иначе `direct` |

Staff: всё `direct`, add `published`.

Коды отказа: `too_many`, `name_required`, `name_too_long`, `bad_ref` (неизвестная или невидимая ссылка, повтор ключа, повтор человека в `change`/`delete`), `locked`, `not_owner` (прямое удаление редактором), `has_children` (остаются видимые дети, которых этот же список не переносит и не удаляет), `deleted_parent`, `wife_needs_husband` (родитель жены — не мужчина `person`), `wife_has_wives`, `husband_must_be_male`, `private_only` (публичный под приватным родителем), `parent_is_descendant` (цикл внутри списка; остальное ловит база), `parent_rejected` (родитель `rejected` и сам не подаётся), `bad_order` (список не равен видимым детям родителя после остальных изменений).

Если глава `rejected` и свой, а под ним есть публичный `add`, план сам добавляет первым шагом `change` главы в режиме `readd`.

- [ ] **Step 1: Табличный тест** `TestPlanFamily_Modes`: по случаю на каждую строку таблицы и staff, ожидаются `Mode`, `Access`, `Status`.
- [ ] **Step 2: Тест** `TestPlanFamily_Refuses`: по случаю на каждый код, ожидаются `Code` и `Ref`. Обязательно: удаление человека с двумя детьми при переносе одного → `has_children`, при переносе обоих → проходит; удаление после удаления его детей тем же списком проходит; дочь с жёнами нельзя сделать из мужа → `husband_must_be_male`.
- [ ] **Step 3: Тест** `TestPlanFamily_RejectedHeadGoesAlong` и `TestPlanFamily_Normalizes` (`"  Ерболат "` → `"Ерболат"`; 255 казахских букв проходят, 256 нет; 300 изменений проходят, 301 → `too_many`).
- [ ] **Step 4:** `go test ./internal/services -run TestPlanFamily -v` → FAIL, затем реализация, затем PASS. Пол через имеющуюся `resolveGender`.
- [ ] **Step 5:** Коммит `feat(requests): rules of a family save`.

---

### Task 4: Сохранение семьи

**Files:**
- Create: `backend/internal/repository/family_save.go`, `services/family_db_test.go` (с копией `openTestDB`: тестам нужен настоящий `PlanFamily`)
- Modify: `services/family.go`, `handlers/family.go`, `handlers/dto.go`, `cmd/server/main.go`, `repository/moderation.go` (вынести тело `Update` в `updateTx(tx *sqlx.Tx, old, person *models.Person, by Editor) error`)

**Interfaces:**
- Consumes: `PlanFamily`, `loadFamily`, `deletePerson`, `lockShown`.
- Produces:

```go
type FamilySave struct{ ID int; Base string; Source *string; Ops []models.FamilyChange; By Editor }
type SaveResult struct{ RequestID *int `json:"request_id"`; Created map[string]int `json:"created"` }
var ErrFamilyChanged = errors.New("family changed")
func (r *PersonRepository) SaveFamily(s FamilySave, plan func(*models.Family, map[int]models.FamilyMember) (models.FamilyPlan, error)) (SaveResult, error)
func (s *FamilyService) Save(id int, base string, source *string, ops []models.FamilyChange, userID int, role string) (repository.SaveResult, error)
func applyOrder(tx *sqlx.Tx, parent int, ids []int) error // Task 6
func itemState(p *models.Person, parentName *string) *models.ItemState // Task 6
```

  `PUT /api/families/:id`, тело `{base, source, changes}`. Ответы: 200 `SaveResult`; 400 `{"error": Code, "ref": {…}}`; 404; 409 `{"error":"family changed"}`.

Как работает, в одной транзакции: блокировки; `loadFamily`; версия не равна `Base` → `ErrFamilyChanged`; `plan`; исполнение. Заявочные `change`/`delete`/`order` — это полный список для семьи: пункт автора о том же человеке обновляется на месте в своей заявке, пункта без операции больше нет, лишний удаляется. Пункты `add`/`readd` живут, пока человека не удалили. Заявка без пунктов становится `withdrawn`. Новая заявка создаётся, только если есть пункт, а `Family.Request` пуст. `updated_at` заявки двигается при любом изменении её пунктов или источника.

`readd` хранит в `before` прежние статус, отца, порядок, имя, пол и причину отказа, ставит `pending`. Повторный `readd` первое `before` не переписывает. Новый ребёнок получает `sort_order = max+1`, если у родителя порядок уже задан, иначе `NULL`. `applyOrder`: перечисленные и ещё присутствующие дети получают 1..n; остальные с порядком идут после, сохраняя его между собой; без порядка остаются `NULL`. Взаимная блокировка Postgres (`40P01`) превращается в `ErrFamilyChanged`.

- [ ] **Step 1: Тесты с базой** в `services/family_db_test.go`, через `FamilyService.Save`:
  - `TestSave_UserRequest`: два новых, переименование, удаление бездетного, приватный → в `persons` два `pending` с `created_by`, опубликованные не изменились, одна заявка с 4 пунктами, приватный `published`/`private` и вне заявки.
  - `TestSave_AgainEditsTheSameRequest`: повторная отправка с другим именем и без удаления → тот же `RequestID`, у пункта новое `after`, пункта удаления нет; отправка без изменений и удаление новых → заявка `withdrawn`.
  - `TestSave_GrandchildrenJoin`: семья нового человека → пункты в той же заявке, `family_id` разный.
  - `TestSave_StaleBaseCreatesNothing`: та же отправка дважды с той же `Base` → вторая `ErrFamilyChanged`, число строк `persons` не изменилось (Review Focus 1).
  - `TestSave_ErrorRollsBackAll`: последний шаг нарушает цикл → ничего не создано.
  - `TestSave_StaffAtOnce`: всё применено, новые `published`, заявок нет, открытая правка автора (`person_edit_reviews`) перебазирована.
  - `TestSave_HiddenStayUntouched`: скрытый от автора ребёнок не теряет место после `order`, ошибка о нём не говорит.
  - `TestSave_ReaddRemembersFirstBefore`.
- [ ] **Step 2:** запустить, FAIL. **Step 3:** реализация. **Step 4:** PASS.
- [ ] **Step 5: Тест обработчика** `TestSaveFamily_Statuses` на моке: 400 с `ref`, 404, 409.
- [ ] **Step 6:** Коммит `feat(requests): save a family in one go`.

---

### Task 5: «Мои заявки»: сервер

**Files:**
- Modify: `repository/requests.go`, `services/family.go`, `handlers/family.go`, `cmd/server/main.go`, `models/request.go`
- Test: `services/family_db_test.go`, `handlers/family_test.go`

**Interfaces:**
- Produces: `models.Request{ID; FamilyID *int; FamilyName; Source; Status; Note; CreatedAt; UpdatedAt; DecidedAt *time.Time; Seen bool; Items []RequestItem}`; методы репозитория `MyRequests(userID, limit int)`, `MyRequest(id, userID int)`, `WithdrawRequest(id, userID int) error`, `UnseenRequests(userID int) (int, error)`, `MarkRequestsSeen(userID int) error`; `type HasOthersError struct{ Names []string }`.
- `GET /api/requests`, `GET /api/requests/:id`, `GET /api/requests/unseen` → `{"count": n}`, `PUT /api/requests/seen`, `DELETE /api/requests/:id` (409 с `names` или `{"error":"request closed"}`). Чужая заявка — 404.

- [ ] **Step 1: Тесты с базой:**
  - `TestWithdraw_RemovesOnlyItsOwn`: созданные удалены снизу вверх, `readd` вернулся в `rejected` к прежнему отцу с прежним порядком и причиной; прежний отец удалён → `parent_id NULL`.
  - `TestWithdraw_PrivateGrandchildStops`: `HasOthersError{Names: ["Айдос"]}`, ничего не изменилось; скрытый от автора ребёнок не мешает и не назван.
  - `TestMyRequests_NoLinkToHidden`: человек из решённой заявки стал приватным чужим → `PersonID == nil`, имя из снимка осталось; чужая заявка не отдаётся; `withdrawn` не в списке.
  - `TestUnseen`: решена → 1, после `MarkRequestsSeen` → 0, открытая не считается.
- [ ] **Step 2:** FAIL → реализация → PASS. Коммит `feat(requests): the author's own requests`.

---

### Task 6: Разбор заявки: сервер

**Files:**
- Create: `backend/internal/repository/request_decide.go`
- Modify: `services/family.go`, `handlers/family.go`, `models/request.go`, `cmd/server/main.go`
- Test: `services/family_db_test.go`, `handlers/family_test.go`

**Interfaces:**
- Consumes: `updateTx`, `applyOrder`, `deletePerson`, `decide`, `saveNote`, `namesakes`, `places`.
- Produces:

```go
type RequestCard struct {
	Request
	Author     *UserRef
	Generation *int
	Path       []PersonRef
	Version    string
	Items      []CardItem // перекрывает Request.Items
}
type CardItem struct {
	RequestItem
	Now           *ItemState        `json:"now"`      // если отличается от before в том, что меняют
	Texts         map[string]string `json:"texts"`    // add/readd: alt_name, designation, reference, history
	Warnings      []string          `json:"warnings"` // namesake | children_stay | hidden_father | changed
	ChildrenCount int               `json:"children_count"`
	Blocked       string            `json:"blocked"`  // "" | gone | parent_gone | cycle | has_children | invalid | needs
	Needs         []int             `json:"needs"`
}
func (r *PersonRepository) GetRequestCards(limit int) ([]models.RequestCard, error)
func (r *PersonRepository) DecideRequest(id int, version string, accept []int, note *string, moderator int) (status string, err error)
var ErrBadSelection = errors.New("bad selection")
```

- `GET /api/admin/requests`; `PUT /api/admin/requests/:id` тело `{version, accept: [ids], note}` → `{"status"}`; 409 `request changed`, 400 `bad selection`.

Правила:
- `Needs`: нового отца (`add`/`readd` той же заявки); у `delete` — всех пунктов, которые уносят или удаляют его детей. Нужный пункт заблокирован → `Blocked: "needs"`.
- `has_children`: у удаляемого есть любые дети, в том числе скрытые, без пункта в этой заявке.
- `Version`: SHA-256 от карточки целиком без неё самой; `DecideRequest` собирает карточку заново внутри транзакции после блокировок и сравнивает.
- Меняются только те поля, в которых `before` и `after` различаются; остальное берётся из нынешней записи.
- Порядок: публикация новых, `change`, `order`, `delete` снизу вверх. Новым с пустым `reference` пишется источник заявки. Непринятые новые: `rejected` и `saveNote(…, "rejected", note)`.
- Итог: всё принято `accepted`, ничего `declined`, иначе `partial`. Пункты получают `result`, `after` новых обновляется последним видом записи.

- [ ] **Step 1: Тесты с базой:**
  - `TestDecide_Partial`: из `TestSave_UserRequest` принять 3 из 4 → опубликованы и переименованы принятые, непринятый `rejected` с причиной, источник записан, статус `partial`, правок в `person_edit_reviews` нет.
  - `TestDecide_Dependencies`: внук без отца → `ErrBadSelection`; удаление без переноса детей → `ErrBadSelection`; вместе проходит, дети у нового отца.
  - `TestDecide_ChangedSince`: имя сменили на странице → `Warnings` содержит `changed`, `Now.Name` новое; принятие меняет только имя, а не историю, которую тоже правили.
  - `TestDecide_HiddenChildBlocksDelete`: `Blocked == "has_children"`.
  - `TestDecide_FatherDeletedElsewhere`: отца семьи удалили → `parent_gone`, остальные карточки в списке, «Отклонить всё» работает (Review Focus 4).
  - `TestDecide_StaleCard`: история нового человека изменилась после показа → `ErrFamilyChanged`.
  - `TestDecide_TwoAtOnce`: две горутины с одной версией → ровно один успех, у второй `ErrFamilyChanged`, люди опубликованы один раз (Review Focus 2).
  - `TestDecide_OrderSkipsGoneKeepsNew`.
- [ ] **Step 2:** FAIL → реализация → PASS. `go test -race ./...`.
- [ ] **Step 3: Тест обработчика:** обычный пользователь получает 403 на оба пути.
- [ ] **Step 4:** Коммит `feat(requests): a moderator decides a whole request`.

---

### Task 7: Черновик семьи на фронтенде

**Files:**
- Create: `frontend/src/utils/family.js`, `frontend/src/__tests__/family.spec.js`

**Interfaces:**
- Produces:

```js
buildDraft(family, { declined = [] } = {}) // → { head, rows: Row[], version, source, onlyPrivate }
// Row: { key, id, name, gender, kind, parentKey, isPrivate, deleted, resubmit, movedTo, locked, was }
// key: 'p12' у существующих, 'n1' у новых; parentKey: key матери или главы
addRow(draft, { kind = 'person', parentKey })      // → key
moveRow(draft, key, -1 | 1)                        // среди строк того же родителя и вида
rowState(draft, row)    // 'new'|'changed'|'moved'|'deleted'|'pending'|'rejected'|'private'|null
duplicates(draft)       // → Map<key, { key, n }>
deleteBlock(draft, key, kidsOf)                    // → 0 или число детей, которых ещё не решили
toChanges(draft)        // → FamilyChange[]
summary(draft, { staff }) // → { review: Line[], direct: Line[] }
rebase(draft, freshFamily) // → { draft, conflicts: Set<key> }
validate(draft)         // → Map<key, 'nameRequired' | 'nameTooLong'>
isDirty(draft)
```

`draft` — обычный объект, функции его меняют; панель оборачивает его в `reactive`. Перенесённые дети удаляемого хранятся в `draft.outside: Map<id, {name, parentId, toRef}>`.

- [ ] **Step 1: Тесты:**
  - `открытая заявка ложится поверх семьи`: `changes` с переименованием и удалением → строки `changed` и `deleted`, `isDirty === false`.
  - `toChanges` туда и обратно: только изменённое; порядок отправляется, лишь если строку двигали, и содержит жён первыми, потом всех детей главы; пустая новая строка пропущена; `name: '   '` у новой пропущена, у существующей даёт `nameRequired` (Review Focus 3).
  - `duplicates`: `' рахым '` и `Рахым` от разных матерей → дубль; сын и жена с одним именем → нет; удалённая строка не считается.
  - `deleteBlock`: 2 ребёнка → 2; после переноса обоих → 0.
  - `summary`: приватный новый в `direct`, переименование опубликованного в `review`; staff — всё в `direct`.
  - `rebase`: чужое переименование той же строки → конфликт, моё имя остаётся, `was` новое; человека удалили → конфликт, строка уходит; мои новые строки на месте.
  - `declined` подставляет отклонённое, только если `before` совпадает с нынешним; `rejected` строки получают `resubmit`.
- [ ] **Step 2:** `npx vitest run src/__tests__/family.spec.js` → FAIL → реализация → PASS.
- [ ] **Step 3:** Коммит `feat(requests): draft of a family`.

---

### Task 8: Панель

**Files:**
- Create: `frontend/src/components/family/FamilyPanel.vue`, `FamilyRow.vue`, `FamilyReview.vue`, `MoveDialog.vue`, `frontend/src/components/requests/ChangeLine.vue`, `frontend/src/__tests__/familyPanel.spec.js`
- Modify: `router/index.js`, `views/TreePage.vue`, `stores/tree.js`, `i18n/index.js`, `__tests__/treeStore.spec.js`, `__tests__/treePage.spec.js`

**Interfaces:**
- Consumes: всё из Task 7; `GET/PUT /families/:id`, `GET /requests/:id`.
- Produces: маршрут `{ path: '/tree/:id/family', name: 'tree-family', meta: { fullscreen: true, requiresAuth: true } }` с запросами `?add=1` (сразу пустая строка) и `?from=<id заявки>`; `FamilyPanel` props `{ personId: Number }`, emits `close`, `saved({ requestId, parentIds })`; `treeStore.refreshChildren(parentIds): Promise<void>`; `ChangeLine` props `{ line }`, где `Line = { key, action, name, was, now, notes: string[] }`.

Вид: доски `S4Edit`, `S4Wives`, `S4Review`, `S4PhoneEdit`, `S4PhoneReview`. Панель 600 px справа с затемнением; до 640 px во весь экран, там выше, ниже и удалить лежат в «⋯». `useModalKeys` для Esc и Tab; фокус при открытии на заголовке, при закрытии возвращается на кнопку. `Esc` сначала закрывает меню строки или `MoveDialog`.

«⋯» строки: «Мать» (жёны этой семьи или «не указана»), «Перенести к другому отцу» (`MoveDialog` с `PersonPicker`), «Открыть его семью», «Страница человека», «Изменить» (если `mine` или staff), «Подать снова» и причина отказа у `rejected`, «Видно только мне» у несохранённой. Метки: новый, изменено, перенесён, удалить (с возвратом), дубль?, на проверке, не принято, видно только мне. Под заголовком ссылка «{name}: имя, титул, история» на страницу «Изменить» при `can_edit_head`. Открыли на жене — прокрутка к её блоку. У главы-дочери и у жены нет «+ Добавить жену». Запертая строка у staff ссылается на `/moderation`.

Тексты (ru, остальные языки по смыслу): «Семья: {name}», «+ Добавить ребёнка», «+ Добавить жену», «Мать не указана», «Дети по алфавиту. Сдвиньте стрелкой, чтобы задать порядок.», «Проверить и отправить · {n}», «Сохранить · {n}», «Проверьте перед отправкой», «Уйдёт модератору», «Сохранится сразу», «Откуда сведения (необязательно)», «Дерево изменится, когда модератор примет заявку. Ответ придёт в «Мои заявки».», «Заявка отправлена. Ответ придёт в «Мои заявки».», «Семья изменилась, пока вы правили. Ваши правки на месте, проверьте отмеченные строки.», «Закрыть без сохранения?», «Видно только мне» с пояснением «и модераторам».

- [ ] **Step 1: Тест стора** `refreshChildren`: удалённый ребёнок уходит, переименованный обновлён, новый добавлен, раскрытые ветки его братьев остались в сторе, ответ после `reset` отброшен.
- [ ] **Step 2: Тесты панели** (`api` замокан):
  - открыть, добавить, набрать имя, «Проверить», «Отправить» → `PUT` с точным телом `{ base, source, changes }`, `saved` с `requestId`;
  - Enter в последней новой строке добавляет следующую и переводит в неё фокус;
  - удалить человека с 2 детьми → объяснение с «Перенести всех к…» и «Открыть его семью», строка не помечена;
  - 409 → перечитано, правки на месте, уведомление видно, новый с именем уже сохранённого помечен «дубль?» (Review Focus 1);
  - ошибка сети, 401 после неудачного обновления и 503 → сообщение, строки на месте, кнопка снова активна (Review Focus 5);
  - 400 с `ref` → возврат к списку, ошибка у этой строки, фокус в ней;
  - двойное нажатие «Отправить» → один запрос;
  - закрытие с правками спрашивает `ConfirmDialog`, без правок нет; уход по ссылке спрашивает так же (`onBeforeRouteLeave` и `onBeforeRouteUpdate` в `TreePage`), закрытие вкладки — `beforeunload`;
  - staff видит «Сохранить», без поля источника;
  - приватная семья: переключатель закрыт, все новые приватные;
  - `locked` строка: поля только для чтения, у staff ссылка на модерацию;
  - «Мать» и «Перенести к другому отцу» дают `change` с `parent`, строка помечена «перенесён»;
  - жена в адресе: открыта семья мужа, её блок в фокусе прокрутки.
- [ ] **Step 3: Тесты `TreePage`:** `/tree/5/family` открывает панель над выбранным человеком; переход `/tree/5` → `/tree/5/family` не размонтирует страницу и не вызывает `loadFocus` повторно; «Закрыть» возвращает назад, при прямом входе ведёт на `/tree/5`; после `saved` зовёт `refreshChildren` и показывает уведомление.
- [ ] **Step 4:** FAIL → реализация → PASS. Оба маршрута используют одну и ту же константу `const TreePage = () => import('../views/TreePage.vue')`.
- [ ] **Step 5:** `npm run build`. Коммит `feat(requests): family panel over the tree`.

---

### Task 9: Страница «Мои заявки»

**Files:**
- Create: `frontend/src/views/MyRequestsView.vue`, `frontend/src/stores/requests.js`, `frontend/src/utils/requests.js`, `frontend/src/__tests__/myRequests.spec.js`
- Modify: `router/index.js` (`/requests`, `requiresAuth`), `utils/menu.js`, `components/shell/AppDrawer.vue`, `i18n/index.js`, `__tests__/menu.spec.js`

**Interfaces:**
- Consumes: `/requests*` (Task 5), `ChangeLine`, маршрут `tree-family`.
- Produces: `requestLines(t, request) → Line[]`, `requestStatus(t, request) → { text, tone }` (`utils/requests.js`, нужны Task 10); `useRequestsStore()` с `unseen`, `loadUnseen()`, `reset()` при смене токена, как в `stores/moderation.js`.

- [ ] **Step 1: Тесты:** доска `S4Mine`: фильтры «Все», «На проверке», «Решённые»; «Принято частично: 2 из 3», непринятое отдельно, ответ модератора; «Отозвать» спрашивает и убирает карточку, 409 называет имена; «Изменить» ведёт на `/tree/:id/family`; «Исправить и отправить снова» — на `?from=<id>`, есть только при непринятом; семьи больше нет → кнопок в дерево нет; открытие страницы зовёт `PUT /requests/seen` и обнуляет число в меню, но метка «новый ответ» на карточках остаётся до ухода; пустой список и ошибка загрузки.
- [ ] **Step 2: Меню:** пункт `requests` после `add` для вошедших, число `unseen` рядом, как у модерации.
- [ ] **Step 3:** FAIL → реализация → PASS → build. Коммит `feat(requests): my requests page`.

---

### Task 10: Вкладка «Заявки» у модератора

**Files:**
- Create: `frontend/src/components/moderation/RequestCard.vue`, `frontend/src/__tests__/requestCard.spec.js`
- Modify: `views/ModerationView.vue`, `stores/moderation.js`, `i18n/index.js`, `__tests__/moderation.spec.js`

**Interfaces:**
- Consumes: `/admin/requests` (Task 6), `requestLines`, `ChangeLine`.
- Produces: `RequestCard` props `{ item, busy, error }`, emits `decide({ accept: number[], note })`.

Вкладка первая и по умолчанию: `/moderation` открывает заявки, «Новые» живут на `?tab=pending`. Число входит в `total`.

- [ ] **Step 1: Тесты карточки:** все доступные отмечены сразу, кроме `changed` и заблокированных; снять нового отца → снимаются его дети; отметить внука → отмечается отец; отметить удаление → отмечаются переносы; `Blocked` показывает причину и не имеет галочки; `changed` показывает «при отправке было X, сейчас Y, просят Z»; тексты нового человека видны; группы по семьям, если их больше одной; «Принять 3 из 4», «Отклонить всё» шлёт `accept: []`; при нуле отмеченных «Принять» выключена.
- [ ] **Step 2: Тесты страницы:** решение убирает карточку и говорит итог; 409 перечитывает очередь и пишет «Заявка изменилась. Проверьте её ещё раз.», набранный ответ модератора остаётся; вкладки «Новые», «Правки», «Удаления» работают как раньше.
- [ ] **Step 3:** FAIL → реализация → PASS → build. Коммит `feat(requests): requests tab in moderation`.

---

### Task 11: Входы и страница «Изменить»

**Files:**
- Modify: `components/tree/SelectedCard.vue`, `views/PersonProfile.vue`, `views/EditPerson.vue`, `components/PersonForm.vue`, `i18n/index.js`, `CLAUDE.md`
- Test: `selectedCard.spec.js`, `personProfile.spec.js`, `editPerson.spec.js`

- [ ] **Step 1: Тесты:** «Изменить потомков» → `/tree/:id/family`; «Добавить ребёнка» в карточке и профиле → `/tree/:id/family?add=1`; на телефоне «Потомки» по-прежнему ведёт в профиль, «Изменить потомков» в «⋯»; пункты есть у любого вошедшего и нет у гостя.
- [ ] **Step 2: Тест страницы:** `in_request: true` → отец, «Жена», доступ выключены, блока удаления нет, вместо него «Эта запись входит в заявку: отца, доступ и удаление меняют в панели семьи.» со ссылкой; имя, пол, тексты сохраняются; 409 `person in request` переведён. `PersonForm` получает prop `locked: Boolean`. `/person/new` не меняется (шаг 2).
- [ ] **Step 3:** FAIL → реализация → PASS → build.
- [ ] **Step 4:** В `CLAUDE.md` абзац о заявках: таблицы, что создаётся сразу, `PlanFamily`, версия семьи и карточки, замок записи в заявке.
- [ ] **Step 5:** Коммит `feat(requests): ways into the family panel`.

---

### Task 12: Проверка вживую

**Files:** правки по найденному, в коммитах `fix(requests): …`.

- [ ] **Step 1:** Своя база и свой бэкенд на свободных портах, миграции на пустой базе и на копии дампа прода, если он есть локально (дамп не копировать в репозиторий).
- [ ] **Step 2:** Путь целиком тремя пользователями (автор, посторонний, модератор): добавить двух детей и внука, переименовать, удалить, отправить; посторонний и гость не видят нового ни в дереве, ни в поиске, ни в `/api/tree`, ни в `/api/families/:id`; модератор принимает часть; автор видит ответ, исправляет, отправляет снова; отзыв.
- [ ] **Step 3:** 1440 и 390 px, светлая и тёмная темы, ru и kk: семья с 4 жёнами, семья с 20 детьми, длинное имя. Клавиатура от открытия до отправки. Снимки сверить с досками.
- [ ] **Step 4:** Сборка под production CSP (`nginx/nginx.conf`): в консоли нет нарушений.
- [ ] **Step 5:** `make test`, `go vet`, `npm run build`, `go test -race ./...`; убрать контейнер `familytree-test-pg`.
