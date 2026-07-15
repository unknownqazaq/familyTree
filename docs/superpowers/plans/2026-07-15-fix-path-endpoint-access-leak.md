# Fix Path-Endpoint Access Leak Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop `GET /api/tree/path/:from/:to` from leaking the names of private persons to users who are not allowed to see them.

**Architecture:** `TreeService.FindPath` currently builds its graph from `personRepo.GetAll()` — every row, no access filter — while the route sits behind `OptionalAuth` (anonymous → `user_id = 0`). Anyone can therefore trace a path through private nodes and read their names. The fix threads the caller's `userID` into `FindPath` and builds the graph from the already-access-filtered repository methods (`GetAllPublic` for anonymous, `GetAllForUser` for authenticated), exactly mirroring how `GetFullTree` already scopes data. A path that would traverse a node the caller cannot see simply isn't found.

**Tech Stack:** Go 1.22, Gin, sqlx, standard `testing` package. No new dependencies.

## Global Constraints

- Go version: **1.22** (matches `go.mod` and CI).
- No new third-party dependencies — reuse existing repository methods.
- Access-control semantics must match existing code: a person is visible when `access = 'public'` **OR** `created_by = userID` **OR** the user is an editor (`person_editors`). Anonymous callers (`userID = 0`) see only public persons.
- Backend tests run with `go test ./...` from the `backend/` directory.

---

### Task 1: Scope `FindPath` graph to caller-visible persons

**Files:**
- Modify: `backend/internal/services/tree.go:70-95` (`FindPath` signature + graph source)
- Modify: `backend/internal/handlers/tree.go:57-77` (`FindPath` handler passes `userID`)
- Test: `backend/internal/services/tree_test.go` (update existing `FindPath` calls, add leak test, teach mock to filter)

**Interfaces:**
- Consumes: existing `PersonRepository.GetAllPublic() ([]models.Person, error)` and `GetAllForUser(userID int) ([]models.Person, error)` (declared in `backend/internal/services/person.go:20-21`, implemented in `backend/internal/repository/person_repo.go:143` and `:153`). Both already apply the access filter.
- Produces: new signature `func (s *TreeService) FindPath(fromID, toID, userID int) ([]models.PathNode, error)`. The handler calls it as `h.treeService.FindPath(fromID, toID, middleware.GetUserID(c))`.

- [ ] **Step 1: Make the mock repo filter `GetAllForUser` by access + creator**

The existing mock (`backend/internal/services/tree_test.go:76-78`) returns every person regardless of `uid`, so it cannot express the leak. Replace it so it mirrors the real access rule (public OR created-by-caller). Change the method body at `tree_test.go:76`:

```go
func (r *treeTestRepo) GetAllForUser(uid int) ([]models.Person, error) {
	var out []models.Person
	for _, p := range r.allPersons {
		if p.Access == "public" || (p.CreatedBy != nil && *p.CreatedBy == uid) {
			out = append(out, p)
		}
	}
	return out, nil
}
```

- [ ] **Step 2: Write the failing leak test**

Add to `backend/internal/services/tree_test.go`, right after `TestFindPath_SameNode` (i.e. after line 206):

```go
func TestFindPath_AnonymousCannotReachPrivate(t *testing.T) {
	svc := NewTreeService(newTreeTestRepo())
	// Carol (id 3) is private, created by user 2. An anonymous caller (userID 0)
	// must NOT be able to resolve a path that ends on her — her name must not leak.
	_, err := svc.FindPath(1, 3, 0)
	if err == nil || err.Error() != "target person not found" {
		t.Fatalf("expected target not found for anonymous caller, got %v", err)
	}
}

func TestFindPath_OwnerCanReachPrivate(t *testing.T) {
	svc := NewTreeService(newTreeTestRepo())
	// User 2 created Carol, so the path Alice→Bob→Carol resolves for them.
	path, err := svc.FindPath(1, 3, 2)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(path) != 3 || path[2].Name != "Carol" {
		t.Fatalf("expected Alice→Bob→Carol, got %v", path)
	}
}
```

- [ ] **Step 3: Run the new tests to verify they fail to compile**

Run: `cd backend && go test ./internal/services/ -run TestFindPath -v`
Expected: build failure — `too many arguments in call to svc.FindPath` (the signature still takes two ints). This confirms the tests exercise the new signature.

- [ ] **Step 4: Change `FindPath` to take `userID` and use the filtered source**

In `backend/internal/services/tree.go`, replace the signature and the first data-fetch line. Change line 70 from:

```go
func (s *TreeService) FindPath(fromID, toID int) ([]models.PathNode, error) {
	allPersons, err := s.personRepo.GetAll()
	if err != nil {
		return nil, err
	}
```

to:

```go
func (s *TreeService) FindPath(fromID, toID, userID int) ([]models.PathNode, error) {
	allPersons, err := s.visiblePersons(userID)
	if err != nil {
		return nil, err
	}
```

Then add this helper immediately below the `FindPath` function (after its closing brace, at the end of the file). It reuses the exact scoping `GetFullTree` already uses (`tree.go:63-68`):

```go
// visiblePersons returns every person the caller is allowed to see:
// public rows for anonymous callers, and public + owned + editable rows
// for authenticated ones. Mirrors GetFullTree's access scoping.
func (s *TreeService) visiblePersons(userID int) ([]models.Person, error) {
	if userID > 0 {
		return s.personRepo.GetAllForUser(userID)
	}
	return s.personRepo.GetAllPublic()
}
```

- [ ] **Step 5: Update the handler to pass the caller's user ID**

In `backend/internal/handlers/tree.go`, change line 70 from:

```go
	path, err := h.treeService.FindPath(fromID, toID)
```

to:

```go
	path, err := h.treeService.FindPath(fromID, toID, middleware.GetUserID(c))
```

(`middleware` is already imported in this file at `tree.go:7`; `GetUserID` returns `0` for anonymous callers because the route uses `OptionalAuth`.)

- [ ] **Step 6: Update the existing `FindPath` tests for the new signature**

In `backend/internal/services/tree_test.go`, every existing `svc.FindPath(...)` call now needs a third argument. Use a viewer who can see the endpoints:

- `TestFindPath_DirectParentChild` (line 144): `svc.FindPath(1, 2, 1)` — both public.
- `TestFindPath_GrandparentToGrandchild` (line 158): `svc.FindPath(1, 3, 2)` — reaches private Carol, so viewer must be her owner (user 2).
- `TestFindPath_SiblingToSibling` (line 172): `svc.FindPath(2, 4, 1)` — both public.
- `TestFindPath_SourceNotFound` (line 183): `svc.FindPath(999, 1, 1)`.
- `TestFindPath_TargetNotFound` (line 191): `svc.FindPath(1, 999, 1)`.
- `TestFindPath_SameNode` (line 199): `svc.FindPath(1, 1, 1)`.

- [ ] **Step 7: Run the full backend test suite to verify it passes**

Run: `cd backend && go test ./...`
Expected: PASS for all packages, including the new `TestFindPath_AnonymousCannotReachPrivate` and `TestFindPath_OwnerCanReachPrivate`.

- [ ] **Step 8: Verify the build and vet are clean**

Run: `cd backend && go build ./... && go vet ./...`
Expected: no output, exit 0. (`go vet` would flag `GetAll` if it were still referenced — it now has no callers in services; that cleanup is Task 2.)

- [ ] **Step 9: Commit**

```bash
git add backend/internal/services/tree.go backend/internal/handlers/tree.go backend/internal/services/tree_test.go
git commit -m "fix: scope FindPath to caller-visible persons to stop private-name leak"
```

---

### Task 2: Remove the now-unused `GetAll` repository method

**Files:**
- Modify: `backend/internal/services/person.go:22` (remove from `PersonRepository` interface)
- Modify: `backend/internal/repository/person_repo.go:196-200` (remove concrete method)
- Modify: `backend/internal/services/tree_test.go:48-50` (remove mock override)

**Interfaces:**
- Consumes: nothing new.
- Produces: nothing new. This is dead-code removal — after Task 1, `GetAll()` has no callers.

- [ ] **Step 1: Confirm `GetAll` has no remaining callers**

Run: `cd backend && grep -rn "GetAll()" --include=*.go . | grep -v "GetAllPublic\|GetAllForUser"`
Expected: only three lines remain — the interface declaration (`services/person.go`), the concrete method (`repository/person_repo.go`), and the mock override (`services/tree_test.go`). No production call sites. If any *other* line appears, STOP — a caller exists and this task must be reconsidered.

- [ ] **Step 2: Remove the interface method**

In `backend/internal/services/person.go`, delete line 22:

```go
	GetAll() ([]models.Person, error)
```

- [ ] **Step 3: Remove the concrete method**

In `backend/internal/repository/person_repo.go`, delete the `GetAll` method (lines 196-200):

```go
func (r *PersonRepository) GetAll() ([]models.Person, error) {
	persons := []models.Person{}
	err := r.db.Select(&persons, "SELECT * FROM persons ORDER BY id")
	return persons, err
}
```

- [ ] **Step 4: Remove the mock override**

In `backend/internal/services/tree_test.go`, delete the `GetAll` override (lines 48-50):

```go
func (r *treeTestRepo) GetAll() ([]models.Person, error) {
	return r.allPersons, nil
}
```

(The embedded `mockPersonRepo` in `person_test.go` may still declare its own `GetAll` to satisfy the interface — leave that one alone; removing it from the interface means neither is required, but an extra method on a struct is harmless. If `go build` complains that `mockPersonRepo` no longer needs it, that is fine, not an error.)

- [ ] **Step 5: Run build, vet, and tests**

Run: `cd backend && go build ./... && go vet ./... && go test ./...`
Expected: clean build, no vet output, all tests PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/services/person.go backend/internal/repository/person_repo.go backend/internal/services/tree_test.go
git commit -m "refactor: drop unused PersonRepository.GetAll after FindPath scoping"
```

---

## Self-Review

**Spec coverage:** The single requirement — private person names must not leak through the path endpoint — is covered by Task 1 (signature change + filtered graph source + handler wiring) and proven by `TestFindPath_AnonymousCannotReachPrivate`. Task 2 removes the now-dead method that made the leak possible, closing the door to accidental reuse.

**Placeholder scan:** No TBD/TODO; every code step shows the exact code and exact line references.

**Type consistency:** `FindPath(fromID, toID, userID int)` is used identically in the handler (Step 5), the new tests (Step 2), and the updated tests (Step 6). `visiblePersons(userID int) ([]models.Person, error)` calls only `GetAllForUser` / `GetAllPublic`, both of which exist in the interface and concrete repo. `models.PathNode` and `models.Person` are unchanged.

**Ambiguity check:** The chosen semantics are explicit — a path that would pass through an invisible node returns `"no path found"` / `"target person not found"` rather than redacting names. This is the safe default (no leak) and requires no new response shape.
