# Moderation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The moderator sees whose child a new record is and where it lands, can give a reason when rejecting, and reviews edits of published people as «было → стало».

**Architecture:** Migration 006 adds two side tables; `persons` is untouched, so the reason cannot leak through `SELECT *` and the previous image still runs after a rollback. The repository writes the edit snapshot in the same transaction as the update, from the locked row. Decisions carry the record's `updated_at` as a version and fail with 409 when it moved.

**Tech Stack:** Go 1.22, Gin, sqlx, PostgreSQL 17; Vue 3, Pinia, vue-i18n, Vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-20-moderation-search-home-design.md`, part 1.

## Global Constraints

- Queue, snapshots and people's names behind them: staff and admin only.
- Tracked fields: name, alt_name, parent_id, kind, gender, reference, designation, history. `nil` and `""` are equal.
- Only edits by non-staff of a record that is public+published before and after the edit are tracked.
- Reason: optional, at most 500 characters, trimmed; visible to the creator, editors, staff and admin.
- i18n keys in en, ru and kz. Migration 006 is never edited once applied.

## Review Focus

- Moderator decides on a record the author changed a second ago: 409, nothing written, card refreshed.
- Revert when the old father was deleted or now descends from the person: refused with a reason, accept still works.
- Two edits in a row, the second undoing the first: the card disappears.
- A record under an unpublished mother (wife), not father: the warning names the mother.
- A creator with no name in the profile: «Пользователь №12», never the email.

---

### Task 1: Storage (migration + repository)

**Files:** Create `backend/migrations/006_moderation.sql`, `backend/internal/models/moderation.go`, `backend/internal/repository/moderation.go`, `moderation_test.go`; modify `person_repo.go`, `gender_test.go`.

**Produces:**
- `person_edit_reviews(person_id PK → persons CASCADE, before JSONB, edited_by → users SET NULL, created_at, updated_at)`; `person_moderation_notes(person_id PK → persons CASCADE, action 'rejected'|'reverted', note TEXT NULL, created_at)`.
- `models.PersonSnapshot` with `SnapshotOf(*Person)`, `Changed(*Person) []string`, `ApplyTo(*Person)`; `ModerationNote`, `PendingItem`, `EditItem`, `EditReview`, `ModerationCounts`.
- `Editor{UserID int; Staff bool}`; `Update(p, Editor) error`; `GetPending(limit)`, `GetEditReviews(limit)`, `GetEditReview(id)`, `ModerationCounts()`, `GetModerationNote(id)`; `Publish(id, *time.Time)`, `Reject(id, *time.Time, *string)`, `AcceptEdit(id, time.Time)`, `RevertEdit(*Person, time.Time, *string)`; `ErrPersonChanged`.

- [ ] Tests: snapshot kept from the first edit; edit undone removes it; staff edit makes none; private/pending edit makes none; going private removes it; stale version → `ErrPersonChanged` and no change; pending item has father through a wife, path, generation, nearest hidden ancestor, namesakes, creator; deleting the editor's account keeps the review.
- [ ] Implement, run with `TEST_DATABASE_URL`, commit.

### Task 2: Rules (service) and API

**Files:** `services/person.go`, `services/moderation.go` + test, `handlers/admin.go`, `handlers/dto.go`, `cmd/server/main.go`, mocks.

**Produces:** `GET /api/admin/moderation/counts` → `{pending, edits}`; `GET /admin/pending` (superset of the old person array); `GET /admin/edits`; `PUT /admin/publish/:id {version?}`; `PUT /admin/reject/:id {version?, note?}`; `PUT /admin/edits/:id/accept {version}`; `PUT /admin/edits/:id/revert {version, note?}`. 409 `person changed`; 409 `cannot revert` + `reason` `parent_deleted|cycle|invalid`; 400 `note too long`. `Get` adds `moderation_note` for those who may edit.

- [ ] Tests: rejected + author's save → pending, staff's save → stays rejected; note hidden from others; revert blockers; note length in characters.
- [ ] Implement, run, commit.

### Task 3: Moderation page, menu count, author's note

**Files:** `stores/moderation.js`, `views/ModerationView.vue`, `components/moderation/{PendingCard,EditCard,DecisionNote,ModerationNote}.vue`, `utils/moderation.js`, `AppDrawer.vue`, `PersonProfile.vue`, `EditPerson.vue`, i18n, tests.

- [ ] Tests first for the cards, the page (409 refreshes; empty list refetches when the count says there is more) and the note; then implement.
- [ ] Live check at 1440 and 390 px in both themes; independent review; PR; deploy.
