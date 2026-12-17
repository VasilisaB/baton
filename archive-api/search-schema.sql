-- Separate fixed $0.10 public-search allowance. Photo inventory is untouched.
CREATE TABLE IF NOT EXISTS archive_search_budget (
 scope TEXT PRIMARY KEY, spent_microusd INTEGER NOT NULL DEFAULT 0 CHECK(spent_microusd BETWEEN 0 AND 100000), calls INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO archive_search_budget(scope) VALUES('public-search-v1');
CREATE TABLE IF NOT EXISTS archive_search_jobs (
 query_key TEXT PRIMARY KEY, token TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('claimed','reserved','done','failed')),
 started_at INTEGER NOT NULL, lease_until INTEGER NOT NULL,
 reserved_microusd INTEGER NOT NULL DEFAULT 3687 CHECK(reserved_microusd=3687), charge_microusd INTEGER CHECK(charge_microusd BETWEEN 0 AND 3687)
);
CREATE TRIGGER IF NOT EXISTS archive_search_reserve BEFORE UPDATE OF status ON archive_search_jobs
WHEN OLD.status='claimed' AND NEW.status='reserved'
BEGIN
 UPDATE archive_search_budget SET spent_microusd=spent_microusd+3687,calls=calls+1 WHERE scope='public-search-v1' AND spent_microusd+3687<=100000;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'SEARCH_BUDGET_EXHAUSTED') END;
END;
CREATE TRIGGER IF NOT EXISTS archive_search_settle AFTER UPDATE OF status ON archive_search_jobs
WHEN OLD.status='reserved' AND NEW.status='done' AND NEW.charge_microusd IS NOT NULL
BEGIN
 UPDATE archive_search_budget SET spent_microusd=spent_microusd-OLD.reserved_microusd+NEW.charge_microusd WHERE scope='public-search-v1';
END;
CREATE TABLE IF NOT EXISTS archive_search_cache (query_key TEXT PRIMARY KEY, vector_json TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS archive_search_limits (scope TEXT NOT NULL, window_start INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(scope,window_start));
-- Recover leases left by the initial read-only preflight failure only when the
-- atomic ledger proves that no paid request has ever been reserved.
UPDATE archive_search_jobs SET lease_until=0 WHERE status='failed' AND
 (SELECT calls FROM archive_search_budget WHERE scope='public-search-v1')=0;
