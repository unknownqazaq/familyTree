-- An author asks to delete a record that everyone sees; a moderator decides.
-- Outside persons, like the tables of 006. An older backend keeps working: it
-- deletes at once and the request goes with the person.
CREATE TABLE person_delete_requests (
    person_id    INTEGER PRIMARY KEY REFERENCES persons(id) ON DELETE CASCADE,
    requested_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 'kept': the moderator refused to delete.
ALTER TABLE person_moderation_notes DROP CONSTRAINT person_moderation_notes_action_check;
ALTER TABLE person_moderation_notes ADD CONSTRAINT person_moderation_notes_action_check
    CHECK (action IN ('rejected', 'reverted', 'kept'));

-- Records that everyone saw once and that were hidden later: hiding one first
-- must not spare its deletion the moderator.
CREATE TABLE person_once_public (
    person_id  INTEGER PRIMARY KEY REFERENCES persons(id) ON DELETE CASCADE,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
