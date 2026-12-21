-- A user edits a whole family and sends one request to the moderators. New
-- people are ordinary persons rows (status pending) tied to it by an 'add' item.
CREATE TABLE change_requests (
    id SERIAL PRIMARY KEY,
    family_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
    family_name TEXT NOT NULL,
    author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    source TEXT,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open','accepted','partial','declined','withdrawn')),
    note TEXT,
    decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    decided_at TIMESTAMP,
    seen_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX change_requests_one_open ON change_requests (author_id, family_id) WHERE status = 'open';
-- «Мои заявки» and the unseen count read all of an author's requests.
CREATE INDEX change_requests_author ON change_requests (author_id);
-- Deleting a person sets family_id to NULL here and in change_items.
CREATE INDEX change_requests_family ON change_requests (family_id);

CREATE TABLE change_items (
    id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES change_requests(id) ON DELETE CASCADE,
    family_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
    family_name TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('add','readd','change','delete','order')),
    person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL, -- 'order': whose children
    before JSONB,
    after JSONB,
    result TEXT CHECK (result IN ('accepted','declined'))
);
CREATE INDEX change_items_request ON change_items (request_id);
CREATE INDEX change_items_person ON change_items (person_id);
CREATE INDEX change_items_family ON change_items (family_id);
