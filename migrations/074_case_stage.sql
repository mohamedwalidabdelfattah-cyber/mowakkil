ALTER TABLE cases ADD COLUMN stage TEXT;
CREATE INDEX IF NOT EXISTS idx_fees_case ON fees(case_id);
