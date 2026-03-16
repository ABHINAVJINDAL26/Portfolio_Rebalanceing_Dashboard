

const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'model_portfolio.db');

(async () => {
  const SQL = await initSqlJs();

  // Load existing file if present, otherwise create a new empty DB
  let db;
  if (fs.existsSync(DB_PATH)) {
    db = new SQL.Database(fs.readFileSync(DB_PATH));
  } else {
    db = new SQL.Database();
  }

  // ── DDL ────────────────────────────────────────────────────────────────────

  db.run(`CREATE TABLE IF NOT EXISTS clients (
    client_id      TEXT PRIMARY KEY,
    client_name    TEXT NOT NULL,
    total_invested REAL NOT NULL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS model_funds (
    fund_id        TEXT PRIMARY KEY,
    fund_name      TEXT NOT NULL,
    asset_class    TEXT NOT NULL,
    allocation_pct REAL NOT NULL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS client_holdings (
    holding_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id     TEXT NOT NULL,
    fund_id       TEXT,
    fund_name     TEXT NOT NULL,
    current_value REAL NOT NULL,
    FOREIGN KEY (client_id) REFERENCES clients(client_id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS rebalance_sessions (
    session_id      INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id       TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    portfolio_value REAL NOT NULL,
    total_to_buy    REAL NOT NULL,
    total_to_sell   REAL NOT NULL,
    net_cash_needed REAL NOT NULL,
    status          TEXT NOT NULL DEFAULT 'PENDING'
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS rebalance_items (
    item_id            INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id         INTEGER NOT NULL,
    fund_id            TEXT,
    fund_name          TEXT NOT NULL,
    action             TEXT NOT NULL,
    amount             REAL NOT NULL,
    current_pct        REAL NOT NULL,
    target_pct         REAL NOT NULL,
    post_rebalance_pct REAL NOT NULL,
    is_model_fund      INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (session_id) REFERENCES rebalance_sessions(session_id)
  )`);

  // ── Seed data ───────────────────────────────────────────────────────────────

  for (const [client_id, client_name, total_invested] of [
    ['C001', 'Amit Sharma', 500000],
    ['C002', 'Priya Nair',  750000],
    ['C003', 'Rohan Mehta', 250000],
  ]) {
    db.run(
      'INSERT OR IGNORE INTO clients (client_id, client_name, total_invested) VALUES (?,?,?)',
      [client_id, client_name, total_invested]
    );
  }

  for (const [fund_id, fund_name, asset_class, allocation_pct] of [
    ['F001', 'Mirae Asset Large Cap Fund',      'EQUITY', 30],
    ['F002', 'Parag Parikh Flexi Cap Fund',     'EQUITY', 25],
    ['F003', 'HDFC Mid Cap Opportunities Fund', 'EQUITY', 20],
    ['F004', 'ICICI Prudential Bond Fund',      'DEBT',   15],
    ['F005', 'Nippon India Gold ETF',           'GOLD',   10],
  ]) {
    db.run(
      'INSERT OR IGNORE INTO model_funds (fund_id, fund_name, asset_class, allocation_pct) VALUES (?,?,?,?)',
      [fund_id, fund_name, asset_class, allocation_pct]
    );
  }

  // Amit Sharma's (C001) holdings intentionally include F006 (not in model_funds)
  // and F003 with current_value = 0 to demonstrate all rebalancing scenarios.
  for (const [holding_id, client_id, fund_id, fund_name, current_value] of [
    [1,  'C001', 'F001', 'Mirae Asset Large Cap Fund',          90000],
    [2,  'C001', 'F002', 'Parag Parikh Flexi Cap Fund',        155000],
    [3,  'C001', 'F003', 'HDFC Mid Cap Opportunities Fund',         0],
    [4,  'C001', 'F004', 'ICICI Prudential Bond Fund',         110000],
    [5,  'C001', 'F005', 'Nippon India Gold ETF',              145000],
    [6,  'C001', 'F006', 'Axis Bluechip Fund',                  80000],  // NOT in model
    [7,  'C002', 'F001', 'Mirae Asset Large Cap Fund',         200000],
    [8,  'C002', 'F002', 'Parag Parikh Flexi Cap Fund',        180000],
    [9,  'C002', 'F003', 'HDFC Mid Cap Opportunities Fund',    150000],
    [10, 'C002', 'F004', 'ICICI Prudential Bond Fund',         120000],
    [11, 'C002', 'F005', 'Nippon India Gold ETF',               75000],
    [12, 'C003', 'F001', 'Mirae Asset Large Cap Fund',          80000],
    [13, 'C003', 'F002', 'Parag Parikh Flexi Cap Fund',         60000],
    [14, 'C003', 'F004', 'ICICI Prudential Bond Fund',          70000],
    [15, 'C003', 'F005', 'Nippon India Gold ETF',               40000],
  ]) {
    db.run(
      'INSERT OR IGNORE INTO client_holdings (holding_id, client_id, fund_id, fund_name, current_value) VALUES (?,?,?,?,?)',
      [holding_id, client_id, fund_id, fund_name, current_value]
    );
  }

  // Persist to disk
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
  db.close();
  console.log('Database initialised and seeded successfully.');
})();
