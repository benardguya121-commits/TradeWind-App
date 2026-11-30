require('dotenv').config();
const crypto = require('crypto');
const express = require('express'), helmet = require('helmet'), rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken');
const { db, balance, post, addPos } = require('./db');
const mpesa = require('./mpesa'), broker = require('./broker');

// ---- Safety guard: this starter only runs against test environments ----
const die = m => { console.error('Refusing to start: ' + m); process.exit(1); };
if (process.env.MODE !== 'sandbox') die('MODE must be "sandbox". See README, "Going live".');
if (!/sandbox/.test(process.env.MPESA_BASE || 'sandbox')) die('MPESA_BASE must be the Daraja sandbox.');
if (!/paper/.test(process.env.ALPACA_BASE || 'paper')) die('ALPACA_BASE must be the paper-trading API.');
for (const k of ['JWT_SECRET', 'CALLBACK_SECRET', 'ADMIN_TOKEN', 'PUBLIC_URL']) if (!process.env[k]) die('missing env ' + k);

const FX = +process.env.FX_KES_PER_USD || 129;
const MAX_TRADE = +process.env.MAX_TRADE_USD || 100;
const MAX_BOT_DAY = +process.env.MAX_BOT_TRADES_PER_DAY || 5;
const same = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };

const app = express();
app.use(helmet());
app.use(express.json({ limit: '50kb' }));
const wrap = f => (q, s, n) => Promise.resolve(f(q, s, n)).catch(n);
const bad = (code, msg) => { const e = new Error(msg); e.status = code; throw e; };
const auth = (q, s, n) => {
  try { q.uid = jwt.verify((q.headers.authorization || '').replace('Bearer ', ''), process.env.JWT_SECRET).uid; n(); }
  catch { s.status(401).json({ error: 'Sign in required' }); }
};
const needKyc = (q, s, n) => {
  const u = db.prepare('SELECT kyc_status FROM users WHERE id=?').get(q.uid);
  if (!u || u.kyc_status !== 'verified') return s.status(403).json({ error: 'Identity verification required' });
  n();
};
const sign = uid => jwt.sign({ uid }, process.env.JWT_SECRET, { expiresIn: '2h' });
const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 });

// ---- Accounts ----
app.post('/api/auth/register', authLimit, wrap(async (q, s) => {
  const { email, password, name, phone } = q.body || {};
  if (!/^\S+@\S+\.\S+$/.test(email || '')) bad(400, 'Enter a valid email');
  if (String(password || '').length < 10) bad(400, 'Password must be at least 10 characters');
  const p = mpesa.normalizePhone(phone); if (!p) bad(400, 'Enter a valid Kenyan phone number');
  try {
    const r = db.prepare('INSERT INTO users(email,pass_hash,name,phone) VALUES(?,?,?,?)').run(email.toLowerCase(), await bcrypt.hash(password, 12), String(name || '').slice(0, 80), p);
    s.status(201).json({ token: sign(r.lastInsertRowid) });
  } catch { bad(409, 'That email is already registered'); }
}));
app.post('/api/auth/login', authLimit, wrap(async (q, s) => {
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(String(q.body?.email || '').toLowerCase());
  if (!u || !(await bcrypt.compare(String(q.body?.password || ''), u.pass_hash))) bad(401, 'Wrong email or password');
  s.json({ token: sign(u.id) });
}));
app.get('/api/me', auth, (q, s) => {
  const u = db.prepare('SELECT id,email,name,phone,kyc_status FROM users WHERE id=?').get(q.uid);
  s.json({ ...u, cash_usd: balance(q.uid) / 100 });
});

// ---- KYC (plug in a real provider such as Smile ID; the sandbox approve route is for testing only) ----
app.post('/api/kyc/start', auth, (q, s) => {
  db.prepare("UPDATE users SET kyc_status='pending' WHERE id=? AND kyc_status!='verified'").run(q.uid);
  s.json({ status: 'pending', note: 'Sandbox: call /api/kyc/sandbox-approve. In production, redirect to your KYC provider and set status from its signed webhook.' });
});
app.post('/api/kyc/sandbox-approve', auth, (q, s) => {
  db.prepare("UPDATE users SET kyc_status='verified' WHERE id=? AND kyc_status='pending'").run(q.uid);
  s.json({ status: 'verified (sandbox)' });
});

// ---- Deposits: M-Pesa STK Push. The user approves with their PIN on their own phone. ----
app.post('/api/deposits', auth, needKyc, wrap(async (q, s) => {
  const kes = Math.round(+q.body?.kes);
  if (!(kes >= 10 && kes <= 150000)) bad(400, 'Amount must be between 10 and 150,000 KES');
  const u = db.prepare('SELECT phone FROM users WHERE id=?').get(q.uid);
  const r = await mpesa.stkPush(u.phone, kes, 'TW' + q.uid);
  if (!r.CheckoutRequestID) bad(502, 'M-Pesa did not accept the request');
  db.prepare('INSERT INTO deposits(checkout_id,user_id,kes,usd_cents) VALUES(?,?,?,?)').run(r.CheckoutRequestID, q.uid, kes, Math.round(kes / FX * 100));
  s.status(202).json({ status: 'pending', message: 'Check your phone and enter your M-Pesa PIN there.' });
}));
app.post('/api/mpesa/callback/:secret', (q, s) => {
  if (!same(q.params.secret, process.env.CALLBACK_SECRET)) return s.sendStatus(404);
  s.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  const cb = q.body?.Body?.stkCallback; if (!cb) return;
  settleDeposit(cb).catch(e => console.error('deposit settle', e.message));
});
async function settleDeposit(cb) {
  const dep = db.prepare("SELECT * FROM deposits WHERE checkout_id=? AND status='pending'").get(cb.CheckoutRequestID);
  if (!dep) return;
  if (Number(cb.ResultCode) !== 0) return void db.prepare("UPDATE deposits SET status='failed' WHERE checkout_id=?").run(dep.checkout_id);
  const items = cb.CallbackMetadata?.Item || [];
  const paid = Number((items.find(i => i.Name === 'Amount') || {}).Value);
  const check = await mpesa.stkQuery(dep.checkout_id); // do not trust the callback alone
  if (Number(check.ResultCode) !== 0 || paid !== dep.kes) return void db.prepare("UPDATE deposits SET status='review' WHERE checkout_id=?").run(dep.checkout_id);
  db.transaction(() => {
    db.prepare("UPDATE deposits SET status='completed' WHERE checkout_id=?").run(dep.checkout_id);
    post(dep.user_id, 'deposit', dep.usd_cents, 'dep:' + dep.checkout_id);
  })();
}

// ---- Withdrawals: funds are held and queued for human review. Payout (M-Pesa B2C) is intentionally not automated here. ----
app.post('/api/withdrawals', auth, needKyc, (q, s) => {
  const cents = Math.round(+q.body?.usd * 100);
  if (!(cents >= 100)) bad(400, 'Minimum withdrawal is 1 USD');
  const id = db.transaction(() => {
    if (balance(q.uid) < cents) bad(400, 'Insufficient cash');
    const r = db.prepare('INSERT INTO withdrawals(user_id,usd_cents) VALUES(?,?)').run(q.uid, cents);
    post(q.uid, 'withdraw_hold', -cents, 'wd:' + r.lastInsertRowid);
    return r.lastInsertRowid;
  })();
  s.status(202).json({ id, status: 'pending_review' });
});
app.post('/api/admin/withdrawals/:id/approve', (q, s) => {
  if (!same(q.headers['x-admin-token'] || '', process.env.ADMIN_TOKEN)) return s.sendStatus(404);
  const r = db.prepare("UPDATE withdrawals SET status='approved' WHERE id=? AND status='pending_review'").run(q.params.id);
  s.json({ approved: r.changes === 1, note: 'Sandbox: no money moves. Pay out through your payment partner.' });
});

// ---- Trading ----
function release(id) {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  db.transaction(() => {
    db.prepare("UPDATE orders SET status='rejected' WHERE id=?").run(id);
    if (o.side === 'buy') post(o.user_id, 'order_release', o.hold_cents, 'rel:' + id); else addPos(o.user_id, o.symbol, o.qty);
  })();
}
async function placeOrder(uid, { symbol, side, usd, qty }) {
  symbol = String(symbol || '').toUpperCase();
  if (!/^[A-Z.]{1,6}$/.test(symbol)) bad(400, 'Invalid symbol');
  if (!['buy', 'sell'].includes(side)) bad(400, 'Side must be buy or sell');
  const id = db.transaction(() => {
    if (side === 'buy') {
      if (!(usd > 0 && usd <= MAX_TRADE)) bad(400, `Amount must be above 0 and at most ${MAX_TRADE} USD`);
      const hold = Math.round(usd * 100);
      if (balance(uid) < hold) bad(400, 'Insufficient cash');
      const r = db.prepare("INSERT INTO orders(user_id,symbol,side,hold_cents) VALUES(?,?,'buy',?)").run(uid, symbol, hold);
      post(uid, 'order_hold', -hold, 'hold:' + r.lastInsertRowid);
      return r.lastInsertRowid;
    }
    const p = db.prepare('SELECT qty FROM positions WHERE user_id=? AND symbol=?').get(uid, symbol);
    if (!(qty > 0) || !p || p.qty < qty - 1e-9) bad(400, 'You do not hold that much ' + symbol);
    db.prepare('UPDATE positions SET qty=qty-? WHERE user_id=? AND symbol=?').run(qty, uid, symbol);
    return db.prepare("INSERT INTO orders(user_id,symbol,side,qty) VALUES(?,?,'sell',?)").run(uid, symbol, qty).lastInsertRowid;
  })();
  try {
    const base = { symbol, side, type: 'market', time_in_force: 'day', client_order_id: 'tw-' + id };
    const o = await broker.place(side === 'buy'
      ? { ...base, notional: (Math.round(usd * 100) / 100).toFixed(2) }
      : { ...base, qty: String(qty) });
    db.prepare('UPDATE orders SET broker_id=? WHERE id=?').run(o.id, id);
  } catch (e) { release(id); throw e; }
  return id;
}
// Polls the broker and settles the ledger when orders fill. (Partial fills are not handled in this starter.)
async function reconcile() {
  for (const o of db.prepare("SELECT * FROM orders WHERE status='open' AND broker_id IS NOT NULL").all()) {
    try {
      const b = await broker.get(o.broker_id);
      if (b.status === 'filled') {
        const fq = +b.filled_qty, val = Math.round(fq * +b.filled_avg_price * 100);
        db.transaction(() => {
          if (o.side === 'buy') { post(o.user_id, 'order_adjust', o.hold_cents - val, 'adj:' + o.id); addPos(o.user_id, o.symbol, fq); }
          else post(o.user_id, 'sale_proceeds', val, 'sell:' + o.id);
          db.prepare("UPDATE orders SET status='filled' WHERE id=?").run(o.id);
        })();
      } else if (['canceled', 'rejected', 'expired'].includes(b.status)) release(o.id);
    } catch (e) { console.error('reconcile', o.id, e.message); }
  }
}
app.get('/api/quote/:symbol', auth, wrap(async (q, s) => s.json({ symbol: q.params.symbol.toUpperCase(), price: await broker.quote(q.params.symbol.toUpperCase()) })));
app.post('/api/orders', auth, needKyc, wrap(async (q, s) => s.status(202).json({ id: await placeOrder(q.uid, q.body || {}), status: 'open' })));
app.get('/api/portfolio', auth, (q, s) => s.json({
  cash_usd: balance(q.uid) / 100,
  positions: db.prepare('SELECT symbol,qty FROM positions WHERE user_id=? AND qty>0').all(q.uid),
  orders: db.prepare('SELECT id,symbol,side,qty,hold_cents,status,created_at FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 50').all(q.uid)
}));

// ---- Bot: runs on the server, with hard limits (max per trade, max trades per day). Buys only; sells stay manual. ----
const hist = {};
app.post('/api/bot/start', auth, needKyc, (q, s) => {
  const { symbol, strategy, usd } = q.body || {};
  if (!/^[A-Z.]{1,6}$/.test(String(symbol || '').toUpperCase())) bad(400, 'Invalid symbol');
  if (!['dca', 'dip'].includes(strategy)) bad(400, 'Strategy must be dca or dip');
  if (!(usd > 0 && usd <= MAX_TRADE)) bad(400, `Amount must be above 0 and at most ${MAX_TRADE} USD`);
  db.prepare("INSERT INTO bots(user_id,symbol,strategy,amount_cents,active) VALUES(?,?,?,?,1) ON CONFLICT(user_id) DO UPDATE SET symbol=excluded.symbol,strategy=excluded.strategy,amount_cents=excluded.amount_cents,active=1")
    .run(q.uid, String(symbol).toUpperCase(), strategy, Math.round(usd * 100));
  s.json({ active: true, max_trades_per_day: MAX_BOT_DAY });
});
app.post('/api/bot/stop', auth, (q, s) => { db.prepare('UPDATE bots SET active=0 WHERE user_id=?').run(q.uid); s.json({ active: false }); });
app.get('/api/bot', auth, (q, s) => s.json(db.prepare('SELECT symbol,strategy,amount_cents,active,trades_today FROM bots WHERE user_id=?').get(q.uid) || { active: 0 }));
async function runBots() {
  const day = new Date().toISOString().slice(0, 10);
  for (const b of db.prepare('SELECT * FROM bots WHERE active=1').all()) {
    try {
      if (b.day !== day) { db.prepare('UPDATE bots SET day=?,trades_today=0 WHERE user_id=?').run(day, b.user_id); b.trades_today = 0; }
      const p = await broker.quote(b.symbol);
      const h = (hist[b.symbol] = (hist[b.symbol] || []).concat(p).slice(-30));
      if (b.trades_today >= MAX_BOT_DAY) continue;
      const avg = h.reduce((x, y) => x + y, 0) / h.length;
      if (!(b.strategy === 'dca' || (b.strategy === 'dip' && h.length >= 10 && p < avg * 0.997))) continue;
      await placeOrder(b.user_id, { symbol: b.symbol, side: 'buy', usd: b.amount_cents / 100 });
      db.prepare('UPDATE bots SET trades_today=trades_today+1 WHERE user_id=?').run(b.user_id);
    } catch (e) { console.error('bot', b.user_id, e.message); }
  }
}

app.use((e, q, s, n) => { console.error(e.message); s.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong' }); });
app.listen(+process.env.PORT || 3000, () => {
  console.log('Tradewind sandbox backend running (test money only)');
  setInterval(() => reconcile().catch(e => console.error(e.message)), 15000);
  setInterval(() => runBots().catch(e => console.error(e.message)), (+process.env.BOT_INTERVAL_SEC || 900) * 1000);
});
