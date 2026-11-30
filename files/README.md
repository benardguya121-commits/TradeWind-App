# Tradewind backend starter (SANDBOX ONLY)

A developer starting point for the real version of the Tradewind app. It runs against **test environments only**:
M-Pesa Daraja sandbox and Alpaca paper trading. No real money moves. The server refuses to start unless `MODE=sandbox`.

Status: the code passes a syntax check but has **not been run against the live sandboxes**. Expect to debug it, and check every
API call against the providers' current documentation.

## What's included
- Accounts: register / login (bcrypt, JWT, rate limiting)
- KYC hook: status flow `none -> pending -> verified`, with a sandbox-only approve route and a clear place to plug in a real provider
- Deposits: M-Pesa STK Push. The customer enters the PIN on their own phone. The callback is confirmed with an STK Query before crediting
- Ledger: append-only table, unique references so repeated callbacks cannot double-credit
- Withdrawals: funds are held and queued for human approval. Automated payout is deliberately not included
- Trading: orders sent to Alpaca paper API, cash held until fill, positions tracked per user
- Bot: server-side `dca` and `dip` strategies with hard limits (max per trade, max trades per day)

## Run it
1. Install Node 18+ and run `npm install`
2. `cp .env.example .env` and fill in the values (Daraja sandbox app at developer.safaricom.co.ke, Alpaca paper keys)
3. Expose the server over HTTPS (for example with ngrok) and set `PUBLIC_URL` to that address so Safaricom can reach the callback
4. `npm start`

## Try the flow
```
curl -X POST $URL/api/auth/register -H 'content-type: application/json' -d '{"email":"a@b.co","password":"a-long-password","name":"Test","phone":"0712345678"}'
# use the token as: -H "authorization: Bearer TOKEN"
POST /api/kyc/start, then POST /api/kyc/sandbox-approve
POST /api/deposits        {"kes": 1000}      -> approve the prompt on the sandbox test phone
GET  /api/portfolio
POST /api/orders          {"symbol":"AAPL","side":"buy","usd":25}
POST /api/bot/start       {"symbol":"AAPL","strategy":"dca","usd":10}
POST /api/withdrawals     {"usd": 5}
```

## Known gaps before real users (see the launch checklist)
- One shared paper account at the broker. A real brokerage needs a licensed partner that supports per-customer accounts and custody
- No partial-fill handling, no market-hours checks, no fees, no corporate actions
- USD/KES conversion is a fixed rate in `.env`; real FX needs a rate source, spreads and disclosure
- No 2FA, password reset, email verification, audit log, admin console or monitoring
- SQLite is for development; production needs a managed database, backups and encryption
- Callback IP allow-listing and a signed KYC webhook still need to be added
- Never log or store PINs, ID images or card data in this server

## Going live
Do not remove the sandbox guard until a licensed partner, legal sign-off and a security review are done. Changing `MODE` is the last step, not the first.
