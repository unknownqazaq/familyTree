package services

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

var (
	ErrBackupBusy       = errors.New("another backup or restore is running")
	ErrBackupNotFound   = errors.New("backup file not found")
	ErrBackupIncomplete = errors.New("backup file is incomplete")
	ErrRestoreFailed    = errors.New("restore failed, the database was not changed")
	ErrRestoreUnknown   = errors.New("the outcome of the restore is unknown")
)

// dumpEnd is the last thing pg_dump writes. A file cut short does not have it,
// and psql would load the part that is there without complaint.
const dumpEnd = "PostgreSQL database dump complete"

// clearSchema gives up rather than waits for long behind a stuck query. The
// owner and the grant are those of a new database, so that the next dump is
// an ordinary one.
//
// The id counters are remembered: an id given out after the copy was made must
// not be given out again, or the old owner's login token (and links) would fit
// the new one.
const clearSchema = `SET lock_timeout = '10s';
SET client_min_messages = warning;
CREATE TEMP TABLE kept_ids ON COMMIT DROP AS
	SELECT sequencename, last_value FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL;
DROP SCHEMA IF EXISTS public CASCADE;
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
	release, ok := s.HoldWrites()
	if !ok {
		return nil, ErrBackupBusy
	}
	defer release()
	safety, err := s.dump("before_restore")
	if err != nil {
		return nil, err
	}

	for attempt := 1; ; attempt++ {
		state, err := s.load(path, after)
		if err == nil {
			log.Printf("database restored from %s, previous state in %s", filename, safety.Name)
			return safety, nil
		}
		log.Printf("restore %s, attempt %d: %v: %s", filename, attempt, err, state)
		var exit *exec.ExitError
		if !errors.As(err, &exit) || (exit.ExitCode() != 1 && exit.ExitCode() != 3) {
			// The connection was lost or psql was stopped: the server may have
			// committed. The copy of the previous state must stay.
			return nil, ErrRestoreUnknown
		}
		// The server refused: the transaction is rolled back.
		if strings.Contains(state, deadlock) && attempt < 3 {
			continue
		}
		os.Remove(filepath.Join(s.cfg.BackupDir, safety.Name)) // nothing to go back to
		if strings.Contains(state, deadlock) || strings.Contains(state, lockTimeout) {
			return nil, ErrBackupBusy
		}
		return nil, ErrRestoreFailed
	}
}

const (
	deadlock    = "40P01"
	lockTimeout = "55P03"
)

// load runs the whole replacement as one transaction. On failure it returns
// the place and the SQLSTATE only: messages quote rows, which hold password
// hashes and private people.
func (s *BackupService) load(path, after string) (string, error) {
	ctx, stop := context.WithTimeout(context.Background(), backupTimeout)
	defer stop()
	cmd := exec.CommandContext(ctx, "psql",
		"-X", "-q",
		"-h", s.cfg.DBHost,
		"-p", s.cfg.DBPort,
		"-U", s.cfg.DBUser,
		"-d", s.cfg.DBName,
		"-v", "ON_ERROR_STOP=1",
		"-v", "VERBOSITY=sqlstate",
		"-v", "SHOW_CONTEXT=never",
		"--single-transaction",
		"-c", clearSchema,
		"-f", path,
		"-f", "-",
	)
	cmd.Env = append(os.Environ(), "PGPASSWORD="+s.cfg.DBPassword)
	cmd.Stdin = strings.NewReader(after)
	var stderr strings.Builder
	cmd.Stderr = &stderr
	err := cmd.Run()
	return strings.TrimSpace(stderr.String()), err
}

// BeginWrite is called before a request changes the database; done must be
// called after it. It refuses while a restore is replacing everything.
func (s *BackupService) BeginWrite() (done func(), ok bool) {
	if !s.writes.TryRLock() {
		return nil, false
	}
	return s.writes.RUnlock, true
}

// HoldWrites waits for the running writes to finish and keeps new ones out
// until release is called, so that nothing confirmed to a user is missing from
// the copy made first. ok is false when the running ones take too long.
func (s *BackupService) HoldWrites() (release func(), ok bool) {
	for deadline := time.Now().Add(writesTimeout); !s.writes.TryLock(); time.Sleep(20 * time.Millisecond) {
		if time.Now().After(deadline) {
			return nil, false
		}
	}
	return s.writes.Unlock, true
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
	b.WriteString(`SELECT setval(format('public.%I', k.sequencename)::regclass, GREATEST(k.last_value, s.last_value))
	FROM pg_temp.kept_ids k JOIN pg_sequences s ON s.schemaname = 'public' AND s.sequencename = k.sequencename;
ANALYZE;
`)
	return b.String(), nil
}

func quote(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }
