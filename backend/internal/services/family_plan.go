package services

import (
	"slices"
	"strings"
	"unicode/utf8"

	"family-tree/internal/models"
)

const (
	maxFamilyChanges = 300
	maxNameLen       = 255
)

// Actor is who saves a family. Staff need no moderation.
type Actor struct {
	UserID int
	Staff  bool
}

// Outside are people the caller sees who are not in the family. A rule about
// someone missing here goes unnoticed, so it must hold:
//   - everyone the changes refer to, and the husbands of the wives among them;
//   - the parents of all resubmitted people, the rejected head included, and
//     the husbands of the mothers among them;
//   - the children of the people being deleted, of those whose gender becomes
//     "f" and of those whose children are put in order.
type Outside map[int]models.FamilyMember

// FamilyError refuses a whole save. Ref is the person whose row is at fault.
type FamilyError struct {
	Code string
	Ref  models.Ref
}

func (e *FamilyError) Error() string { return e.Code }

// PlanFamily decides what each change of a family does: applied at once, sent
// to the moderators, or refused together with all the others. It knows only
// people the caller sees and says nothing of the rest; the database checks those.
func PlanFamily(f *models.Family, out Outside, ops []models.FamilyChange, who Actor) (models.FamilyPlan, error) {
	if len(ops) > maxFamilyChanges {
		return models.FamilyPlan{}, &FamilyError{Code: "too_many"}
	}
	s := newFamilySave(f, out, who)
	// The rules are about the family as all the changes leave it, so a change is
	// checked only after every one is taken in, a faulty one included.
	nodes := make([]*node, len(ops))
	codes := make([]string, len(ops))
	for i, op := range ops {
		nodes[i], codes[i] = s.take(op)
	}
	head := s.resubmitHead(f.Head.ID, nodes)
	for _, n := range append(nodes, head) {
		if n != nil {
			s.decide(n)
		}
	}
	ordered := map[models.Ref]bool{}
	for i, op := range ops {
		code := codes[i]
		switch {
		case code != "":
		case op.Op == "order":
			code = s.checkOrder(op, ordered)
		default:
			code = s.check(nodes[i])
		}
		if code != "" {
			return models.FamilyPlan{}, &FamilyError{Code: code, Ref: rowOf(op)}
		}
	}
	if head != nil {
		if code := s.check(head); code != "" {
			return models.FamilyPlan{}, &FamilyError{Code: code, Ref: head.ref}
		}
	}
	return models.FamilyPlan{Steps: s.steps(ops, nodes, head)}, nil
}

func rowOf(op models.FamilyChange) models.Ref {
	switch {
	case op.Op == "add":
		return models.Ref{Key: op.Key}
	case op.Op != "order":
		return models.Ref{ID: op.ID}
	case op.Parent != nil:
		return *op.Parent
	}
	return models.Ref{}
}

// node is a person of the save. The embedded record is the one before it.
type node struct {
	models.FamilyMember
	ref       models.Ref
	added     bool
	was, next state
	op        *models.FamilyChange // what the save does to the person, if anything
	mode      string
}

// state is what the changes can alter and the rules look at.
type state struct {
	parent models.Ref
	gender string
	gone   bool
}

// waits: the change is not applied before a moderator agrees. A new person is
// created at once all the same.
func (n *node) waits() bool { return n.mode == models.ModeRequest && !n.added }

func (n *node) moved() bool  { return !n.added && n.next.parent != n.was.parent }
func (n *node) placed() bool { return n.added || n.moved() }

// same: the change changes nothing. For a rejected person it still means to
// submit them again.
func (n *node) same() bool {
	return !n.added && n.next == n.was && n.Status != StatusRejected &&
		(n.op.Name == nil || *n.op.Name == strings.TrimSpace(n.Name))
}

func (n *node) published() bool { return n.Access == AccessPublic && n.Status == StatusPublished }

// before, after and meanwhile are the states to ask about: before the save,
// with everything done, and until the moderators answer.
func before(n *node) state { return n.was }
func after(n *node) state  { return n.next }
func meanwhile(n *node) state {
	if n.waits() {
		return n.was
	}
	return n.next
}

type familySave struct {
	who    Actor
	people map[models.Ref]*node
}

func newFamilySave(f *models.Family, out Outside, who Actor) *familySave {
	s := &familySave{who: who, people: map[models.Ref]*node{}}
	for _, m := range out {
		s.know(m)
	}
	for _, m := range f.Wives {
		s.know(m)
	}
	for _, m := range f.Children {
		s.know(m)
	}
	s.know(f.Head)
	return s
}

func (s *familySave) know(m models.FamilyMember) {
	n := &node{FamilyMember: m, ref: models.Ref{ID: m.ID}}
	n.was.gender = m.Gender
	if m.ParentID != nil {
		n.was.parent.ID = *m.ParentID
	}
	n.next = n.was
	s.people[n.ref] = n
}

// ownFields drops what does not belong to the operation, so that nobody later
// acts on a stray value of the client.
func ownFields(op models.FamilyChange) models.FamilyChange {
	switch op.Op {
	case "add":
		op.ID, op.Children = 0, nil
		return op
	case "change":
		return models.FamilyChange{Op: op.Op, ID: op.ID, Parent: op.Parent, Name: op.Name, Gender: op.Gender}
	case "delete":
		return models.FamilyChange{Op: op.Op, ID: op.ID}
	case "order":
		return models.FamilyChange{Op: op.Op, Parent: op.Parent, Children: op.Children}
	}
	return op
}

// take normalizes a change and notes what it leaves behind.
func (s *familySave) take(op models.FamilyChange) (*node, string) {
	op = ownFields(op)
	var n *node
	switch op.Op {
	case "order":
		return nil, ""
	case "add":
		ref := models.Ref{Key: op.Key}
		if op.Key == "" || s.people[ref] != nil {
			return nil, "bad_ref"
		}
		if op.Kind == "" {
			op.Kind = KindPerson
		}
		n = &node{ref: ref, added: true}
		n.Kind, n.Access, n.Status = op.Kind, AccessPublic, StatusPending
		if op.Private {
			n.Access = AccessPrivate
		}
		if op.Private || s.who.Staff {
			n.Status = StatusPublished
		}
		s.people[ref] = n
	case "change", "delete":
		n = s.people[models.Ref{ID: op.ID}]
		if n == nil || n.op != nil {
			return nil, "bad_ref"
		}
	default:
		return nil, "bad_change"
	}
	n.op = &op
	if op.Op == "delete" {
		n.next.gone = true
		return n, ""
	}

	if op.Parent != nil {
		n.next.parent = *op.Parent
	}
	if !n.placed() {
		op.Parent = nil
	}
	if n.added && n.Kind != KindPerson && n.Kind != KindWife {
		return n, "bad_change"
	}
	if n.added || op.Gender != nil {
		asked := ""
		if op.Gender != nil {
			asked = *op.Gender
		}
		gender, err := resolveGender(n.Kind, asked, n.Gender)
		if err != nil {
			return n, "bad_change"
		}
		n.next.gender = gender
		op.Gender = &gender
	}
	if n.added || op.Name != nil {
		name := ""
		if op.Name != nil {
			name = strings.TrimSpace(*op.Name)
		}
		if name == "" {
			return n, "name_required"
		}
		if utf8.RuneCountInString(name) > maxNameLen {
			return n, "name_too_long"
		}
		op.Name = &name
	}
	return n, ""
}

// resubmitHead submits the author's rejected head again when someone new is
// put under them: nobody could accept the child alone. Nil if there is no need.
func (s *familySave) resubmitHead(id int, nodes []*node) *node {
	head := s.people[models.Ref{ID: id}]
	if s.who.Staff || head.op != nil || !head.Mine || head.Access != AccessPublic || head.Status != StatusRejected {
		return nil
	}
	for _, n := range nodes {
		if n != nil && n.added && n.Access == AccessPublic && s.under(n, head, after) {
			head.op = &models.FamilyChange{Op: "change", ID: id}
			return head
		}
	}
	return nil
}

// decide returns the mode of a changed person.
func (s *familySave) decide(n *node) string {
	if n.mode != "" {
		return n.mode
	}
	n.mode = models.ModeDirect // set first: in a cycle the question comes back here
	switch {
	case s.who.Staff:
	case n.next.gone:
		if n.published() || n.WasPublic || s.childLeavesLater(n) {
			n.mode = models.ModeRequest
		}
	case n.added:
		if n.Access == AccessPublic {
			n.mode = models.ModeRequest
		}
	case n.published():
		n.mode = models.ModeRequest
	case n.Access == AccessPrivate: // never part of a request
	case n.Status == StatusRejected:
		n.mode = models.ModeReadd
	case n.moved() && s.inRequest(s.people[n.next.parent]):
		n.mode = models.ModeReadd
	}
	return n.mode
}

// inRequest: the person is in the author's request once the save is done.
func (s *familySave) inRequest(n *node) bool {
	if n == nil {
		return false
	}
	return n.InRequest || n.added && n.Access == AccessPublic || n.op != nil && s.decide(n) == models.ModeReadd
}

// childLeavesLater: a child moves away or is deleted only when a moderator
// agrees. Deleted at once, the parent would leave that child without a father.
func (s *familySave) childLeavesLater(parent *node) bool {
	for _, n := range s.people {
		if n.op != nil && !n.added && n.was.parent == parent.ref && (n.next.gone || n.moved()) && s.decide(n) == models.ModeRequest {
			return true
		}
	}
	return false
}

// locked: the caller may only look at the person.
func (s *familySave) locked(n *node) bool {
	return n.Locked || !s.who.Staff && !n.added && !n.Mine && !n.published()
}

func (s *familySave) check(n *node) string {
	if s.locked(n) {
		return "locked"
	}
	if n.next.gone {
		return s.checkDelete(n)
	}
	parent := s.people[n.next.parent]
	if n.placed() {
		switch {
		case parent == nil:
			return "bad_ref"
		case parent.next.gone:
			return "deleted_parent"
		case s.locked(parent):
			return "locked"
		}
	}
	if n.Access == AccessPublic && parent != nil && (n.placed() || n.mode == models.ModeReadd) {
		if code := s.checkPublicUnder(parent); code != "" {
			return code
		}
	}
	if n.placed() && (s.under(n, n, after) || !n.waits() && s.under(n, n, meanwhile)) {
		return "parent_is_descendant"
	}
	if n.Kind == KindWife {
		if n.placed() && (!canHaveWives(parent, after) || !n.waits() && !canHaveWives(parent, meanwhile)) {
			return "wife_needs_husband"
		}
		if s.hasWife(n, after, func(w *node) bool { return n.placed() || w.placed() }) {
			return "wife_has_wives"
		}
		return ""
	}
	if !n.added && n.was.gender != "f" && n.next.gender == "f" {
		anyWife := func(*node) bool { return true }
		if s.hasWife(n, after, anyWife) || !n.waits() && s.hasWife(n, meanwhile, anyWife) {
			return "husband_must_be_male"
		}
	}
	return ""
}

// checkPublicUnder: a public person can be put under the parent. The children of
// a wife are of her husband's family, so he counts as well.
func (s *familySave) checkPublicUnder(parent *node) string {
	family := []*node{parent}
	if husband := s.people[parent.next.parent]; parent.Kind == KindWife && husband != nil {
		family = append(family, husband)
	}
	for _, p := range family {
		if p.Access == AccessPrivate {
			return "private_only"
		}
		if p.Status == StatusRejected && p.mode != models.ModeReadd {
			return "parent_rejected"
		}
	}
	return ""
}

func (s *familySave) checkDelete(n *node) string {
	if !s.who.Staff && !n.Owner && !n.published() && !n.WasPublic {
		return "not_owner"
	}
	if s.unknownChildren(n) {
		return "has_children"
	}
	for _, c := range s.people {
		// Someone put here by this save is a fault of their own row.
		if !c.placed() && !c.next.gone && c.next.parent == n.ref {
			return "has_children"
		}
	}
	return ""
}

// unknownChildren: the caller sees more children than were handed over.
func (s *familySave) unknownChildren(n *node) bool {
	known := 0
	for _, c := range s.people {
		if !c.added && c.was.parent == n.ref {
			known++
		}
	}
	return n.ChildrenCount > known
}

func canHaveWives(n *node, at func(*node) state) bool {
	return n.Kind == KindPerson && at(n).gender != "f"
}

func (s *familySave) hasWife(n *node, at func(*node) state, which func(*node) bool) bool {
	for _, w := range s.people {
		if w.Kind == KindWife && at(w).parent == n.ref && !at(w).gone && which(w) {
			return true
		}
	}
	return false
}

// under reports whether the ancestor is above the person. Asked about the
// person themselves, it finds a cycle.
func (s *familySave) under(n, ancestor *node, at func(*node) state) bool {
	seen := map[*node]bool{}
	for p := s.people[at(n).parent]; p != nil && !seen[p]; p = s.people[at(p).parent] {
		if p == ancestor {
			return true
		}
		seen[p] = true
	}
	return false
}

func (s *familySave) checkOrder(op models.FamilyChange, ordered map[models.Ref]bool) string {
	parent := s.people[rowOf(op)]
	switch {
	case parent == nil:
		return "bad_ref"
	case parent.next.gone:
		return "deleted_parent"
	case s.locked(parent):
		return "locked"
	case ordered[parent.ref], s.unknownChildren(parent):
		return "bad_order"
	}
	ordered[parent.ref] = true
	listed := map[models.Ref]bool{}
	for _, ref := range op.Children {
		c := s.people[ref]
		if c == nil {
			return "bad_ref"
		}
		if listed[ref] || c.next.gone || c.next.parent != parent.ref {
			return "bad_order"
		}
		listed[ref] = true
	}
	for _, c := range s.people {
		if c.next.parent == parent.ref && !c.next.gone && !listed[c.ref] {
			return "bad_order"
		}
	}
	return ""
}

// orderMode: everyone sees the order of published children. One who leaves the
// parent only by request is still among them until a moderator agrees.
func (s *familySave) orderMode(op models.FamilyChange) string {
	if s.who.Staff {
		return models.ModeDirect
	}
	for _, c := range s.people {
		if c.published() && (c.was.parent == *op.Parent || c.next.parent == *op.Parent) {
			return models.ModeRequest
		}
	}
	return models.ModeDirect
}

// steps puts the changes in an order that can be carried out: new people, moves
// and edits (those done at once first), the order of the children, deletions.
func (s *familySave) steps(ops []models.FamilyChange, nodes []*node, head *node) []models.PlanStep {
	steps := []models.PlanStep{}
	emit := func(list []*node) {
		for _, n := range list {
			step := models.PlanStep{Change: *n.op, Mode: n.mode}
			if n.added {
				step.Access, step.Status = n.Access, n.Status
			}
			steps = append(steps, step)
		}
	}
	if head != nil {
		emit([]*node{head})
	}
	var added, atOnce, waiting, deleted []*node
	for _, n := range nodes {
		switch {
		case n == nil || n.same():
		case n.added:
			added = append(added, n)
		case n.next.gone:
			deleted = append(deleted, n)
		case n.waits():
			waiting = append(waiting, n)
		default:
			atOnce = append(atOnce, n)
		}
	}
	emit(s.parentsFirst(added, after))
	// Whoever is above in the resulting tree moves first, or a move could make
	// a cycle on the way. Those done at once result in another tree.
	emit(s.parentsFirst(atOnce, meanwhile))
	emit(s.parentsFirst(waiting, after))
	for _, op := range ops {
		if op.Op == "order" {
			steps = append(steps, models.PlanStep{Change: ownFields(op), Mode: s.orderMode(op)})
		}
	}
	deleted = s.parentsFirst(deleted, before)
	slices.Reverse(deleted)
	emit(deleted)
	return steps
}

// parentsFirst sorts people so that each comes after those above them.
func (s *familySave) parentsFirst(list []*node, at func(*node) state) []*node {
	wanted := map[*node]bool{}
	for _, n := range list {
		wanted[n] = true
	}
	sorted := make([]*node, 0, len(list))
	seen := map[*node]bool{}
	var visit func(n *node)
	visit = func(n *node) {
		if n == nil || seen[n] {
			return
		}
		seen[n] = true
		visit(s.people[at(n).parent])
		if wanted[n] {
			sorted = append(sorted, n)
		}
	}
	for _, n := range list {
		visit(n)
	}
	return sorted
}
