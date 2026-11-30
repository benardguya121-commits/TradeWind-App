// Safaricom Daraja STK Push. The customer enters their PIN on their own phone; this server never sees it.
// Verify every endpoint and field against the current Daraja docs before relying on this.
const BASE = process.env.MPESA_BASE || 'https://sandbox.safaricom.co.ke';
const ts = () => new Date(Date.now() + 3 * 3600e3).toISOString().replace(/\D/g, '').slice(0, 14); // YYYYMMDDHHmmss, EAT
const pw = t => Buffer.from(process.env.MPESA_SHORTCODE + process.env.MPESA_PASSKEY + t).toString('base64');
async function token() {
  const basic = Buffer.from(process.env.MPESA_KEY + ':' + process.env.MPESA_SECRET).toString('base64');
  const r = await fetch(BASE + '/oauth/v1/generate?grant_type=client_credentials', { headers: { Authorization: 'Basic ' + basic } });
  if (!r.ok) throw new Error('mpesa auth failed ' + r.status);
  return (await r.json()).access_token;
}
async function call(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('mpesa ' + r.status + ' ' + JSON.stringify(j).slice(0, 200));
  return j;
}
exports.normalizePhone = p => {
  const d = String(p || '').replace(/\D/g, '');
  if (/^0[17]\d{8}$/.test(d)) return '254' + d.slice(1);
  return /^254[17]\d{8}$/.test(d) ? d : null;
};
exports.stkPush = (phone, amountKes, ref) => {
  const t = ts();
  return call('/mpesa/stkpush/v1/processrequest', {
    BusinessShortCode: process.env.MPESA_SHORTCODE, Password: pw(t), Timestamp: t,
    TransactionType: 'CustomerPayBillOnline', Amount: amountKes, PartyA: phone,
    PartyB: process.env.MPESA_SHORTCODE, PhoneNumber: phone,
    CallBackURL: process.env.PUBLIC_URL + '/api/mpesa/callback/' + process.env.CALLBACK_SECRET,
    AccountReference: ref, TransactionDesc: 'Tradewind deposit'
  });
};
// Callbacks are not signed, so we confirm the result with Safaricom before crediting anything.
exports.stkQuery = id => {
  const t = ts();
  return call('/mpesa/stkpushquery/v1/query', { BusinessShortCode: process.env.MPESA_SHORTCODE, Password: pw(t), Timestamp: t, CheckoutRequestID: id });
};
