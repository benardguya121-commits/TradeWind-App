const Database = require('better-sqlite3');
const db = new Database(process.env.DB_FILE || 'tradewind.db');
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL, name TEXT, phone TEXT, kyc_status TEXT NOT NULL DEFAULT 'none', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, type TEXT NOT NULL, amount_cents INTEGER NOT NULL, ref TEXT UNIQUE, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS deposits(checkout_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kes INTEGER NOT NULL, usd_cents INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS withdrawals(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, usd_cents INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending_review', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, symbol TEXT NOT NULL, side TEXT NOT NULL, qty REAL, hold_cents INTEGER, broker_id TEXT, status TEXT NOT NULL DEFAULT 'open', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS positions(user_id INTEGER NOT NULL, symbol TEXT NOT NULL, qty REAL NOT NULL, PRIMARY KEY(user_id, symbol));
CREATE TABLE IF NOT EXISTS bots(user_id INTEGER PRIMARY KEY, symbol TEXT NOT NULL, strategy TEXT NOT NULL, amount_cents INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 0, trades_today INTEGER NOT NULL DEFAULT 0, day TEXT);
`);
// Cash balance = sum of the append-only ledger. Never update or delete ledger rows.
const balance = uid => db.prepare('SELECT COALESCE(SUM(amount_cents),0) AS b FROM ledger WHERE user_id=?').get(uid).b;
// `ref` is UNIQUE, so posting the same event twice (e.g. a repeated callback) is ignored.
const post = (uid, type, cents, ref) => db.prepare('INSERT OR IGNORE INTO ledger(user_id,type,amount_cents,ref) VALUES(?,?,?,?)').run(uid, type, cents, ref).changes === 1;
const addPos = (uid, symbol, qty) => db.prepare('INSERT INTO positions(user_id,symbol,qty) VALUES(?,?,?) ON CONFLICT(user_id,symbol) DO UPDATE SET qty=qty+excluded.qty').run(uid, symbol, qty);
module.exports = { db, balance, post, addPos };
