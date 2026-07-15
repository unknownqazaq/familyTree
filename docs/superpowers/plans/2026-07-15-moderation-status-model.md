# Moderation Status Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Separate the overloaded `access` field into two orthogonal concepts — `access` (visibility: public/private) and a new `status` (moderation: pending/published/rejected) — so a genuinely private person no longer lands in the admin moderation queue, and admins can reject a submission instead of only publishing or deleting it.

**Architecture:** Today `persons.access='private'` means both "restricted visibility" and "awaiting moderation" (`GetPending` returns all private rows; `Publish` flips to public). We add a `status` column. Visibility to non-owners becomes `access='public' AND status='published'` — unreviewed or rejected public content is never shown. Moderation applies **only** to public-intended content: creating a `private` person is `published` immediately (it is owner-only regardless), while a `public` person enters `pending`. The moderation queue is `status='pending'`; admins `Publish` (→published) or `Reject` (→rejected).

**Tech Stack:** Go 1.22 (Gin, sqlx), PostgreSQL 16, Vue 3 (Composition API), vue-i18n. No new dependencies.

## Global Constraints

- Go version **1.22**; no new dependencies.
- **Depends on the versioned migration runner** (plan `2026-07-15-versioned-migrations.md`). This plan adds `backend/migrations/002_add_status.sql`, which only applies correctly under that runner. Do not start this plan until that one is merged.
- `status` values: `pending` | `published` | `rejected`. DB column: `VARCHAR(20) NOT NULL DEFAULT 'pending'`.
- **Design invariants (enforced in the service layer):**
  - Non-owner/anonymous visibility ⟺ `access='public' AND status='published'`.
  - `access='private'` persons are created/left as `status='published'` (never queued).
  - `access='public'` persons enter `status='pending'` on create and when a non-admin flips them public.
  - Owner/editor/admin/staff always see a person regardless of status.
- Backend tests: `go test ./...` from `backend/`. Frontend tests: `npm test` from `frontend/`.

---

### Task 1: Migration — add `status` column and backfill

**Files:**
- Create: `backend/migrations/002_add_status.sql`

**Interfaces:**
- Consumes: the migration runner `migrate.Run` from the versioned-migrations plan (discovers `002_*.sql` by filename order).
- Produces: `persons.status VARCHAR(20) NOT NULL DEFAULT 'pending'`, backfilled so all existing rows are `published`, plus `idx_persons_status`.

- [ ] **Step 1: Write the migration**

Create `backend/migrations/002_add_status.sql`:

```sql
-- Add moderation status, orthogonal to access (visibility).
-- Existing rows are treated as settled/published: legacy private data is NOT
-- dumped into the moderation queue (privacy-safe), and live public data stays live.
ALTER TABLE persons ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'pending';
UPDATE persons SET status = 'published';
CREATE INDEX IF NOT EXISTS idx_persons_status ON persons(status);
```

- [ ] **Step 2: Apply migrations against a real database and verify the column**

```bash
docker-compose up -d db
cd backend && POSTGRES_HOST=localhost go run ./cmd/server &
sleep 3
docker-compose exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\d persons"
docker-compose exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT version FROM schema_migrations ORDER BY version;"
```

Expected: `\d persons` lists a `status` column (`character varying(20) not null default 'pending'`) and an `idx_persons_status` index; `schema_migrations` contains both `001_init.sql` and `002_add_status.sql`. Stop the server (`kill %1`).

- [ ] **Step 3: Commit**

```bash
git add backend/migrations/002_add_status.sql
git commit -m "feat: add persons.status column for moderation, orthogonal to access"
```

---

### Task 2: Domain model + service moderation logic

**Files:**
- Modify: `backend/internal/models/person.go:5-18` (add `Status` to `Person`)
- Modify: `backend/internal/services/person.go` (constants, `Create`, `Update`, new `Reject`, interface)
- Modify: `backend/internal/services/person_test.go` (mock fixtures/behaviour + new tests)

**Interfaces:**
- Consumes: `PersonRepository` (extended with `Reject`).
- Produces:
  - `models.Person.Status string` (json+db `status`).
  - Service constants `StatusPending = "pending"`, `StatusPublished = "published"`, `StatusRejected = "rejected"`.
  - `func (s *PersonService) Reject(id int) error`.
  - `Create`/`Update` now set `Status` per the invariants.
  - `PersonRepository` interface gains `Reject(id int) error`.

- [ ] **Step 1: Add the `Status` field to the model**

In `backend/internal/models/person.go`, add `Status` to the `Person` struct immediately after the `Access` field (line 12). The struct becomes:

```go
type Person struct {
	ID          int       `json:"id" db:"id"`
	Name        string    `json:"name" db:"name"`
	ParentID    *int      `json:"parent_id" db:"parent_id"`
	Reference   *string   `json:"reference" db:"reference"`
	Designation *string   `json:"designation" db:"designation"`
	History     *string   `json:"history" db:"history"`
	Access      string    `json:"access" db:"access"`
	Status      string    `json:"status" db:"status"`
	CreatedBy   *int      `json:"created_by" db:"created_by"`
	CreatedAt   time.Time `json:"created_at" db:"created_at"`
	UpdatedAt   time.Time `json:"updated_at" db:"updated_at"`
	// Computed field — not stored in DB; set by specific repo queries.
	HasChildren bool `json:"has_children" db:"-"`
}
```

(`CreatePersonParams` / `UpdatePersonParams` are NOT changed — `status` is derived by the service, never set directly by clients.)

- [ ] **Step 2: Add the `Reject` method to the repository interface**

In `backend/internal/services/person.go`, add to the `PersonRepository` interface (after `Publish(id int) error` at line 25):

```go
	Reject(id int) error
```

- [ ] **Step 3: Add status constants**

In `backend/internal/services/person.go`, extend the const block (currently lines 48-51) to:

```go
const (
	AccessPublic  = "public"
	AccessPrivate = "private"

	StatusPending   = "pending"
	StatusPublished = "published"
	StatusRejected  = "rejected"
)
```

- [ ] **Step 4: Write the failing service tests**

In `backend/internal/services/person_test.go`, first give the mock fixtures a status so they remain visible, then teach `CanAccess` about status, then add new tests.

4a. Update `newMockRepo` (lines 18-27) so both fixtures carry `Status`:

```go
func newMockRepo() *mockPersonRepo {
	uid := 1
	return &mockPersonRepo{
		persons: map[int]*models.Person{
			1: {ID: 1, Name: "Alice", Access: "public", Status: "published", CreatedBy: &uid},
			2: {ID: 2, Name: "Bob", Access: "private", Status: "published", CreatedBy: &uid},
		},
		editors: make(map[[2]int]bool),
	}
}
```

4b. Update the mock `CanAccess` (lines 56-68) so public access also requires published status:

```go
func (m *mockPersonRepo) CanAccess(personID, userID int) (bool, error) {
	p, ok := m.persons[personID]
	if !ok {
		return false, nil
	}
	if p.Access == "public" && p.Status == "published" {
		return true, nil
	}
	if p.CreatedBy != nil && *p.CreatedBy == userID {
		return true, nil
	}
	return m.editors[[2]int{personID, userID}], nil
}
```

4c. Add a `Reject` method to the mock so it satisfies the interface. Replace the stub `Publish` line (line 84) block with both:

```go
func (m *mockPersonRepo) Publish(id int) error {
	if p, ok := m.persons[id]; ok {
		p.Status = "published"
	}
	return nil
}
func (m *mockPersonRepo) Reject(id int) error {
	if p, ok := m.persons[id]; ok {
		p.Status = "rejected"
	}
	return nil
}
```

4d. Append the new behaviour tests to `person_test.go`:

```go
// ─── Status derivation ─────────────────────────────────────────────────────────

func TestCreate_PublicIsPending(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Create(&models.CreatePersonParams{Name: "T", Access: "public"}, 1)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != StatusPending {
		t.Fatalf("expected public create to be pending, got %s", p.Status)
	}
}

func TestCreate_PrivateIsPublished(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Create(&models.CreatePersonParams{Name: "T", Access: "private"}, 1)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != StatusPublished {
		t.Fatalf("expected private create to be published, got %s", p.Status)
	}
}

func TestUpdate_FlippingPublicRequeues(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	// Bob (id 2) is private+published, owned by user 1. Owner flips to public → must re-queue.
	pub := "public"
	p, err := svc.Update(2, &models.UpdatePersonParams{Access: &pub}, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != StatusPending {
		t.Fatalf("expected re-queued to pending, got %s", p.Status)
	}
}

func TestUpdate_FlippingPrivateAutoPublishes(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	// Alice (id 1) is public+published, owned by user 1. Owner flips to private → auto-published.
	priv := "private"
	p, err := svc.Update(1, &models.UpdatePersonParams{Access: &priv}, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != StatusPublished {
		t.Fatalf("expected auto-published, got %s", p.Status)
	}
}

func TestUpdate_AdminAccessChangeDoesNotRequeue(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	// Admin edits should not trigger re-moderation; admins use publish/reject.
	pub := "public"
	p, err := svc.Update(2, &models.UpdatePersonParams{Access: &pub}, 999, "admin")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != "published" {
		t.Fatalf("expected admin edit to keep status published, got %s", p.Status)
	}
}

func TestReject_SetsRejected(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	if err := svc.Reject(1); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if repo.persons[1].Status != StatusRejected {
		t.Fatalf("expected rejected, got %s", repo.persons[1].Status)
	}
}
```

- [ ] **Step 5: Run the tests to verify they fail**

Run: `cd backend && go test ./internal/services/ -run 'TestCreate_PublicIsPending|TestReject_SetsRejected|TestUpdate_Flipping' -v`
Expected: build failure — `svc.Reject undefined` and the `Create`/`Update` assertions failing (status not yet derived). This confirms the tests drive the new logic.

- [ ] **Step 6: Implement status derivation in `Create`**

In `backend/internal/services/person.go`, replace the body of `Create` (currently lines 74-95) so it derives status from access:

```go
// Create creates a new person owned by the given user.
// Public-intended persons enter moderation (pending); private persons — which are
// owner-only regardless — are published immediately and never queued.
func (s *PersonService) Create(req *models.CreatePersonParams, userID int) (*models.Person, error) {
	access := AccessPrivate
	if req.Access != "" {
		access = req.Access
	}

	status := StatusPublished
	if access == AccessPublic {
		status = StatusPending
	}

	person := &models.Person{
		Name:        req.Name,
		ParentID:    req.ParentID,
		Reference:   req.Reference,
		Designation: req.Designation,
		History:     req.History,
		Access:      access,
		Status:      status,
		CreatedBy:   &userID,
	}

	if err := s.repo.Create(person); err != nil {
		return nil, errors.New("failed to create person")
	}

	return person, nil
}
```

- [ ] **Step 7: Implement status re-derivation in `Update`**

In `backend/internal/services/person.go`, in `Update` (currently lines 98-132), capture the old access before applying fields and re-derive status when a non-admin changes visibility. Replace the function body so it reads:

```go
// Update applies a partial update, enforcing ownership/editor checks.
// When a non-admin changes visibility, moderation status is re-derived so
// public content is always (re)reviewed and private content is auto-published.
func (s *PersonService) Update(id int, req *models.UpdatePersonParams, userID int, role string) (*models.Person, error) {
	person, err := s.repo.GetByID(id)
	if err != nil {
		return nil, errors.New("person not found")
	}

	if !s.canEdit(person, userID, role) {
		return nil, errors.New("not authorized to edit this person")
	}

	oldAccess := person.Access

	if req.Name != nil {
		person.Name = *req.Name
	}
	if req.ParentID != nil {
		person.ParentID = req.ParentID
	}
	if req.Reference != nil {
		person.Reference = req.Reference
	}
	if req.Designation != nil {
		person.Designation = req.Designation
	}
	if req.History != nil {
		person.History = req.History
	}
	if req.Access != nil {
		person.Access = *req.Access
	}

	if person.Access != oldAccess && role != "admin" && role != "staff" {
		if person.Access == AccessPublic {
			person.Status = StatusPending
		} else {
			person.Status = StatusPublished
		}
	}

	if err := s.repo.Update(person); err != nil {
		return nil, errors.New("failed to update person")
	}

	return person, nil
}
```

- [ ] **Step 8: Add the `Reject` service method**

In `backend/internal/services/person.go`, add next to `Publish` (after line 181):

```go
// Reject declines a pending person, marking it rejected (not publicly visible).
func (s *PersonService) Reject(id int) error {
	return s.repo.Reject(id)
}
```

- [ ] **Step 9: Run the service tests to verify they pass**

Run: `cd backend && go test ./internal/services/ -v`
Expected: PASS, including the new status tests. (`TestCreate_DefaultsToPrivate` and `TestCreate_RespectsExplicitAccess` still pass — they assert `Access`, which is unchanged.)

- [ ] **Step 10: Commit**

```bash
git add backend/internal/models/person.go backend/internal/services/person.go backend/internal/services/person_test.go
git commit -m "feat: derive moderation status from access, add Reject in person service"
```

---

### Task 3: Repository — persist status and gate visibility on it

**Files:**
- Modify: `backend/internal/repository/person_repo.go` (Create INSERT, Update SET, all visibility queries, GetPending, Publish, add Reject)
- Modify: `backend/internal/services/tree_test.go` (tree mock fixtures need `Status`; add `Reject` to that mock)

**Interfaces:**
- Consumes: `models.Person.Status`, the `Reject` interface method (Task 2).
- Produces: SQL that writes `status` on insert/update and filters public reads by `status='published'`; `GetPending` keyed on `status='pending'`; `Publish`/`Reject` set status.

- [ ] **Step 1: Persist `status` on insert**

In `backend/internal/repository/person_repo.go`, change `Create` (lines 17-26) to include the `status` column:

```go
func (r *PersonRepository) Create(person *models.Person) error {
	query := `
		INSERT INTO persons (name, parent_id, reference, designation, history, access, status, created_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		RETURNING id, created_at, updated_at`
	return r.db.QueryRow(query,
		person.Name, person.ParentID, person.Reference,
		person.Designation, person.History, person.Access, person.Status, person.CreatedBy,
	).Scan(&person.ID, &person.CreatedAt, &person.UpdatedAt)
}
```

- [ ] **Step 2: Persist `status` on update**

In `person_repo.go`, change `Update` (lines 41-52) to write `status`:

```go
func (r *PersonRepository) Update(person *models.Person) error {
	query := `
		UPDATE persons SET
			name = $1, parent_id = $2, reference = $3,
			designation = $4, history = $5, access = $6, status = $7,
			updated_at = NOW()
		WHERE id = $8`
	_, err := r.db.Exec(query,
		person.Name, person.ParentID, person.Reference,
		person.Designation, person.History, person.Access, person.Status, person.ID)
	return err
}
```

- [ ] **Step 3: Gate every public-visibility query on `status='published'`**

In `person_repo.go`, replace each occurrence of the public-visibility predicate. The rule: `access = 'public'` (meaning "visible to everyone") becomes `(access = 'public' AND status = 'published')`. Apply to these methods:

`Search` (lines 59-65):

```go
func (r *PersonRepository) Search(query string, limit int) ([]models.Person, error) {
	persons := []models.Person{}
	err := r.db.Select(&persons,
		"SELECT * FROM persons WHERE LOWER(name) LIKE LOWER($1) AND access = 'public' AND status = 'published' ORDER BY name LIMIT $2",
		"%"+query+"%", limit)
	return persons, err
}
```

`SearchForUser` (lines 67-77) — only the visibility clause changes:

```go
	err := r.db.Select(&persons,
		`SELECT * FROM persons
		WHERE LOWER(name) LIKE LOWER($1)
		AND ((access = 'public' AND status = 'published') OR created_by = $2
			OR id IN (SELECT person_id FROM person_editors WHERE user_id = $2))
		ORDER BY name LIMIT $3`,
		"%"+query+"%", userID, limit)
```

`GetRootsPublic` (line 119):

```go
	err := r.db.Select(&persons,
		"SELECT * FROM persons WHERE parent_id IS NULL AND access = 'public' AND status = 'published' ORDER BY id")
```

`GetRootsForUser` (lines 130-135):

```go
	err := r.db.Select(&persons,
		`SELECT * FROM persons
		WHERE parent_id IS NULL
		AND ((access = 'public' AND status = 'published') OR created_by = $1
			OR id IN (SELECT person_id FROM person_editors WHERE user_id = $1))
		ORDER BY id`, userID)
```

`GetAllPublic` (line 145):

```go
	err := r.db.Select(&persons, "SELECT * FROM persons WHERE access = 'public' AND status = 'published' ORDER BY id")
```

`GetAllForUser` (lines 155-159):

```go
	err := r.db.Select(&persons,
		`SELECT * FROM persons
		WHERE (access = 'public' AND status = 'published') OR created_by = $1
			OR id IN (SELECT person_id FROM person_editors WHERE user_id = $1)
		ORDER BY id`, userID)
```

`CanAccess` (lines 187-193):

```go
	err := r.db.Get(&count,
		`SELECT COUNT(*) FROM persons
		WHERE id = $1 AND ((access = 'public' AND status = 'published') OR created_by = $2
			OR id IN (SELECT person_id FROM person_editors WHERE user_id = $2))`,
		personID, userID)
```

- [ ] **Step 4: Point the moderation queue at `status`, and set status in Publish/Reject**

In `person_repo.go`, change `GetPending` (lines 167-171) to key on status:

```go
func (r *PersonRepository) GetPending() ([]models.Person, error) {
	persons := []models.Person{}
	err := r.db.Select(&persons, "SELECT * FROM persons WHERE status = 'pending' ORDER BY created_at DESC")
	return persons, err
}
```

Change `Publish` (lines 173-176) to set status (and make the person public so approval always yields a live, public record):

```go
func (r *PersonRepository) Publish(id int) error {
	_, err := r.db.Exec("UPDATE persons SET status = 'published', access = 'public', updated_at = NOW() WHERE id = $1", id)
	return err
}
```

Add `Reject` immediately after `Publish`:

```go
func (r *PersonRepository) Reject(id int) error {
	_, err := r.db.Exec("UPDATE persons SET status = 'rejected', updated_at = NOW() WHERE id = $1", id)
	return err
}
```

- [ ] **Step 5: Fix the tree-service test mock**

The tree tests use a separate mock (`treeTestRepo`) whose `GetAllPublic`/`GetRootsPublic` filter on `Access == "public"`. Its public fixtures now need `Status: "published"`, and the mock needs a `Reject` method to satisfy the interface.

5a. In `backend/internal/services/tree_test.go`, give the public fixtures a published status (lines 23-26). Alice, Bob, Dave are public → `Status: "public"`... set them published; Carol is private → published (private is auto-published):

```go
	alice := models.Person{ID: 1, Name: "Alice", Access: "public", Status: "published", CreatedBy: &uid}
	bob := models.Person{ID: 2, Name: "Bob", ParentID: &parentID1, Access: "public", Status: "published", CreatedBy: &uid}
	carol := models.Person{ID: 3, Name: "Carol", ParentID: &parentID2, Access: "private", Status: "published", CreatedBy: &otherUID}
	dave := models.Person{ID: 4, Name: "Dave", ParentID: &parentID1, Access: "public", Status: "published", CreatedBy: &uid}
```

5b. Update the mock `GetAllPublic` and `GetRootsPublic` filters (lines 52-74) so public also requires published — mirroring production:

```go
func (r *treeTestRepo) GetRootsPublic() ([]models.Person, error) {
	var roots []models.Person
	for _, p := range r.allPersons {
		if p.ParentID == nil && p.Access == "public" && p.Status == "published" {
			roots = append(roots, p)
		}
	}
	return roots, nil
}
```

```go
func (r *treeTestRepo) GetAllPublic() ([]models.Person, error) {
	var out []models.Person
	for _, p := range r.allPersons {
		if p.Access == "public" && p.Status == "published" {
			out = append(out, p)
		}
	}
	return out, nil
}
```

5c. Add a `Reject` method to `treeTestRepo` so it satisfies the interface. The embedded `mockPersonRepo` (from `person_test.go`) already provides `Reject` after Task 2, so `treeTestRepo` inherits it — **no change needed** unless the compiler reports a missing method, in which case add:

```go
func (r *treeTestRepo) Reject(id int) error { return nil }
```

- [ ] **Step 6: Build, vet, and run all backend tests**

Run: `cd backend && go build ./... && go vet ./... && go test ./...`
Expected: clean build, no vet output, all tests PASS.

- [ ] **Step 7: Integration smoke test — private create stays out of the queue**

```bash
docker-compose up -d db
cd backend && POSTGRES_HOST=localhost go run ./cmd/server &
sleep 3
docker-compose exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "INSERT INTO persons (name, access, status) VALUES ('PrivPerson','private','published'),('PubPerson','public','pending');"
docker-compose exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "SELECT name, access, status FROM persons WHERE status='pending';"
```

Expected: the `status='pending'` query returns only `PubPerson` — the private person is absent from the moderation queue, which is the core fix. Stop the server (`kill %1`).

- [ ] **Step 8: Commit**

```bash
git add backend/internal/repository/person_repo.go backend/internal/services/tree_test.go
git commit -m "feat: persist status, gate public visibility on published, queue by pending"
```

---

### Task 4: Admin reject endpoint

**Files:**
- Modify: `backend/internal/handlers/admin.go` (add `Reject` handler)
- Modify: `backend/cmd/server/main.go:105-112` (register the route)

**Interfaces:**
- Consumes: `PersonService.Reject(id int) error` (Task 2).
- Produces: `PUT /api/admin/reject/:id` (admin/staff only, same group as `publish`).

- [ ] **Step 1: Add the handler**

In `backend/internal/handlers/admin.go`, add after `Publish` (after line 47):

```go
func (h *AdminHandler) Reject(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}

	if err := h.personService.Reject(id); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to reject person"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "person rejected"})
}
```

- [ ] **Step 2: Register the route**

In `backend/cmd/server/main.go`, in the admin group (after the `publish` route at line 107), add:

```go
			admin.PUT("/reject/:id", adminHandler.Reject)
```

- [ ] **Step 3: Build, vet, test**

Run: `cd backend && go build ./... && go vet ./... && go test ./...`
Expected: clean build, no vet output, all tests PASS.

- [ ] **Step 4: Commit**

```bash
git add backend/internal/handlers/admin.go backend/cmd/server/main.go
git commit -m "feat: add PUT /api/admin/reject/:id endpoint"
```

---

### Task 5: Frontend — reject action and status badge in moderation

**Files:**
- Modify: `frontend/src/views/ModerationView.vue` (reject button + status badge)
- Modify: `frontend/src/i18n/index.js` (add `moderation.reject`, `moderation.rejectFailed` in kk/ru/en)

**Interfaces:**
- Consumes: `PUT /api/admin/reject/:id` (Task 4); each `person` object now carries `status`.
- Produces: no new exports — UI-only change.

- [ ] **Step 1: Add i18n keys**

In `frontend/src/i18n/index.js`, find the `moderation` block in each of the three locales (`kk`, `ru`, `en`) and add two keys alongside the existing `publish` / `publishFailed`. Use these exact values:

- English (`en.moderation`): `reject: 'Reject',` and `rejectFailed: 'Failed to reject',`
- Russian (`ru.moderation`): `reject: 'Отклонить',` and `rejectFailed: 'Не удалось отклонить',`
- Kazakh (`kk.moderation`): `reject: 'Қабылдамау',` and `rejectFailed: 'Қабылдамау сәтсіз аяқталды',`

(If a locale's `moderation` block does not already have `publish`, add these two keys anyway — the values above are self-contained.)

- [ ] **Step 2: Add the reject button and its handler**

In `frontend/src/views/ModerationView.vue`, add a reject button next to the publish button. Change the `.pending-actions` block (lines 26-31) to:

```html
        <div class="pending-actions">
          <button class="btn-success" @click="publish(person.id)">{{ t('moderation.publish') }}</button>
          <button class="btn-danger" @click="reject(person.id)">{{ t('moderation.reject') }}</button>
          <router-link :to="`/person/${person.id}/edit`" class="btn-primary action-link">
            {{ t('common.edit') }}
          </router-link>
        </div>
```

Add the `reject` function in `<script setup>`, right after the `publish` function (after line 76):

```js
async function reject(id) {
  try {
    await api.put(`/admin/reject/${id}`)
    persons.value = persons.value.filter((p) => p.id !== id)
  } catch (e) {
    error.value = e.response?.data?.error || t('moderation.rejectFailed')
  }
}
```

Add a minimal style for `.btn-danger` in the `<style scoped>` block (after the `.action-link` rule, ~line 130) so the button reads as destructive:

```css
.btn-danger {
  background: var(--c-red);
  color: #fff;
}
```

- [ ] **Step 3: Build the frontend and run tests**

Run: `cd frontend && npm run build && npm test`
Expected: build succeeds; existing Vitest suites still PASS (this change touches only ModerationView, which has no existing spec, so no test breaks).

- [ ] **Step 4: Commit**

```bash
git add frontend/src/views/ModerationView.vue frontend/src/i18n/index.js
git commit -m "feat: add reject action to moderation view"
```

---

## Self-Review

**Spec coverage (target model = status + access orthogonal):**
- New `status` field independent of `access` → Task 1 (column), Task 2 (model + derivation).
- Private persons no longer queued → Task 2 `Create` (`private` ⇒ `published`), proven by `TestCreate_PrivateIsPublished` and the Task 3 Step 7 smoke test.
- Admin can reject → Task 2 `Reject`, Task 3 repo, Task 4 endpoint, Task 5 UI.
- Public content is moderated before being visible → Task 3 Step 3 (`access='public' AND status='published'`), Task 2 re-queue-on-flip (`TestUpdate_FlippingPublicRequeues`).
- Existing data preserved safely → Task 1 backfill (all rows `published`; legacy private stays owner-only, not queued).

**Placeholder scan:** No TBD/TODO. Every code and SQL step is complete; i18n values are given verbatim for all three locales.

**Type consistency:** `Status string` (json/db `status`) is defined once (Task 2 Step 1) and used in every INSERT/UPDATE/SELECT (Task 3) and mock fixture (Task 2/3). `Reject(id int) error` is declared in the interface (Task 2 Step 2), implemented in the mock (Task 2 Step 4c), the tree mock via inheritance (Task 3 Step 5c), the concrete repo (Task 3 Step 4), the service (Task 2 Step 8), and called by the handler (Task 4 Step 1). Constants `StatusPending/Published/Rejected` are used consistently in service and tests; the repo uses the literal strings `'pending'/'published'/'rejected'` in SQL, matching those constant values.

**Ambiguity check:** The visibility rule is stated once and applied uniformly (`(access='public' AND status='published')`). `Publish` deliberately sets both `status='published'` AND `access='public'` (approval always yields a live public record — matching the app's historical meaning of "publish" and handling any legacy pending rows); `Reject` sets only `status='rejected'`, leaving visibility owner-only. The create/flip derivation rules are enumerated in Global Constraints and enforced in one place each (`Create`, `Update`).
```
