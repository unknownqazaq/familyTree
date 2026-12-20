ALTER TABLE persons ADD COLUMN gender TEXT NOT NULL DEFAULT 'm' CHECK (gender IN ('m','f'));
UPDATE persons SET gender = 'f' WHERE kind = 'wife';
ALTER TABLE persons ADD CONSTRAINT persons_wife_is_female CHECK (kind <> 'wife' OR gender = 'f');
