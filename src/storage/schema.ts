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

    CREATE TABLE IF NOT EXISTS repo_memory_embeddings (
      repository TEXT NOT NULL,
      head_sha TEXT NOT NULL,
      source_path TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      embedding_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (repository, head_sha, source_path)
    );

    CREATE INDEX IF NOT EXISTS repo_memory_embeddings_updated_idx
      ON repo_memory_embeddings (repository, head_sha, updated_at DESC);

    CREATE TABLE IF NOT EXISTS repo_file_cochange (
      repository TEXT NOT NULL,
      source_path TEXT NOT NULL,
      target_path TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (repository, source_path, target_path)
    );

    CREATE INDEX IF NOT EXISTS repo_file_cochange_lookup_idx
      ON repo_file_cochange (repository, source_path, score DESC, target_path ASC);

    CREATE TABLE IF NOT EXISTS review_learning_memories (
      id TEXT PRIMARY KEY,
      repo_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      lifecycle_state TEXT NOT NULL DEFAULT 'provisional',
      evidence_strength TEXT NOT NULL DEFAULT 'weak',
      content TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'repo',
      evidence_counts_json TEXT NOT NULL DEFAULT '{"strong":0,"medium":0,"weak":0}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      expires_at TEXT
    );

    CREATE INDEX IF NOT EXISTS review_learning_memories_repo_idx
      ON review_learning_memories (repo_id, lifecycle_state);

    CREATE TABLE IF NOT EXISTS review_suppressions (
      id TEXT PRIMARY KEY,
      repo_id TEXT NOT NULL,
      memory_id TEXT,
      reason TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'system',
      scope TEXT NOT NULL DEFAULT 'finding',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      expires_at TEXT,
      FOREIGN KEY (memory_id) REFERENCES review_learning_memories (id)
    );

    CREATE INDEX IF NOT EXISTS review_suppressions_repo_idx
      ON review_suppressions (repo_id, status);

    CREATE TABLE IF NOT EXISTS review_memory_exemplars (
      id TEXT PRIMARY KEY,
      repo_id TEXT NOT NULL,
      memory_id TEXT,
      finding_fingerprint TEXT,
      outcome TEXT NOT NULL,
      review_run_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (memory_id) REFERENCES review_learning_memories (id)
    );

    CREATE INDEX IF NOT EXISTS review_memory_exemplars_repo_idx
      ON review_memory_exemplars (repo_id);

    CREATE TABLE IF NOT EXISTS security_finding_states (
      id TEXT PRIMARY KEY,
      repo_id TEXT NOT NULL,
      finding_type TEXT NOT NULL,
      finding_fingerprint TEXT NOT NULL,
      suppression_state TEXT NOT NULL DEFAULT 'active',
      reason TEXT NOT NULL DEFAULT '',
      actor TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      expires_at TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS security_finding_states_upsert_idx
      ON security_finding_states (repo_id, finding_type, finding_fingerprint);

    CREATE INDEX IF NOT EXISTS security_finding_states_repo_type_idx
      ON security_finding_states (repo_id, finding_type, suppression_state);

    CREATE TABLE IF NOT EXISTS tracked_findings (
      id TEXT PRIMARY KEY,
      repo_id TEXT NOT NULL,
      identity_composite TEXT NOT NULL,
      first_seen_run_id TEXT NOT NULL,
      last_seen_run_id TEXT NOT NULL,
      current_state TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS tracked_findings_repo_composite_idx
      ON tracked_findings (repo_id, identity_composite);

    CREATE INDEX IF NOT EXISTS tracked_findings_repo_state_idx
      ON tracked_findings (repo_id, current_state);

    CREATE TABLE IF NOT EXISTS finding_observations (
      id TEXT PRIMARY KEY,
      tracked_finding_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      fingerprint TEXT,
      identity_json TEXT,
      outcome TEXT NOT NULL DEFAULT 'published',
      observed_at TEXT NOT NULL,
      FOREIGN KEY (tracked_finding_id) REFERENCES tracked_findings (id),
      FOREIGN KEY (run_id) REFERENCES review_runs (id)
    );

    CREATE INDEX IF NOT EXISTS finding_observations_run_idx
      ON finding_observations (run_id);

    CREATE INDEX IF NOT EXISTS finding_observations_tracked_idx
      ON finding_observations (tracked_finding_id, observed_at DESC);

    CREATE TABLE IF NOT EXISTS review_work_units (
      id TEXT PRIMARY KEY,
      repo_id TEXT NOT NULL,
      pr_number INTEGER NOT NULL,
      trigger_source TEXT NOT NULL DEFAULT 'automatic',
      work_unit_key TEXT NOT NULL UNIQUE,
      run_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS review_work_units_key_idx
      ON review_work_units (work_unit_key);

    CREATE INDEX IF NOT EXISTS review_work_units_repo_pr_idx
      ON review_work_units (repo_id, pr_number, created_at DESC);

    CREATE TABLE IF NOT EXISTS publication_projections (
      id TEXT PRIMARY KEY,
      tracked_finding_id TEXT NOT NULL,
      review_run_id TEXT NOT NULL,
      comment_id TEXT,
      comment_type TEXT NOT NULL DEFAULT 'summary',
      projection_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (tracked_finding_id) REFERENCES tracked_findings (id),
      FOREIGN KEY (review_run_id) REFERENCES review_runs (id)
    );

    CREATE INDEX IF NOT EXISTS publication_projections_finding_idx
      ON publication_projections (tracked_finding_id, status);

    CREATE INDEX IF NOT EXISTS publication_projections_run_idx
      ON publication_projections (review_run_id);

    CREATE INDEX IF NOT EXISTS publication_projections_key_idx
      ON publication_projections (projection_key);
  `);

  ensureWebhookDeliveriesHeadShaNullable(db);

  ensureColumn(db, 'review_publications', 'inline_comment_ids_json', 'TEXT');
  ensureColumn(db, 'review_publications', 'inline_error_code', 'TEXT');
  ensureColumn(db, 'review_publications', 'superseded_by_run_id', 'TEXT');

  ensureColumn(db, 'review_feedback', 'finding_fingerprint', 'TEXT');

  ensureColumn(db, 'repo_gotchas', 'confidence', 'REAL NOT NULL DEFAULT 1.0');
  ensureColumn(db, 'repo_gotchas', 'last_reinforced_at', 'TEXT');
  ensureColumn(db, 'repo_gotchas', 'reinforcement_count', 'INTEGER NOT NULL DEFAULT 1');

  // Task 6: detailed suppression matching columns
  ensureColumn(db, 'review_suppressions', 'fingerprint', 'TEXT');
  ensureColumn(db, 'review_suppressions', 'path_pattern', 'TEXT');
  ensureColumn(db, 'review_suppressions', 'category', 'TEXT');
  ensureColumn(db, 'review_suppressions', 'title', 'TEXT');

  // Task 8: exemplar enrichment columns for publication provenance
  ensureColumn(db, 'review_memory_exemplars', 'severity', 'TEXT');
  ensureColumn(db, 'review_memory_exemplars', 'category', 'TEXT');
  ensureColumn(db, 'review_memory_exemplars', 'title', 'TEXT');
  ensureColumn(db, 'review_memory_exemplars', 'path', 'TEXT');
  ensureColumn(db, 'review_memory_exemplars', 'line', 'INTEGER');
  ensureColumn(db, 'review_memory_exemplars', 'body_hash', 'TEXT');
  ensureColumn(db, 'review_memory_exemplars', 'feedback_actor', 'TEXT');
  ensureColumn(db, 'review_memory_exemplars', 'updated_at', 'TEXT');

  // Dedup Task 4: incremental review provenance columns on review_runs
  ensureColumn(db, 'review_runs', 'base_head_sha', 'TEXT');
  ensureColumn(db, 'review_runs', 'diff_mode', 'TEXT');
  ensureColumn(db, 'review_runs', 'diff_fallback_reason', 'TEXT');
  ensureColumn(db, 'review_runs', 'work_unit_key', 'TEXT');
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
