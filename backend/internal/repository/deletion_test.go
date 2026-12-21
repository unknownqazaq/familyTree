package repository

import (
	"errors"
	"testing"
	"time"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
)

func (f *modFx) deletions() []models.DeletionItem {
	f.t.Helper()
	d, err := f.r.GetDeletions(100)
	if err != nil {
		f.t.Fatal(err)
	}
	c, err := f.r.ModerationCounts()
	if err != nil || c.Deletions != len(d) {
		f.t.Fatalf("counts = %+v (%v), listed %d", c, err, len(d))
	}
	return d
}

func (f *modFx) must(err error) {
	f.t.Helper()
	if err != nil {
		f.t.Fatal(err)
	}
}

func TestDeletion_RequestAndApprove(t *testing.T) {
	f := newModFx(t)
	root := f.live("Root", 0)
	id := f.live("Father", root)
	son := f.live("Son", id)
	f.must(f.r.RequestDelete(id, 7))
	f.must(f.r.RequestDelete(id, 7)) // twice is the same

	d := f.deletions()
	if len(d) != 1 || d[0].ID != id || d[0].Requester.Name != "Асан Сәрсен" || d[0].HasWives || *d[0].ChildrenCount != 1 || d[0].Father.ID != root {
		t.Fatalf("deletions = %+v", d)
	}
	if err := f.r.ApproveDelete(id, d[0].UpdatedAt.Add(time.Second), 1); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("stale version: %v", err)
	}
	if err := f.r.ApproveDelete(id, d[0].UpdatedAt, 0); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("a son the moderator did not see: %v", err)
	}
	f.must(f.r.ApproveDelete(id, d[0].UpdatedAt, 1))
	if _, err := f.r.GetByID(id); err == nil {
		t.Fatal("still there")
	}
	if f.get(son).ParentID != nil || len(f.deletions()) != 0 {
		t.Fatal("the son must lose his parent and the request must go")
	}
	if err := f.r.ApproveDelete(id, d[0].UpdatedAt, 1); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("deleted already: %v", err)
	}
}

func TestDeletion_WivesAndNoRequestBlockApproval(t *testing.T) {
	f := newModFx(t)
	id := f.live("Man", 0)
	if err := f.r.ApproveDelete(id, f.get(id).UpdatedAt, 0); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("nobody asked: %v", err)
	}
	f.must(f.r.RequestDelete(id, 7))
	f.add("Wife", id, "wife", "private", "published")
	if d := f.deletions(); !d[0].HasWives {
		t.Fatal("has_wives not set")
	}
	if err := f.r.ApproveDelete(id, f.get(id).UpdatedAt, 0); !errors.Is(err, ErrHasWives) {
		t.Fatalf("want ErrHasWives, got %v", err)
	}
	if len(f.deletions()) != 1 {
		t.Fatal("the request must stay")
	}
}

func TestDeletion_RefuseLeavesANoteUntilAskedAgain(t *testing.T) {
	f := newModFx(t)
	id := f.live("P", 0)
	f.must(f.r.RequestDelete(id, 7))
	why := "Он есть в книге"
	f.must(f.r.RefuseDelete(id, f.get(id).UpdatedAt, &why))
	if n, _ := f.r.GetModerationNote(id); n == nil || n.Action != "kept" || *n.Note != why {
		t.Fatalf("note = %+v", n)
	}
	if has, _ := f.r.HasDeleteRequest(id); has || len(f.deletions()) != 0 {
		t.Fatal("the request must be closed")
	}
	f.must(f.r.RequestDelete(id, 7))
	if n, _ := f.r.GetModerationNote(id); n != nil {
		t.Fatalf("old note = %+v", n)
	}
	f.must(f.r.CancelDelete(id))
	if len(f.deletions()) != 0 {
		t.Fatal("cancelled")
	}
}

func TestDeletion_OnlyRecordsOnceShownNeedAModerator(t *testing.T) {
	f := newModFx(t)
	hidden, live := f.add("Hidden", 0, "person", "public", "pending"), f.live("Live", 0)
	if err := f.r.RequestDelete(hidden, 7); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("request for a hidden record: %v", err)
	}
	if err := f.r.DeleteUnpublished(live); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("live record deleted without a moderator: %v", err)
	}
	f.must(f.r.DeleteUnpublished(hidden))

	// Hiding the record does not close the request, nor spare a later one.
	f.must(f.r.RequestDelete(live, 7))
	f.edit(live, author, func(p *models.Person) { p.Access = "private" })
	if d := f.deletions(); len(d) != 1 || d[0].Access != "private" {
		t.Fatalf("deletions = %+v", d)
	}
	f.must(f.r.CancelDelete(live))
	if err := f.r.DeleteUnpublished(live); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("hidden first, deleted then: %v", err)
	}
	f.edit(live, author, func(p *models.Person) { p.Access, p.Status = "public", "pending" })
	if shown, err := f.r.WasShown(live); err != nil || !shown {
		t.Fatalf("shown = %v, %v", shown, err)
	}
	f.must(f.r.RequestDelete(live, 7))
	f.must(f.r.ApproveDelete(live, f.get(live).UpdatedAt, 0))
}

func TestDeletion_RefuseKeepsTheReasonOfARejection(t *testing.T) {
	f := newModFx(t)
	id := f.live("P", 0)
	f.edit(id, author, func(p *models.Person) { p.Access = "private" })
	f.edit(id, author, func(p *models.Person) { p.Access, p.Status = "public", "pending" })
	why := "Нет отца"
	f.must(f.r.Reject(id, f.get(id).UpdatedAt, &why))
	f.must(f.r.RequestDelete(id, 7))
	f.must(f.r.RefuseDelete(id, f.get(id).UpdatedAt, nil))
	if n, _ := f.r.GetModerationNote(id); n == nil || n.Action != "rejected" || *n.Note != why {
		t.Fatalf("note = %+v", n)
	}

	// Rejected without a reason: the new one is the only one there is.
	f.edit(id, author, func(p *models.Person) { p.Status = "pending" })
	f.must(f.r.Reject(id, f.get(id).UpdatedAt, nil))
	f.must(f.r.RequestDelete(id, 7))
	f.must(f.r.RefuseDelete(id, f.get(id).UpdatedAt, &why))
	if n, _ := f.r.GetModerationNote(id); n == nil || n.Note == nil || *n.Note != why {
		t.Fatalf("note = %+v", n)
	}
}

// loseDeadlock holds a lock, lets write wait for it, and then takes a lock that
// write holds. The transaction looks for the deadlock much later, so write is
// the one to give way.
func (f *modFx) loseDeadlock(hold, then string, held, wanted int, write func() error) error {
	f.t.Helper()
	tx := f.db.MustBegin()
	defer tx.Rollback()                                //nolint:errcheck // ends the test
	tx.MustExec("SET LOCAL deadlock_timeout = '1min'") // so write is the one to give way
	tx.MustExec(hold, held)
	done := make(chan error, 1)
	go func() { done <- write() }()
	waitBlocked(f.t, f.db, tx)
	tx.MustExec(then, wanted)
	return <-done
}

// waitBlocked returns once another session waits for a lock that tx holds.
func waitBlocked(t *testing.T, db *sqlx.DB, tx *sqlx.Tx) {
	t.Helper()
	var pid int
	if err := tx.Get(&pid, "SELECT pg_backend_pid()"); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		var blocked bool
		if err := db.Get(&blocked, "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))", pid); err != nil {
			t.Fatal(err)
		}
		if blocked {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("nobody waits for the lock")
		}
	}
}

const lockRow = "SELECT 1 FROM persons WHERE id = $1 FOR UPDATE"

// The page reads the record again on ErrPersonChanged and a moderator is told to.
func TestPageWriters_DeadlockIsAChangedPerson(t *testing.T) {
	f := newModFx(t)
	root, other := f.live("Root", 0), f.live("Other", 0)
	moving := f.get(f.live("Moving", root))
	moving.ParentID = &other
	// The new father is held, not moveLock, which the page takes before him.
	err := f.loseDeadlock(lockRow, lockRow, other, moving.ID, func() error {
		return f.r.Update(moving, author)
	})
	if !errors.Is(err, ErrPersonChanged) {
		t.Errorf("Update: %v", err)
	}

	father := f.live("Father", root)
	son := f.live("Son", father)
	if err := f.loseDeadlock(lockRow, lockRow, son, father, func() error { return f.r.Delete(father) }); !errors.Is(err, ErrPersonChanged) {
		t.Errorf("Delete: %v", err)
	}

	f.must(f.r.RequestDelete(father, 7))
	version := f.get(father).UpdatedAt
	err = f.loseDeadlock(lockRow, lockRow, son, father, func() error { return f.r.ApproveDelete(father, version, 1) })
	if !errors.Is(err, ErrPersonChanged) {
		t.Errorf("ApproveDelete: %v", err)
	}
	if f.get(father).ID != father || len(f.deletions()) != 1 {
		t.Error("the lost write must leave all as it was")
	}
}
