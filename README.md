# Boardman Pools

**Up or down? Take someone on, on any Solana token, even one that launched this morning.**

Boardman Pools is one-on-one betting on short market moves, on Solana. You post a bet: any token CoinGecko tracks onchain, Up or Down, a stake in SOL, and 15 minutes, 1 hour or 1 day. It goes on a public board, and anyone can take the other side for the same stake. Once someone does, the bet is locked between the two of you and the clock starts. When time is up, CoinGecko's onchain price decides it, and the winner is paid both stakes automatically, with nobody pressing a button. No bookie, no house odds, no pool: always two people.

- **Live app (Solana devnet):** https://boardman-pools.pages.dev
- **Program:** [`8nFTfjMgbtG95ziZy9PNci7NkxeNdUnY6osQtxJMbq5A`](https://explorer.solana.com/address/8nFTfjMgbtG95ziZy9PNci7NkxeNdUnY6osQtxJMbq5A?cluster=devnet) on Solana devnet
- **Hackathon:** Long Tail (CoinGecko API x Superteam), Consumer Apps track
- Powered by [CoinGecko API](https://www.coingecko.com/en/api?utm_source=boardman-pools&utm_medium=referral)

| The Dashboard | A live bet |
|---|---|
| ![Open bets with each token's price move](docs/board.jpg) | ![A live 15-minute bet](docs/bet-live.jpg) |
| **Paid automatically** | **The payout on Solana** |
| ![The result page](docs/bet-result.jpg) | ![The settle transaction on Solana Explorer](docs/payout-explorer.jpg) |

## Try it in 2 minutes

1. In Phantom: Settings, Developer Settings, turn on Testnet Mode, then choose **Solana Devnet**. (Solflare and Backpack work too.)
2. Open the app and connect your wallet.
3. Tap **Get free test SOL**: the app's own faucet sends 0.3 test SOL to new wallets.
4. Take an open bet from the board, or post your own. Your bet page shows a live price chart, how far ahead or behind you are, and a countdown. When time is up, you're paid automatically, usually within 2 minutes.

## What we built during the hackathon

Boardman is a one-on-one staking product and Boardman-Pools allows users and traders to stake against their peers based on market movement of any available token. We built this for the Long Tail Hackathon (Coingecko API x Superteam) on Solana.

- **A Solana program,** `boardman_pools` (Anchor 0.32, built for sBPF v3). Each bet's stakes are held in its own program account.
- **Automatic settlement:** a scheduled Cloudflare Worker runs every minute. It reads CoinGecko's 1-minute onchain prices for the start and end of every finished bet, and posts them on chain. The program pays the winner in the same transaction.
- **A web app** for phone and desktop:
  - a board of open bets, filterable by length, side, stake and token;
  - each bet shows the token's price line and % move over the same window as the bet (15 minutes, 1 hour or 24 hours);
  - a Tokens page: search any Solana token, or browse all tokens, trending, most traded and your starred favourites (price, 24 h move and a star on every row);
  - Home with open bets, your recent tokens, trending, most traded and recent results;
  - bet pages with a live line or candle chart you can zoom (buttons, pinch or keys), showing the run-up before the bet started;
  - a choice of how long an untaken bet stays open (1 hour, 6 hours, 24 hours by default, or 3 days), with automatic refunds when nobody takes it;
  - "My bets" with active, history (each with its real price line) and an activity log, plus Settings (wallet, alerts, default expiry, help);
  - a five-step walkthrough for new players, replayable from Settings;
  - bet alerts and share links with preview cards.
- **Trust and safety in the UI:**
  - a verified list of well-known token addresses;
  - a "Lookalike" warning on copycat tokens (for example a fake BONK);
  - a low-liquidity warning on thin tokens;
  - tokens with no CoinGecko trading price can't be bet on.
- **A built-in test-SOL faucet,** so judges and new users can play without hunting for devnet SOL.

Reused from Boardman: the brand, the visual design system and the plain-language copy rules.

## How the CoinGecko API is used

Everything runs on CoinGecko's onchain (GeckoTerminal) data, which is why long-tail tokens work: a token that started trading today already has a price and 1-minute candles.

| What | Endpoint |
| --- | --- |
| Trending long-tail tokens | `/onchain/networks/solana/trending_pools` |
| "Most traded" and "All tokens" lists | `/onchain/networks/solana/pools?sort=h24_tx_count_desc` and `?sort=h24_volume_usd_desc` |
| Prices for a whole list of favourites in one call | `/onchain/simple/networks/solana/token_price/{addresses}?include_24hr_price_change=true` |
| Search any Solana token | `/onchain/search/pools` |
| Token name, logo and price | `/onchain/networks/{network}/tokens/{address}` |
| Choosing the pool that prices a token | `/onchain/networks/{network}/tokens/{address}/pools?sort=h24_volume_usd_desc` |
| Charts on the board and bet pages (finished bets use `before_timestamp`) | `/onchain/networks/{network}/pools/{pool}/ohlcv/minute` and `/ohlcv/hour` |
| Settling a bet: the price when taken and at the end | `/onchain/networks/{network}/pools/{pool}/ohlcv/minute` with `before_timestamp` |

**Which pool decides the price** (`web/lib/price-pool.js`). A token trades in many pools, and a pool's reported liquidity can be faked. During testing, CoinGecko's top three pools for SOL were MONERO/SOL pairs reporting $1.6 billion of liquidity but trading a few hundred times a day. So the app and the settler use the same rule:
1. Take the pools where the token is traded against USDC, USDT or SOL, with at least $50,000 of liquidity.
2. Pick the one with the most trading volume in the last 24 hours. For SOL that's SOL/USDC.
3. If no pool qualifies, use the token's busiest pool of any kind.

**The price at a moment** is the close of the last 1-minute candle that had fully closed by that moment, so no trade made after the bet started (or ended) can count. Quiet tokens can go minutes without a trade, and the last traded price is still the market price. If a pool hasn't traded for 6 hours, there's no fair price: the bet isn't settled and both stakes are refunded.

All CoinGecko calls go through a server-side proxy (`web/functions/api/cg.js`) that only allows the endpoints above. The API key never reaches the browser. Answers are cached for 30 seconds, so many viewers cost one call per chart.

## How Solana is used

- **A Solana program holds the money.** `boardman_pools` (Anchor) creates one account per bet. The poster's stake goes in when they post, and the taker's stake goes in when they take. Nobody, including Boardman, can withdraw it, except as the rules below allow.
- **People sign with their own wallet.** Posting, taking and cancelling are transactions the player signs in Phantom, Solflare or Backpack. The app never holds a key.
- **Settlement is on chain.** The settler signs one `settle` transaction carrying the start and end prices. In that same transaction the program checks the times, then pays the winner and the 3% fee, or refunds both if the prices are equal. Every payout can be checked on Solana Explorer. One real example: [this settle transaction](https://explorer.solana.com/tx/3nLijcbGmuJ9ZQfQNffbz9o8o3mNtFCGXN2x1kZ1mGT5gQxzqzwMrwv5Z6NwkKfiNW3Yr969hpRUPk31fhWN8mhy?cluster=devnet).
- **Safety nets in the program.** If no result arrives within 3 days, anyone can refund both stakes. An untaken bet can't be taken after its expiry (chosen by the poster: 1 hour to 3 days, 24 hours by default). Then `refund_expired` sends the stake back to the poster, and only to the poster; the every-minute job calls it automatically. The poster can also cancel at any time before the bet is taken.
- **Devnet for now.** Test SOL has no value. The app's built-in faucet gives new wallets 0.3 test SOL.

## How a bet works

1. **Post:** a token, Up or Down, a stake (0.01 to 2 SOL) and 15 minutes, 1 hour or 1 day. Your stake goes into the bet's own program account. You choose how long it stays open (24 hours by default). You can cancel any time until someone takes it; if nobody does, your stake comes back automatically.
2. **Take:** anyone else puts in the same stake on the other side. The bet is now locked to the two of you, and the clock starts.
3. **Settle:** a minute after the end, the settler reads CoinGecko's price at the start and the end and posts both. The program checks the times and pays the winner both stakes less a 3% fee, in the same transaction. Nobody can supply their own price: the settle endpoint takes only a bet address.
4. **Same price, or no result:** if the start and end prices are equal, or no result arrives within 3 days, both stakes are refunded with no fee.

Tested end to end on devnet: bets on POPCAT, BONK, BROK and others paid out on their own within about 2 minutes of ending, with the 3% fee reaching the treasury each time.

## Safety rules in the program (`program/src/lib.rs`)

- A stake can only go to that bet's winner, back to its two players, or the fee fixed when the bet was posted (5% at most; 3% is set).
- The resolver key can only post two prices, once, after time is up. It can't choose the winner or send money anywhere else.
- You can't take your own bet, and a taken bet can't be taken again.
- Test-network caps: 0.01 to 2 SOL per stake.

## Architecture

```
Browser (React + Vite) ──> Cloudflare Pages
                            ├─ /api/cg          CoinGecko proxy (allow-list, key on the server, 30 s cache)
                            ├─ /api/settle       settle one bet (anyone can call; it takes only a bet address)
                            ├─ /api/settle-due   settle every finished bet and refund expired ones (needs the cron key)
                            ├─ /api/drip         test-SOL faucet (limits per wallet and per IP)
                            └─ /b/<bet>          share link with a preview card
Cron Worker (every minute) ──> /api/settle-due
Settler ──> Solana devnet program (pays out in the same transaction)
```

## Repository layout

- `program/`: the Anchor program, `boardman_pools`.
- `web/src/`: the app (`App.tsx`, `cg.ts` for CoinGecko, `chain.ts` for Solana).
- `web/lib/`: code shared by the app and the server (instruction building, the pool rule).
- `web/functions/`: Cloudflare Pages functions (the proxy, settling, the faucet, share links).
- `web/server/`: settlement and CoinGecko helpers used by the functions.
- `web/cron/`: the every-minute Worker.
- `web/scripts/`: devnet helpers (make the resolver and faucet keys, seed the board).

## Run it yourself

The quickest way to judge it is the live app above. To run your own copy:

```
cd web
npm install
cp .env.example .env              # the program address (already filled in)
cp .dev.vars.example .dev.vars    # add your own CoinGecko API key here
npm run local                     # builds, then serves the app and its API on http://localhost:8788
```

- **Without a resolver key,** the app runs fully (board, charts, posting and taking with your wallet), but it won't pay out finished bets. Payouts on the live site are made by the real settler.
- **Never commit real keys.** `.env`, `.dev.vars` and every key file are ignored by git. Only the `.example` files, which hold placeholders, are in the repo.

Deploying to Cloudflare Pages uses `npm run deploy:cf`. Secrets are set with `wrangler pages secret put`, never in the repo:
- `COINGECKO_API_KEY`
- `RESOLVER_SECRET`, a devnet keypair: make one with `npm run resolver:new`
- `SOLANA_RPC`, a devnet RPC URL
- `CRON_KEY`
- `FAUCET_SECRET`, made with `npm run faucet:new`

Plain settings in `wrangler.toml`: `PROGRAM_ID`, and `COINGECKO_PRO=1` for a paid CoinGecko plan.

The program builds with Anchor 0.32 and Agave 4.3 (`cargo-build-sbf --arch v3`).

## Status and next steps

A working test-network product. Next:
- live charts over CoinGecko's WebSocket (onchain trades and 1-minute candles), through a small relay that keeps the API key on the server;
- lock the price pool when a bet is taken;
- settle on an average of the final minutes, so a last-second pump can't decide a bet;
- protect the resolver key with a multisig and a time delay.

Real money would need an external audit, a second price source alongside CoinGecko, and licensing in each country it opens in. 18+ only.
