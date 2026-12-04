'use strict';
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const STAGES = ['Draft', 'Sent', 'Replied', 'Meeting', 'Negotiating', 'Won', 'Closed'];

function openDb(file) {
  const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  const dbFile = file || process.env.DB_FILE || path.join(dataDir, 'iconx.db');
  if (dbFile !== ':memory:') fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new Database(dbFile);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS admin (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      csrf TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      company TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      linkedin TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      source_file TEXT NOT NULL DEFAULT '',
      source_sheet TEXT NOT NULL DEFAULT '',
      verified INTEGER NOT NULL DEFAULT 0,
      duplicate_of INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
      duplicate_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS contacts_company ON contacts(company COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS contacts_email ON contacts(email COLLATE NOCASE);

    CREATE TABLE IF NOT EXISTS opportunities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      brand TEXT NOT NULL DEFAULT '',
      campaign_name TEXT NOT NULL DEFAULT '',
      athlete_event TEXT NOT NULL DEFAULT '',
      campaign_idea TEXT NOT NULL DEFAULT '',
      athlete_intro TEXT NOT NULL DEFAULT '',
      brand_fit TEXT NOT NULL DEFAULT '',
      ask TEXT NOT NULL DEFAULT '',
      contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
      contact_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Draft',
      date_sent TEXT,
      follow_up_date TEXT,
      next_action TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
      contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
      recipient TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      include_deck INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS drafts_opp ON drafts(opportunity_id);
  `);
  // Migrations for databases created by earlier versions.
  const oppCols = db.prepare('PRAGMA table_info(opportunities)').all().map((c) => c.name);
  if (!oppCols.includes('show_on_site')) db.exec('ALTER TABLE opportunities ADD COLUMN show_on_site INTEGER NOT NULL DEFAULT 0');

  // Outreach history: every email, form submission, or other touch you log for an opportunity.
  db.exec(`
    CREATE TABLE IF NOT EXISTS outreach (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'initial',
      method TEXT NOT NULL DEFAULT '',
      sent_date TEXT NOT NULL,
      follow_up_date TEXT,
      recipient TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS outreach_opp ON outreach(opportunity_id, sent_date);
  `);
  return db;
}

module.exports = { openDb, STAGES };
