package services

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"net/url"
	"os"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"family-tree/internal/migrate"
	"family-tree/internal/models"
	"family-tree/internal/repository"

	"github.com/jmoiron/sqlx"
)

// openTestDB returns a connection pinned to a fresh schema with all migrations
// applied, as its twin in the repository package does.
func openTestDB(t *testing.T) *sqlx.DB {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	admin, err := sqlx.Connect("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { admin.Close() })
	schema := fmt.Sprintf("t_%d", rand.Int63())
	admin.MustExec("CREATE SCHEMA " + schema)
	t.Cleanup(func() { admin.Exec("DROP SCHEMA " + schema + " CASCADE") })
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	db, err := sqlx.Connect("postgres", u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if err := migrate.Run(db, migrationsDir); err != nil {
		t.Fatal(err)
	}
	return db
}

const (
	uAuthor = 7
	uOther  = 8
	uStaff  = 9
)

type famFx struct {
	t    *testing.T
	db   *sqlx.DB
	repo *repository.PersonRepository
	svc  *FamilyService
}

func newFamFx(t *testing.T) *famFx {
	t.Helper()
	db := openTestDB(t)
	db.MustExec(`INSERT INTO users (id, email, password_hash, role) VALUES
		(7, 'a@t.io', 'x', 'user'), (8, 'b@t.io', 'x', 'user'), (9, 'c@t.io', 'x', 'staff')`)
	repo := repository.NewPersonRepository(db)
	return &famFx{t, db, repo, NewFamilyService(repo)}
}

func (f *famFx) must(err error) {
	f.t.Helper()
	if err != nil {
		f.t.Fatal(err)
	}
}

// add creates a person directly, also under somebody of an open request (as a
// panel does); parent 0 is none.
func (f *famFx) add(by int, name string, parent int, access, status string) int {
	f.t.Helper()
	var parentID *int
	if parent != 0 {
		parentID = &parent
	}
	var id int
	f.must(f.db.Get(&id, `INSERT INTO persons (name, parent_id, access, status, created_by, kind, gender)
		VALUES ($1, $2, $3, $4, $5, 'person', 'm') RETURNING id`, name, parentID, access, status, by))
	return id
}

// live creates a person whom everyone sees, not the author's own.
func (f *famFx) live(name string, parent int) int {
	f.t.Helper()
	return f.add(uOther, name, parent, "public", "published")
}

func (f *famFx) person(id int) models.Person {
	f.t.Helper()
	p, err := f.repo.GetByID(id)
	f.must(err)
	return *p
}

func (f *famFx) count(query string, args ...any) int {
	f.t.Helper()
	var n int
	f.must(f.db.Get(&n, query, args...))
	return n
}

func (f *famFx) persons() int { f.t.Helper(); return f.count("SELECT COUNT(*) FROM persons") }

func roleOf(user int) string {
	if user == uStaff {
		return "staff"
	}
	return "user"
}

func (f *famFx) family(id, user int) *models.Family {
	f.t.Helper()
	fam, err := f.svc.Get(id, user, roleOf(user))
	f.must(err)
	return fam
}

// try saves what was made to the family as it is now.
func (f *famFx) try(id, user int, ops ...models.FamilyChange) (repository.SaveResult, error) {
	f.t.Helper()
	return f.svc.Save(id, f.family(id, user).Version, nil, ops, user, roleOf(user))
}

func (f *famFx) save(id, user int, ops ...models.FamilyChange) repository.SaveResult {
	f.t.Helper()
	res, err := f.try(id, user, ops...)
	if err != nil {
		f.t.Fatalf("save: %v", err)
	}
	return res
}

func (f *famFx) refused(err error, code string, ref models.Ref) {
	f.t.Helper()
	var fe *FamilyError
	if !errors.As(err, &fe) || fe.Code != code || fe.Ref != ref {
		f.t.Fatalf("got %v %+v, want %s %+v", err, fe, code, ref)
	}
}

type savedItem struct {
	ID        int    `db:"id"`
	RequestID int    `db:"request_id"`
	FamilyID  *int   `db:"family_id"`
	Action    string `db:"action"`
	PersonID  *int   `db:"person_id"`
	BeforeRaw []byte `db:"before"`
	AfterRaw  []byte `db:"after"`
	Before    *models.ItemState
	After     *models.ItemState
}

// items are those of one request, as they are stored.
func (f *famFx) items(request int) []savedItem {
	f.t.Helper()
	var items []savedItem
	f.must(f.db.Select(&items, `SELECT id, request_id, family_id, action, person_id, before, after
		FROM change_items WHERE request_id = $1 ORDER BY id`, request))
	for i := range items {
		for raw, to := range map[string]**models.ItemState{string(items[i].BeforeRaw): &items[i].Before, string(items[i].AfterRaw): &items[i].After} {
			if raw != "" {
				f.must(json.Unmarshal([]byte(raw), to))
			}
		}
	}
	return items
}

// lines shows a request as "action person".
func (f *famFx) lines(request int) []string {
	f.t.Helper()
	out := []string{}
	for _, i := range f.items(request) {
		who := "gone"
		if i.PersonID != nil {
			who = f.person(*i.PersonID).Name
		}
		out = append(out, i.Action+" "+who)
	}
	return out
}

func (f *famFx) item(request int, action string, person int) savedItem {
	f.t.Helper()
	for _, i := range f.items(request) {
		if i.Action == action && i.PersonID != nil && *i.PersonID == person {
			return i
		}
	}
	f.t.Fatalf("no item %q about %d in request %d", action, person, request)
	return savedItem{}
}

func (f *famFx) wantLines(request int, want ...string) {
	f.t.Helper()
	if got := f.lines(request); !reflect.DeepEqual(got, want) {
		f.t.Fatalf("request %d: items %q, want %q", request, got, want)
	}
}

func (f *famFx) status(request int) string {
	f.t.Helper()
	var s string
	f.must(f.db.Get(&s, "SELECT status FROM change_requests WHERE id = $1", request))
	return s
}

// places are the stored sort_order of the people, 0 for none.
func (f *famFx) places(ids ...int) []int {
	f.t.Helper()
	out := []int{}
	for _, id := range ids {
		n := 0
		if p := f.person(id); p.SortOrder != nil {
			n = *p.SortOrder
		}
		out = append(out, n)
	}
	return out
}

func (f *famFx) wantPlaces(ids []int, want ...int) {
	f.t.Helper()
	if got := f.places(ids...); !reflect.DeepEqual(got, want) {
		f.t.Fatalf("places %v, want %v", got, want)
	}
}

func opNamed(op models.FamilyChange, name string) models.FamilyChange {
	op.Name = &name
	return op
}

func TestSave_UserRequest(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a, b := f.live("A", head), f.live("B", head)

	res := f.save(head, uAuthor,
		opNamed(opAdd("n1", toID(head)), " New one "), opNamed(opAddWife("n2", toID(head)), "Wife"),
		opNamed(opAddPrivate("n3", toID(head)), "Secret"), opRename(a), opDelete(b))
	if res.RequestID == nil || len(res.Created) != 3 {
		t.Fatalf("result %+v", res)
	}
	one, wife, secret := f.person(res.Created["n1"]), f.person(res.Created["n2"]), f.person(res.Created["n3"])
	for _, p := range []models.Person{one, wife} {
		if p.Access != "public" || p.Status != "pending" || p.CreatedBy == nil || *p.CreatedBy != uAuthor || *p.ParentID != head {
			t.Errorf("new person: %+v", p)
		}
	}
	if one.Name != "New one" || wife.Kind != KindWife || wife.Gender != "f" {
		t.Errorf("one %+v, wife %+v", one, wife)
	}
	if secret.Access != "private" || secret.Status != "published" || *secret.CreatedBy != uAuthor {
		t.Errorf("private: %+v", secret)
	}
	if f.person(a).Name != "A" || f.person(b).ParentID == nil {
		t.Error("published people changed without a moderator")
	}
	if n := f.count("SELECT COUNT(*) FROM change_requests"); n != 1 {
		t.Errorf("%d requests", n)
	}
	f.wantLines(*res.RequestID, "add New one", "add Wife", "change A", "delete B")
	change := f.item(*res.RequestID, "change", a)
	if change.Before.Name != "A" || change.After.Name != "Басқа" || *change.Before.ParentName != "Head" || *change.FamilyID != head {
		t.Errorf("change %+v -> %+v", change.Before, change.After)
	}
	if add := f.item(*res.RequestID, "add", one.ID); add.Before != nil || add.After.Name != "New one" || *add.After.ParentID != head {
		t.Errorf("add %+v -> %+v", add.Before, add.After)
	}
	if del := f.item(*res.RequestID, "delete", b); del.Before.Name != "B" || del.After != nil {
		t.Errorf("delete %+v -> %+v", del.Before, del.After)
	}
	if got := f.family(head, uOther); len(got.Children) != 2 || got.Request != nil {
		t.Errorf("another user sees %+v", got)
	}
}

func TestSave_AgainEditsTheSameRequest(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a, b := f.live("A", head), f.live("B", head)
	first := f.save(head, uAuthor, opAdd("n1", toID(head)), opRename(a), opDelete(b))
	req, kid := *first.RequestID, first.Created["n1"]
	was := f.item(req, "change", a)

	again := f.save(head, uAuthor, opNamed(opRename(a), "Third"), opNamed(opRename(kid), "Kid"))
	if again.RequestID == nil || *again.RequestID != req || len(again.Created) != 0 {
		t.Fatalf("result %+v, want request %d", again, req)
	}
	f.wantLines(req, "add Kid", "change A")
	if now := f.item(req, "change", a); now.ID != was.ID || now.After.Name != "Third" {
		t.Errorf("item %+v -> %+v", now, now.After)
	}
	if now := f.item(req, "add", kid); now.After.Name != "Kid" {
		t.Errorf("new person in the request: %+v", now.After)
	}

	// The same again is no change of the request.
	f.db.MustExec("UPDATE change_requests SET updated_at = '2020-01-01'")
	f.save(head, uAuthor, opNamed(opRename(a), "Third"))
	if n := f.count("SELECT COUNT(*) FROM change_requests WHERE updated_at = '2020-01-01'"); n != 1 {
		t.Error("updated_at moved though nothing changed")
	}

	gone := f.save(head, uAuthor, opDelete(kid))
	if gone.RequestID != nil || f.status(req) != "withdrawn" || len(f.items(req)) != 0 {
		t.Fatalf("result %+v, status %s", gone, f.status(req))
	}
	if n := f.count("SELECT COUNT(*) FROM persons WHERE id = $1", kid); n != 0 {
		t.Error("the new person is still there")
	}
	if n := f.count("SELECT COUNT(*) FROM change_requests WHERE updated_at = '2020-01-01'"); n != 0 {
		t.Error("updated_at did not move")
	}
	// The next one is a new request.
	if next := f.save(head, uAuthor, opRename(a)); next.RequestID == nil || *next.RequestID == req {
		t.Errorf("after a withdrawal: %+v", next)
	}
}

func TestSave_SameAsLiveLeavesNoItem(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a, b := f.live("A", head), f.live("B", head)
	f.db.MustExec("UPDATE persons SET sort_order = CASE WHEN id = $1 THEN 1 ELSE 2 END WHERE id IN ($1, $2)", a, b)
	order := []models.Ref{{ID: a}, {ID: b}}
	if res := f.save(head, uAuthor, opNamed(opGender(a, "m"), "A"), opOrder(toID(head), order...)); res.RequestID != nil {
		t.Fatalf("request %d: %q", *res.RequestID, f.lines(*res.RequestID))
	}
	res := f.save(head, uAuthor, opGender(a, "f"), opOrder(toID(head), order[1], order[0]))
	f.wantLines(*res.RequestID, "change A", "order Head")
	f.save(head, uAuthor, opGender(a, "m"), opOrder(toID(head), order...))
	if f.status(*res.RequestID) != "withdrawn" {
		t.Errorf("left: %q", f.lines(*res.RequestID))
	}
}

func TestSave_Source(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a := f.live("A", head)
	source := func(s *string, ops ...models.FamilyChange) string {
		t.Helper()
		if _, err := f.svc.Save(head, f.family(head, uAuthor).Version, s, ops, uAuthor, "user"); err != nil {
			t.Fatal(err)
		}
		var got *string
		f.must(f.db.Get(&got, "SELECT source FROM change_requests"))
		if got == nil {
			return "NULL"
		}
		return *got
	}
	long := strings.Repeat("ә", maxSourceLen)
	for _, step := range []struct {
		send *string
		want string
	}{{strp("  Book "), "Book"}, {nil, "Book"}, {strp("  "), "NULL"}, {strp(" " + long + " "), long}} {
		if got := source(step.send, opRename(a)); got != step.want {
			t.Errorf("source %q, want %q", got, step.want)
		}
	}
	_, err := f.svc.Save(head, f.family(head, uAuthor).Version, strp(long+"ә"), nil, uAuthor, "user")
	f.refused(err, "source_too_long", models.Ref{})

	// Two panels of the author: the one that did not see the new source cannot
	// put the old one back.
	stale := f.family(head, uAuthor).Version
	source(strp("Newer"), opRename(a))
	if _, err := f.svc.Save(head, stale, strp(long), []models.FamilyChange{opRename(a)}, uAuthor, "user"); !errors.Is(err, repository.ErrFamilyChanged) {
		t.Errorf("stale source: %v", err)
	}
	// Somebody else's request is not part of the version of the author.
	other := f.family(head, uOther).Version
	source(strp("Newest"), opRename(a))
	if f.family(head, uOther).Version != other {
		t.Error("another author's source changed the version")
	}
}

func TestSave_GrandchildrenJoin(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	first := f.save(head, uAuthor, opAdd("n1", toID(head)))
	kid := first.Created["n1"]
	second := f.save(kid, uAuthor, opNamed(opAdd("n1", toID(kid)), "Grandchild"))
	if second.RequestID == nil || *second.RequestID != *first.RequestID {
		t.Fatalf("requests %v and %v", first.RequestID, second.RequestID)
	}
	f.wantLines(*first.RequestID, "add Жаңа", "add Grandchild")
	items := f.items(*first.RequestID)
	if *items[0].FamilyID != head || *items[1].FamilyID != kid {
		t.Errorf("families %d and %d", *items[0].FamilyID, *items[1].FamilyID)
	}
	// The father's family says nothing of the grandchild, who stays.
	f.save(head, uAuthor)
	f.wantLines(*first.RequestID, "add Жаңа", "add Grandchild")
}

func TestSave_StaleBaseCreatesNothing(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	base := f.family(head, uAuthor).Version
	ops := planOps{opAdd("n1", toID(head))}
	if _, err := f.svc.Save(head, base, nil, ops, uAuthor, "user"); err != nil {
		t.Fatal(err)
	}
	was := f.persons()
	if _, err := f.svc.Save(head, base, nil, ops, uAuthor, "user"); !errors.Is(err, ErrFamilyChanged) {
		t.Fatalf("err = %v", err)
	}
	if f.persons() != was || f.count("SELECT COUNT(*) FROM change_items") != 1 {
		t.Error("the second save left something behind")
	}
}

func TestSave_TwoAtOnce(t *testing.T) {
	f := newFamFx(t)
	for round := 0; round < 10; round++ {
		head := f.live("Head", 0)
		base := f.family(head, uAuthor).Version
		var wg sync.WaitGroup
		errs := make([]error, 2)
		for i := range errs {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				_, errs[i] = f.svc.Save(head, base, nil, planOps{opAdd("n1", toID(head))}, uAuthor, "user")
			}(i)
		}
		wg.Wait()
		if (errs[0] == nil) == (errs[1] == nil) || !errors.Is(errors.Join(errs...), ErrFamilyChanged) {
			t.Fatalf("round %d: %v", round, errs)
		}
		if kids, open := f.count("SELECT COUNT(*) FROM persons WHERE parent_id = $1", head),
			f.count("SELECT COUNT(*) FROM change_requests WHERE family_id = $1", head); kids != 1 || open != 1 {
			t.Fatalf("round %d: %d children, %d requests", round, kids, open)
		}
	}
}

// A moderator's edit that holds the row finishes first, and the save sees it.
func TestSave_WaitsForAnEdit(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a := f.live("A", head)
	base := f.family(head, uAuthor).Version
	tx := f.db.MustBegin()
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	tx.MustExec("UPDATE persons SET name = 'Edited' WHERE id = $1", a)
	done := make(chan error, 1)
	go func() {
		_, err := f.svc.Save(head, base, nil, planOps{opRename(a)}, uAuthor, "user")
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("did not wait: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	f.must(tx.Commit())
	if err := <-done; !errors.Is(err, ErrFamilyChanged) {
		t.Fatalf("err = %v", err)
	}
}

func TestSave_DeadlockIsAChangedFamily(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a := f.live("A", head)
	base := f.family(head, uAuthor).Version
	tx := f.db.MustBegin()
	defer tx.Rollback()                                //nolint:errcheck // ends the test
	tx.MustExec("SET LOCAL deadlock_timeout = '1min'") // so the save is the one to give way
	tx.MustExec("SELECT 1 FROM persons WHERE id = $1 FOR UPDATE", a)
	done := make(chan error, 1)
	go func() {
		_, err := f.svc.Save(head, base, nil, planOps{opRename(a)}, uAuthor, "user")
		done <- err
	}()
	f.waitBlocked(tx)
	tx.MustExec("SELECT 1 FROM persons WHERE id = $1 FOR UPDATE", head)
	if err := <-done; !errors.Is(err, ErrFamilyChanged) {
		t.Fatalf("err = %v", err)
	}
}

// waitBlocked returns once another session waits for a lock that tx holds.
func (f *famFx) waitBlocked(tx *sqlx.Tx) {
	f.t.Helper()
	var pid int
	f.must(tx.Get(&pid, "SELECT pg_backend_pid()"))
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		var blocked bool
		f.must(f.db.Get(&blocked, "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))", pid))
		if blocked {
			return
		}
		if time.Now().After(deadline) {
			f.t.Fatal("nobody waits for the lock")
		}
	}
}

func TestSave_ErrorRollsBackAll(t *testing.T) {
	f := newFamFx(t)
	head := f.add(uAuthor, "Head", 0, "private", "published")
	mine := f.add(uAuthor, "Mine", head, "private", "published")
	// The author does not see that Below stands under Mine, so the plan cannot.
	hidden := f.add(uOther, "Hidden", mine, "private", "published")
	below := f.add(uAuthor, "Below", hidden, "private", "published")
	was := f.persons()
	_, err := f.try(head, uAuthor, opAddPrivate("n1", toID(head)), opMove(mine, toID(below)))
	f.refused(err, "parent_is_descendant", models.Ref{ID: mine})
	if f.persons() != was {
		t.Error("the new person stayed")
	}
	if *f.person(mine).ParentID != head {
		t.Error("moved")
	}
}

// The whole line above a new father is handed to the plan.
func TestSave_DistantDescendant(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a := f.live("A", head)
	low := a
	for i := 0; i < 5; i++ {
		low = f.live("Low", low)
	}
	_, err := f.try(head, uAuthor, opMove(a, toID(low)))
	f.refused(err, "parent_is_descendant", models.Ref{ID: a})
}

func TestSave_StaffAtOnce(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a, b, c := f.add(uAuthor, "A", head, "public", "published"), f.live("B", head), f.live("C", head)
	p := f.person(a)
	p.Name, p.History = "Edited", strp("told")
	f.must(f.repo.Update(&p, repository.Editor{UserID: uAuthor}))
	rejected := f.add(uAuthor, "Rejected", head, "public", "rejected")
	f.db.MustExec("INSERT INTO person_moderation_notes (person_id, action, note) VALUES ($1, 'rejected', 'why'), ($2, 'kept', 'stays')", rejected, c)

	res := f.save(head, uStaff,
		opNamed(opAdd("n1", toID(head)), "New"), opNamed(opAddPrivate("n2", toKey("n1")), "Secret"),
		opNamed(opRename(a), "Right"), opMove(c, toID(a)), opDelete(b), opNamed(opRename(rejected), "Corrected"),
		opOrder(toID(head), models.Ref{Key: "n1"}, models.Ref{ID: rejected}, models.Ref{ID: a}))
	if res.RequestID != nil || f.count("SELECT COUNT(*) FROM change_requests") != 0 {
		t.Errorf("staff got a request: %+v", res)
	}
	one, secret := f.person(res.Created["n1"]), f.person(res.Created["n2"])
	if one.Access != "public" || one.Status != "published" || secret.Access != "private" || *secret.ParentID != one.ID {
		t.Errorf("new: %+v, %+v", one, secret)
	}
	if f.person(a).Name != "Right" || *f.person(c).ParentID != a || f.count("SELECT COUNT(*) FROM persons WHERE id = $1", b) != 0 {
		t.Error("not applied")
	}
	f.wantPlaces([]int{one.ID, rejected, a}, 1, 2, 3)
	if got := f.person(rejected); got.Status != "pending" || got.Name != "Corrected" {
		t.Errorf("rejected: %+v", got)
	}
	if n := f.count("SELECT COUNT(*) FROM person_moderation_notes WHERE person_id = $1", rejected); n != 0 {
		t.Error("the reason outlived the rejection")
	}
	if n := f.count("SELECT COUNT(*) FROM person_moderation_notes WHERE person_id = $1", c); n != 1 {
		t.Error("a note about a published person went with a staff edit")
	}
	snap, err := f.repo.GetEditSnapshot(a)
	if err != nil || snap == nil || snap.Name != "Right" || snap.History != nil {
		t.Errorf("the author's edit: %+v (%v)", snap, err)
	}
}

func TestSave_HiddenStayUntouched(t *testing.T) {
	f := newFamFx(t)
	head := f.add(uAuthor, "Head", 0, "private", "published")
	a, b := f.add(uAuthor, "A", head, "private", "published"), f.add(uAuthor, "B", head, "private", "published")
	h1, h2 := f.add(uOther, "Hidden 1", head, "private", "published"), f.add(uOther, "Hidden 2", head, "private", "published")
	h3 := f.add(uOther, "Hidden 3", head, "private", "published")

	// Hidden places alone do not tell of themselves.
	f.db.MustExec("UPDATE persons SET sort_order = 1 WHERE id = $1", h1)
	n := f.save(head, uAuthor, opAddPrivate("n", toID(head))).Created["n"]
	f.wantPlaces([]int{n}, 0)
	f.save(head, uAuthor, opDelete(n))

	f.db.MustExec("UPDATE persons SET sort_order = CASE id WHEN $1 THEN 1 WHEN $2 THEN 2 WHEN $3 THEN 3 WHEN $4 THEN 4 END WHERE parent_id = $5", h2, a, h1, b, head)
	f.save(head, uAuthor, opOrder(toID(head), models.Ref{ID: b}, models.Ref{ID: a}))
	f.wantPlaces([]int{b, a, h2, h1, h3}, 1, 2, 3, 4, 0)

	// They do not answer either.
	_, err := f.try(head, uAuthor, opOrder(toID(head), models.Ref{ID: b}, models.Ref{ID: h1}, models.Ref{ID: a}))
	f.refused(err, "bad_ref", *toID(head))
	for _, id := range []int{h1, 999999, 1 << 40} {
		_, err = f.try(head, uAuthor, opRename(id))
		f.refused(err, "bad_ref", models.Ref{ID: id})
	}
	if _, err := f.svc.Save(h1, "", nil, nil, uAuthor, "user"); !errors.Is(err, ErrNotVisible) {
		t.Errorf("hidden head: %v", err)
	}
	if _, err := f.svc.Save(999999, "", nil, nil, uAuthor, "user"); !errors.Is(err, ErrNotVisible) {
		t.Errorf("no head: %v", err)
	}

	// A hidden child neither stops a deletion nor is deleted.
	below := f.add(uOther, "Below", a, "private", "published")
	f.save(head, uAuthor, opDelete(a))
	if f.person(below).ParentID != nil {
		t.Error("still under the deleted father")
	}

	// Nor does its name get into a request.
	live := f.live("Live", 0)
	k1, k2 := f.live("K1", live), f.live("K2", live)
	f.add(uOther, "Unseen", live, "private", "published")
	res := f.save(live, uAuthor, opOrder(toID(live), models.Ref{ID: k2}, models.Ref{ID: k1}))
	order := f.item(*res.RequestID, "order", live)
	if len(order.Before.Order) != 2 || len(order.After.Order) != 2 || strings.Contains(string(order.BeforeRaw), "Unseen") {
		t.Errorf("order %s -> %s", order.BeforeRaw, order.AfterRaw)
	}
}

func TestSave_PlaceOfANewcomer(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	wife := f.save(head, uStaff, opAddWife("w", toID(head))).Created["w"]
	a := f.live("A", head)
	f.db.MustExec("UPDATE persons SET sort_order = 1 WHERE id = $1", wife)
	// Only the wives have an order: the children still go by the alphabet.
	kid := f.save(head, uAuthor, opAdd("n", toID(head))).Created["n"]
	f.wantPlaces([]int{kid}, 0)
	f.db.MustExec("UPDATE persons SET sort_order = 2 WHERE id = $1", a)
	last := f.save(head, uAuthor, opAdd("n", toID(head))).Created["n"]
	f.wantPlaces([]int{last}, 3)
}

// The father of the head is hidden from the author: his name must not come
// back with the author's own change.
func TestSave_HiddenFatherHasNoName(t *testing.T) {
	f := newFamFx(t)
	father := f.add(uOther, "Secret father", 0, "private", "published")
	head := f.live("Head", father)
	res := f.save(head, uAuthor, opRename(head))
	item := f.item(*res.RequestID, "change", head)
	if strings.Contains(string(item.BeforeRaw)+string(item.AfterRaw), "Secret") {
		t.Errorf("stored: %s -> %s", item.BeforeRaw, item.AfterRaw)
	}
	fam := f.family(head, uAuthor)
	raw, err := json.Marshal(fam)
	f.must(err)
	if len(fam.Changes) != 1 || strings.Contains(string(raw), "Secret") || fam.Changes[0].Before.ParentID != nil {
		t.Errorf("the family shows %s", raw)
	}

	rejected := f.add(uAuthor, "Rejected", father, "public", "rejected")
	res = f.save(rejected, uAuthor, opAdd("n", toID(rejected)))
	f.wantLines(*res.RequestID, "readd Rejected", "add Жаңа")
	before := f.item(*res.RequestID, "readd", rejected).Before
	if before.ParentName != nil || before.ParentID == nil || *before.ParentID != father {
		t.Errorf("the way back: %+v", before)
	}
}

func TestSave_ReaddRemembersFirstBefore(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	kid := f.add(uAuthor, "Kid", head, "public", "rejected")
	f.db.MustExec("UPDATE persons SET sort_order = 4 WHERE id = $1", kid)
	f.db.MustExec("INSERT INTO person_moderation_notes (person_id, action, note) VALUES ($1, 'rejected', 'No source')", kid)

	res := f.save(head, uAuthor, opNamed(opRename(kid), "Second"))
	if p := f.person(kid); p.Status != "pending" || p.Name != "Second" {
		t.Fatalf("after: %+v", p)
	}
	if n := f.count("SELECT COUNT(*) FROM person_moderation_notes"); n != 0 {
		t.Error("the reason is still shown")
	}
	// Moved under a new person of the same request: 'readd' once more.
	res2 := f.save(head, uAuthor, opNamed(opAdd("n", toID(head)), "New"), opNamed(opMove(kid, toKey("n")), "Third"))
	if *res2.RequestID != *res.RequestID {
		t.Fatal("another request")
	}
	f.wantLines(*res.RequestID, "readd Third", "add New")
	item := f.item(*res.RequestID, "readd", kid)
	b := item.Before
	if b.Status != "rejected" || b.Name != "Kid" || *b.ParentID != head || *b.ParentName != "Head" || *b.SortOrder != 4 || b.Gender != "m" || b.Note == nil || *b.Note != "No source" {
		t.Errorf("before: %+v", b)
	}
	if item.After.Name != "Third" || *item.After.ParentID != res2.Created["n"] {
		t.Errorf("after: %+v", item.After)
	}
	// And moved away at once: the item follows, its before stays.
	f.save(head, uAuthor, opMove(kid, toID(uncle)))
	if again := f.item(*res.RequestID, "readd", kid); *again.After.ParentID != uncle || string(again.BeforeRaw) != string(item.BeforeRaw) {
		t.Errorf("item: %s -> %s", again.BeforeRaw, again.AfterRaw)
	}
}

// Somebody else's request holds the record in its place, and the answer does
// not say why.
func TestSave_ForeignRequestLocks(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	kid := f.save(head, uOther, opAdd("n", toID(head))).Created["n"]
	f.db.MustExec("INSERT INTO person_editors (person_id, user_id) VALUES ($1, $2)", kid, uAuthor)
	_, err := f.try(head, uAuthor, opAdd("n", toID(head)), opMove(kid, toID(uncle)))
	f.refused(err, "locked", models.Ref{ID: kid})
	_, err = f.try(head, uAuthor, opAdd("n", toID(head)), opMove(kid, toKey("n")))
	f.refused(err, "locked", models.Ref{ID: kid})
	if n := f.count("SELECT COUNT(*) FROM change_items"); n != 1 {
		t.Errorf("%d items", n)
	}
	f.save(head, uAuthor, opNamed(opRename(kid), "Renamed"))
	if f.person(kid).Name != "Renamed" {
		t.Error("a rename is allowed")
	}

	// Created by the author, submitted again by an editor.
	own := f.add(uAuthor, "Own", head, "public", "rejected")
	f.db.MustExec("INSERT INTO person_editors (person_id, user_id) VALUES ($1, $2)", own, uOther)
	f.save(head, uOther, opRename(own))
	_, err = f.try(head, uAuthor, opDelete(own))
	f.refused(err, "locked", models.Ref{ID: own})
	_, err = f.try(head, uStaff, opRename(own))
	f.refused(err, "locked", models.Ref{ID: own})
}

// An earlier request about someone outside the family: one person, one change,
// and what it asked for before is not lost.
func TestSave_ChangeFromAnotherFamily(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	father := f.live("Father", head)
	kid := f.live("Kid", father)
	first := *f.save(father, uAuthor, opNamed(opRename(kid), "Renamed")).RequestID

	second := f.save(head, uAuthor, opMove(kid, toID(head)), opDelete(father))
	if second.RequestID == nil || *second.RequestID == first {
		t.Fatalf("result %+v", second)
	}
	f.wantLines(first, "change Kid")
	f.wantLines(*second.RequestID, "delete Father")
	if after := f.item(first, "change", kid).After; after.Name != "Renamed" || *after.ParentID != head {
		t.Errorf("after: %+v", after)
	}
	// Both families show it, and leaving it out of one drops it.
	if a, b := f.family(head, uAuthor).Changes, f.family(father, uAuthor).Changes; len(a) != 2 || len(b) != 2 {
		t.Errorf("head shows %d, father %d", len(a), len(b))
	}
	f.save(head, uAuthor)
	if f.status(first) != "withdrawn" || f.status(*second.RequestID) != "withdrawn" {
		t.Errorf("statuses %s, %s", f.status(first), f.status(*second.RequestID))
	}
}

func TestSave_DropsItemsOfTheGoneAndHidden(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a, b, c := f.live("A", head), f.live("B", head), f.live("C", head)
	req := *f.save(head, uAuthor, opRename(a), opRename(b), opRename(c)).RequestID
	f.must(f.repo.Delete(a))
	f.db.MustExec("UPDATE persons SET access = 'private' WHERE id = $1", b)
	f.save(head, uAuthor, opRename(c))
	f.wantLines(req, "change C")
}

func TestSave_DeletingFromTheOldQueueNeedsNoRequest(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	kid := f.add(uAuthor, "Kid", head, "public", "pending")
	if res := f.save(head, uAuthor, opNamed(opRename(kid), "Other")); res.RequestID != nil || f.person(kid).Name != "Other" {
		t.Errorf("rename: %+v", res)
	}
	f.save(head, uAuthor, opDelete(kid))
	if f.count("SELECT COUNT(*) FROM persons") != 1 || f.count("SELECT COUNT(*) FROM change_requests") != 0 {
		t.Error("a request was made")
	}
}

// The order of a child's children belongs to the child's family: the panel of
// the grandfather does not show it, so saving there must not drop it.
func TestSave_OrderOfAnotherFamilyStays(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	father, brother := f.live("Father", head), f.live("Brother", head)
	a, b := f.live("A", father), f.live("B", father)
	order := opOrder(toID(father), models.Ref{ID: b}, models.Ref{ID: a})
	req := *f.save(father, uAuthor, order).RequestID
	base := f.family(head, uAuthor)
	if len(base.Changes) != 0 {
		t.Errorf("the grandfather's family shows %+v", base.Changes)
	}
	f.save(head, uAuthor, opRename(brother))
	if f.status(req) != "open" {
		t.Fatal("the order is withdrawn")
	}
	f.wantLines(req, "order Father")
	if got := f.family(father, uAuthor).Changes; len(got) != 1 || got[0].Action != "order" {
		t.Fatalf("the father's family shows %+v", got)
	}

	// The order of a wife's children is of her husband's family.
	wife := f.save(father, uStaff, opAddWife("w", toID(father))).Created["w"]
	c, d := f.live("C", wife), f.live("D", wife)
	full := opOrder(toID(father), models.Ref{ID: wife}, models.Ref{ID: b}, models.Ref{ID: a})
	f.save(father, uAuthor, full, opOrder(toID(wife), models.Ref{ID: d}, models.Ref{ID: c}))
	f.db.MustExec("UPDATE change_items SET family_id = NULL") // so only the person tells
	if h, p := f.family(head, uAuthor).Changes, f.family(father, uAuthor).Changes; len(h) != 1 || h[0].Action != "change" || len(p) != 2 {
		t.Errorf("the grandfather's family shows %+v, the father's %+v", h, p)
	}
	f.save(father, uAuthor, full)
	f.wantLines(req, "order Father")
}

// soon fails when fn waits for a lock that the test holds.
func (f *famFx) soon(fn func() error) error {
	f.t.Helper()
	done := make(chan error, 1)
	go func() { done <- fn() }()
	select {
	case err := <-done:
		return err
	case <-time.After(3 * time.Second):
		f.t.Fatal("waits for a lock")
		return nil
	}
}

// hold locks the people, and all saves with the advisory lock, until the test ends.
func (f *famFx) hold(saves bool, people ...int) {
	f.t.Helper()
	tx := f.db.MustBegin()
	f.t.Cleanup(func() { tx.Rollback() }) //nolint:errcheck // nothing to keep
	if saves {
		tx.MustExec("SELECT pg_advisory_xact_lock(20261220)")
	}
	for _, id := range people {
		tx.MustExec("SELECT 1 FROM persons WHERE id = $1 FOR UPDATE", id)
	}
}

func TestSave_RefusesWithoutLocks(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a := f.live("A", head)
	hidden := f.add(uOther, "Hidden", 0, "private", "published")
	base := f.family(head, uAuthor).Version
	f.hold(true, head, a, hidden)
	try := func(id int, base string, ops ...models.FamilyChange) error {
		t.Helper()
		return f.soon(func() error {
			_, err := f.svc.Save(id, base, nil, ops, uAuthor, "user")
			return err
		})
	}
	if err := try(head, "old", opRename(a)); !errors.Is(err, ErrFamilyChanged) {
		t.Errorf("stale: %v", err)
	}
	if err := try(hidden, "old", opRename(a)); !errors.Is(err, ErrNotVisible) {
		t.Errorf("hidden family: %v", err)
	}
	children := make([]models.Ref, maxFamilyRefs)
	for i := range children {
		children[i].ID = i + 1
	}
	f.refused(try(head, base, opOrder(toID(head), children...)), "too_many", models.Ref{})
}

func TestSave_HiddenAreNotLocked(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a, b := f.live("A", head), f.live("B", head)
	hidden := f.add(uOther, "Hidden", head, "private", "published")
	f.hold(false, hidden)
	for name, tc := range map[string]struct {
		op  models.FamilyChange
		ref models.Ref
	}{
		"change":    {opRename(hidden), models.Ref{ID: hidden}},
		"delete":    {opDelete(hidden), models.Ref{ID: hidden}},
		"parent":    {opMove(a, toID(hidden)), models.Ref{ID: a}},
		"order of":  {opOrder(toID(hidden)), models.Ref{ID: hidden}},
		"in order":  {opOrder(toID(head), models.Ref{ID: hidden}), models.Ref{ID: head}},
		"new under": {opAdd("n", toID(hidden)), models.Ref{Key: "n"}},
	} {
		t.Run(name, func(t *testing.T) {
			f := &famFx{t, f.db, f.repo, f.svc}
			f.refused(f.soon(func() error {
				_, err := f.try(head, uAuthor, tc.op)
				return err
			}), "bad_ref", tc.ref)
		})
	}
	// Nor when the family is saved and nothing happens to them.
	f.must(f.soon(func() error {
		_, err := f.try(head, uAuthor, opRename(a), opOrder(toID(head), models.Ref{ID: b}, models.Ref{ID: a}))
		return err
	}))
}

// A hidden child that comes to light while the deletion waits for it counts.
func TestSave_ChildShownMeanwhileStopsDeletion(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	mine := f.add(uAuthor, "Mine", head, "private", "published")
	child := f.add(uOther, "Child", mine, "public", "pending")
	tx := f.db.MustBegin()
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	tx.MustExec("UPDATE persons SET status = 'published' WHERE id = $1", child)
	base := f.family(head, uAuthor).Version
	done := make(chan error, 1)
	go func() {
		_, err := f.svc.Save(head, base, nil, planOps{opDelete(mine)}, uAuthor, "user")
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("did not wait: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	f.must(tx.Commit())
	if err := <-done; !errors.Is(err, ErrFamilyChanged) {
		t.Fatalf("err = %v", err)
	}
	if p := f.person(child).ParentID; p == nil || *p != mine {
		t.Error("the child lost its father")
	}
}

// reject makes the record one that a moderator declined for the reason.
func (f *famFx) reject(id, place int, reason string) {
	f.t.Helper()
	f.db.MustExec("UPDATE persons SET status = 'rejected', sort_order = $2 WHERE id = $1", id, place)
	f.db.MustExec("INSERT INTO person_moderation_notes (person_id, action, note) VALUES ($1, 'rejected', $2)", id, reason)
}

// table is everything that the columns of a table hold, to see that nothing changed.
func (f *famFx) table(name string) string {
	f.t.Helper()
	var s string
	f.must(f.db.Get(&s, "SELECT COALESCE(json_agg(t ORDER BY t::text), '[]')::text FROM "+name+" t"))
	return s
}

func (f *famFx) parentOf(id int) int {
	f.t.Helper()
	if p := f.person(id).ParentID; p != nil {
		return *p
	}
	return 0
}

func TestWithdraw_RemovesOnlyItsOwn(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a, b := f.live("A", head), f.live("B", head)
	secret := f.add(uOther, "Secret", 0, "private", "published")
	old := f.add(uAuthor, "Old father", 0, "private", "published")
	kid := f.add(uAuthor, "Kid", head, "public", "rejected")
	orphan := f.add(uAuthor, "Orphan", old, "public", "rejected")
	guest := f.add(uAuthor, "Guest", secret, "public", "pending")
	f.reject(kid, 4, "No source")
	was := map[int]models.Person{a: f.person(a), b: f.person(b), head: f.person(head)}

	changed := opNamed(opMove(kid, toKey("n2")), "Renamed")
	changed.Gender = strp("f")
	res := f.save(head, uAuthor, opAdd("n1", toID(head)), opAdd("n2", toKey("n1")), changed, opMove(orphan, toKey("n1")), opMove(guest, toKey("n1")),
		opRename(a), opDelete(b))
	req, n1, n2 := *res.RequestID, res.Created["n1"], res.Created["n2"]
	// The upper of the new ones becomes the lower: the ids no longer tell.
	f.save(head, uAuthor, opMove(n2, toID(head)), opMove(n1, toID(n2)), opRename(a), opDelete(b))
	if f.parentOf(kid) != n2 || f.parentOf(orphan) != n1 || f.parentOf(guest) != n1 || f.person(kid).Status != "pending" {
		t.Fatal("not moved")
	}
	f.must(f.repo.Delete(old))
	people, items := f.persons(), len(f.items(req))

	f.must(f.svc.WithdrawRequest(req, uAuthor))
	if n := f.count("SELECT COUNT(*) FROM persons WHERE id IN ($1, $2)", n1, n2); n != 0 || f.persons() != people-2 {
		t.Errorf("%d of the new people left, %d people of %d", n, f.persons(), people)
	}
	k := f.person(kid)
	if k.Name != "Kid" || k.Gender != "m" || k.Status != "rejected" || f.parentOf(kid) != head || k.SortOrder == nil || *k.SortOrder != 4 {
		t.Errorf("kid: %+v", k)
	}
	note, err := f.repo.GetModerationNote(kid)
	f.must(err)
	if note == nil || note.Action != "rejected" || note.Note == nil || *note.Note != "No source" {
		t.Errorf("the reason: %+v", note)
	}
	if o := f.person(orphan); o.ParentID != nil || o.Status != "rejected" {
		t.Errorf("orphan: %+v", o)
	}
	if g := f.person(guest); f.parentOf(guest) != secret || g.Status != "pending" {
		t.Errorf("guest: %+v", g)
	}
	for id, p := range was {
		if now := f.person(id); !reflect.DeepEqual(now, p) {
			t.Errorf("changed: %+v -> %+v", p, now)
		}
	}
	if f.status(req) != "withdrawn" || len(f.items(req)) != items {
		t.Errorf("status %s, %d items of %d", f.status(req), len(f.items(req)), items)
	}
	if err := f.svc.WithdrawRequest(req, uAuthor); !errors.Is(err, ErrRequestClosed) {
		t.Errorf("again: %v", err)
	}
}

func TestWithdraw_PrivateGrandchildStops(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	res := f.save(head, uAuthor, opAdd("n", toID(head)))
	req, n := *res.RequestID, res.Created["n"]
	own := f.save(n, uAuthor, opNamed(opAddPrivate("p", toID(n)), "Айдос")).Created["p"]
	hidden := f.add(uOther, "Hidden", n, "private", "published")
	// Waits in another request of the author.
	other := f.add(uAuthor, "Other", uncle, "public", "rejected")
	second := *f.save(uncle, uAuthor, opNamed(opRename(other), "Other")).RequestID
	f.save(head, uAuthor, opMove(other, toID(n)))
	f.wantLines(req, "add Жаңа")

	stopped := func(names ...string) {
		t.Helper()
		persons, requests, items := f.table("persons"), f.table("change_requests"), f.table("change_items")
		var others *HasOthersError
		if err := f.svc.WithdrawRequest(req, uAuthor); !errors.As(err, &others) || !reflect.DeepEqual(others.Names, names) {
			t.Fatalf("err = %v %+v, want %q", err, others, names)
		}
		if f.table("persons") != persons || f.table("change_requests") != requests || f.table("change_items") != items {
			t.Error("something changed")
		}
	}
	stopped("Айдос", "Other")
	f.must(f.svc.WithdrawRequest(second, uAuthor))
	if f.parentOf(other) != uncle {
		t.Error("the other one did not go back")
	}
	stopped("Айдос")
	f.save(head, uAuthor, opMove(own, toID(uncle)))
	f.must(f.svc.WithdrawRequest(req, uAuthor))
	if f.parentOf(hidden) != 0 || f.parentOf(own) != uncle {
		t.Errorf("fathers: hidden %d, own %d", f.parentOf(hidden), f.parentOf(own))
	}
}

// What was above is below now: on the way back neither may stand in the way.
func TestWithdraw_RestoresATurnedLine(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	upper := f.add(uAuthor, "Upper", head, "public", "rejected")
	lower := f.add(uAuthor, "Lower", upper, "public", "rejected")
	req := *f.save(head, uAuthor, opMove(lower, toID(head)), opMove(upper, toID(lower))).RequestID
	f.wantLines(req, "readd Lower", "readd Upper")
	f.must(f.svc.WithdrawRequest(req, uAuthor))
	if f.parentOf(upper) != head || f.parentOf(lower) != upper {
		t.Errorf("upper under %d, lower under %d", f.parentOf(upper), f.parentOf(lower))
	}
}

// The former father is below by now: they come back without a father.
func TestWithdraw_FatherBelowIsNobody(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	father := f.add(uAuthor, "Father", head, "private", "published")
	kid := f.add(uAuthor, "Kid", father, "public", "rejected")
	req := *f.save(father, uAuthor, opMove(kid, toID(head))).RequestID
	f.save(head, uAuthor, opMove(father, toID(kid)))
	f.must(f.svc.WithdrawRequest(req, uAuthor))
	if k := f.person(kid); k.ParentID != nil || k.Status != "rejected" || f.parentOf(father) != kid || f.status(req) != "withdrawn" {
		t.Errorf("%+v, father under %d, request %s", k, f.parentOf(father), f.status(req))
	}
}

// Each could go back alone, but not both: the loop is cut in one place only.
func TestWithdraw_LoopOfSeveral(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	f1 := f.add(uAuthor, "Father 1", head, "private", "published")
	f2 := f.add(uAuthor, "Father 2", head, "private", "published")
	k1 := f.add(uAuthor, "Kid 1", f1, "public", "rejected")
	k2 := f.add(uAuthor, "Kid 2", f2, "public", "rejected")
	req := *f.save(head, uAuthor, opMove(k2, toID(head)), opMove(k1, toID(head))).RequestID
	f.save(head, uAuthor, opMove(f1, toID(k2)), opMove(f2, toID(k1)))
	f.must(f.svc.WithdrawRequest(req, uAuthor))
	got := []int{f.parentOf(k1), f.parentOf(f1), f.parentOf(k2), f.parentOf(f2)}
	if want := []int{0, k2, f2, k1}; !reflect.DeepEqual(got, want) {
		t.Errorf("fathers %v, want %v", got, want)
	}
}

func TestWithdraw_KeepsLaterCorrections(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	correct := func(id int, change func(*models.Person)) {
		t.Helper()
		p := f.person(id)
		change(&p)
		f.must(f.repo.Update(&p, repository.Editor{UserID: uStaff, Staff: true}))
	}
	kid := func(name string) int { return f.add(uAuthor, name, head, "public", "rejected") }
	moved, named, sexed, again := kid("Kdi"), kid("Named"), kid("Sexed"), kid("Agian")
	both := func(id int) models.FamilyChange {
		op := opRename(id)
		op.Gender = strp("f")
		return op
	}
	req := *f.save(head, uAuthor, opMove(moved, toID(uncle)), both(named), both(sexed), opMove(again, toID(uncle))).RequestID
	correct(moved, func(p *models.Person) { p.Name, p.Gender = "Kid", "f" })
	correct(named, func(p *models.Person) { p.Name = "Corrected" })
	correct(sexed, func(p *models.Person) { p.Gender = "m" })
	// The author goes on with the corrected record.
	correct(again, func(p *models.Person) { p.Name = "Again" })
	f.save(uncle, uAuthor, opMove(again, toID(head)))
	correct(again, func(p *models.Person) { p.Gender = "f" })
	f.save(head, uAuthor, opNamed(opMove(again, toID(uncle)), "Third"))

	f.must(f.svc.WithdrawRequest(req, uAuthor))
	for id, want := range map[int][2]string{moved: {"Kid", "f"}, named: {"Corrected", "m"}, sexed: {"Sexed", "m"}, again: {"Again", "f"}} {
		if p := f.person(id); p.Name != want[0] || p.Gender != want[1] || f.parentOf(id) != head || p.Status != "rejected" {
			t.Errorf("%+v, want %v under %d", p, want, head)
		}
	}
}

func TestWithdraw_HusbandStaysAMan(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	kid := func(name string) int {
		id := f.add(uAuthor, name, head, "public", "rejected")
		f.db.MustExec("UPDATE persons SET gender = 'f' WHERE id = $1", id)
		return id
	}
	husband, other := kid("Husband"), kid("Other")
	man := func(id int) models.FamilyChange {
		op := opRename(id)
		op.Gender = strp("m")
		return op
	}
	req := *f.save(head, uAuthor, man(husband), man(other)).RequestID
	private := opAddWife("w", toID(husband))
	private.Private = true
	wife := f.save(husband, uAuthor, private).Created["w"]
	// This one goes with the request, and nothing stands in the way.
	if res := f.save(other, uAuthor, opAddWife("w", toID(other))); *res.RequestID != req {
		t.Fatalf("request %d, want %d", *res.RequestID, req)
	}
	f.must(f.svc.WithdrawRequest(req, uAuthor))
	if p := f.person(husband); p.Gender != "m" || p.Name != "Husband" || p.Status != "rejected" || f.parentOf(wife) != husband {
		t.Errorf("husband %+v, wife under %d", p, f.parentOf(wife))
	}
	if p := f.person(other); p.Gender != "f" || p.Name != "Other" {
		t.Errorf("other: %+v", p)
	}
}

// A moderator with the queue open from before decides at the same moment: the
// people of a request are not theirs to decide one by one, nor is the version
// they saw there after the withdrawal.
func TestWithdraw_WhileDeciding(t *testing.T) {
	f := newFamFx(t)
	decisions := map[string]func(int, time.Time) error{
		"publish": f.repo.Publish,
		"reject":  func(id int, version time.Time) error { return f.repo.Reject(id, version, strp("No")) },
	}
	for round := 0; round < 10; round++ {
		for name, decide := range decisions {
			head, uncle := f.live("Head", 0), f.live("Uncle", 0)
			queued := f.add(uAuthor, "Queued", uncle, "public", "pending")
			res := f.save(head, uAuthor, opAdd("n", toID(head)), opMove(queued, toKey("n")))
			req, added := *res.RequestID, res.Created["n"]
			versions := map[int]time.Time{added: f.person(added).UpdatedAt, queued: f.person(queued).UpdatedAt}

			start := make(chan struct{})
			decided := make(chan error, len(versions))
			for id, version := range versions {
				go func(id int, version time.Time) {
					<-start
					decided <- decide(id, version)
				}(id, version)
			}
			withdrawn := make(chan error, 1)
			go func() {
				<-start
				withdrawn <- f.svc.WithdrawRequest(req, uAuthor)
			}()
			close(start)
			if err := <-withdrawn; err != nil {
				t.Fatalf("%s, round %d: withdraw: %v", name, round, err)
			}
			for range versions {
				if err := <-decided; !errors.Is(err, repository.ErrPersonChanged) {
					t.Fatalf("%s, round %d: %v", name, round, err)
				}
			}
			if n := f.count("SELECT COUNT(*) FROM persons WHERE id = $1", added); n != 0 || f.status(req) != "withdrawn" {
				t.Fatalf("%s, round %d: %d new people left, request %s", name, round, n, f.status(req))
			}
			if p := f.person(queued); p.Status != "pending" || f.parentOf(queued) != uncle {
				t.Fatalf("%s, round %d: %+v", name, round, p)
			}
			// What went back to the queue can be decided as it is now.
			f.must(decide(queued, f.person(queued).UpdatedAt))
		}
	}
}

// The father they had when they were submitted again goes with the request.
func TestWithdraw_FormerFatherIsDeletedToo(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	res := f.save(head, uAuthor, opAdd("n", toID(head)))
	n := res.Created["n"]
	kid := f.add(uAuthor, "Kid", n, "public", "rejected")
	f.save(n, uAuthor, opRename(kid))
	f.wantLines(*res.RequestID, "add Жаңа", "readd Басқа")
	f.must(f.svc.WithdrawRequest(*res.RequestID, uAuthor))
	if k := f.person(kid); k.ParentID != nil || k.Name != "Kid" || k.Status != "rejected" || f.persons() != 2 {
		t.Errorf("%+v, %d people", k, f.persons())
	}
}

// Nobody deletes or hides what everyone sees without a moderator.
func TestWithdraw_LeavesThePublished(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	res := f.save(head, uAuthor, opAdd("n", toID(head)))
	f.db.MustExec("UPDATE persons SET status = 'published' WHERE id = $1", res.Created["n"])
	f.must(f.svc.WithdrawRequest(*res.RequestID, uAuthor))
	if p := f.person(res.Created["n"]); p.Status != "published" || f.status(*res.RequestID) != "withdrawn" {
		t.Errorf("%+v, request %s", p, f.status(*res.RequestID))
	}
}

func TestWithdraw_ForeignIsMissing(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	req := *f.save(head, uAuthor, opAdd("n", toID(head))).RequestID
	f.hold(true, head) // and they are told so at once
	for _, user := range []int{uOther, uStaff} {
		for _, id := range []int{req, req + 100} {
			if err := f.soon(func() error { return f.svc.WithdrawRequest(id, user) }); err != ErrNoRequest {
				t.Errorf("user %d withdraws %d: %v", user, id, err)
			}
			if got, err := f.svc.MyRequest(id, user); got != nil || err != ErrNoRequest {
				t.Errorf("user %d reads %d: %+v, %v", user, id, got, err)
			}
		}
	}
	if f.status(req) != "open" {
		t.Error("withdrawn")
	}
}

// Both want the same request: whoever is second sees what the first has done.
func TestWithdraw_WhileSaving(t *testing.T) {
	f := newFamFx(t)
	for round := 0; round < 20; round++ {
		head := f.live("Head", 0)
		first := f.save(head, uAuthor, opAdd("n", toID(head)))
		req, kid := *first.RequestID, first.Created["n"]
		base := f.family(head, uAuthor).Version
		var wg sync.WaitGroup
		var saved, withdrawn error
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, saved = f.svc.Save(head, base, nil, planOps{opAdd("n", toID(head)), opAdd("m", toID(kid))}, uAuthor, "user")
		}()
		go func() {
			defer wg.Done()
			withdrawn = f.svc.WithdrawRequest(req, uAuthor)
		}()
		wg.Wait()
		if withdrawn != nil || saved != nil && !errors.Is(saved, ErrFamilyChanged) {
			t.Fatalf("round %d: save %v, withdraw %v", round, saved, withdrawn)
		}
		if kids, open := f.count("SELECT COUNT(*) FROM persons WHERE created_by = $1", uAuthor),
			f.count("SELECT COUNT(*) FROM change_requests WHERE status = 'open'"); kids != 0 || open != 0 {
			t.Fatalf("round %d: %d people left, %d open requests", round, kids, open)
		}
	}
}

// A hidden child that comes to light while the withdrawal waits for it counts.
func TestWithdraw_ChildShownMeanwhileStops(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	res := f.save(head, uAuthor, opAdd("n", toID(head)))
	child := f.add(uOther, "Child", res.Created["n"], "public", "pending")
	tx := f.db.MustBegin()
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	tx.MustExec("UPDATE persons SET status = 'published' WHERE id = $1", child)
	done := make(chan error, 1)
	go func() { done <- f.svc.WithdrawRequest(*res.RequestID, uAuthor) }()
	select {
	case err := <-done:
		t.Fatalf("did not wait: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	f.must(tx.Commit())
	var others *HasOthersError
	if err := <-done; !errors.As(err, &others) || !reflect.DeepEqual(others.Names, []string{"Child"}) {
		t.Fatalf("err = %v", err)
	}
}

func (f *famFx) decide(request int, status string) {
	f.t.Helper()
	f.db.MustExec("UPDATE change_requests SET status = $2, note = 'Because', decided_by = 9, decided_at = NOW() WHERE id = $1", request, status)
}

func TestMyRequests_NoLinkToHidden(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	a, b := f.live("A", head), f.live("B", head)
	father := f.add(uOther, "Secret father", 0, "private", "published")
	guest := f.add(uAuthor, "Guest", father, "public", "rejected")
	f.reject(guest, 3, "No source")

	order := opOrder(toID(head), models.Ref{ID: b}, models.Ref{ID: a})
	first := *f.save(head, uAuthor, order, opNamed(opRename(b), "Бектас")).RequestID
	second := *f.save(uncle, uAuthor, opMove(guest, toID(uncle)), opAdd("n", toID(uncle))).RequestID
	foreign := *f.save(head, uOther, opAdd("n", toID(head))).RequestID
	gone := *f.save(a, uAuthor, opAdd("n", toID(a))).RequestID
	f.must(f.svc.WithdrawRequest(gone, uAuthor))
	f.decide(first, "declined")
	f.db.MustExec("UPDATE change_items SET result = 'declined' WHERE request_id = $1", first)

	list, err := f.svc.MyRequests(uAuthor)
	f.must(err)
	if len(list) != 2 || list[0].ID != second || list[1].ID != first {
		t.Fatalf("list: %+v (foreign %d, withdrawn %d)", list, foreign, gone)
	}
	if r := list[1]; r.Status != "declined" || r.Seen || r.DecidedAt == nil || r.Note == nil || *r.Note != "Because" ||
		r.FamilyID == nil || *r.FamilyID != head || r.FamilyName != "Head" || len(r.Items) != 2 || *r.Items[0].Result != "declined" {
		t.Errorf("decided: %+v", r)
	}
	if r := list[0]; r.Status != "open" || !r.Seen || r.DecidedAt != nil || len(r.Items) != 2 || r.Items[0].Action != "add" || r.Items[1].Action != "readd" {
		t.Fatalf("open: %+v", r)
	}
	readd := list[0].Items[1]
	if readd.PersonID == nil || *readd.PersonID != guest || readd.Before.ParentID != nil || readd.Before.ParentName != nil || readd.Before.SortOrder != nil ||
		readd.Before.Status != "rejected" || *readd.Before.Note != "No source" || *readd.After.ParentID != uncle {
		t.Errorf("readd: %+v -> %+v", readd.Before, readd.After)
	}
	if one, err := f.repo.MyRequests(uAuthor, 1); err != nil || len(one) != 1 || one[0].ID != second {
		t.Errorf("the newest one: %+v, %v", one, err)
	}

	f.db.MustExec("UPDATE persons SET access = 'private', name = 'Now secret' WHERE id IN ($1, $2)", b, head)
	r, err := f.svc.MyRequest(first, uAuthor)
	f.must(err)
	raw, err := json.Marshal(r)
	f.must(err)
	if r.FamilyID != nil || r.FamilyName != "Head" || strings.Contains(string(raw), "Now secret") {
		t.Errorf("the family: %s", raw)
	}
	for _, i := range r.Items {
		if i.PersonID != nil || i.FamilyID != nil {
			t.Errorf("a link to the hidden: %+v", i)
		}
		if i.Action == "change" && (i.Before.Name != "B" || i.After.Name != "Бектас" || i.After.ParentID != nil || *i.After.ParentName != "Head") {
			t.Errorf("the texts: %+v -> %+v", i.Before, i.After)
		}
		if i.Action == "order" && (len(i.After.Order) != 1 || i.After.Order[0].ID != a) {
			t.Errorf("the order: %+v", i.After.Order)
		}
	}
	if list, err = f.svc.MyRequests(uAuthor); err != nil || !reflect.DeepEqual(list[1], *r) {
		t.Errorf("in the list %+v, alone %+v, %v", list[1], r, err)
	}

	if list, err = f.svc.MyRequests(uStaff); err != nil || list == nil || len(list) != 0 {
		t.Errorf("without requests: %#v, %v", list, err)
	}
}

func TestUnseen(t *testing.T) {
	f := newFamFx(t)
	heads := []int{f.live("H1", 0), f.live("H2", 0), f.live("H3", 0), f.live("H4", 0)}
	var ids []int
	for _, h := range heads {
		ids = append(ids, *f.save(h, uAuthor, opAdd("n", toID(h))).RequestID)
	}
	foreign := *f.save(heads[0], uOther, opAdd("n", toID(heads[0]))).RequestID
	f.decide(foreign, "accepted")
	want := func(user, want int) {
		t.Helper()
		if n, err := f.svc.UnseenRequests(user); err != nil || n != want {
			t.Errorf("user %d: %d unseen, %v; want %d", user, n, err, want)
		}
	}
	want(uAuthor, 0)
	for i, status := range []string{"accepted", "partial", "declined"} {
		f.decide(ids[i], status)
		want(uAuthor, i+1)
	}
	f.must(f.svc.MarkRequestsSeen(uAuthor))
	want(uAuthor, 0)
	want(uOther, 1)
	if r, err := f.svc.MyRequest(ids[0], uAuthor); err != nil || !r.Seen {
		t.Errorf("after: %+v, %v", r, err)
	}
	// The open one was not marked: its answer will be new.
	f.decide(ids[3], "declined")
	want(uAuthor, 1)
}

// cards are the open requests as a moderator sees them.
func (f *famFx) cards() []models.RequestCard {
	f.t.Helper()
	cards, err := f.svc.OpenRequests()
	f.must(err)
	return cards
}

func (f *famFx) card(request int) models.RequestCard {
	f.t.Helper()
	for _, c := range f.cards() {
		if c.ID == request {
			return c
		}
	}
	f.t.Fatalf("no card of request %d", request)
	return models.RequestCard{}
}

// on finds the item of the card; person 0 is one who is gone.
func (f *famFx) on(card models.RequestCard, action string, person int) models.CardItem {
	f.t.Helper()
	for _, i := range card.Items {
		if i.Action == action && (person == 0 && i.PersonID == nil || i.PersonID != nil && *i.PersonID == person) {
			return i
		}
	}
	f.t.Fatalf("no item %q about %d on the card %d", action, person, card.ID)
	return models.CardItem{}
}

func ids(items ...models.CardItem) []int {
	out := []int{}
	for _, i := range items {
		out = append(out, i.ID)
	}
	return out
}

// judge decides the request as it is shown now.
func (f *famFx) judge(request int, accept ...models.CardItem) (string, error) {
	f.t.Helper()
	return f.svc.DecideRequest(request, f.card(request).Version, ids(accept...), nil, uStaff)
}

func (f *famFx) judged(want string, request int, accept ...models.CardItem) {
	f.t.Helper()
	got, err := f.judge(request, accept...)
	if err != nil || got != want || f.status(request) != want {
		f.t.Fatalf("%q, %v, stored %s; want %s", got, err, f.status(request), want)
	}
}

// badSelection: refused, and nothing is written.
func (f *famFx) badSelection(request int, accept ...models.CardItem) {
	f.t.Helper()
	tables := []string{"persons", "change_requests", "change_items", "person_moderation_notes"}
	was := []string{}
	for _, name := range tables {
		was = append(was, f.table(name))
	}
	if _, err := f.judge(request, accept...); !errors.Is(err, ErrBadSelection) {
		f.t.Fatalf("accepting %v: %v", ids(accept...), err)
	}
	for i, name := range tables {
		if f.table(name) != was[i] {
			f.t.Errorf("%s changed", name)
		}
	}
}

func (f *famFx) wantItem(i models.CardItem, blocked string, needs ...int) {
	f.t.Helper()
	if i.Blocked != blocked || fmt.Sprint(i.Needs) != fmt.Sprint(append([]int{}, needs...)) {
		f.t.Fatalf("%s %v: blocked %q, needs %v; want %q, %v", i.Action, i.PersonID, i.Blocked, i.Needs, blocked, needs)
	}
}

func (f *famFx) exists(id int) bool {
	f.t.Helper()
	return f.count("SELECT COUNT(*) FROM persons WHERE id = $1", id) == 1
}

func (f *famFx) results(request int) string {
	f.t.Helper()
	var out []string
	f.must(f.db.Select(&out, "SELECT COALESCE(result, '-') FROM change_items WHERE request_id = $1 ORDER BY id", request))
	return strings.Join(out, " ")
}

// edit changes the record on the page of the person.
func (f *famFx) edit(id, user int, change func(*models.Person)) {
	f.t.Helper()
	p := f.person(id)
	change(&p)
	f.must(f.repo.Update(&p, repository.Editor{UserID: user, Staff: user == uStaff}))
}

func TestDecide_Partial(t *testing.T) {
	f := newFamFx(t)
	f.db.MustExec("UPDATE users SET first_name = 'Aida', last_name = 'S' WHERE id = 7")
	head := f.live("Head", f.live("Root", 0))
	a, b := f.live("A", head), f.live("B", head)
	source := " Book "
	res, err := f.svc.Save(head, f.family(head, uAuthor).Version, &source, planOps{
		opNamed(opAdd("n1", toID(head)), "New one"), opNamed(opAddWife("n2", toID(head)), "Wife"), opNamed(opAdd("n3", toID(head)), "Third"),
		opRename(a), opDelete(b)}, uAuthor, "user")
	f.must(err)
	req, one, wife, third := *res.RequestID, res.Created["n1"], res.Created["n2"], res.Created["n3"]
	f.edit(one, uStaff, func(p *models.Person) { p.Name = "Corrected" })
	f.edit(third, uAuthor, func(p *models.Person) { p.Reference, p.History = strp("Own"), strp("Told") })

	card := f.card(req)
	if card.Author == nil || *card.Author != (models.UserRef{ID: uAuthor, Name: "Aida S"}) || card.Generation == nil || *card.Generation != 2 ||
		card.FamilyName != "Head" || *card.FamilyID != head || *card.Source != "Book" || len(card.Items) != 5 || card.Version == "" || card.Path == nil {
		t.Errorf("card %+v", card)
	}
	first := f.on(card, "add", one)
	if first.Now == nil || first.Now.Name != "Corrected" || !reflect.DeepEqual(first.Warnings, []string{"changed"}) {
		t.Errorf("corrected: %+v", first)
	}
	if i := f.on(card, "add", third); i.Now != nil || !reflect.DeepEqual(i.Texts, map[string]string{"reference": "Own", "history": "Told"}) {
		t.Errorf("third: %+v", i)
	}
	status, err := f.svc.DecideRequest(req, card.Version, ids(first, f.on(card, "add", third), f.on(card, "change", a), f.on(card, "delete", b)), strp(" Who is she? "), uStaff)
	if err != nil || status != "partial" || f.status(req) != "partial" {
		t.Fatalf("%q, %v", status, err)
	}
	if p := f.person(one); p.Status != "published" || p.Name != "Corrected" || p.Reference == nil || *p.Reference != "Book" {
		t.Errorf("one: %+v", p)
	}
	if p := f.person(third); p.Status != "published" || *p.Reference != "Own" {
		t.Errorf("third: %+v", p)
	}
	if p := f.person(wife); p.Status != "rejected" || p.Reference != nil || *p.ParentID != head {
		t.Errorf("wife: %+v", p)
	}
	note, err := f.repo.GetModerationNote(wife)
	f.must(err)
	if note == nil || note.Action != "rejected" || *note.Note != "Who is she?" {
		t.Errorf("note: %+v", note)
	}
	if f.person(a).Name != "Басқа" || f.exists(b) {
		t.Error("the changes were not applied")
	}
	if n := f.count("SELECT COUNT(*) FROM person_edit_reviews"); n != 0 {
		t.Errorf("%d edit reviews", n)
	}
	if got := f.results(req); got != "accepted declined accepted accepted accepted" {
		t.Errorf("results %s", got)
	}
	if i := f.item(req, "add", one); i.After.Name != "Corrected" || *i.After.ParentName != "Head" {
		t.Errorf("after: %+v", i.After)
	}
	f.seenByAll(head, map[int]bool{one: true, third: true, wife: false}, "Root", "Head", "Басқа", "Corrected", "Third")
	mine, err := f.svc.MyRequest(req, uAuthor)
	f.must(err)
	if mine.Seen || mine.Note == nil || *mine.Note != "Who is she?" || mine.DecidedAt == nil ||
		f.count("SELECT COUNT(*) FROM change_requests WHERE decided_by = $1", uStaff) != 1 {
		t.Errorf("the answer: %+v", mine)
	}
	if len(f.cards()) != 0 {
		t.Error("still open")
	}
	if _, err := f.svc.DecideRequest(req, card.Version, nil, nil, uStaff); !errors.Is(err, ErrFamilyChanged) {
		t.Errorf("again: %v", err)
	}
	if _, err := f.svc.DecideRequest(req+100, card.Version, nil, nil, uStaff); !errors.Is(err, ErrNoRequest) {
		t.Errorf("missing: %v", err)
	}
}

func TestDecide_Dependencies(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	old := f.live("Old", head)
	k1, k2 := f.live("K1", old), f.live("K2", old)
	res := f.save(old, uAuthor, opAdd("n", toID(head)), opNamed(opAdd("g", toKey("n")), "Grandchild"), opMove(k1, toKey("n")), opDelete(k2), opDelete(old))
	req, n := *res.RequestID, res.Created["n"]
	card := f.card(req)
	father, grandchild := f.on(card, "add", n), f.on(card, "add", res.Created["g"])
	move, del, gone := f.on(card, "change", k1), f.on(card, "delete", old), f.on(card, "delete", k2)
	f.wantItem(father, "")
	f.wantItem(grandchild, "", father.ID)
	f.wantItem(move, "", father.ID)
	f.wantItem(gone, "")
	f.wantItem(del, "", move.ID, gone.ID)
	if del.ChildrenCount != 2 {
		t.Errorf("%d children", del.ChildrenCount)
	}

	f.badSelection(req, grandchild)
	f.badSelection(req, del)
	f.badSelection(req, father, move, del)
	f.badSelection(req, father, father)
	f.badSelection(req, models.CardItem{RequestItem: models.RequestItem{ID: del.ID + 1000}})
	f.judged("accepted", req, del, gone, move, grandchild, father)
	if f.exists(old) || f.exists(k2) || f.parentOf(k1) != n || f.person(n).Status != "published" || f.person(res.Created["g"]).Status != "published" {
		t.Error("not applied")
	}
}

func TestDecide_ChangedSince(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a := f.add(uAuthor, "A", head, "public", "published")
	f.live("Son", a)
	req := *f.save(head, uAuthor, opRename(a)).RequestID
	if i := f.on(f.card(req), "change", a); i.Now != nil || !reflect.DeepEqual(i.Warnings, []string{"children_stay"}) || i.ChildrenCount != 1 {
		t.Errorf("before: %+v", i)
	}
	f.edit(a, uAuthor, func(p *models.Person) { p.Name, p.History, p.Gender = "Edited", strp("Told"), "f" })
	i := f.on(f.card(req), "change", a)
	if i.Now == nil || i.Now.Name != "Edited" || !reflect.DeepEqual(i.Warnings, []string{"changed", "children_stay"}) {
		t.Errorf("after: %+v", i)
	}
	f.judged("accepted", req, i)
	if p := f.person(a); p.Name != "Басқа" || p.History == nil || *p.History != "Told" || p.Gender != "f" {
		t.Errorf("%+v", p)
	}
	// The edit still waits for its own review. To revert it leaves the new name.
	f.must(f.svcPersons().RevertEdit(a, f.person(a).UpdatedAt, nil))
	if p := f.person(a); p.Name != "Басқа" || p.History != nil || p.Gender != "m" {
		t.Errorf("reverted: %+v", p)
	}
}

func (f *famFx) svcPersons() *PersonService { return NewPersonService(f.repo) }

// seenByAll: a guest and a stranger see exactly these people in the tree and
// in the family of head, and find and open those of people that are true.
func (f *famFx) seenByAll(head int, people map[int]bool, names ...string) {
	f.t.Helper()
	sorted := func(list []string) []string { slices.Sort(list); return list }
	want := sorted(slices.Clone(names))
	for _, user := range []int{0, uOther} {
		tree, err := NewTreeService(f.repo).GetFullTree(user)
		f.must(err)
		var inTree []string
		for _, p := range tree {
			inTree = append(inTree, p.Name)
		}
		if got := sorted(inTree); !reflect.DeepEqual(got, want) {
			f.t.Errorf("user %d, tree: %v, want %v", user, got, want)
		}
		fam, err := f.svc.Get(head, user, roleOf(user))
		f.must(err)
		inFamily := []string{fam.Head.Name}
		for _, m := range append(fam.Wives, fam.Children...) {
			inFamily = append(inFamily, m.Name)
		}
		for _, name := range sorted(inFamily) {
			if !slices.Contains(want, name) {
				f.t.Errorf("user %d, family: %s", user, name)
			}
		}
		for id, seen := range people {
			name := f.person(id).Name
			_, err := f.svcPersons().Get(id, user, roleOf(user))
			if (err == nil) != seen {
				f.t.Errorf("user %d, GET %s: %v", user, name, err)
			}
			found, _, err := f.svcPersons().Search(repository.SearchParams{Q: name, Limit: 10}, user, roleOf(user))
			f.must(err)
			if slices.ContainsFunc(found, func(r models.SearchResult) bool { return r.ID == id }) != seen {
				f.t.Errorf("user %d, search %s: %d found", user, name, len(found))
			}
		}
	}
}

func TestDecide_HiddenChildBlocksDelete(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a, b := f.live("A", head), f.live("B", head)
	req := *f.save(head, uAuthor, opDelete(a), opDelete(b)).RequestID
	child := f.add(uOther, "Hidden", a, "private", "published")
	card := f.card(req)
	blocked := f.on(card, "delete", a)
	f.wantItem(blocked, "has_children")
	f.badSelection(req, blocked)
	f.judged("partial", req, f.on(card, "delete", b))
	if !f.exists(a) || f.exists(b) || f.parentOf(child) != a {
		t.Error("the hidden child")
	}
}

func TestDecide_FatherDeletedElsewhere(t *testing.T) {
	f := newFamFx(t)
	head, other := f.live("Head", 0), f.live("Other", 0)
	a := f.live("A", other)
	res := f.save(head, uAuthor, opAdd("n", toID(head)), opNamed(opAdd("g", toKey("n")), "Grandchild"), opMove(a, toID(head)), opOrder(toID(head), models.Ref{Key: "n"}, models.Ref{ID: a}))
	req, n := *res.RequestID, res.Created["n"]
	second := *f.save(other, uOther, opAdd("n", toID(other))).RequestID
	f.must(f.repo.Delete(head))

	cards := f.cards()
	if len(cards) != 2 || cards[0].ID != req || cards[1].ID != second {
		t.Fatalf("cards %+v", cards)
	}
	card := cards[0]
	if card.FamilyID != nil || card.FamilyName != "Head" || card.Generation != nil || card.Path == nil {
		t.Errorf("card %+v", card)
	}
	father := f.on(card, "add", n)
	f.wantItem(father, "parent_gone")
	f.wantItem(f.on(card, "change", a), "parent_gone")
	f.wantItem(f.on(card, "add", res.Created["g"]), "needs", father.ID)
	f.wantItem(f.on(card, "order", 0), "gone")
	for _, i := range card.Items {
		f.badSelection(req, i)
	}
	// The author renames their own one: the stored father is nobody by now.
	f.save(n, uAuthor, opNamed(opRename(n), "Renamed"))
	f.wantItem(f.on(f.card(req), "add", n), "parent_gone")

	f.judged("declined", req)
	if f.person(n).Status != "rejected" || f.person(res.Created["g"]).Status != "rejected" || f.parentOf(res.Created["g"]) != n || f.parentOf(a) != other {
		t.Error("not declined as it was")
	}
}

// A moderator approves the deletion of a father on the «Удаления» tab while his
// new son waits in a request: the son becomes a root still in the request, the
// card says why he cannot be accepted, and the author can withdraw or name
// another father.
func TestDecide_FatherDeletedOnTheDeletionsTab(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	res := f.save(head, uAuthor, opAdd("n", toID(head)), opNamed(opAdd("g", toKey("n")), "Grandchild"))
	req, n, g := *res.RequestID, res.Created["n"], res.Created["g"]
	f.must(f.repo.RequestDelete(head, uOther))
	f.must(f.repo.ApproveDelete(head, f.person(head).UpdatedAt, 1))

	if f.exists(head) || f.person(n).ParentID != nil || f.parentOf(g) != n || f.status(req) != "open" {
		t.Fatal("not as after a deletion")
	}
	card := f.card(req)
	father := f.on(card, "add", n)
	f.wantItem(father, "parent_gone")
	f.wantItem(f.on(card, "add", g), "needs", father.ID)
	f.badSelection(req, father)
	// Nobody else may put people under him meanwhile.
	if _, err := f.svcPersons().Create(&models.CreatePersonParams{Name: "Other", ParentID: &n, Access: "public", Kind: "person", Gender: "m"}, uStaff, "staff"); !errors.Is(err, ErrInRequest) {
		t.Errorf("a child under a person of a request: %v", err)
	}

	// The author names another father: the request can be accepted again.
	f.save(uncle, uAuthor, opMove(n, toID(uncle)))
	f.wantItem(f.on(f.card(req), "add", n), "")
	f.must(f.svc.WithdrawRequest(req, uAuthor))
	if f.exists(n) || f.exists(g) || f.status(req) != "withdrawn" {
		t.Error("the withdrawal left the request's people")
	}
}

func TestDecide_StaleCard(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a := f.live("A", head)
	res := f.save(head, uAuthor, opAdd("n", toID(head)), opRename(a))
	req, n := *res.RequestID, res.Created["n"]
	stale := func(what string, change func()) {
		t.Helper()
		card := f.card(req)
		if again := f.card(req); again.Version != card.Version {
			t.Fatal("another version of the same card")
		}
		change()
		was := f.table("persons")
		for _, accept := range [][]int{nil, ids(card.Items...)} {
			if _, err := f.svc.DecideRequest(req, card.Version, accept, nil, uStaff); !errors.Is(err, ErrFamilyChanged) {
				t.Errorf("%s: %v", what, err)
			}
		}
		if f.table("persons") != was || f.status(req) != "open" {
			t.Errorf("%s: something changed", what)
		}
	}
	stale("history", func() { f.edit(n, uAuthor, func(p *models.Person) { p.History = strp("Told") }) })
	stale("name", func() { f.edit(a, uOther, func(p *models.Person) { p.Name = "Edited" }) })
	stale("request", func() { f.save(head, uAuthor, opAdd("m", toID(head)), opRename(a)) })
	stale("child", func() { f.live("Son", a) })
	f.judged("accepted", req, f.card(req).Items...)
}

func TestDecide_TwoAtOnce(t *testing.T) {
	f := newFamFx(t)
	for round := 0; round < 10; round++ {
		head := f.live("Head", 0)
		res := f.save(head, uAuthor, opAdd("n", toID(head)))
		card := f.card(*res.RequestID)
		errs := make([]error, 2)
		var wg sync.WaitGroup
		for i, accept := range [][]int{ids(card.Items...), nil} {
			wg.Add(1)
			go func(i int, accept []int) {
				defer wg.Done()
				_, errs[i] = f.svc.DecideRequest(card.ID, card.Version, accept, nil, uStaff)
			}(i, accept)
		}
		wg.Wait()
		if (errs[0] == nil) == (errs[1] == nil) || !errors.Is(errors.Join(errs...), ErrFamilyChanged) {
			t.Fatalf("round %d: %v", round, errs)
		}
		want := [2]string{"published", "accepted"}
		if errs[0] != nil {
			want = [2]string{"rejected", "declined"}
		}
		if got := [2]string{f.person(res.Created["n"]).Status, f.status(card.ID)}; got != want {
			t.Fatalf("round %d: %v, want %v", round, got, want)
		}
	}
}

func TestDecide_WhileWithdrawing(t *testing.T) {
	f := newFamFx(t)
	for round := 0; round < 20; round++ {
		head := f.live("Head", 0)
		a := f.live("A", head)
		res := f.save(head, uAuthor, opAdd("n", toID(head)), opMove(a, toKey("n")))
		card := f.card(*res.RequestID)
		start := make(chan struct{})
		decided, withdrawn := make(chan error, 1), make(chan error, 1)
		go func() {
			<-start
			_, err := f.svc.DecideRequest(card.ID, card.Version, ids(card.Items...), nil, uStaff)
			decided <- err
		}()
		go func() {
			<-start
			withdrawn <- f.svc.WithdrawRequest(card.ID, uAuthor)
		}()
		close(start)
		dErr, wErr := <-decided, <-withdrawn
		switch {
		case dErr == nil && errors.Is(wErr, ErrRequestClosed):
			if f.person(res.Created["n"]).Status != "published" || f.parentOf(a) != res.Created["n"] || f.status(card.ID) != "accepted" {
				t.Fatalf("round %d: accepted by half", round)
			}
		case wErr == nil && errors.Is(dErr, ErrFamilyChanged):
			if f.exists(res.Created["n"]) || f.parentOf(a) != head || f.status(card.ID) != "withdrawn" {
				t.Fatalf("round %d: withdrawn by half", round)
			}
		default:
			t.Fatalf("round %d: decide %v, withdraw %v", round, dErr, wErr)
		}
	}
}

func TestDecide_OrderSkipsGoneKeepsNew(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a, b, c := f.live("A", head), f.live("B", head), f.live("C", head)
	res := f.save(head, uAuthor, opAdd("n", toID(head)),
		opOrder(toID(head), models.Ref{ID: c}, models.Ref{ID: b}, models.Ref{Key: "n"}, models.Ref{ID: a}))
	req := *res.RequestID
	if i := f.on(f.card(req), "order", head); i.Now != nil || len(i.Warnings) != 0 || i.Blocked != "" {
		t.Errorf("order: %+v", i)
	}
	late := f.live("Late", head)
	if i := f.on(f.card(req), "order", head); i.Now != nil {
		t.Errorf("a newcomer is no change of the order: %+v", i.Now)
	}
	f.must(f.repo.Delete(b))
	i := f.on(f.card(req), "order", head)
	if i.Now == nil || len(i.Now.Order) != 4 || !reflect.DeepEqual(i.Warnings, []string{"changed"}) {
		t.Errorf("order: %+v", i)
	}
	f.judged("accepted", req, f.card(req).Items...)
	f.wantPlaces([]int{c, res.Created["n"], a, late}, 1, 2, 3, 0)
}

// Neither move may put a person under their own descendant on the way.
func TestDecide_TurnsALineRound(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	upper := f.live("Upper", head)
	middle := f.live("Middle", upper)
	lower := f.live("Lower", middle)
	// The requests of one family keep the order they were asked in.
	req := *f.save(head, uAuthor, opMove(lower, toID(head)), opMove(upper, toID(lower))).RequestID
	f.db.MustExec(`UPDATE change_items SET (person_id, before, after) =
		(SELECT o.person_id, o.before, o.after FROM change_items o WHERE o.id <> change_items.id AND o.request_id = change_items.request_id)
		WHERE request_id = $1`, req)
	f.wantLines(req, "change Upper", "change Lower")
	card := f.card(req)
	up, down := f.on(card, "change", lower), f.on(card, "change", upper)
	f.wantItem(up, "")
	f.wantItem(down, "", up.ID)
	f.badSelection(req, down)
	f.judged("accepted", req, down, up)
	if f.parentOf(lower) != head || f.parentOf(upper) != lower || f.parentOf(middle) != upper {
		t.Errorf("fathers %d %d %d", f.parentOf(lower), f.parentOf(upper), f.parentOf(middle))
	}
}

func TestDecide_Cycle(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a, b, c := f.live("A", head), f.live("B", head), f.live("C", head)
	req := *f.save(head, uAuthor, opMove(a, toID(b)), opRename(c)).RequestID
	f.edit(b, uStaff, func(p *models.Person) { p.ParentID = &a })
	card := f.card(req)
	f.wantItem(f.on(card, "change", a), "cycle")
	f.badSelection(req, f.on(card, "change", a))
	f.judged("partial", req, f.on(card, "change", c))

	// Each of the two is possible, both are not.
	x, y := f.live("X", head), f.live("Y", head)
	req = *f.save(head, uAuthor, opMove(x, toID(y)), opRename(y)).RequestID
	f.db.MustExec(`UPDATE change_items SET after = jsonb_set(after, '{parent_id}', to_jsonb($2::int)) WHERE person_id = $1`, y, x)
	card = f.card(req)
	f.wantItem(f.on(card, "change", y), "")
	f.wantItem(f.on(card, "change", x), "cycle") // asked for later

	// No loop when all are accepted, and none is needed by another alone.
	z, low := f.live("Z", 0), f.live("Low", 0)
	f.edit(low, uStaff, func(p *models.Person) { p.ParentID = &z })
	one := f.live("One", head)
	req = *f.save(z, uAuthor, opMove(low, toID(head)), opMove(z, toID(one)), opMove(one, toID(low))).RequestID
	card = f.card(req)
	first, second, third := f.on(card, "change", low), f.on(card, "change", z), f.on(card, "change", one)
	for _, i := range []models.CardItem{first, second, third} {
		f.wantItem(i, "")
	}
	f.badSelection(req, second, third)
	f.judged("accepted", req, second, third, first)
	if f.parentOf(low) != head || f.parentOf(one) != low || f.parentOf(z) != one {
		t.Error("not applied")
	}
}

// The author deletes their own new person while a published child is leaving.
func TestDecide_AddAndDelete(t *testing.T) {
	f := newFamFx(t)
	build := func() (req, n, kid int) {
		t.Helper()
		head := f.live("Head", 0)
		res := f.save(head, uAuthor, opAdd("n", toID(head)))
		n = res.Created["n"]
		kid = f.live("Kid", n)
		f.save(head, uAuthor, opMove(kid, toID(head)), opDelete(n))
		f.wantLines(*res.RequestID, "add Жаңа", "change Kid", "delete Жаңа")
		return *res.RequestID, n, kid
	}
	pick := func(req, n, kid int) (add, move, del models.CardItem) {
		t.Helper()
		card := f.card(req)
		add, move, del = f.on(card, "add", n), f.on(card, "change", kid), f.on(card, "delete", n)
		f.wantItem(add, "")
		f.wantItem(del, "", move.ID)
		return add, move, del
	}
	for _, tc := range []struct {
		name         string
		add, del     bool
		want, result string
	}{
		{"both", true, true, "accepted", "accepted accepted accepted"},
		{"only the deletion", false, true, "partial", "declined accepted accepted"},
		{"only the person", true, false, "partial", "accepted accepted declined"},
		{"neither", false, false, "partial", "declined accepted declined"},
	} {
		req, n, kid := build()
		add, move, del := pick(req, n, kid)
		accept := []models.CardItem{move}
		if tc.add {
			accept = append(accept, add)
		}
		if tc.del {
			accept = append(accept, del)
		}
		f.judged(tc.want, req, accept...)
		if got := f.results(req); got != tc.result || f.exists(n) == tc.del {
			t.Errorf("%s: results %s, exists %v", tc.name, got, f.exists(n))
		}
		if !tc.del {
			want := map[bool]string{true: "published", false: "rejected"}[tc.add]
			if got := f.person(n).Status; got != want {
				t.Errorf("%s: %s", tc.name, got)
			}
		}
		if f.parentOf(kid) == 0 {
			t.Errorf("%s: the child lost its father", tc.name)
		}
	}
}

// The deletion waits until the request that takes the child away is decided.
func TestDecide_MoveInAnotherRequest(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	a := f.live("A", head)
	kid := f.live("Kid", a)
	first := *f.save(a, uAuthor, opMove(kid, toID(uncle))).RequestID
	second := f.save(head, uAuthor, opRename(a)).RequestID
	f.db.MustExec("UPDATE change_items SET action = 'delete', after = NULL WHERE request_id = $1", *second)
	f.wantItem(f.on(f.card(*second), "delete", a), "has_children")
	f.judged("accepted", first, f.card(first).Items...)
	f.judged("accepted", *second, f.card(*second).Items...)
	if f.exists(a) || f.parentOf(kid) != uncle {
		t.Error("not applied")
	}
}

// A new father who waits in another request is nobody yet, whoever's it is.
func TestDecide_FatherInAnotherRequest(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	a := f.live("A", uncle)
	res := f.save(head, uAuthor, opAdd("n", toID(head)))
	n := res.Created["n"]
	second := *f.save(uncle, uAuthor, opMove(a, toID(n)), opAdd("m", toID(uncle))).RequestID
	if second == *res.RequestID {
		t.Fatal("one request")
	}
	card := f.card(second)
	f.wantItem(f.on(card, "change", a), "parent_gone")
	f.badSelection(second, f.on(card, "change", a))
	f.judged("accepted", *res.RequestID, f.card(*res.RequestID).Items...)
	f.judged("accepted", second, f.card(second).Items...)
	if f.parentOf(a) != n {
		t.Error("not moved")
	}
	// Nor is one who was hidden meanwhile.
	wife := f.live("W", uncle)
	f.db.MustExec("UPDATE persons SET kind = 'wife', gender = 'f' WHERE id = $1", wife)
	third := *f.save(uncle, uAuthor, opAdd("k", toID(uncle)), opAdd("l", toID(wife))).RequestID
	f.edit(uncle, uStaff, func(p *models.Person) { p.Access = "private" })
	for _, i := range f.card(third).Items { // the mother is seen, but not her husband
		f.wantItem(i, "parent_gone")
	}
}

func TestDecide_LockedElsewhere(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	a := f.add(uOther, "A", head, "public", "published")
	b := f.add(uOther, "B", head, "public", "published")
	req := *f.save(head, uAuthor, opMove(a, toID(uncle)), opDelete(b)).RequestID
	for _, id := range []int{a, b} {
		f.reject(id, 1, "No")
	}
	f.save(head, uOther, opRename(a), opRename(b))
	card := f.card(req)
	f.wantItem(f.on(card, "change", a), "invalid")
	f.wantItem(f.on(card, "delete", b), "invalid")
	f.judged("declined", req)
	if f.person(a).Status != "pending" || f.parentOf(a) != head {
		t.Errorf("%+v", f.person(a))
	}
}

func TestDecide_WivesNeedAHusband(t *testing.T) {
	f := newFamFx(t)
	head, other := f.live("Head", 0), f.live("Other", 0)
	a := f.live("A", head)
	wife := f.live("W", other)
	f.db.MustExec("UPDATE persons SET kind = 'wife', gender = 'f' WHERE id = $1", wife)
	first := *f.save(other, uAuthor, opMove(wife, toID(a))).RequestID
	second := *f.save(head, uAuthor, opGender(a, "f")).RequestID
	f.wantItem(f.card(first).Items[0], "")
	f.wantItem(f.card(second).Items[0], "")
	f.judged("accepted", second, f.card(second).Items...)
	f.wantItem(f.card(first).Items[0], "invalid")
	// A man again by the same request that brings the wife.
	f.save(a, uAuthor, opGender(a, "m"))
	f.db.MustExec("UPDATE change_items SET request_id = $1 WHERE person_id = $2 AND result IS NULL", first, a)
	card := f.card(first)
	man := f.on(card, "change", a)
	f.wantItem(f.on(card, "change", wife), "", man.ID)
	f.judged("accepted", first, card.Items...)

	third := *f.save(other, uAuthor, opGender(other, "f"), opMove(a, toID(other))).RequestID
	f.wantItem(f.on(f.card(third), "change", other), "")
	hidden := f.add(uOther, "Hidden", other, "private", "published")
	f.db.MustExec("UPDATE persons SET kind = 'wife', gender = 'f' WHERE id = $1", hidden)
	f.wantItem(f.on(f.card(third), "change", other), "invalid")
	if f.person(a).Gender != "m" || f.parentOf(wife) != a {
		t.Error("not applied")
	}
}

func TestDecide_Warnings(t *testing.T) {
	f := newFamFx(t)
	root := f.live("Root", 0)
	head := f.live("Head", root)
	a, b, c := f.live("A", head), f.live("B", head), f.live("C", head)
	f.add(uOther, "Айдос", head, "private", "published")
	res := f.save(head, uAuthor, opNamed(opAdd("n", toID(head)), " айдос"), opNamed(opRename(a), "B"), opGender(b, "f"), opMove(c, toID(a)))
	req := *res.RequestID
	f.edit(root, uStaff, func(p *models.Person) { p.Access = "private" })
	card := f.card(req)
	for _, tc := range []struct {
		action string
		person int
		want   []string
	}{
		{"add", res.Created["n"], []string{"namesake", "hidden_father"}},
		{"change", a, []string{"namesake"}},
		{"change", b, []string{}},
		{"change", c, []string{"hidden_father"}},
	} {
		i := f.on(card, tc.action, tc.person)
		if i.Blocked != "" || !reflect.DeepEqual(i.Warnings, tc.want) {
			t.Errorf("%s %d: blocked %q, warnings %q, want %q", tc.action, tc.person, i.Blocked, i.Warnings, tc.want)
		}
	}
}

// A deletion by a moderator ends whatever else was open about the person.
func TestDecide_DeleteCleansUp(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	a := f.add(uAuthor, "A", head, "public", "published")
	f.edit(a, uAuthor, func(p *models.Person) { p.History = strp("Told") })
	f.must(f.repo.RequestDelete(a, uAuthor))
	f.db.MustExec("INSERT INTO person_moderation_notes (person_id, action, note) VALUES ($1, 'kept', 'No')", a)
	req := *f.save(head, uAuthor, opDelete(a)).RequestID
	f.judged("accepted", req, f.card(req).Items...)
	for _, name := range []string{"person_delete_requests", "person_edit_reviews", "person_moderation_notes"} {
		if f.table(name) != "[]" {
			t.Errorf("%s: %s", name, f.table(name))
		}
	}
	if i := f.items(req)[0]; f.exists(a) || i.PersonID != nil || i.Before.Name != "A" {
		t.Errorf("the request no longer tells who it was: %+v", i)
	}
}

// People of open requests are decided there and nowhere else.
func TestDecide_QueuesAndCounts(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	old := f.add(uAuthor, "Old", head, "public", "rejected")
	f.reject(old, 1, "No source")
	f.db.MustExec("INSERT INTO person_once_public (person_id) VALUES ($1)", old)
	f.must(f.repo.RequestDelete(old, uAuthor))
	queues := func(pending, deletions, requests int) {
		t.Helper()
		counts, err := f.repo.ModerationCounts()
		f.must(err)
		p, err := f.repo.GetPending(10)
		f.must(err)
		d, err := f.repo.GetDeletions(10)
		f.must(err)
		if want := (models.ModerationCounts{Pending: pending, Deletions: deletions, Requests: requests}); counts != want ||
			len(p) != pending || len(d) != deletions || len(f.cards()) != requests {
			t.Errorf("counts %+v, lists %d %d %d, want %+v", counts, len(p), len(d), len(f.cards()), want)
		}
	}
	queues(0, 1, 0)
	first := *f.save(head, uAuthor, opAdd("n", toID(head)), opNamed(opRename(old), "Old")).RequestID
	second := *f.save(uncle, uAuthor, opAdd("n", toID(uncle))).RequestID
	queues(0, 0, 2)
	f.must(f.svc.WithdrawRequest(second, uAuthor))
	queues(0, 0, 1)
	f.judged("declined", first)
	queues(0, 1, 0)
}

func TestDecide_Note(t *testing.T) {
	f := newFamFx(t)
	head := f.live("Head", 0)
	res := f.save(head, uAuthor, opAdd("n", toID(head)))
	req := *res.RequestID
	version := f.card(req).Version
	if _, err := f.svc.DecideRequest(req, version, nil, strp(strings.Repeat("ә", 501)), uStaff); !errors.Is(err, ErrNoteTooLong) {
		t.Errorf("err = %v", err)
	}
	if _, err := f.svc.DecideRequest(req, version, nil, strp("  "), uStaff); err != nil {
		t.Error(err)
	}
	if n := f.count("SELECT COUNT(*) FROM change_requests WHERE note IS NULL AND status = 'declined'"); n != 1 {
		t.Error("an empty note is no note")
	}
}

func (f *famFx) wantNoLoop() {
	f.t.Helper()
	if n := f.count(`WITH RECURSIVE up AS (
			SELECT id, parent_id FROM persons
			UNION
			SELECT up.id, p.parent_id FROM up JOIN persons p ON p.id = up.parent_id
		) SELECT COUNT(*) FROM up WHERE id = parent_id`); n != 0 {
		f.t.Fatalf("%d people are their own ancestors", n)
	}
}

// eachRename runs the test with both ways in which a moderator renames someone
// of the father's family: by a request and in the panel.
func eachRename(t *testing.T, test func(f *famFx, rename func(father, id int))) {
	t.Run("request", func(t *testing.T) {
		f := newFamFx(t)
		test(f, func(father, id int) {
			req := *f.save(father, uOther, opRename(id)).RequestID
			f.judged("accepted", req, f.card(req).Items...)
		})
	})
	t.Run("panel", func(t *testing.T) {
		f := newFamFx(t)
		test(f, func(father, id int) { f.save(father, uStaff, opRename(id)) })
	})
}

// The unreviewed edit of the same person stays as it was, and can be reverted.
func TestRename_KeepsTheOpenEdit(t *testing.T) {
	eachRename(t, func(f *famFx, rename func(father, id int)) {
		first, second := f.live("First", 0), f.live("Second", 0)
		a := f.live("A", first)
		texts := func(n string) func(*models.Person) {
			return func(p *models.Person) {
				p.AltName, p.Reference, p.Designation, p.History = strp("alt "+n), strp("ref "+n), strp("des "+n), strp("his "+n)
			}
		}
		f.edit(a, uStaff, texts("1"))
		f.edit(a, uAuthor, func(p *models.Person) { texts("2")(p); p.ParentID = &second })
		want := func(father int, n string) {
			f.t.Helper()
			p := f.person(a)
			got := []string{p.Name, *p.AltName, *p.Reference, *p.Designation, *p.History}
			if !reflect.DeepEqual(got, []string{"Басқа", "alt " + n, "ref " + n, "des " + n, "his " + n}) || f.parentOf(a) != father {
				f.t.Errorf("%q under %d, want the texts %s under %d", got, f.parentOf(a), n, father)
			}
		}
		rename(second, a)
		want(second, "2")
		f.must(f.svcPersons().RevertEdit(a, f.person(a).UpdatedAt, nil))
		want(first, "1")
	})
}

func TestRename_NoLoopThroughAnOpenEdit(t *testing.T) {
	eachRename(t, func(f *famFx, rename func(father, id int)) {
		old, other := f.live("Old", 0), f.live("Other", 0)
		a := f.live("A", old)
		f.edit(a, uAuthor, func(p *models.Person) { p.ParentID = &other })
		f.edit(old, uAuthor, func(p *models.Person) { p.ParentID = &a })
		rename(other, a)
		f.wantNoLoop()
		if f.parentOf(a) != other {
			f.t.Errorf("under %d, want %d", f.parentOf(a), other)
		}
	})
}

func TestRename_FormerFatherIsGone(t *testing.T) {
	eachRename(t, func(f *famFx, rename func(father, id int)) {
		old, other := f.live("Old", 0), f.live("Other", 0)
		a := f.live("A", old)
		f.edit(a, uAuthor, func(p *models.Person) { p.ParentID = &other })
		f.must(f.repo.Delete(old))
		rename(other, a)
		if p := f.person(a); p.Name != "Басқа" || f.parentOf(a) != other {
			f.t.Errorf("%+v under %d", p, f.parentOf(a))
		}
	})
}

// What was accepted stays when the edit that had made it so already is reverted.
func TestDecide_AcceptedAsItIsOutlivesARevert(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	a, b, c := f.live("A", head), f.live("B", head), f.live("C", head)
	req := *f.save(head, uAuthor, opRename(a), opMove(b, toID(uncle)), opRename(c)).RequestID
	f.edit(a, uOther, func(p *models.Person) { p.Name, p.History = "Басқа", strp("Told") })
	f.edit(b, uOther, func(p *models.Person) { p.ParentID, p.History = &uncle, strp("Told") })
	f.edit(c, uOther, func(p *models.Person) { p.Name = "Басқа" })
	f.judged("accepted", req, f.card(req).Items...)

	snap, err := f.repo.GetEditSnapshot(b)
	f.must(err)
	if snap == nil || snap.ParentID == nil || *snap.ParentID != uncle || snap.ParentName == nil || *snap.ParentName != "Uncle" {
		t.Errorf("the review of the move: %+v", snap)
	}
	if snap, err = f.repo.GetEditSnapshot(c); err != nil || snap != nil {
		t.Errorf("nothing is left to review: %+v, %v", snap, err)
	}
	for _, id := range []int{a, b} {
		f.must(f.svcPersons().RevertEdit(id, f.person(id).UpdatedAt, nil))
		if f.person(id).History != nil {
			t.Error("not reverted")
		}
	}
	if f.person(a).Name != "Басқа" || f.parentOf(b) != uncle {
		t.Errorf("name %q, father %d: the accepted change is undone", f.person(a).Name, f.parentOf(b))
	}
}

func TestDecide_LostFatherIsRemembered(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	// They had no father before the request.
	kid := f.add(uAuthor, "Kid", 0, "public", "rejected")
	req := *f.save(head, uAuthor, opMove(kid, toID(head))).RequestID
	added := f.save(head, uAuthor, opAdd("n", toID(head))).Created["n"]
	f.must(f.repo.Delete(head))
	for _, id := range []int{kid, added} {
		f.save(id, uAuthor, opNamed(opRename(id), "Third"))
	}
	card := f.card(req)
	for _, i := range []models.CardItem{f.on(card, "readd", kid), f.on(card, "add", added)} {
		f.wantItem(i, "parent_gone")
		if i.After.Name != "Third" || i.After.ParentName == nil || *i.After.ParentName != "Head" {
			t.Errorf("after: %+v", i.After)
		}
	}
	f.save(uncle, uAuthor, opMove(kid, toID(uncle)), opMove(added, toID(uncle)))
	f.judged("accepted", req, f.card(req).Items...)
	if f.parentOf(kid) != uncle || f.person(kid).Status != "published" || f.parentOf(added) != uncle {
		t.Error("another father")
	}
}

func TestDecide_FatherIsNamedAsNow(t *testing.T) {
	f := newFamFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	a := f.live("A", head)
	req := *f.save(head, uAuthor, opMove(a, toID(uncle))).RequestID
	version := f.card(req).Version
	f.edit(uncle, uStaff, func(p *models.Person) { p.Name = "Renamed" })
	i := f.card(req).Items[0]
	if *i.After.ParentName != "Renamed" || *i.Before.ParentName != "Head" {
		t.Errorf("from %s to %s", *i.Before.ParentName, *i.After.ParentName)
	}
	if _, err := f.svc.DecideRequest(req, version, ids(i), nil, uStaff); !errors.Is(err, ErrFamilyChanged) {
		t.Errorf("err = %v", err)
	}
}

// parentIs: what the state says of the parent, "" for what it leaves out.
func parentIs(s *models.ItemState) string {
	name := ""
	if s.ParentName != nil {
		name = *s.ParentName
	}
	return strings.TrimSpace(name + " " + s.ParentKind + " " + s.ParentGender)
}

func TestItems_SayWhetherTheParentIsAFatherOrAMother(t *testing.T) {
	f := newFamFx(t)
	head, uncle, aunt := f.live("Head", 0), f.live("Uncle", 0), f.live("Aunt", 0)
	wife, a, b := f.live("Wife", head), f.live("A", head), f.live("B", head)
	f.db.MustExec("UPDATE persons SET kind = 'wife', gender = 'f' WHERE id = $1", wife)
	f.db.MustExec("UPDATE persons SET gender = 'f' WHERE id = $1", aunt)
	res := f.save(head, uAuthor, opAdd("n", toID(wife)), opMove(a, toID(uncle)), opMove(b, toID(aunt)))
	req, added := *res.RequestID, res.Created["n"]

	check := func(when string, states map[*models.ItemState]string) {
		t.Helper()
		for s, want := range states {
			if got := parentIs(s); got != want {
				t.Errorf("%s: the parent is %q, want %q", when, got, want)
			}
		}
	}
	mine, err := f.svc.MyRequest(req, uAuthor)
	f.must(err)
	check("sent", map[*models.ItemState]string{
		mine.Items[0].After: "Wife wife f", mine.Items[1].Before: "Head person m", mine.Items[1].After: "Uncle person m", mine.Items[2].After: "Aunt person f",
	})

	// The card tells of now, as it does with the names.
	f.db.MustExec("UPDATE persons SET gender = 'f' WHERE id = $1", uncle)
	f.db.MustExec("UPDATE persons SET parent_id = $2 WHERE id = $1", b, wife)
	card := f.card(req)
	check("card", map[*models.ItemState]string{
		f.on(card, "change", a).After: "Uncle person f", f.on(card, "change", b).Now: "Wife wife f", f.on(card, "change", b).Before: "Head person m",
	})

	// Declined: the last state of the new one is written anew.
	f.judged("declined", req)
	check("decided", map[*models.ItemState]string{f.item(req, "add", added).After: "Wife wife f"})
}

func TestItems_AParentWhoIsNotSeenIsNotDescribed(t *testing.T) {
	f := newFamFx(t)
	father := f.add(uOther, "Secret", 0, "private", "published")
	head := f.live("Head", father)
	req := *f.save(head, uAuthor, opRename(head), opAdd("n", toID(head))).RequestID
	if i := f.item(req, "change", head); strings.Contains(string(i.BeforeRaw)+string(i.AfterRaw), "parent_kind") ||
		strings.Contains(string(i.BeforeRaw)+string(i.AfterRaw), "parent_gender") {
		t.Errorf("stored: %s -> %s", i.BeforeRaw, i.AfterRaw)
	}

	// A father who is gone stays who he was, also after a later correction.
	uncle := f.live("Uncle", 0)
	kid := f.save(uncle, uAuthor, opAdd("k", toID(uncle))).Created["k"]
	f.must(f.repo.Delete(uncle))
	f.save(kid, uAuthor, opNamed(opRename(kid), "Third"))
	requests, err := f.svc.MyRequests(uAuthor)
	f.must(err)
	for _, r := range requests {
		for _, i := range r.Items {
			if i.PersonID != nil && *i.PersonID == kid && parentIs(i.After) != "Uncle person m" {
				t.Errorf("the father who is gone: %+v", i.After)
			}
		}
	}
}
