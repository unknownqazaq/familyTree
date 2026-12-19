ALTER TABLE persons
    ADD COLUMN kind TEXT NOT NULL DEFAULT 'person' CHECK (kind IN ('person','wife')),
    ADD COLUMN sort_order INTEGER,
    ADD COLUMN alt_name TEXT;

CREATE INDEX idx_persons_parent_sort ON persons(parent_id, sort_order);

UPDATE persons SET kind = 'wife' WHERE name ILIKE '%жұбайы%' AND parent_id IS NOT NULL;
