---
status: resolved
trigger: "TASK: Fix the failing legacy DB migration test in the OpenReview repo.\n\nCONTEXT:\n- Repo: /home/hxrshxz/Desktop/Projects/OpenReview\n- Current failing test:\n  `tests/review/feedback-learning.test.ts > upgrades an existing delivery table so feedback-only rows can persist without a head sha`\n- Failure:\n  `SqliteError: no such table: main.webhook_deliveries_legacy`\n- Current code added `ensureWebhookDeliveriesHeadShaNullable()` in `src/storage/sqlite.ts`\n- The current implementation renames `webhook_deliveries` to `webhook_deliveries_legacy`, creates a new `webhook_deliveries`, copies rows, then drops legacy.\n\nROOT CAUSE TO VERIFY:\n- Renaming the original table causes dependent foreign keys (for example on `review_runs`) to resolve against `webhook_deliveries_legacy`, so later prepared statements fail after the legacy table is dropped.\n\nEXPECTED FIX DIRECTION:\n- Replace the migration with a safer table-rebuild strategy that does NOT leave dependent foreign keys pointing at a dropped legacy table.\n- Likely shape: create `webhook_deliveries_new`, copy rows, drop old table with foreign keys safely handled, then rename new table back to `webhook_deliveries`.\n- Keep the fix minimal and compatible with both fresh DBs and upgraded DBs.\n\nMUST DO:\n- Read `src/storage/sqlite.ts` and `tests/review/feedback-learning.test.ts` first.\n- Add/adjust tests only as needed.\n- Verify by running:\n  `npm test -- tests/review/feedback-learning.test.ts tests/github/webhook-handler.test.ts tests/integration/m005-s04-feedback-learning.test.ts`\n- Return:\n  1. Root cause confirmation\n  2. Files changed\n  3. Exact migration strategy after fix\n  4. Test results\n\nMUST NOT DO:\n- Commit anything\n- Touch unrelated features\n- Expand beyond this migration bug"
created: 2026-04-04T00:00:00Z
updated: 2026-04-04T00:19:00Z
---

## Current Focus

hypothesis: Verified.
test: Completed required verification command.
expecting: Completed.
next_action: report results to user

## Symptoms

expected: Existing databases upgrade cleanly so feedback-only webhook delivery rows can persist without a head sha.
actual: Legacy DB migration test fails during the upgrade path.
errors: SqliteError: no such table: main.webhook_deliveries_legacy
reproduction: Run `npm test -- tests/review/feedback-learning.test.ts tests/github/webhook-handler.test.ts tests/integration/m005-s04-feedback-learning.test.ts` and inspect the legacy delivery-table upgrade case.
started: After adding ensureWebhookDeliveriesHeadShaNullable() in src/storage/sqlite.ts.

## Eliminated

## Evidence

- timestamp: 2026-04-04T00:11:30Z
  checked: isolated better-sqlite3 reproduction of current migration
  found: After ALTER TABLE webhook_deliveries RENAME TO webhook_deliveries_legacy, sqlite_master rewrites review_runs to FOREIGN KEY (delivery_id) REFERENCES "webhook_deliveries_legacy" (delivery_id), and preparing INSERT INTO review_runs then fails with no such table main.webhook_deliveries_legacy after the drop.
  implication: The reported root cause is correct; the rename-based migration corrupts the dependent foreign key target.

- timestamp: 2026-04-04T00:14:30Z
  checked: isolated better-sqlite3 reproduction of create/copy/drop/rename using webhook_deliveries_new
  found: review_runs continued to reference webhook_deliveries, preparing INSERT INTO review_runs succeeded, and existing child rows remained queryable after the rebuild.
  implication: The new-table rebuild is a viable minimal replacement strategy for the migration.

- timestamp: 2026-04-04T00:18:30Z
  checked: npm test -- tests/review/feedback-learning.test.ts tests/github/webhook-handler.test.ts tests/integration/m005-s04-feedback-learning.test.ts
  found: All 3 test files passed, including the legacy upgrade case and related webhook/integration coverage, with 43 tests passing total.
  implication: The migration fix resolves the failure and does not regress the required adjacent paths.

- timestamp: 2026-04-04T00:07:30Z
  checked: npm test -- tests/review/feedback-learning.test.ts
  found: The failing test reproduces consistently and throws while preparing insertRun at src/storage/sqlite.ts:238, with SqliteError no such table main.webhook_deliveries_legacy.
  implication: The failure occurs after the migration completes, when SQLite resolves review_runs against a missing parent table during statement preparation.

- timestamp: 2026-04-04T00:04:00Z
  checked: src/storage/sqlite.ts
  found: createReviewStateStore creates webhook_deliveries and review_runs up front, then immediately calls ensureWebhookDeliveriesHeadShaNullable(db) before preparing statements.
  implication: The migration runs during store startup, so any schema corruption it causes will affect all later prepared statements in the same store instance.

- timestamp: 2026-04-04T00:04:30Z
  checked: src/storage/sqlite.ts ensureWebhookDeliveriesHeadShaNullable
  found: The migration renames webhook_deliveries to webhook_deliveries_legacy, creates a replacement table, copies rows, then drops webhook_deliveries_legacy.
  implication: Any dependent foreign keys or SQLite schema objects rebound to the renamed table during ALTER TABLE would break after DROP TABLE webhook_deliveries_legacy.

- timestamp: 2026-04-04T00:04:45Z
  checked: src/storage/sqlite.ts review_runs schema
  found: review_runs declares FOREIGN KEY (delivery_id) REFERENCES webhook_deliveries (delivery_id).
  implication: review_runs is the direct dependent most likely to be retargeted by the rename-based migration.

- timestamp: 2026-04-04T00:04:55Z
  checked: tests/review/feedback-learning.test.ts legacy upgrade case
  found: The legacy test seeds a database with webhook_deliveries and review_feedback only, then opens createReviewStateStore on that DB and records a feedback-only delivery with headSha null.
  implication: Store startup must create missing review_runs and then safely upgrade webhook_deliveries in place for the test to pass.

## Resolution

root_cause: Renaming webhook_deliveries to webhook_deliveries_legacy causes SQLite to rewrite review_runs to reference webhook_deliveries_legacy; after the legacy table is dropped, preparing or executing review_runs statements fails with no such table main.webhook_deliveries_legacy.
fix: Replaced the rename-based webhook_deliveries migration with a new-table rebuild that copies rows into webhook_deliveries_new, drops the old webhook_deliveries while foreign keys are temporarily disabled, then renames webhook_deliveries_new back to webhook_deliveries.
verification: 
verification: Verified by running npm test -- tests/review/feedback-learning.test.ts tests/github/webhook-handler.test.ts tests/integration/m005-s04-feedback-learning.test.ts, which passed with 3/3 test files and 43/43 tests green.
files_changed: [src/storage/sqlite.ts]
