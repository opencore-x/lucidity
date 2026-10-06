CREATE SCHEMA IF NOT EXISTS watermelon_pilot;
SET search_path TO watermelon_pilot;
CREATE TABLE IF NOT EXISTS clock (singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), revision bigint NOT NULL);
INSERT INTO clock VALUES (true, 1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS records (
  collection text NOT NULL CHECK (collection IN ('projects','tasks','completions')),
  id text NOT NULL,
  project_id text NOT NULL,
  raw jsonb NOT NULL,
  revision bigint NOT NULL,
  PRIMARY KEY (collection,id)
);
CREATE TABLE IF NOT EXISTS members (project_id text NOT NULL, account text NOT NULL, PRIMARY KEY(project_id,account));
CREATE TABLE IF NOT EXISTS changes (
  revision bigint NOT NULL, account text NOT NULL, collection text NOT NULL, id text NOT NULL,
  deleted boolean NOT NULL, raw jsonb, PRIMARY KEY (revision,account)
);
CREATE INDEX IF NOT EXISTS account_cursor ON changes(account, revision);
CREATE TABLE IF NOT EXISTS occurrence_receipts (
  task_id text NOT NULL, occurrence integer NOT NULL, completion_id text NOT NULL,
  PRIMARY KEY (task_id,occurrence)
);
