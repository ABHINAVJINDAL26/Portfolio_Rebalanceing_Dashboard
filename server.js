'use strict';

const express = require('express');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 3000;
const DB_PATH = path.join(__dirname, 'model_portfolio.db');

// ── Database ──────────────────────────────────────────────────────────────────
let db; // sql.js Database instance (in-memory)

async function loadDb() {
  const SQL = await initSqlJs();
  const fileBuffer = fs.readFileSync(DB_PATH);
  db = new SQL.Database(fileBuffer);
}

/** Persist the in-memory DB back to disk. */
function saveDb() {
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

/** Return the first row matching the query, or null. */
function getOne(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row;
}

/** Return all rows matching the query. */
function getAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

/** Execute a write statement; returns the last inserted rowid. */
function run(sql, params = []) {
  db.run(sql, params);
  const r = db.exec('SELECT last_insert_rowid()');
  return r[0].values[0][0];
}

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── Helper: build rebalancing analysis ───────────────────────────────────────
function buildAnalysis(clientId) {
    
  // 1. Fetch client
  const client = getOne('SELECT * FROM clients WHERE client_id = ?', [clientId]);
  if (!client) return null;

  // 2. Fetch holdings
  const holdings = getAll(
    'SELECT holding_id, fund_id, fund_name, current_value ' +
    'FROM client_holdings WHERE client_id = ?',
    [clientId]
  );

  // 3. Total portfolio value from holdings
  const totalPortfolio = holdings.reduce((sum, h) => sum + h.current_value, 0);

  // 4. All model funds (keyed by fund_id)
  const modelFunds = getAll('SELECT * FROM model_funds');
  const modelMap = {};
  for (const mf of modelFunds) modelMap[mf.fund_id] = mf;

  // 5. Build rebalance items
  const items = [];
  const seenFundIds = new Set();

  for (const h of holdings) {
    seenFundIds.add(h.fund_id);
    const mf = modelMap[h.fund_id];
    const currentPct =
      totalPortfolio > 0 ? (h.current_value / totalPortfolio) * 100 : 0;

    if (!mf) {
      // Fund in holdings but NOT in model → REVIEW
      items.push({
        fund_id: h.fund_id,
        fund_name: h.fund_name,
        target_pct: 0,
        current_pct: +currentPct.toFixed(4),
        drift: +(-currentPct).toFixed(4),
        action: 'REVIEW',
        amount: 0,
        post_rebalance_pct: +currentPct.toFixed(4),
        is_model_fund: 0,
      });
    } else {
      const targetPct = mf.allocation_pct;
      const drift = targetPct - currentPct;
      const action = drift > 0 ? 'BUY' : drift < 0 ? 'SELL' : 'HOLD';
      const amount = Math.abs(drift * totalPortfolio) / 100;
      const postPct =
        totalPortfolio > 0
          ? ((h.current_value + (action === 'BUY' ? amount : -amount)) /
              totalPortfolio) *
            100
          : targetPct;
      items.push({
        fund_id: h.fund_id,
        fund_name: h.fund_name,
        target_pct: +targetPct.toFixed(4),
        current_pct: +currentPct.toFixed(4),
        drift: +drift.toFixed(4),
        action,
        amount: +amount.toFixed(2),
        post_rebalance_pct: +postPct.toFixed(4),
        is_model_fund: 1,
      });
    }
  }

  // 6. Model funds NOT yet in holdings (current = 0, action = BUY)
  for (const mf of modelFunds) {
    if (!seenFundIds.has(mf.fund_id)) {
      const targetPct = mf.allocation_pct;
      const drift = targetPct; // current is 0
      const amount = (drift * totalPortfolio) / 100;
      items.push({
        fund_id: mf.fund_id,
        fund_name: mf.fund_name,
        target_pct: +targetPct.toFixed(4),
        current_pct: 0,
        drift: +drift.toFixed(4),
        action: 'BUY',
        amount: +amount.toFixed(2),
        post_rebalance_pct: +targetPct.toFixed(4),
        is_model_fund: 1,
      });
    }
  }

  // 7. Totals
  const totalToBuy = items
    .filter((i) => i.action === 'BUY')
    .reduce((s, i) => s + i.amount, 0);
  const totalToSell = items
    .filter((i) => i.action === 'SELL')
    .reduce((s, i) => s + i.amount, 0);
  const netCashNeeded = totalToBuy - totalToSell;

  return {
    client,
    totalPortfolio: +totalPortfolio.toFixed(2),
    items,
    totalToBuy: +totalToBuy.toFixed(2),
    totalToSell: +totalToSell.toFixed(2),
    netCashNeeded: +netCashNeeded.toFixed(2),
  };
}

// ── GET /api/portfolio/:clientId ──────────────────────────────────────────────
app.get('/api/portfolio/:clientId', (req, res) => {
  try {
    const analysis = buildAnalysis(req.params.clientId);
    if (!analysis) {
      return res.status(404).json({ error: 'Client not found' });
    }
    res.json(analysis);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── POST /api/rebalance/:clientId ─────────────────────────────────────────────
app.post('/api/rebalance/:clientId', (req, res) => {
  try {
    const analysis = buildAnalysis(req.params.clientId);
    if (!analysis) {
      return res.status(404).json({ error: 'Client not found' });
    }

    db.run('BEGIN');
    try {
      // Insert session
      const sessionId = run(
        `INSERT INTO rebalance_sessions
           (client_id, created_at, portfolio_value, total_to_buy, total_to_sell, net_cash_needed, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          req.params.clientId,
          new Date().toISOString(),
          analysis.totalPortfolio,
          analysis.totalToBuy,
          analysis.totalToSell,
          analysis.netCashNeeded,
          'PENDING',
        ]
      );

      // Insert items
      for (const item of analysis.items) {
        db.run(
          `INSERT INTO rebalance_items
             (session_id, fund_id, fund_name, action, amount,
              current_pct, target_pct, post_rebalance_pct, is_model_fund)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            sessionId,
            item.fund_id,
            item.fund_name,
            item.action,
            item.amount,
            item.current_pct,
            item.target_pct,
            item.post_rebalance_pct,
            item.is_model_fund,
          ]
        );
      }

      db.run('COMMIT');
      saveDb(); // persist in-memory DB back to disk
      res.json({ success: true, sessionId });
    } catch (innerErr) {
      db.run('ROLLBACK');
      throw innerErr;
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── GET /api/sessions/:clientId ───────────────────────────────────────────────
app.get('/api/sessions/:clientId', (req, res) => {
  try {
    const sessions = getAll(
      `SELECT s.session_id, s.created_at, s.portfolio_value,
              s.total_to_buy, s.total_to_sell, s.net_cash_needed, s.status
       FROM rebalance_sessions s
       WHERE s.client_id = ?
       ORDER BY s.session_id DESC`,
      [req.params.clientId]
    );

    // Attach items for each session
    for (const s of sessions) {
      s.items = getAll(
        `SELECT fund_name, action, amount, current_pct, target_pct, is_model_fund
         FROM rebalance_items WHERE session_id = ? ORDER BY item_id`,
        [s.session_id]
      );
    }

    res.json(sessions);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────
loadDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Portfolio Rebalancer running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to load database:', err);
    process.exit(1);
  });
