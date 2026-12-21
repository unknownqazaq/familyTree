package services

import (
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"family-tree/internal/models"
)

const (
	tHead     = 1
	tWife     = 2
	tPub      = 10 // everyone sees them, someone else's
	tPrivate  = 11
	tPending  = 12
	tRejected = 13
	tNew      = 14 // pending, in the author's open request
	tEdited   = 15 // pending, the author is only an editor
	tHidden   = 16 // private, everyone saw it once
	tForeign  = 17 // unpublished, read only
	tParent   = 18 // published, has the children 30 and 31
	tOutside  = 40 // published, not of this family
)

func testMember(id, parent int, access, status string) models.FamilyMember {
	m := models.FamilyMember{ID: id, Name: fmt.Sprint("P", id), Kind: KindPerson, Gender: "m", Access: access, Status: status}
	if parent != 0 {
		m.ParentID = &parent
	}
	return m
}

func ownMember(id, parent int, access, status string) models.FamilyMember {
	m := testMember(id, parent, access, status)
	m.Mine, m.Owner = true, true
	return m
}

func testFamily() (*models.Family, Outside) {
	wife := testMember(tWife, tHead, "public", "published")
	wife.Kind, wife.Gender = KindWife, "f"
	added := ownMember(tNew, tHead, "public", "pending")
	added.InRequest = true
	edited := ownMember(tEdited, tHead, "public", "pending")
	edited.Owner = false
	hidden := ownMember(tHidden, tHead, "private", "published")
	hidden.WasPublic = true
	foreign := testMember(tForeign, tHead, "public", "pending")
	foreign.Locked = true
	parent := testMember(tParent, tHead, "public", "published")
	parent.ChildrenCount = 2
	f := &models.Family{
		Head:  testMember(tHead, 0, "public", "published"),
		Wives: []models.FamilyMember{wife},
		Children: []models.FamilyMember{
			testMember(tPub, tHead, "public", "published"),
			ownMember(tPrivate, tHead, "private", "published"),
			ownMember(tPending, tHead, "public", "pending"),
			ownMember(tRejected, tHead, "public", "rejected"),
			added, edited, hidden, foreign, parent,
		},
	}
	f.Head.ChildrenCount = 1 + len(f.Children)
	return f, Outside{
		30:       testMember(30, tParent, "public", "published"),
		31:       testMember(31, tParent, "public", "published"),
		tOutside: testMember(tOutside, 0, "public", "published"),
	}
}

func toID(id int) *models.Ref { return &models.Ref{ID: id} }

func toKey(key string) *models.Ref { return &models.Ref{Key: key} }

func opAdd(key string, parent *models.Ref) models.FamilyChange {
	return models.FamilyChange{Op: "add", Key: key, Parent: parent, Name: strp("Жаңа")}
}

func opAddPrivate(key string, parent *models.Ref) models.FamilyChange {
	op := opAdd(key, parent)
	op.Private = true
	return op
}

func opAddWife(key string, parent *models.Ref) models.FamilyChange {
	op := opAdd(key, parent)
	op.Kind = KindWife
	return op
}

func opRename(id int) models.FamilyChange {
	return models.FamilyChange{Op: "change", ID: id, Name: strp("Басқа")}
}

func opMove(id int, parent *models.Ref) models.FamilyChange {
	return models.FamilyChange{Op: "change", ID: id, Parent: parent}
}

func opGender(id int, gender string) models.FamilyChange {
	return models.FamilyChange{Op: "change", ID: id, Gender: &gender}
}

func opDelete(id int) models.FamilyChange { return models.FamilyChange{Op: "delete", ID: id} }

func opOrder(parent *models.Ref, children ...models.Ref) models.FamilyChange {
	return models.FamilyChange{Op: "order", Parent: parent, Children: children}
}

type planOps = []models.FamilyChange

// planLines shows a plan as "op who mode [access/status]".
func planLines(p models.FamilyPlan) []string {
	lines := []string{}
	for _, s := range p.Steps {
		who := s.Change.Key
		switch {
		case s.Change.Op == "order":
			if who = s.Change.Parent.Key; who == "" {
				who = fmt.Sprint(s.Change.Parent.ID)
			}
		case who == "":
			who = fmt.Sprint(s.Change.ID)
		}
		line := s.Change.Op + " " + who + " " + s.Mode
		if s.Access != "" || s.Status != "" {
			line += " " + s.Access + "/" + s.Status
		}
		lines = append(lines, line)
	}
	return lines
}

func checkPlan(t *testing.T, f *models.Family, out Outside, ops planOps, who Actor, want ...string) models.FamilyPlan {
	t.Helper()
	plan, err := PlanFamily(f, out, ops, who)
	if err != nil {
		var fe *FamilyError
		errors.As(err, &fe)
		t.Fatalf("refused: %v %+v", err, fe)
	}
	if got := planLines(plan); !reflect.DeepEqual(got, want) {
		t.Fatalf("steps\n got %q\nwant %q", got, want)
	}
	return plan
}

func checkRefused(t *testing.T, f *models.Family, out Outside, ops planOps, who Actor, code string, ref models.Ref) {
	t.Helper()
	plan, err := PlanFamily(f, out, ops, who)
	var fe *FamilyError
	if !errors.As(err, &fe) {
		t.Fatalf("want %s, got %v, steps %q", code, err, planLines(plan))
	}
	if fe.Code != code || fe.Ref != ref {
		t.Fatalf("want %s %+v, got %s %+v", code, ref, fe.Code, fe.Ref)
	}
	if len(plan.Steps) != 0 {
		t.Fatalf("a refused save has steps: %q", planLines(plan))
	}
}

func TestPlanFamily_Modes(t *testing.T) {
	user, staff := Actor{UserID: 7}, Actor{UserID: 9, Staff: true}
	ownPair := func(f *models.Family, _ Outside) { // only unpublished children are left
		f.Children = f.Children[1:3]
		f.Wives = nil
		f.Head.ChildrenCount = 2
	}
	cases := []struct {
		name  string
		who   Actor
		setup func(*models.Family, Outside)
		ops   planOps
		want  []string
	}{
		{"nothing", user, nil, nil, []string{}},
		{"new private", user, nil, planOps{opAddPrivate("a", toID(tHead))}, []string{"add a direct private/published"}},
		{"new public", user, nil, planOps{opAdd("a", toID(tWife))}, []string{"add a request public/pending"}},
		{"new wife", user, nil, planOps{opAddWife("a", toID(tHead))}, []string{"add a request public/pending"}},
		{"published renamed", user, nil, planOps{opRename(tPub)}, []string{"change 10 request"}},
		{"published own renamed", user, func(f *models.Family, _ Outside) { f.Children[0].Mine, f.Children[0].Owner = true, true },
			planOps{opRename(tPub)}, []string{"change 10 request"}},
		{"published deleted", user, nil, planOps{opDelete(tPub)}, []string{"delete 10 request"}},
		{"published moved under a new one", user, nil, planOps{opMove(tPub, toKey("a")), opAdd("a", toID(tHead))},
			[]string{"add a request public/pending", "change 10 request"}},

		{"own private renamed", user, nil, planOps{opRename(tPrivate)}, []string{"change 11 direct"}},
		{"own private moved under a new one", user, nil, planOps{opAdd("a", toID(tHead)), opMove(tPrivate, toKey("a"))},
			[]string{"add a request public/pending", "change 11 direct"}},
		{"own private moved under one of the request", user, nil, planOps{opMove(tPrivate, toID(tNew))}, []string{"change 11 direct"}},

		{"own pending renamed", user, nil, planOps{opRename(tPending)}, []string{"change 12 direct"}},
		{"own pending moved", user, nil, planOps{opMove(tPending, toID(tWife))}, []string{"change 12 direct"}},
		{"own pending moved under a new one", user, nil, planOps{opAdd("a", toID(tHead)), opMove(tPending, toKey("a"))},
			[]string{"add a request public/pending", "change 12 readd"}},
		{"own pending moved under one of the request", user, nil, planOps{opMove(tPending, toID(tNew))}, []string{"change 12 readd"}},
		{"own pending moved under a resubmitted one", user, nil, planOps{opMove(tPending, toID(tRejected)), opRename(tRejected)},
			[]string{"change 13 readd", "change 12 readd"}},
		{"new child of the open request renamed", user, nil, planOps{opRename(tNew)}, []string{"change 14 direct"}},
		{"new child of the open request moved out", user, nil, planOps{opMove(tNew, toID(tPub))}, []string{"change 14 direct"}},
		{"new child of the open request moved under a newer one", user, nil, planOps{opAdd("a", toID(tHead)), opMove(tNew, toKey("a"))},
			[]string{"add a request public/pending", "change 14 readd"}},
		{"an editor renames", user, nil, planOps{opRename(tEdited)}, []string{"change 15 direct"}},

		{"own rejected renamed", user, nil, planOps{opRename(tRejected)}, []string{"change 13 readd"}},
		{"own rejected as it was", user, nil, planOps{{Op: "change", ID: tRejected}}, []string{"change 13 readd"}},

		{"own private deleted", user, nil, planOps{opDelete(tPrivate)}, []string{"delete 11 direct"}},
		{"own pending deleted", user, nil, planOps{opDelete(tPending)}, []string{"delete 12 direct"}},
		{"own rejected deleted", user, nil, planOps{opDelete(tRejected)}, []string{"delete 13 direct"}},
		{"once public deleted", user, nil, planOps{opDelete(tHidden)}, []string{"delete 16 request"}},
		{"once public deleted by an editor", user, func(f *models.Family, _ Outside) { f.Children[6].Owner = false },
			planOps{opDelete(tHidden)}, []string{"delete 16 request"}},
		{"deleted only after a published child has left", user,
			func(f *models.Family, out Outside) { out[50] = testMember(50, tPending, "public", "published") },
			planOps{opMove(50, toID(tHead)), opDelete(tPending)}, []string{"change 50 request", "delete 12 request"}},
		{"deleted only after a published child is", user,
			func(f *models.Family, out Outside) { out[50] = testMember(50, tPending, "public", "published") },
			planOps{opDelete(tPending), opDelete(50)}, []string{"delete 50 request", "delete 12 request"}},

		{"order with a published one", user, func(f *models.Family, _ Outside) {
			f.Children, f.Wives, f.Head.ChildrenCount = f.Children[:2], nil, 2
		}, planOps{opOrder(toID(tHead), *toID(tPrivate), *toID(tPub))}, []string{"order 1 request"}},
		{"order of own ones", user, ownPair,
			planOps{opOrder(toID(tHead), *toID(tPending), *toID(tPrivate))}, []string{"order 1 direct"}},
		{"order with a new one", user, ownPair,
			planOps{opOrder(toID(tHead), *toID(tPending), *toKey("a"), *toID(tPrivate)), opAdd("a", toID(tHead))},
			[]string{"add a request public/pending", "order 1 direct"}},
		{"order after a move and a deletion", user, ownPair,
			planOps{opOrder(toKey("a"), *toID(tPending)), opAdd("a", toID(tHead)), opMove(tPending, toKey("a")), opDelete(tPrivate), opOrder(toID(tHead), *toKey("a"))},
			[]string{"add a request public/pending", "change 12 readd", "order a direct", "order 1 direct", "delete 11 direct"}},

		{"order while a published one waits to be deleted", user, func(f *models.Family, _ Outside) {
			f.Children, f.Wives, f.Head.ChildrenCount = f.Children[:3], nil, 3
		}, planOps{opDelete(tPub), opOrder(toID(tHead), *toID(tPending), *toID(tPrivate))}, []string{"order 1 request", "delete 10 request"}},
		{"order while a published one waits to move", user, func(f *models.Family, _ Outside) {
			f.Children, f.Wives, f.Head.ChildrenCount = f.Children[:3], nil, 3
		}, planOps{opMove(tPub, toID(tOutside)), opOrder(toID(tHead), *toID(tPending), *toID(tPrivate))}, []string{"change 10 request", "order 1 request"}},

		{"nothing new", user, nil, planOps{
			{Op: "change", ID: tPub}, {Op: "change", ID: tPrivate, Name: strp(" P11 ")}, opGender(tPending, "m"), opMove(tNew, toID(tHead)),
		}, []string{}},
		{"nothing new, staff", staff, nil, planOps{opMove(tPub, toID(tHead)), opGender(tWife, "f")}, []string{}},

		{"staff", staff, nil, planOps{
			opAdd("a", toID(tHead)), opAddPrivate("b", toKey("a")), opRename(tPub), opMove(tPending, toKey("a")), opRename(tRejected),
			opDelete(tPrivate), opDelete(tEdited), opDelete(tHidden), opOrder(toKey("a"), *toKey("b"), *toID(tPending)),
		}, []string{
			"add a direct public/published", "add b direct private/published", "change 10 direct", "change 12 direct", "change 13 direct",
			"order a direct", "delete 16 direct", "delete 15 direct", "delete 11 direct",
		}},
		{"staff order around someone's request", staff, func(f *models.Family, _ Outside) {
			f.Children, f.Wives, f.Head.ChildrenCount = f.Children[7:8], nil, 1
		}, planOps{opAdd("a", toID(tHead)), opOrder(toID(tHead), *toID(tForeign), *toKey("a"))},
			[]string{"add a direct public/published", "order 1 direct"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f, out := testFamily()
			if c.setup != nil {
				c.setup(f, out)
			}
			checkPlan(t, f, out, c.ops, c.who, c.want...)
		})
	}
}

func TestPlanFamily_Refuses(t *testing.T) {
	user, staff := Actor{UserID: 7}, Actor{UserID: 9, Staff: true}
	id := func(n int) models.Ref { return models.Ref{ID: n} }
	key := func(k string) models.Ref { return models.Ref{Key: k} }
	named := func(op models.FamilyChange, name *string) models.FamilyChange { op.Name = name; return op }
	withGender := func(op models.FamilyChange, g string) models.FamilyChange { op.Gender = &g; return op }
	privateHead := func(f *models.Family, _ Outside) { f.Head = ownMember(tHead, 0, "private", "published") }
	onlyPair := func(f *models.Family, _ Outside) {
		f.Children, f.Wives, f.Head.ChildrenCount = f.Children[:2], nil, 2
	}
	// A wife of the person, seen by the caller.
	wifeOf := func(id, husband int, access, status string) models.FamilyMember {
		w := ownMember(id, husband, access, status)
		w.Kind, w.Gender = KindWife, "f"
		return w
	}

	cases := []struct {
		name  string
		who   Actor
		setup func(*models.Family, Outside)
		ops   planOps
		code  string
		ref   models.Ref
	}{
		{"no name", user, nil, planOps{named(opAdd("a", toID(tHead)), nil)}, "name_required", key("a")},
		{"blank name", user, nil, planOps{named(opRename(tPub), strp("  "))}, "name_required", id(tPub)},
		{"long name", user, nil, planOps{named(opRename(tPub), strp(strings.Repeat("ә", 256)))}, "name_too_long", id(tPub)},

		{"unknown person", user, nil, planOps{opRename(999)}, "bad_ref", id(999)},
		{"unknown deleted", user, nil, planOps{opDelete(999)}, "bad_ref", id(999)},
		{"unknown parent", user, nil, planOps{opMove(tPub, toID(999))}, "bad_ref", id(tPub)},
		{"unknown parent of a pending one", user, nil, planOps{opMove(tPending, toID(999))}, "bad_ref", id(tPending)},
		{"unknown key", user, nil, planOps{opAdd("a", toKey("b"))}, "bad_ref", key("a")},
		{"no parent", user, nil, planOps{opAdd("a", nil)}, "bad_ref", key("a")},
		{"parent with id and key", user, nil, planOps{opAdd("a", &models.Ref{ID: tHead, Key: "a"})}, "bad_ref", key("a")},
		{"no key", user, nil, planOps{opAdd("", toID(tHead))}, "bad_ref", models.Ref{}},
		{"same key twice", user, nil, planOps{opAdd("a", toID(tHead)), opAdd("a", toID(tWife))}, "bad_ref", key("a")},
		{"changed and deleted", user, nil, planOps{opRename(tPub), opDelete(tPub)}, "bad_ref", id(tPub)},
		{"order of an unknown one", user, nil, planOps{opOrder(toID(999))}, "bad_ref", id(999)},
		{"order of nobody", user, nil, planOps{opOrder(nil)}, "bad_ref", models.Ref{}},
		{"order with an unknown one", user, onlyPair, planOps{opOrder(toID(tHead), id(tPub), id(tPrivate), id(999))}, "bad_ref", id(tHead)},

		{"unknown op", user, nil, planOps{{Op: "publish", ID: tPub}}, "bad_change", id(tPub)},
		{"unknown kind", user, nil, planOps{{Op: "add", Key: "a", Parent: toID(tHead), Name: strp("x"), Kind: "dog"}}, "bad_change", key("a")},
		{"unknown gender", user, nil, planOps{opGender(tPub, "x")}, "bad_change", id(tPub)},
		{"male wife", user, nil, planOps{withGender(opAddWife("a", toID(tHead)), "m")}, "bad_change", key("a")},

		{"read only", user, nil, planOps{opRename(tForeign)}, "locked", id(tForeign)},
		{"read only deleted", user, nil, planOps{opDelete(tForeign)}, "locked", id(tForeign)},
		{"someone's request, staff", staff, nil, planOps{opDelete(tForeign)}, "locked", id(tForeign)},
		{"child of a read only one", staff, nil, planOps{opAdd("a", toID(tForeign))}, "locked", key("a")},
		{"order of a read only one", staff, nil, planOps{opOrder(toID(tForeign))}, "locked", id(tForeign)},

		{"an editor deletes", user, nil, planOps{opDelete(tEdited)}, "not_owner", id(tEdited)},

		{"has children", user, nil, planOps{opDelete(tParent)}, "has_children", id(tParent)},
		{"one of two children moved", user, nil, planOps{opMove(30, toID(tPub)), opDelete(tParent)}, "has_children", id(tParent)},
		{"children nobody told of", user, func(_ *models.Family, out Outside) { delete(out, 31) },
			planOps{opMove(30, toID(tPub)), opDelete(tParent)}, "has_children", id(tParent)},
		{"has children, staff", staff, nil, planOps{opDelete(tParent)}, "has_children", id(tParent)},
		{"a child renamed, not moved", user, nil, planOps{opDelete(tParent), opRename(30), opDelete(31)}, "has_children", id(tParent)},

		{"new under a deleted one", user, nil, planOps{opDelete(tPub), opAdd("a", toID(tPub))}, "deleted_parent", key("a")},
		{"moved under a deleted one", user, nil, planOps{opMove(tPending, toID(tPub)), opDelete(tPub)}, "deleted_parent", id(tPending)},
		{"order of a deleted one", user, nil, planOps{opDelete(tPub), opOrder(toID(tPub))}, "deleted_parent", id(tPub)},

		{"wife of a daughter", user, nil, planOps{withGender(opAdd("d", toID(tHead)), "f"), opAddWife("a", toKey("d"))}, "wife_needs_husband", key("a")},
		{"wife of a wife", user, nil, planOps{opAddWife("a", toID(tWife))}, "wife_needs_husband", key("a")},
		{"wife moved to a wife", user, func(f *models.Family, _ Outside) { f.Wives = append(f.Wives, wifeOf(3, tHead, "public", "pending")) },
			planOps{opMove(3, toID(tWife))}, "wife_needs_husband", id(3)},
		{"wife of one who is to become a son only later", user, func(f *models.Family, _ Outside) { f.Children[0].Gender = "f" },
			planOps{opGender(tPub, "m"), opAddWife("a", toID(tPub))}, "wife_needs_husband", key("a")},
		{"a new wife has wives", user, nil, planOps{opAddWife("a", toID(tHead)), opAddWife("b", toKey("a"))}, "wife_has_wives", key("a")},

		{"husband turned into a daughter", user, nil, planOps{opGender(tHead, "f")}, "husband_must_be_male", id(tHead)},
		{"husband outside the list", user, func(_ *models.Family, out Outside) { out[50] = wifeOf(50, tPending, "public", "pending") },
			planOps{opGender(tPending, "f")}, "husband_must_be_male", id(tPending)},
		{"his wife leaves only later", user, func(_ *models.Family, out Outside) { out[50] = wifeOf(50, tPending, "public", "published") },
			planOps{opMove(50, toID(tHead)), opGender(tPending, "f")}, "husband_must_be_male", id(tPending)},

		{"public under a private one", user, privateHead, planOps{opAdd("a", toID(tHead))}, "private_only", key("a")},
		{"public moved under a private one", user, nil, planOps{opMove(tPub, toID(tPrivate))}, "private_only", id(tPub)},
		{"pending moved under a new private one", user, nil, planOps{opMove(tPending, toKey("a")), opAddPrivate("a", toID(tHead))}, "private_only", id(tPending)},
		{"public under a private one, staff", staff, privateHead, planOps{opAdd("a", toID(tHead))}, "private_only", key("a")},

		{"public under the wife of a private one", user, privateHead, planOps{opAdd("a", toID(tWife))}, "private_only", key("a")},
		{"moved under the wife of a private one", user, privateHead, planOps{opMove(tOutside, toID(tWife))}, "private_only", id(tOutside)},
		{"public under the wife of a private one, staff", staff, privateHead, planOps{opAdd("a", toID(tWife))}, "private_only", key("a")},
		{"resubmitted under a private one", user, privateHead, planOps{opRename(tRejected)}, "private_only", id(tRejected)},
		{"resubmitted under the wife of a private one", user, func(f *models.Family, out Outside) {
			privateHead(f, out)
			out[50] = ownMember(50, tWife, "public", "rejected")
		}, planOps{opRename(50)}, "private_only", id(50)},

		{"under itself", user, nil, planOps{opMove(tPub, toID(tPub))}, "parent_is_descendant", id(tPub)},
		{"under a child", user, nil, planOps{opMove(tHead, toID(tPub))}, "parent_is_descendant", id(tHead)},
		{"under each other", user, nil, planOps{opMove(tPub, toID(tParent)), opMove(tParent, toID(tPub))}, "parent_is_descendant", id(tPub)},
		{"new ones under each other", user, nil, planOps{opAdd("a", toKey("b")), opAdd("b", toKey("a"))}, "parent_is_descendant", key("a")},
		{"a descendant who leaves only later", user, func(_ *models.Family, out Outside) { out[50] = testMember(50, tPending, "public", "published") },
			planOps{opMove(50, toID(tHead)), opMove(tPending, toID(50))}, "parent_is_descendant", id(tPending)},

		{"new under a rejected one", user, nil, planOps{opAdd("a", toID(tRejected))}, "parent_rejected", key("a")},
		{"moved under a rejected one", user, nil, planOps{opMove(tPub, toID(tRejected))}, "parent_rejected", id(tPub)},
		{"moved under the wife of a rejected one", user, func(f *models.Family, _ Outside) { f.Head = ownMember(tHead, 0, "public", "rejected") },
			planOps{opMove(tOutside, toID(tWife))}, "parent_rejected", id(tOutside)},
		{"resubmitted without the rejected parent", user, func(_ *models.Family, out Outside) { out[50] = ownMember(50, tRejected, "public", "rejected") },
			planOps{opRename(50)}, "parent_rejected", id(50)},

		{"order without one", user, onlyPair, planOps{opOrder(toID(tHead), id(tPub))}, "bad_order", id(tHead)},
		{"order with one twice", user, onlyPair, planOps{opOrder(toID(tHead), id(tPub), id(tPub))}, "bad_order", id(tHead)},
		{"order with another's child", user, onlyPair, planOps{opOrder(toID(tHead), id(tPub), id(tPrivate), id(30))}, "bad_order", id(tHead)},
		{"order without the new one", user, onlyPair, planOps{opOrder(toID(tHead), id(tPub), id(tPrivate)), opAdd("a", toID(tHead))}, "bad_order", id(tHead)},
		{"order with a deleted one", user, onlyPair, planOps{opOrder(toID(tHead), id(tPub), id(tPrivate)), opDelete(tPrivate)}, "bad_order", id(tHead)},
		{"order given twice", user, onlyPair, planOps{opOrder(toID(tHead), id(tPub), id(tPrivate)), opOrder(toID(tHead), id(tPrivate), id(tPub))}, "bad_order", id(tHead)},
		{"order of children nobody told of", user, func(_ *models.Family, out Outside) { delete(out, 31) },
			planOps{opOrder(toID(tParent), id(30))}, "bad_order", id(tParent)},

		{"the first of two errors", user, nil, planOps{opAdd("a", toID(tRejected)), opRename(999)}, "parent_rejected", key("a")},
		{"the error of another row does not come first", user, nil,
			planOps{opDelete(tParent), opMove(30, toID(999)), opDelete(31)}, "bad_ref", id(30)},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f, out := testFamily()
			if c.setup != nil {
				c.setup(f, out)
			}
			checkRefused(t, f, out, c.ops, c.who, c.code, c.ref)
		})
	}
}

func TestPlanFamily_DeletesAfterTheChildren(t *testing.T) {
	user := Actor{UserID: 7}
	t.Run("both moved", func(t *testing.T) {
		f, out := testFamily()
		checkPlan(t, f, out, planOps{opDelete(tParent), opMove(30, toID(tPub)), opMove(31, toID(tOutside))}, user,
			"change 30 request", "change 31 request", "delete 18 request")
	})
	for _, ops := range []planOps{
		{opDelete(30), opDelete(31), opDelete(tParent)},
		{opDelete(tParent), opDelete(31), opDelete(30)},
	} {
		f, out := testFamily()
		plan, err := PlanFamily(f, out, ops, user)
		if err != nil || len(plan.Steps) != 3 {
			t.Fatalf("plan %q, %v", planLines(plan), err)
		}
		if last := plan.Steps[2].Change.ID; last != tParent {
			t.Fatalf("%d is deleted last, want the parent", last)
		}
	}
}

func TestPlanFamily_ParentsComeFirst(t *testing.T) {
	f, out := testFamily()
	checkPlan(t, f, out, planOps{opAdd("c", toKey("b")), opAdd("b", toKey("a")), opAdd("a", toID(tHead))}, Actor{UserID: 7},
		"add a request public/pending", "add b request public/pending", "add c request public/pending")

	// 18 goes under its own child 30, who leaves first.
	f, out = testFamily()
	checkPlan(t, f, out, planOps{opMove(tParent, toID(30)), opMove(30, toID(tHead))}, Actor{Staff: true},
		"change 30 direct", "change 18 direct")
	f, out = testFamily()
	checkPlan(t, f, out, planOps{opMove(tParent, toID(30)), opMove(30, toID(tHead))}, Actor{UserID: 7},
		"change 30 request", "change 18 request")

	// What is done at once does not wait for what is not.
	f, out = testFamily()
	checkPlan(t, f, out, planOps{opMove(tPub, toID(tPending)), opMove(tPending, toID(tWife))}, Actor{UserID: 7},
		"change 12 direct", "change 10 request")
}

func TestPlanFamily_RejectedHeadGoesAlong(t *testing.T) {
	user := Actor{UserID: 7}
	rejected := func() *models.Family {
		wife := ownMember(tWife, tHead, "public", "pending")
		wife.Kind, wife.Gender = KindWife, "f"
		return &models.Family{Head: ownMember(tHead, 0, "public", "rejected"), Wives: []models.FamilyMember{wife}}
	}
	t.Run("with a public child", func(t *testing.T) {
		plan := checkPlan(t, rejected(), nil, planOps{opAdd("a", toID(tHead))}, user, "change 1 readd", "add a request public/pending")
		if c := plan.Steps[0].Change; c.Name != nil || c.Parent != nil || c.Gender != nil {
			t.Fatalf("the head is changed: %+v", c)
		}
	})
	for _, c := range []struct{ access, status, code string }{
		{"public", "rejected", "parent_rejected"},
		{"private", "published", "private_only"},
	} {
		t.Run("refused as if it were asked for: "+c.code, func(t *testing.T) {
			f, father := rejected(), 60
			f.Head.ParentID = &father
			out := Outside{father: ownMember(father, 0, c.access, c.status)}
			for _, ops := range []planOps{{opAdd("a", toID(tHead))}, {opAdd("a", toID(tHead)), opRename(tHead)}} {
				checkRefused(t, f, out, ops, user, c.code, models.Ref{ID: tHead})
			}
		})
	}
	t.Run("a faulty row is named first", func(t *testing.T) {
		f, father := rejected(), 60
		f.Head.ParentID = &father
		out := Outside{father: ownMember(father, 0, "public", "rejected")}
		checkRefused(t, f, out, planOps{opAdd("a", toID(tHead)), opRename(999)}, user, "bad_ref", models.Ref{ID: 999})
	})
	t.Run("with a child of his wife", func(t *testing.T) {
		checkPlan(t, rejected(), nil, planOps{opAdd("a", toID(tWife))}, user, "change 1 readd", "add a request public/pending")
	})
	t.Run("not twice", func(t *testing.T) {
		plan := checkPlan(t, rejected(), nil, planOps{opAdd("a", toID(tHead)), opRename(tHead)}, user,
			"add a request public/pending", "change 1 readd")
		if plan.Steps[1].Change.Name == nil {
			t.Fatal("the new name of the head is lost")
		}
	})
	t.Run("not with a private child", func(t *testing.T) {
		checkPlan(t, rejected(), nil, planOps{opAddPrivate("a", toID(tHead))}, user, "add a direct private/published")
	})
	t.Run("not without a new one", func(t *testing.T) {
		checkPlan(t, rejected(), nil, planOps{opRename(tWife)}, user, "change 2 direct")
	})
}

func TestPlanFamily_Normalizes(t *testing.T) {
	user := Actor{UserID: 7}
	f, out := testFamily()
	given := planOps{opAdd("a", toID(tHead)), opAddWife("w", toID(tHead)), opRename(tPub)}
	given[0].Name = strp("  Ерболат ")
	given[2].Name = strp("\tАхмет\n")
	given[2].Parent = toID(tHead) // where the person already is
	plan := checkPlan(t, f, out, given, user, "add a request public/pending", "add w request public/pending", "change 10 request")
	son, wife, renamed := plan.Steps[0].Change, plan.Steps[1].Change, plan.Steps[2].Change
	if *son.Name != "Ерболат" || son.Kind != KindPerson || *son.Gender != "m" {
		t.Fatalf("son %q %q %q", *son.Name, son.Kind, *son.Gender)
	}
	if wife.Kind != KindWife || *wife.Gender != "f" {
		t.Fatalf("wife %q %q", wife.Kind, *wife.Gender)
	}
	if *renamed.Name != "Ахмет" || renamed.Gender != nil || renamed.Parent != nil {
		t.Fatalf("renamed %+v", renamed)
	}
	if *given[0].Name != "  Ерболат " || given[0].Gender != nil || given[2].Parent == nil {
		t.Fatal("the caller's changes were altered")
	}

	long := planOps{opAdd("a", toID(tHead))}
	long[0].Name = strp(" " + strings.Repeat("ұ", 255) + " ")
	checkPlan(t, f, out, long, user, "add a request public/pending")
	long[0].Name = strp(strings.Repeat("ұ", 256))
	checkRefused(t, f, out, long, user, "name_too_long", models.Ref{Key: "a"})

	many := planOps{}
	for i := 0; i < 300; i++ {
		many = append(many, opAdd(fmt.Sprint("k", i), toID(tHead)))
	}
	if plan, err := PlanFamily(f, out, many, user); err != nil || len(plan.Steps) != 300 {
		t.Fatalf("300 changes: %d steps, %v", len(plan.Steps), err)
	}
	checkRefused(t, f, out, append(many, opRename(tPub)), user, "too_many", models.Ref{})
}

// A field that the operation does not have must not reach the executor.
func TestPlanFamily_DropsForeignFields(t *testing.T) {
	f, out := testFamily()
	f.Children, f.Wives, f.Head.ChildrenCount = f.Children[:2], nil, 2
	full := func(op string) models.FamilyChange {
		return models.FamilyChange{Op: op, ID: tPub, Key: "a", Parent: toID(tHead), Name: strp("Ер"), Gender: strp("f"),
			Kind: KindPerson, Private: true, Children: []models.Ref{{ID: tPrivate}, {Key: "a"}}}
	}
	remove := full("delete")
	remove.ID = tPrivate
	order := full("order")
	order.Children = []models.Ref{{ID: tPub}, {Key: "a"}}
	plan, err := PlanFamily(f, out, planOps{full("add"), full("change"), remove, order}, Actor{Staff: true})
	if err != nil {
		t.Fatal(err)
	}
	want := planOps{
		{Op: "add", Key: "a", Parent: toID(tHead), Name: strp("Ер"), Gender: strp("f"), Kind: KindPerson, Private: true},
		{Op: "change", ID: tPub, Name: strp("Ер"), Gender: strp("f")},
		{Op: "order", Parent: toID(tHead), Children: order.Children},
		{Op: "delete", ID: tPrivate},
	}
	for i, step := range plan.Steps {
		if !reflect.DeepEqual(step.Change, want[i]) {
			t.Errorf("step %d\n got %+v\nwant %+v", i, step.Change, want[i])
		}
	}
	if len(plan.Steps) != len(want) {
		t.Fatalf("steps %q", planLines(plan))
	}
}
