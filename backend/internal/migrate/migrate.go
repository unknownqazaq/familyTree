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
