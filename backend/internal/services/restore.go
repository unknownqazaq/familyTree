package services

import (
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
)

var (
	ErrBackupBusy       = errors.New("another backup or restore is running")
	ErrBackupNotFound   = errors.New("backup file not found")
	ErrBackupIncomplete = errors.New("backup file is incomplete")
	ErrRestoreFailed    = errors.New("restore failed, the database was not changed")
)

// dumpEnd is the last thing pg_dump writes. A file cut short does not have it,
// and psql would load the part that is there without complaint.
const dumpEnd = "PostgreSQL database dump complete"

// clearSchema gives up rather than waits for long behind a stuck query. The
// owner and the grant are those of a new database, so that the next dump is
// an ordinary one.
const clearSchema = `SET lock_timeout = '10s';
SET client_min_messages = warning;
DROP SCHEMA public CASCADE;
CREATE SCHEMA public AUTHORIZATION pg_database_owner;
GRANT USAGE ON SCHEMA public TO PUBLIC;`

// Restore replaces the whole database with the named copy and returns the copy
// of the previous state that it makes first. Clearing, loading and the
// migrations an older copy lacks are one transaction: on any error the
// database stays as it was.
func (s *BackupService) Restore(filename string) (*BackupInfo, error) {
	if filepath.Base(filename) != filename || !strings.HasSuffix(filename, ".sql") {
		return nil, ErrBackupNotFound
	}
	if !s.busy.TryLock() {
		return nil, ErrBackupBusy
	}
	defer s.busy.Unlock()

	path := filepath.Join(s.cfg.BackupDir, filename)
	if err := checkComplete(path); err != nil {
		return nil, err
	}
	after, err := s.afterRestore()
	if err != nil {
		return nil, err
	}
	safety, err := s.dump("before_restore")
	if err != nil {
		return nil, err
	}

	cmd := exec.Command("psql",
		"-X", "-q",
		"-h", s.cfg.DBHost,
		"-p", s.cfg.DBPort,
		"-U", s.cfg.DBUser,
		"-d", s.cfg.DBName,
		"-v", "ON_ERROR_STOP=1",
		"--single-transaction",
		"-c", clearSchema,
		"-f", path,
		"-f", "-",
	)
	cmd.Env = append(os.Environ(), "PGPASSWORD="+s.cfg.DBPassword)
	cmd.Stdin = strings.NewReader(after)
	if output, err := cmd.CombinedOutput(); err != nil {
		log.Printf("restore %s: %v: %s", filename, err, output)
		os.Remove(filepath.Join(s.cfg.BackupDir, safety.Name)) // nothing changed, nothing to go back to
		return nil, ErrRestoreFailed
	}
	log.Printf("database restored from %s, previous state in %s", filename, safety.Name)
	return safety, nil
}

func checkComplete(path string) error {
	f, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return ErrBackupNotFound
		}
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return ErrBackupNotFound
	}
	tail := make([]byte, min(info.Size(), 1024))
	if _, err := f.ReadAt(tail, info.Size()-int64(len(tail))); err != nil && err != io.EOF {
		return err
	}
	if !strings.Contains(string(tail), dumpEnd) {
		return ErrBackupIncomplete
	}
	return nil
}

// afterRestore is the psql script that runs once the copy is loaded: refuses a
// copy nobody could sign in to, applies the migrations it lacks, as
// migrate.Run does, and refreshes the planner statistics.
func (s *BackupService) afterRestore() (string, error) {
	dir, err := filepath.Abs(s.migrations)
	if err != nil {
		return "", err
	}
	files, err := filepath.Glob(filepath.Join(dir, "*.sql"))
	if err != nil {
		return "", err
	}
	if len(files) == 0 {
		return "", fmt.Errorf("no migrations in %s", dir)
	}
	sort.Strings(files)

	var b strings.Builder
	b.WriteString(`RESET ALL;
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM public.users WHERE role = 'admin') THEN
		RAISE EXCEPTION 'no administrator in the backup';
	END IF;
END $$;
CREATE TABLE IF NOT EXISTS schema_migrations (
	version TEXT PRIMARY KEY,
	applied_at TIMESTAMP NOT NULL DEFAULT NOW()
);
`)
	for _, file := range files {
		version := quote(filepath.Base(file))
		fmt.Fprintf(&b, `SELECT NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = %s) AS todo \gset
\if :todo
\i %s
INSERT INTO schema_migrations (version) VALUES (%s);
\endif
`, version, quote(file), version)
	}
	b.WriteString("ANALYZE;\n")
	return b.String(), nil
}

func quote(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }
