// Alpaca PAPER trading adapter (test money). Swap this file for your licensed broker's API.
// Check Alpaca's current docs and whether your market/customers are supported before building on it.
const BASE = process.env.ALPACA_BASE || 'https://paper-api.alpaca.markets';
const DATA = 'https://data.alpaca.markets';
const headers = () => ({ 'APCA-API-KEY-ID': process.env.ALPACA_KEY, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET, 'content-type': 'application/json' });
async function call(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: headers() });
  const t = await r.text();
  if (!r.ok) throw new Error('broker ' + r.status + ': ' + t.slice(0, 200));
  return t ? JSON.parse(t) : {};
}
exports.quote = async s => (await call(`${DATA}/v2/stocks/${encodeURIComponent(s)}/trades/latest`)).trade.p;
exports.place = order => call(`${BASE}/v2/orders`, { method: 'POST', body: JSON.stringify(order) });
exports.get = id => call(`${BASE}/v2/orders/${encodeURIComponent(id)}`);
