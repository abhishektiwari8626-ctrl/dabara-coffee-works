import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const DB_FILE = 'dabara.sqlite';

/**
 * Open (and migrate) the order database inside DATA_DIR.
 * Rollback-journal mode with synchronous=FULL: every commit is fsynced into the
 * main database file, so the file on disk always reflects acknowledged orders.
 * The orders table deliberately has no UNIQUE constraint on correlation_id;
 * uniqueness is enforced in code (see orders.js) and stays observable in data.
 */
export function openDatabase(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  // Staging and demo boots start from an empty shop; the live box sets KEEP_ORDERS=1.
  const db = new DatabaseSync(process.env.KEEP_ORDERS === '1' ? join(dataDir, DB_FILE) : ':memory:');
  db.exec('PRAGMA journal_mode = DELETE');
  db.exec('PRAGMA synchronous = FULL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      correlation_id TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      amount_minor INTEGER NOT NULL,
      currency TEXT NOT NULL,
      items_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
      callback_sent_at TEXT,
      receipt_sent_at TEXT,
      created_at TEXT NOT NULL,
      confirmed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS orders_correlation_idx ON orders (correlation_id);
  `);
  return db;
}
