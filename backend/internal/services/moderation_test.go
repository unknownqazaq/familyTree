package services

import (
	"errors"
	"strings"
	"testing"
	"time"

	"family-tree/internal/models"
	"family-tree/internal/repository"
)

func TestUpdate_RejectedGoesBackToTheQueue(t *testing.T) {
	for role, want := range map[string]string{"user": StatusPending, "staff": StatusPending} {
		repo := newMockRepo()
		repo.persons[1].Status = StatusRejected
		name := "Fixed"
		p, err := NewPersonService(repo).Update(1, &models.UpdatePersonParams{Name: &name}, 1, role)
		if err != nil || p.Status != want {
			t.Fatalf("%s: %v %v, want %s", role, p, err, want)
		}
		if repo.lastEditor != (repository.Editor{UserID: 1, Staff: role == "staff"}) {
			t.Fatalf("editor = %+v", repo.lastEditor)
		}
	}
}

func TestGet_NoteOnlyForThoseWhoMayEdit(t *testing.T) {
	repo := newMockRepo()
	repo.notes = map[int]*models.ModerationNote{1: {Action: "reverted"}}
	repo.editors[[2]int{1, 5}] = true
	svc := NewPersonService(repo)
	for _, c := range []struct {
		user int
		role string
		sees bool
	}{{0, "", false}, {9, "user", false}, {1, "user", true}, {5, "user", true}, {9, "staff", true}} {
		repo.persons[1].ModerationNote = nil
		p, err := svc.Get(1, c.user, c.role)
		if err != nil || (p.ModerationNote != nil) != c.sees {
			t.Fatalf("%+v: note = %v, err %v", c, p.ModerationNote, err)
		}
	}
}

func TestReject_Note(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	ok, long, blank := " "+strings.Repeat("қ", 500)+" ", strings.Repeat("қ", 501), "  "
	if err := svc.Reject(1, time.Now(), &ok); err != nil || len([]rune(*repo.savedNote)) != 500 {
		t.Fatalf("500 letters: %v", err)
	}
	if err := svc.Reject(1, time.Now(), &long); !errors.Is(err, ErrNoteTooLong) {
		t.Fatalf("501 letters: %v", err)
	}
	if err := svc.Reject(1, time.Now(), &blank); err != nil || repo.savedNote != nil {
		t.Fatalf("blank: %v %v", err, repo.savedNote)
	}
}

func revertRepo() *mockPersonRepo {
	repo := newMockRepo()
	id := func(n int) *int { return &n }
	add := func(n int, parent *int, kind, gender string) {
		repo.persons[n] = &models.Person{ID: n, Name: "p", ParentID: parent, Kind: kind, Gender: gender, Access: AccessPublic, Status: StatusPublished}
	}
	add(10, nil, KindPerson, "m")
	add(11, id(10), KindPerson, "m")
	add(12, id(11), KindPerson, "m")
	repo.snapshots = map[int]*models.PersonSnapshot{}
	return repo
}

func TestRevertEdit(t *testing.T) {
	ten, twelve, gone := 10, 12, 99
	blocked := func(snap models.PersonSnapshot, prepare func(*mockPersonRepo)) string {
		repo := revertRepo()
		repo.snapshots[11] = &snap
		if prepare != nil {
			prepare(repo)
		}
		err := NewPersonService(repo).RevertEdit(11, time.Now(), nil)
		var b *CannotRevertError
		if errors.As(err, &b) {
			if repo.reverted != nil {
				t.Fatal("a blocked revert was written")
			}
			return b.Reason
		}
		if err != nil {
			t.Fatal(err)
		}
		if repo.reverted.Name != snap.Name || repo.reverted.Status != StatusPublished {
			t.Fatalf("reverted = %+v", repo.reverted)
		}
		return ""
	}
	snap := func(parent *int, kind, gender string) models.PersonSnapshot {
		return models.PersonSnapshot{Name: "old", ParentID: parent, Kind: kind, Gender: gender}
	}
	if r := blocked(snap(&ten, KindPerson, "m"), nil); r != "" {
		t.Fatalf("plain: %s", r)
	}
	if r := blocked(snap(nil, KindPerson, "m"), nil); r != "" {
		t.Fatalf("to the root: %s", r)
	}
	if r := blocked(snap(&gone, KindPerson, "m"), nil); r != RevertParentDeleted {
		t.Fatalf("deleted parent: %q", r)
	}
	if r := blocked(snap(&twelve, KindPerson, "m"), nil); r != RevertCycle {
		t.Fatalf("own son as the father: %q", r)
	}
	withWife := func(m *mockPersonRepo) { m.persons[12].Kind, m.persons[12].Gender = KindWife, "f" }
	if r := blocked(snap(&ten, KindPerson, "f"), withWife); r != RevertInvalid {
		t.Fatalf("a daughter with wives: %q", r)
	}
	if r := blocked(snap(&ten, KindWife, "f"), withWife); r != RevertInvalid {
		t.Fatalf("a wife with wives: %q", r)
	}
	if err := NewPersonService(revertRepo()).RevertEdit(11, time.Now(), nil); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("nothing to revert: %v", err)
	}
}

func TestGetEdits_SaysWhyRevertIsBlocked(t *testing.T) {
	repo := revertRepo()
	gone := 99
	repo.edits = []models.EditItem{
		{SearchResult: models.SearchResult{Person: *repo.persons[11]}, Before: models.PersonSnapshot{Name: "old", Kind: KindPerson, Gender: "m", ParentID: &gone}},
		{SearchResult: models.SearchResult{Person: *repo.persons[12]}, Before: models.PersonSnapshot{Name: "old", Kind: KindPerson, Gender: "m", ParentID: repo.persons[12].ParentID}},
	}
	e, err := NewPersonService(repo).GetEdits()
	if err != nil || e[0].RevertBlocked != RevertParentDeleted || e[1].RevertBlocked != "" {
		t.Fatalf("%v %q %q", err, e[0].RevertBlocked, e[1].RevertBlocked)
	}
	if e[0].Name != "p" {
		t.Fatal("the current record must stay as it is")
	}
}

func TestUpdate_RereadsWhenTheRecordMovedOn(t *testing.T) {
	repo := newMockRepo()
	repo.conflicts = 1
	uid := 1
	repo.onConflict = func() {
		repo.persons[1] = &models.Person{ID: 1, Name: "Alice", Access: AccessPublic, Status: StatusPending, CreatedBy: &uid}
	}
	name := "Alice 2"
	p, err := NewPersonService(repo).Update(1, &models.UpdatePersonParams{Name: &name}, 1, "user")
	if err != nil || p.Name != name || p.Status != StatusPending || repo.updateCalls != 2 {
		t.Fatalf("%+v %v after %d calls", p, err, repo.updateCalls)
	}

	repo = newMockRepo()
	repo.conflicts = 99
	if _, err := NewPersonService(repo).Update(1, &models.UpdatePersonParams{Name: &name}, 1, "user"); err == nil || err.Error() != "failed to update person" || repo.updateCalls != 3 {
		t.Fatalf("%v after %d calls", err, repo.updateCalls)
	}
}

func TestUpdate_PrivateIsNeverQueued(t *testing.T) {
	for _, role := range []string{"user", "staff"} {
		for _, status := range []string{StatusPending, StatusRejected} {
			repo := newMockRepo()
			repo.persons[1].Status = status
			access := AccessPrivate
			p, err := NewPersonService(repo).Update(1, &models.UpdatePersonParams{Access: &access}, 1, role)
			if err != nil || p.Status != StatusPublished || p.Access != AccessPrivate {
				t.Fatalf("%s/%s: %+v %v", role, status, p, err)
			}
		}
	}
}
