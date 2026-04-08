import type Database from 'better-sqlite3';

/**
 * Runs all CREATE TABLE / CREATE INDEX statements and applies
 * lightweight migrations so the database is up-to-date.
 */
export function initializeDatabase(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      delivery_id TEXT PRIMARY KEY,
      event_name TEXT NOT NULL,
      action TEXT NOT NULL,
      repository TEXT NOT NULL,
      pull_request_number INTEGER NOT NULL,
      head_sha TEXT,
      installation_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      review_run_id TEXT,
      error_code TEXT,
      error_message TEXT,
      received_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS review_runs (
      id TEXT PRIMARY KEY,
      delivery_id TEXT NOT NULL,
      repository TEXT NOT NULL,
      pull_request_number INTEGER NOT NULL,
      head_sha TEXT NOT NULL,
      installation_id INTEGER NOT NULL,
      phase TEXT NOT NULL,
      status TEXT NOT NULL,
      review_request_json TEXT,
      review_result_json TEXT,
      last_error_code TEXT,
      last_error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (delivery_id) REFERENCES webhook_deliveries (delivery_id)
    );

    CREATE INDEX IF NOT EXISTS review_runs_identity_idx
      ON review_runs (repository, pull_request_number, head_sha);

    CREATE TABLE IF NOT EXISTS review_publications (
      review_run_id TEXT PRIMARY KEY,
      check_run_id TEXT,
      summary_comment_id TEXT,
      inline_comment_ids_json TEXT,
      inline_error_code TEXT,
      superseded_by_run_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (review_run_id) REFERENCES review_runs (id)
    );

    CREATE TABLE IF NOT EXISTS review_feedback (
      feedback_id INTEGER PRIMARY KEY AUTOINCREMENT,
      repository TEXT NOT NULL,
      pull_request_number INTEGER NOT NULL,
      category TEXT NOT NULL,
      reason TEXT NOT NULL,
      finding_path TEXT,
      finding_line INTEGER,
      finding_fingerprint TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS review_feedback_repo_pr_idx
      ON review_feedback (repository, pull_request_number, created_at DESC, feedback_id DESC);

    CREATE TABLE IF NOT EXISTS repo_index (
      repository TEXT PRIMARY KEY,
      head_sha TEXT NOT NULL,
      tree_json TEXT NOT NULL,
      node_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'building',
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS repo_gotchas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      installation_id INTEGER NOT NULL,
      repo TEXT NOT NULL,
      pattern_type TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      file_pattern TEXT,
      evidence_count INTEGER DEFAULT 1,
      first_seen TEXT NOT NULL,
      last_seen TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS repo_gotchas_repo_idx
      ON repo_gotchas (installation_id, repo, expires_at);
  `);

  ensureWebhookDeliveriesHeadShaNullable(db);

  ensureColumn(db, 'review_publications', 'inline_comment_ids_json', 'TEXT');
  ensureColumn(db, 'review_publications', 'inline_error_code', 'TEXT');
  ensureColumn(db, 'review_publications', 'superseded_by_run_id', 'TEXT');

  ensureColumn(db, 'review_feedback', 'finding_fingerprint', 'TEXT');

  ensureColumn(db, 'repo_gotchas', 'confidence', 'REAL NOT NULL DEFAULT 1.0');
  ensureColumn(db, 'repo_gotchas', 'last_reinforced_at', 'TEXT');
  ensureColumn(db, 'repo_gotchas', 'reinforcement_count', 'INTEGER NOT NULL DEFAULT 1');
}

export function ensureColumn(
  db: Database.Database,
  table: string,
  column: string,
  type: string,
): void {
  const validIdentifier = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
  const validTypeExpr = /^[a-zA-Z_][a-zA-Z0-9_ .()]*$/;
  if (!validIdentifier.test(table) || !validIdentifier.test(column) || !validTypeExpr.test(type)) {
    throw new Error(`Invalid SQL identifier in ensureColumn: ${table}.${column} ${type}`);
  }
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<Record<string, unknown>>;
  const hasColumn = columns.some((entry) => entry.name === column);
  if (!hasColumn) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

export function ensureWebhookDeliveriesHeadShaNullable(db: Database.Database): void {
  const columns = db.prepare('PRAGMA table_info(webhook_deliveries)').all() as Array<
    Record<string, unknown>
  >;
  const headShaColumn = columns.find((entry) => entry.name === 'head_sha');
  if (!headShaColumn || Number(headShaColumn.notnull) === 0) {
    return;
  }

  try {
    db.pragma('foreign_keys = OFF');

    db.exec(`
      CREATE TABLE webhook_deliveries_new (
        delivery_id TEXT PRIMARY KEY,
        event_name TEXT NOT NULL,
        action TEXT NOT NULL,
        repository TEXT NOT NULL,
        pull_request_number INTEGER NOT NULL,
        head_sha TEXT,
        installation_id INTEGER NOT NULL,
        status TEXT NOT NULL,
        review_run_id TEXT,
        error_code TEXT,
        error_message TEXT,
        received_at TEXT NOT NULL
      );

      INSERT INTO webhook_deliveries_new (
        delivery_id,
        event_name,
        action,
        repository,
        pull_request_number,
        head_sha,
        installation_id,
        status,
        review_run_id,
        error_code,
        error_message,
        received_at
      )
      SELECT
        delivery_id,
        event_name,
        action,
        repository,
        pull_request_number,
        head_sha,
        installation_id,
        status,
        review_run_id,
        error_code,
        error_message,
        received_at
      FROM webhook_deliveries;

      DROP TABLE webhook_deliveries;
      ALTER TABLE webhook_deliveries_new RENAME TO webhook_deliveries;
    `);
  } finally {
    db.pragma('foreign_keys = ON');
  }
}
