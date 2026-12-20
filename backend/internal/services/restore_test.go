package services

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"family-tree/internal/config"
	"family-tree/internal/migrate"

	"github.com/jmoiron/sqlx"
	_ "github.com/lib/pq"
)

const migrationsDir = "../../migrations"

// restoreFx is a migrated database of its own: a restore replaces all of it.
func restoreFx(t *testing.T) (*BackupService, *sqlx.DB) {
	t.Helper()
	raw := os.Getenv("TEST_DATABASE_URL")
	if raw == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	if _, err := exec.LookPath("psql"); err != nil {
		t.Skip("psql is not installed")
	}
	root := sqlx.MustConnect("postgres", raw)
	t.Cleanup(func() { root.Close() })
	name := fmt.Sprintf("restore_%d", time.Now().UnixNano())
	root.MustExec("CREATE DATABASE " + name)
	t.Cleanup(func() { root.MustExec("DROP DATABASE " + name + " WITH (FORCE)") })

	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	db := sqlx.MustConnect("postgres", u.String())
	t.Cleanup(func() { db.Close() })
	if err := migrate.Run(db, migrationsDir); err != nil {
		t.Fatal(err)
	}
	db.MustExec("INSERT INTO users (email, password_hash, role) VALUES ('a@t.io', 'x', 'admin')")
	db.MustExec("INSERT INTO persons (name, access, status) VALUES ('Алаш', 'public', 'published'), ('Керей', 'public', 'published')")

	password, _ := u.User.Password()
	return NewBackupService(&config.Config{
		DBHost: u.Hostname(), DBPort: u.Port(), DBUser: u.User.Username(), DBPassword: password, DBName: name,
		BackupDir: filepath.Join(t.TempDir(), "backups"),
	}, migrationsDir), db
}

func names(t *testing.T, db *sqlx.DB) string {
	t.Helper()
	var out []string
	if err := db.Select(&out, "SELECT name FROM persons ORDER BY id"); err != nil {
		t.Fatal(err)
	}
	return strings.Join(out, ",")
}

func TestRestore_BringsTheCopyBackAndKeepsThePreviousState(t *testing.T) {
	s, db := restoreFx(t)
	first, err := s.CreateBackup()
	if err != nil {
		t.Fatal(err)
	}
	db.MustExec("UPDATE persons SET name = 'BROKEN' WHERE name = 'Алаш'")
	db.MustExec("DELETE FROM persons WHERE name = 'Керей'")
	db.MustExec("INSERT INTO persons (name) VALUES ('Later')")

	safety, err := s.Restore(first.Name)
	if err != nil {
		t.Fatal(err)
	}
	if got := names(t, db); got != "Алаш,Керей" {
		t.Fatalf("after restore: %s", got)
	}
	// 3 was «Later»: an id is never given out twice
	var id int
	if err := db.Get(&id, "INSERT INTO persons (name) VALUES ('Next') RETURNING id"); err != nil || id != 4 {
		t.Fatalf("next id = %d, %v", id, err)
	}

	// and the way back, from a dump of a database that was itself restored
	if _, err := s.Restore(safety.Name); err != nil {
		t.Fatal(err)
	}
	if got := names(t, db); got != "BROKEN,Later" {
		t.Fatalf("after undoing the restore: %s", got)
	}
	again, err := s.CreateBackup()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Restore(again.Name); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(s.cfg.BackupDir, safety.Name))
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("safety copy: %v %v", info, err)
	}
}

func TestRestore_OlderCopyGetsTheMissingMigrations(t *testing.T) {
	s, db := restoreFx(t)
	db.MustExec("DROP TABLE person_edit_reviews, person_moderation_notes")
	db.MustExec("DELETE FROM schema_migrations WHERE version = '006_moderation.sql'")
	old, err := s.CreateBackup()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Restore(old.Name); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := db.Get(&n, "SELECT COUNT(*) FROM person_edit_reviews"); err != nil {
		t.Fatal(err)
	}
	var want, got int
	files, _ := filepath.Glob(migrationsDir + "/*.sql")
	want = len(files)
	if err := db.Get(&got, "SELECT COUNT(*) FROM schema_migrations"); err != nil || got != want {
		t.Fatalf("migrations recorded: %d of %d, %v", got, want, err)
	}
}

func TestRestore_ABadCopyChangesNothing(t *testing.T) {
	s, db := restoreFx(t)
	good, err := s.CreateBackup()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(s.cfg.BackupDir, good.Name))
	if err != nil {
		t.Fatal(err)
	}
	put := func(name, body string) {
		if err := os.WriteFile(filepath.Join(s.cfg.BackupDir, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	dump := string(raw)
	put("cut.sql", dump[:len(dump)/2])
	put("empty.sql", "")
	put("broken.sql", strings.Replace(dump, "CREATE TABLE public.persons", "CREATE TABLE public.persons_x", 1))
	put("noadmin.sql", strings.Replace(dump, "\tadmin\t", "\tuser\t", 1))

	for name, want := range map[string]error{
		"cut.sql": ErrBackupIncomplete, "empty.sql": ErrBackupIncomplete,
		"broken.sql": ErrRestoreFailed, "noadmin.sql": ErrRestoreFailed,
		"none.sql": ErrBackupNotFound, "../" + good.Name: ErrBackupNotFound, "..": ErrBackupNotFound, "x.dump": ErrBackupNotFound,
	} {
		if _, err := s.Restore(name); !errors.Is(err, want) {
			t.Errorf("%s: %v, want %v", name, err, want)
		}
		if got := names(t, db); got != "Алаш,Керей" {
			t.Fatalf("%s changed the database: %s", name, got)
		}
	}
	if left, _ := filepath.Glob(filepath.Join(s.cfg.BackupDir, "before_restore_*")); len(left) != 0 {
		t.Errorf("copies left by failed restores: %v", left)
	}
}

func TestRestore_OneAtATime(t *testing.T) {
	s := NewBackupService(&config.Config{}, migrationsDir)
	s.busy.Lock()
	if _, err := s.Restore("x.sql"); !errors.Is(err, ErrBackupBusy) {
		t.Errorf("restore: %v", err)
	}
	if _, err := s.CreateBackup(); !errors.Is(err, ErrBackupBusy) {
		t.Errorf("backup: %v", err)
	}
}

// The server may have committed when the connection is lost: say so, and keep
// the way back.
func TestRestore_LostConnectionIsNotAFailure(t *testing.T) {
	s, _ := restoreFx(t)
	copied, err := s.CreateBackup()
	if err != nil {
		t.Fatal(err)
	}
	bin := t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "psql"), []byte("#!/bin/sh\nexit 2\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	if _, err := s.Restore(copied.Name); !errors.Is(err, ErrRestoreUnknown) {
		t.Fatalf("err = %v", err)
	}
	if left, _ := filepath.Glob(filepath.Join(s.cfg.BackupDir, "before_restore_*")); len(left) != 1 {
		t.Fatalf("copies of the previous state: %v", left)
	}
}

// Everything confirmed to a writer is either in the copy made first or still
// in the database.
func TestRestore_LosesNoConfirmedWrite(t *testing.T) {
	s, db := restoreFx(t)
	first, err := s.CreateBackup()
	if err != nil {
		t.Fatal(err)
	}
	stop := make(chan struct{})
	var wg sync.WaitGroup
	var mu sync.Mutex
	var confirmed []string
	refused := 0
	for w := 0; w < 4; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; ; i++ {
				select {
				case <-stop:
					return
				default:
				}
				name := fmt.Sprintf("w%d-%d", w, i)
				done, ok := s.BeginWrite()
				if ok {
					_, err := db.Exec("INSERT INTO persons (name) VALUES ($1)", name)
					done()
					ok = err == nil
				}
				mu.Lock()
				if ok {
					confirmed = append(confirmed, name)
				} else {
					refused++
				}
				mu.Unlock()
				time.Sleep(time.Millisecond)
			}
		}()
	}
	time.Sleep(100 * time.Millisecond)
	safety, err := s.Restore(first.Name)
	time.Sleep(50 * time.Millisecond)
	close(stop)
	wg.Wait()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(s.cfg.BackupDir, safety.Name))
	if err != nil {
		t.Fatal(err)
	}
	kept := string(raw) + "\t" + strings.ReplaceAll(names(t, db), ",", "\t") + "\t"
	lost := 0
	for _, name := range confirmed {
		if !strings.Contains(kept, "\t"+name+"\t") {
			lost++
		}
	}
	if lost > 0 || refused == 0 {
		t.Fatalf("lost %d of %d confirmed writes, refused %d", lost, len(confirmed), refused)
	}
}
