import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.js';

if (config.dbPath !== ':memory:') mkdirSync(dirname(config.dbPath), { recursive: true });
export const db = new DatabaseSync(config.dbPath);
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, pass TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user',
  created INTEGER NOT NULL, risk_ack INTEGER NOT NULL, prefs TEXT NOT NULL DEFAULT '{}',
  stripe_customer TEXT UNIQUE, credit_period TEXT, credits_used INTEGER NOT NULL DEFAULT 0, bonus_credits INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS strategies(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  idea TEXT NOT NULL DEFAULT '', spec TEXT, pine TEXT NOT NULL DEFAULT '', rev INTEGER NOT NULL DEFAULT 1, updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS strategies_user ON strategies(user_id, updated);
CREATE TABLE IF NOT EXISTS subscriptions(
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, plan TEXT NOT NULL, interval TEXT NOT NULL,
  status TEXT NOT NULL, amount INTEGER NOT NULL, cancel_at_end INTEGER NOT NULL DEFAULT 0, period_end INTEGER, created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS payments(id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stripe_events(id TEXT PRIMARY KEY, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ai_usage(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, kind TEXT, credits INTEGER, input_tokens INTEGER, output_tokens INTEGER, ok INTEGER, created INTEGER);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, name TEXT NOT NULL, user_id INTEGER, visitor TEXT, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS events_name ON events(name, created);
`);

const cache = new Map();
const stmt = sql => cache.get(sql) ?? cache.set(sql, db.prepare(sql)).get(sql);
export const get = (sql, ...a) => stmt(sql).get(...a);
export const all = (sql, ...a) => stmt(sql).all(...a);
export const run = (sql, ...a) => stmt(sql).run(...a);
export const track = (name, userId = null, visitor = null) => run('INSERT INTO events(name,user_id,visitor,created) VALUES(?,?,?,?)', name, userId, visitor, Date.now());
