-- Moderation: what an edited public record looked like before the edit, and the
-- moderator's note to the author. Both live outside persons on purpose:
-- SELECT * FROM persons can never leak them, and an older backend image keeps
-- working after a rollback.
CREATE TABLE person_edit_reviews (
    person_id  INTEGER PRIMARY KEY REFERENCES persons(id) ON DELETE CASCADE,
    before     JSONB NOT NULL,
    edited_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE person_moderation_notes (
    person_id  INTEGER PRIMARY KEY REFERENCES persons(id) ON DELETE CASCADE,
    action     TEXT NOT NULL CHECK (action IN ('rejected', 'reverted')),
    note       TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
