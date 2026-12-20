# Parity Tails Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Close the follow-ups left after PR #19 (mockup parity): the person picker without father/path, the phone «Как мы связаны» page, the remaining PR #19 review comments, DB tests in CI.

**Architecture:** Frontend reuses the search store/endpoint and `SearchResultCard` from PR #19 for a compact picker; RelationPhone parity is CSS + phone-only template; review fixes are local; CI gets a Postgres service so `TEST_DATABASE_URL` tests run.

**Tech Stack:** Go 1.22 / Gin / sqlx / Postgres 17; Vue 3 / Pinia / vue-i18n / Vitest + happy-dom; GitHub Actions.

**Spec:** follow-up list of `docs/superpowers/specs/2026-12-20-redesign-mockup-parity-design.md` (spec item «поиск в «Как мы связаны» использует ту же логику и карточки») plus PR #19 review comments. Owner chose «Добить хвосты».

## Global Constraints

- Visibility: UI shows only what the server returned; no new read path bypasses `access='public' AND status='published'` / creator / editors / admin-staff.
- i18n: every new key in en, ru, kk; plurals via existing `pluralRules`.
- Colors via CSS variables in `frontend/src/styles/tokens.css`, dark values included; no new npm deps; CSP without eval; `utils/storage.js` instead of localStorage.
- Phone breakpoint 640px. Boards: `/private/tmp/claude-502/s/351487684569/scratchpad/canvas/project/*.dc.html`.
- Search requests never send `q`/`father` shorter than 2 characters (server returns 400).

## Review Focus

- Picker in the edit form: choosing a parent must still set the same field the old SearchBar set (no regression in creating/editing persons).
- Picker with a hidden/absent father: card without «сын X» still selectable.
- Relation page on phone with one side being the ancestor itself (one line empty).
- CI: DB tests must actually run (not skip) in the backend job.

---

### Task 1: person picker with father and path

**Files:**
- Create: `frontend/src/components/search/PersonPicker.vue`
- Modify: `frontend/src/views/RelationPage.vue`, `frontend/src/components/PersonForm.vue`
- Delete (if unused afterwards): `frontend/src/components/SearchBar.vue` and its spec
- Test: `frontend/src/__tests__/personPicker.spec.js`, existing RelationPage / PersonForm specs

**Interfaces:**
- Consumes: `GET /persons/search` (`q`, response `{...person, father, generation, path}`, header `X-Search-Truncated`), `SearchResultCard.vue` (props from PR #19), `displayName`.
- Produces: `<PersonPicker v-model="text" :label :placeholder @select="person => …" />` — same events as SearchBar (`select`, `update:modelValue`) so call sites swap 1:1.

- [ ] Step 1: failing tests — `it('shows father and generation for each option')` (option text contains 'сын Сақаба · 13 колено'); `it('does not request under 2 characters')`; `it('emits select with the person on click and on Enter')`; `it('drops a stale answer')`; `it('selects a result without father')`; listbox a11y (`role="combobox"` input with `aria-expanded`, `aria-controls` only when open, `aria-activedescendant`).
- [ ] Step 2: run, expect FAIL.
- [ ] Step 3: implement with its own local state (do NOT share `useSearchStore` with the overlay), debounce 250ms, seq guard; options are a compact variant of `SearchResultCard` (name, «сын X · N колено», path one line with ellipsis).
- [ ] Step 4: swap SearchBar in RelationPage and PersonForm; keep their existing behaviour/tests green.
- [ ] Step 5: `npx vitest run && npm run build`; commit `feat(search): person picker with father and path`.

### Task 2: «Как мы связаны» on phone per RelationPhone

**Files:** `frontend/src/components/relation/RelationTable.vue`, `frontend/src/views/RelationPage.vue`, `frontend/src/i18n/index.js`; tests in `relationPage.spec.js`.

**Board RelationPhone:** summary «Общий предок — {name}, {N} колено. Ниже на {a} и {b} колен.» (phone-only key `relation.summaryShort`, plural for колен); ancestor row shows only the name; line cells are filled chips `--node-branch-bg` (#d6e9e3) with text `--node-branch-text`/#12332f weight 500, the two persons themselves filled `--accent` white 700; buttons «Поделиться» (filled) and «В дереве». Desktop unchanged.

- [ ] Step 1: failing tests (phone via mocked matchMedia like other phone tests): short summary text; ancestor row text equals the name only; cells carry the chip class; desktop text unchanged.
- [ ] Step 2–4: implement, `npx vitest run && npm run build`.
- [ ] Step 5: commit `feat(relation): phone layout as in RelationPhone`.

### Task 3: remaining PR #19 review comments

**Files:** as listed per item; tests next to each.

1. `SearchOverlay.vue`: results whose `resultsFor !== paramsKey` are dimmed and not clickable (no stale navigation) until the new answer arrives.
2. `tokens.css`: `--tree-link` ≥ 3:1 against `--tree-bg` in both themes (compute and state the ratio in the commit message).
3. `utils/treeLayout.js` focus box: when the selected node is a root (`parentId === null`), include the other visible roots like siblings.
4. `stores/tree.js` `loadDescendantCount`: per-call sequence so an older answer never overwrites a newer one for the same id.
5. `repository/search.go`: father-only shortcut — compare `$1` with `likeContains("")` value (`'%%'`) again (regressed in 44d342e) and add a test that a father-only search doesn't evaluate the name LIKE (or at least returns the same rows).
6. Tests: `treeFab.spec.js` asserts menu-icon geometry (three horizontal lines, no vertical); `counts_test.go` checks `err` from `HasVisibleChildren`; `treeStore.focus.spec.js` snapshots the record before a failing call and other cached records; `treeCanvas.spec.js` asserts the `M … H … V … H …` path shape.
7. `testdb_test.go`: register cleanup right after `CREATE SCHEMA` so setup failures don't leak.
8. a11y: `PersonProfile.vue` siblings toggle `aria-controls` only when the list is rendered; `SearchOverlay.vue` `aria-controls` only when the list exists, father input gets the same combobox attributes as the name input.
9. `ConfirmDialog.vue` stale comment about the search scrim.

- [ ] Step 1: failing tests where behaviour changes (1, 3, 4, 5, 8).
- [ ] Step 2–4: implement all; `go build/vet/test` + DB tests; `npx vitest run && npm run build`.
- [ ] Step 5: commit `fix: PR #19 review follow-ups`.

### Task 4: DB tests in CI

**Files:** `.github/workflows/ci.yml`.

- [ ] Step 1: add a `postgres:17-alpine` service to the backend job (password via env, port 5432, health check `pg_isready`), set `TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres?sslmode=disable` for the Test step, and add `-count=1 -v ./internal/repository/ -run 'Test' | tee` check or a grep that fails the job if the DB tests report SKIP (so they can't silently skip).
- [ ] Step 2: push the branch; the PR's backend job must show the repository DB tests as run (not skipped).
- [ ] Step 3: commit `ci: run database tests against Postgres`.
