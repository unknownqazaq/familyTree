# Versioned Migrations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fragile boot-time migration (`db.Exec(one .sql file)` with swallowed errors) with a versioned runner that tracks applied migrations, applies only new ones in order inside a transaction, and fails loudly on error.

**Architecture:** Today `runMigrations` (`backend/cmd/server/main.go:122`) reads a single `001_init.sql`, execs it, and logs-and-ignores any error — so any future schema change added to that file silently no-ops on an existing database (`CREATE TABLE IF NOT EXISTS` skips it). The fix introduces a tiny in-house runner package (`internal/migrate`) that records each applied file in a `schema_migrations` table and applies pending `NNN_*.sql` files in ascending filename order, each in its own transaction. No third-party migration library — the whole runner is ~60 lines and the project has one migration file.

**Tech Stack:** Go 1.22, `github.com/jmoiron/sqlx` (already a dependency), `lib/pq`, standard `os`/`sort`/`fmt`. No new dependencies.

## Global Constraints

- Go version: **1.22**.
- No new third-party dependencies — the runner uses only stdlib + the already-imported `sqlx`.
- Migration files live in `backend/migrations/` and are named `NNN_description.sql` (zero-padded numeric prefix). The filename **is** the version key.
- Migrations must be idempotent-safe on an already-populated database: re-running `001_init.sql` (which uses `CREATE TABLE IF NOT EXISTS`) must not error.
- On any migration failure the server must **not** start — `log.Fatalf`.
- Backend tests run with `go test ./...` from `backend/`.

---

### Task 1: In-house versioned migration runner

**Files:**
- Create: `backend/internal/migrate/migrate.go`
- Create: `backend/internal/migrate/migrate_test.go`

**Interfaces:**
- Consumes: `*sqlx.DB` (already used throughout the repo layer).
- Produces:
  - `func Run(db *sqlx.DB, dir string) error` — the entry point `main` calls.
  - `func pending(files []os.DirEntry, applied map[string]bool) []string` — pure, unit-tested: returns sorted `*.sql` filenames not present in `applied`.

- [ ] **Step 1: Write the failing test for `pending`**

Create `backend/internal/migrate/migrate_test.go`:

```go
package migrate

import (
	"io/fs"
	"reflect"
	"testing"
	"time"
)

// fakeEntry is a minimal os.DirEntry for testing pending() without a filesystem.
type fakeEntry struct {
	name  string
	isDir bool
}

func (f fakeEntry) Name() string               { return f.name }
func (f fakeEntry) IsDir() bool                 { return f.isDir }
func (f fakeEntry) Type() fs.FileMode           { return 0 }
func (f fakeEntry) Info() (fs.FileInfo, error)  { return fakeInfo{f.name}, nil }

type fakeInfo struct{ name string }

func (fi fakeInfo) Name() string       { return fi.name }
func (fi fakeInfo) Size() int64        { return 0 }
func (fi fakeInfo) Mode() fs.FileMode  { return 0 }
func (fi fakeInfo) ModTime() time.Time { return time.Time{} }
func (fi fakeInfo) IsDir() bool        { return false }
func (fi fakeInfo) Sys() any           { return nil }

func TestPending_SkipsAppliedNonSQLAndDirs_AndSorts(t *testing.T) {
	files := []fs.DirEntry{
		fakeEntry{"002_add_status.sql", false},
		fakeEntry{"001_init.sql", false},
		fakeEntry{"README.md", false},
		fakeEntry{"subdir", true},
	}
	applied := map[string]bool{"001_init.sql": true}

	got := pending(files, applied)
	want := []string{"002_add_status.sql"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("expected %v, got %v", want, got)
	}
}

func TestPending_ReturnsAllWhenNoneApplied_InOrder(t *testing.T) {
	files := []fs.DirEntry{
		fakeEntry{"003_c.sql", false},
		fakeEntry{"001_a.sql", false},
		fakeEntry{"002_b.sql", false},
	}
	got := pending(files, map[string]bool{})
	want := []string{"001_a.sql", "002_b.sql", "003_c.sql"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("expected %v, got %v", want, got)
	}
}
```

Note: `pending` takes `[]os.DirEntry`; `os.DirEntry` is an alias for `fs.DirEntry`, so the `[]fs.DirEntry` literal above satisfies it.

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd backend && go test ./internal/migrate/ -run TestPending -v`
Expected: build failure — `undefined: pending` (the package/function does not exist yet).

- [ ] **Step 3: Write the runner**

Create `backend/internal/migrate/migrate.go`:

```go
package migrate

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/jmoiron/sqlx"
)

// Run applies every migration file in dir that has not yet been recorded in
// the schema_migrations table, in ascending filename order, each inside its
// own transaction. It is safe to run on an already-populated database: the
// initial migration uses CREATE TABLE IF NOT EXISTS, so re-applying it is a
// no-op, and it is recorded afterwards so it never re-runs.
//
// ponytail: no down-migrations and no advisory lock against two instances
// booting at once. Single-instance deploy makes that fine; switch to
// golang-migrate if rollbacks or multi-instance rollout become real needs.
func Run(db *sqlx.DB, dir string) error {
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
		version TEXT PRIMARY KEY,
		applied_at TIMESTAMP NOT NULL DEFAULT NOW()
	)`); err != nil {
		return fmt.Errorf("ensure schema_migrations table: %w", err)
	}

	applied, err := appliedVersions(db)
	if err != nil {
		return err
	}

	files, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Errorf("read migrations dir %q: %w", dir, err)
	}

	for _, version := range pending(files, applied) {
		sqlBytes, err := os.ReadFile(filepath.Join(dir, version))
		if err != nil {
			return fmt.Errorf("read migration %s: %w", version, err)
		}
		if err := applyOne(db, version, string(sqlBytes)); err != nil {
			return err
		}
	}
	return nil
}

func appliedVersions(db *sqlx.DB) (map[string]bool, error) {
	var versions []string
	if err := db.Select(&versions, "SELECT version FROM schema_migrations"); err != nil {
		return nil, fmt.Errorf("load applied migration versions: %w", err)
	}
	set := make(map[string]bool, len(versions))
	for _, v := range versions {
		set[v] = true
	}
	return set, nil
}

// pending returns the sorted list of *.sql filenames in files that are not
// already present in applied. Pure (no DB / no I/O) so it is unit-testable.
func pending(files []os.DirEntry, applied map[string]bool) []string {
	var out []string
	for _, f := range files {
		name := f.Name()
		if f.IsDir() || !strings.HasSuffix(name, ".sql") || applied[name] {
			continue
		}
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}

func applyOne(db *sqlx.DB, version, migrationSQL string) error {
	tx, err := db.Beginx()
	if err != nil {
		return fmt.Errorf("begin tx for %s: %w", version, err)
	}
	if _, err := tx.Exec(migrationSQL); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("apply %s: %w", version, err)
	}
	if _, err := tx.Exec("INSERT INTO schema_migrations (version) VALUES ($1)", version); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("record %s: %w", version, err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit %s: %w", version, err)
	}
	return nil
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && go test ./internal/migrate/ -v`
Expected: PASS for `TestPending_SkipsAppliedNonSQLAndDirs_AndSorts` and `TestPending_ReturnsAllWhenNoneApplied_InOrder`.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/migrate/migrate.go backend/internal/migrate/migrate_test.go
git commit -m "feat: add versioned migration runner with schema_migrations tracking"
```

---

### Task 2: Wire the runner into server startup

**Files:**
- Modify: `backend/cmd/server/main.go:1-33` (imports + startup call) and `:122-137` (delete old `runMigrations`)

**Interfaces:**
- Consumes: `migrate.Run(db, "migrations")` from Task 1.
- Produces: nothing new — startup now fails hard on migration error instead of swallowing it.

- [ ] **Step 1: Replace the migration call in `main`**

In `backend/cmd/server/main.go`, the block at lines 31-33 currently reads:

```go
	if err := runMigrations(db); err != nil {
		log.Fatalf("Failed to run migrations: %v", err)
	}
```

Leave that call site as-is in shape but it will now call the new package. Change it to:

```go
	if err := migrate.Run(db, "migrations"); err != nil {
		log.Fatalf("Failed to run migrations: %v", err)
	}
```

- [ ] **Step 2: Delete the old `runMigrations` function**

In `backend/cmd/server/main.go`, delete the entire `runMigrations` function (lines 122-137):

```go
func runMigrations(db *sqlx.DB) error {
	migrationFile := "migrations/001_init.sql"
	content, err := os.ReadFile(migrationFile)
	if err != nil {
		return fmt.Errorf("failed to read migration file: %w", err)
	}

	_, err = db.Exec(string(content))
	if err != nil {
		// Tables might already exist, that's ok
		log.Printf("Migration note: %v", err)
	}

	log.Println("Migrations applied successfully")
	return nil
}
```

- [ ] **Step 3: Fix the imports**

The deleted function was the only user of `fmt` and `os` in this file. In `backend/cmd/server/main.go`, update the import block (lines 3-17) to drop `fmt` and `os` and add the `migrate` package:

```go
import (
	"log"

	"family-tree/internal/config"
	"family-tree/internal/handlers"
	"family-tree/internal/middleware"
	"family-tree/internal/migrate"
	"family-tree/internal/repository"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	_ "github.com/lib/pq"
)
```

- [ ] **Step 4: Verify build and vet are clean**

Run: `cd backend && go build ./... && go vet ./...`
Expected: no output, exit 0. (If `go build` reports `"fmt" imported and not used` or `"os" imported and not used`, an import was missed in Step 3 — remove it.)

- [ ] **Step 5: Run the full test suite**

Run: `cd backend && go test ./...`
Expected: PASS across all packages.

- [ ] **Step 6: Smoke-test against a real database**

Start only Postgres and run the server once to confirm migrations apply cleanly and are recorded:

```bash
docker-compose up -d db
cd backend && POSTGRES_HOST=localhost go run ./cmd/server &
sleep 3
docker-compose exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT version FROM schema_migrations;"
```

Expected: the query returns one row, `001_init.sql`. Stop the server (`kill %1`) afterward.
(If `$POSTGRES_USER`/`$POSTGRES_DB` are not exported in your shell, use the values from your `.env`.)

- [ ] **Step 7: Commit**

```bash
git add backend/cmd/server/main.go
git commit -m "refactor: apply migrations via versioned runner, fail hard on error"
```

---

## Self-Review

**Spec coverage:**
- "Track applied migrations" → `schema_migrations` table + `appliedVersions` (Task 1).
- "Apply only new ones, in order" → `pending()` sorts and filters (Task 1, tested).
- "In a transaction" → `applyOne` (Task 1).
- "Fail loudly" → `Run` returns errors, `main` `log.Fatalf`s (Task 2, Step 1); old error-swallowing function deleted (Task 2, Step 2).
- "Backward compatible with existing DBs" → `001_init.sql` uses `CREATE TABLE IF NOT EXISTS`, recorded after first apply (constraint honored; verified by Step 6 smoke test).

**Placeholder scan:** No TBD/TODO. Every code step contains complete code; the smoke test gives exact commands and expected output.

**Type consistency:** `Run(db *sqlx.DB, dir string) error` is defined in Task 1 and called identically in Task 2. `pending([]os.DirEntry, map[string]bool) []string` matches its test (`[]fs.DirEntry` satisfies `[]os.DirEntry` via the alias). `applyOne`/`appliedVersions` are file-private helpers used only within `migrate.go`.

**Ambiguity check:** Version identity is explicitly the full filename (`001_init.sql`), not a parsed integer — no ambiguity about how versions are compared or ordered (`sort.Strings`, which is why zero-padded numeric prefixes are a stated constraint).

**Note for the next plan:** Plan #3 (moderation `status` column) adds `backend/migrations/002_*.sql`. It depends on this runner existing, which is why #4 lands first.
