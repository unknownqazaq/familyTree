package repository

import "fmt"

// Viewer describes whose visibility rules apply to a read.
type Viewer struct {
	UserID int
	All    bool
}

func PublicViewer() Viewer     { return Viewer{} }
func UserViewer(id int) Viewer { return Viewer{UserID: id} }
func AllViewer() Viewer        { return Viewer{All: true} }

// ViewerFor maps a caller to a Viewer: admin/staff see everything,
// authenticated users see public plus their own/edited, anonymous see public.
func ViewerFor(userID int, role string) Viewer {
	if role == "admin" || role == "staff" {
		return AllViewer()
	}
	if userID > 0 {
		return UserViewer(userID)
	}
	return PublicViewer()
}

// VisibleCond returns a SQL boolean for table alias a, using placeholder $n for
// the user id. "TRUE" when All; the public predicate when UserID==0. Callers
// append v.UserID to args only when usesArg is true.
func (v Viewer) VisibleCond(a string, n int) (cond string, usesArg bool) {
	if v.All {
		return "TRUE", false
	}
	pub := fmt.Sprintf("(%[1]s.access = 'public' AND %[1]s.status = 'published')", a)
	if v.UserID == 0 {
		return pub, false
	}
	return fmt.Sprintf("(%[1]s OR %[2]s.created_by = $%[3]d OR %[2]s.id IN (SELECT person_id FROM person_editors WHERE user_id = $%[3]d))", pub, a, n), true
}
