package repository

import (
	"database/sql"
	"errors"
	"slices"
	"sort"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
)

// ErrBadSelection means the chosen items cannot be accepted together.
var ErrBadSelection = errors.New("bad selection")

// DecideRequest carries out the accepted items of an open request, all or
// none, and declines the others. version is that of the card the moderator
// saw: for another one, or when the request is no longer open, the answer is
// ErrFamilyChanged. The note (may be nil) is for the author.
func (r *PersonRepository) DecideRequest(id int, version string, accept []int, note *string, moderator int) (status string, err error) {
	// As in WithdrawRequest: the answer that counts is the one after the lock.
	if err := checkOpen(r.db, id); err != nil {
		return "", err
	}
	err = r.inTx(func(tx *sqlx.Tx) error {
		if _, err := tx.Exec("SELECT pg_advisory_xact_lock($1)", moveLock); err != nil {
			return err
		}
		if err := checkOpen(tx, id); err != nil {
			return err
		}
		if err := lockRequest(tx, id); err != nil {
			return err
		}
		reviews, err := loadReviews(tx, "q.id = $1", id)
		if err != nil {
			return err
		}
		if len(reviews) == 0 || reviews[0].card.Version != version {
			return ErrFamilyChanged
		}
		d := &decision{requestReview: reviews[0], tx: tx, accepted: map[int]bool{}, deleted: map[int]bool{}, note: note, moderator: moderator}
		if err := d.choose(accept); err != nil {
			return err
		}
		status, err = d.carryOut()
		return err
	})
	if err != nil {
		return "", asFamilyChanged(err)
	}
	return status, nil
}

func checkOpen(q sqlx.Queryer, id int) error {
	var status string
	err := sqlx.Get(q, &status, "SELECT status FROM change_requests WHERE id = $1", id)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNoRequest
	}
	if err == nil && status != "open" {
		return ErrFamilyChanged
	}
	return err
}

// lockRequest locks the people of the request, those they are to stand under
// with the husbands of the mothers among them, and the children that the
// items are about.
func lockRequest(tx *sqlx.Tx, id int) error {
	var people, parents []int
	if err := tx.Select(&people, `WITH named AS (
			SELECT p.id, p.parent_id FROM change_items i JOIN persons p ON p.id IN (i.person_id, (i.after->>'parent_id')::int)
			WHERE i.request_id = $1
		) SELECT id FROM named UNION SELECT parent_id FROM named WHERE parent_id IS NOT NULL`, id); err != nil {
		return err
	}
	if err := tx.Select(&parents, `SELECT i.person_id FROM change_items i WHERE i.request_id = $1 AND i.person_id IS NOT NULL
		AND (i.action IN ('delete','order') OR i.before->>'gender' <> i.after->>'gender')`, id); err != nil {
		return err
	}
	return lockPeople(tx, people, parents)
}

// decision is what a moderator makes of a request.
type decision struct {
	*requestReview
	tx        *sqlx.Tx
	accepted  map[int]bool // items
	deleted   map[int]bool // people
	note      *string
	moderator int
}

func (d *decision) isAccepted(item *models.CardItem) bool { return d.accepted[item.ID] }

// choose takes in the accepted items if they can be carried out together.
func (d *decision) choose(accept []int) error {
	for _, id := range accept {
		if d.accepted[id] {
			return ErrBadSelection
		}
		d.accepted[id] = true
	}
	found := 0
	for _, item := range d.items() {
		if !d.isAccepted(item) {
			continue
		}
		found++
		if item.Blocked != "" || slices.ContainsFunc(item.Needs, func(id int) bool { return !d.accepted[id] }) {
			return ErrBadSelection
		}
		if item.Action == "delete" {
			d.deleted[*item.PersonID] = true
		}
	}
	moves := d.moves(d.isAccepted)
	for id := range moves {
		if d.inLoop(id, moves) {
			return ErrBadSelection
		}
	}
	if found != len(accept) {
		return ErrBadSelection
	}
	return nil
}

func (d *decision) carryOut() (status string, err error) {
	switch len(d.accepted) {
	case 0:
		status = "declined"
	case len(d.card.Items):
		status = "accepted"
	default:
		status = "partial"
	}
	// Closed first: from here on its people can be decided like any others.
	if _, err := d.tx.Exec(`UPDATE change_requests SET status = $2, note = $3, decided_by = $4, decided_at = NOW(), updated_at = NOW()
		WHERE id = $1`, d.card.ID, status, d.note, d.moderator); err != nil {
		return "", err
	}
	accepted := []int{}
	for id := range d.accepted {
		accepted = append(accepted, id)
	}
	if _, err := d.tx.Exec(`UPDATE change_items SET result = CASE WHEN id = ANY($2) THEN 'accepted' ELSE 'declined' END
		WHERE request_id = $1`, d.card.ID, pq.Array(accepted)); err != nil {
		return "", err
	}
	for _, step := range []func() error{d.decideNew, d.applyChanges, d.applyOrders, d.keepLastState, d.applyDeletions} {
		if err := step(); err != nil {
			return "", err
		}
	}
	return status, nil
}

// decideNew publishes or rejects the new people. Who is to be deleted is
// neither: an accepted deletion wins, and nobody sees them on the way.
func (d *decision) decideNew() error {
	for _, item := range d.items() {
		p := d.person(item)
		if !isBrought(item) || p == nil || d.deleted[p.ID] || p.Status != "pending" {
			continue
		}
		if !d.isAccepted(item) {
			if err := reject(d.tx, p.ID, p.UpdatedAt, d.note); err != nil {
				return err
			}
			continue
		}
		if d.card.Source != nil {
			if _, err := d.tx.Exec("UPDATE persons SET reference = $2 WHERE id = $1 AND COALESCE(BTRIM(reference), '') = ''",
				p.ID, *d.card.Source); err != nil {
				return err
			}
		}
		if err := publish(d.tx, p.ID, p.UpdatedAt); err != nil {
			return err
		}
	}
	return nil
}

// applyChanges moves whoever is above in the resulting tree first, or a move
// could make a loop on the way.
func (d *decision) applyChanges() error {
	changes := []*models.CardItem{}
	depth := map[*models.CardItem]int{}
	moves := d.moves(d.isAccepted)
	for _, item := range d.items() {
		if item.Action == "change" && d.isAccepted(item) {
			changes = append(changes, item)
			depth[item] = len(d.lineUp(*item.PersonID, moves))
		}
	}
	sort.SliceStable(changes, func(i, j int) bool { return depth[changes[i]] < depth[changes[j]] })
	staff := &familySaver{tx: d.tx, viewer: AllViewer()}
	for _, item := range changes {
		old, err := staff.person(*item.PersonID)
		if err != nil {
			return err
		}
		p := *old
		fields := []string{}
		if asksName(item) {
			p.Name = item.After.Name
			fields = append(fields, "name")
		}
		if asksGender(item) {
			p.Gender = item.After.Gender
			fields = append(fields, "gender")
		}
		if asksParent(item) {
			fields = append(fields, "parent_id")
			if !sameParent(p.ParentID, item.After.ParentID) {
				p.ParentID = item.After.ParentID
				if p.SortOrder, err = staff.lastPlace(*p.ParentID, p.Kind); err != nil {
					return err
				}
			}
		}
		if err := updateTx(d.tx, old, &p, Editor{UserID: d.moderator, Staff: true}); err != nil {
			return err
		}
		// Also what was so already: an edit that a revert can still undo may have
		// made it so.
		if err := agree(d.tx, &p, fields); err != nil {
			return err
		}
	}
	return nil
}

func (d *decision) applyOrders() error {
	for _, item := range d.items() {
		if item.Action != "order" || !d.isAccepted(item) {
			continue
		}
		ids := make([]int, len(item.After.Order))
		for i, c := range item.After.Order {
			ids[i] = c.ID
		}
		if err := applyOrder(d.tx, *item.PersonID, ids); err != nil {
			return err
		}
	}
	return nil
}

// keepLastState leaves in the request what became of the new people, with no
// more about their fathers than the author sees.
func (d *decision) keepLastState() error {
	author := &familySaver{tx: d.tx, viewer: UserViewer(d.author)}
	for _, item := range d.items() {
		if !isBrought(item) || d.person(item) == nil || d.deleted[*item.PersonID] {
			continue
		}
		p, err := author.person(*item.PersonID)
		if err != nil {
			return err
		}
		state, err := author.state(p)
		if err != nil {
			return err
		}
		raw, err := jsonArg(state)
		if err != nil {
			return err
		}
		if _, err := d.tx.Exec("UPDATE change_items SET after = $2 WHERE id = $1", item.ID, raw); err != nil {
			return err
		}
	}
	return nil
}

// applyDeletions deletes the lowest first. Nobody is left under them by now.
func (d *decision) applyDeletions() error {
	ids := []int{}
	for id := range d.deleted {
		ids = append(ids, id)
	}
	ids, err := parentsFirst(d.tx, ids)
	if err != nil {
		return err
	}
	slices.Reverse(ids)
	for _, id := range ids {
		if err := deletePerson(d.tx, id); err != nil {
			return err
		}
	}
	return nil
}
