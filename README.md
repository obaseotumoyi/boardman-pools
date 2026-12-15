# Boardman Pools

**Up or down? Take someone on, on any Solana token, even one that launched this morning.**

Boardman Pools is one-on-one betting on short market moves, on Solana. You post a bet: any token CoinGecko tracks onchain, Up or Down, a stake in SOL, and 15 minutes, 1 hour or 1 day. It goes on a public board, and anyone can take the other side for the same stake. Once someone does, the bet is locked between the two of you and the clock starts. When time is up, CoinGecko's onchain price decides it, and the winner is paid both stakes automatically, with nobody pressing a button. No bookie, no house odds, no pool: always two people.

- **Live app (Solana devnet):** https://boardman-pools.pages.dev
- **Program:** [`8nFTfjMgbtG95ziZy9PNci7NkxeNdUnY6osQtxJMbq5A`](https://explorer.solana.com/address/8nFTfjMgbtG95ziZy9PNci7NkxeNdUnY6osQtxJMbq5A?cluster=devnet) on Solana devnet
- **Hackathon:** Long Tail (CoinGecko API x Superteam), Consumer Apps track
- Data by [CoinGecko API](https://www.coingecko.com/en/api)

## Try it in 2 minutes

1. In Phantom: Settings, Developer Settings, turn on Testnet Mode, then choose **Solana Devnet**. (Solflare and Backpack work too.)
2. Open the app and connect your wallet.
3. Tap **Get free test SOL**: the app's own faucet sends 0.3 test SOL to new wallets.
4. Take an open bet from the board, or post your own. Your bet page shows a live price chart, how far ahead or behind you are, and a countdown. When time is up, you're paid automatically, usually within 2 minutes.

## What's new (built from 14 Dec 2026)

Boardman already existed as a peer-to-peer sports betting app on Base (EVM). Everything here is new for this hackathon:

- **A Solana program,** `boardman_pools` (Anchor 0.32, built for sBPF v3). Each bet's stakes are held in its own program account.
- **Automatic settlement:** a scheduled Cloudflare Worker runs every minute. It reads CoinGecko's 1-minute onchain prices for the start and end of every finished bet, and posts them on chain. The program pays the winner in the same transaction.
- **A web app** for phone and desktop:
  - a board of open bets, filterable by length, side, stake and token;
  - each bet shows the token's price line and % move over the same window as the bet (15 minutes, 1 hour or 24 hours);
  - token search and a "Trending on Solana" feed;
  - bet pages with a live line or candle chart, showing the run-up before the bet started;
  - "Mine" (active and history), a wallet tab, bet alerts, and share links with preview cards.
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
| Search any Solana token | `/onchain/search/pools` |
| Token name, logo and price | `/onchain/networks/{network}/tokens/{address}` |
| Choosing the pool that prices a token | `/onchain/networks/{network}/tokens/{address}/pools?sort=h24_volume_usd_desc` |
| Charts on the board and bet pages | `/onchain/networks/{network}/pools/{pool}/ohlcv/minute` and `/ohlcv/hour` |
| Settling a bet: the price when taken and at the end | `/onchain/networks/{network}/pools/{pool}/ohlcv/minute` with `before_timestamp` |

**Which pool decides the price** (`web/lib/price-pool.js`). A token trades in many pools, and a pool's reported liquidity can be faked. During testing, CoinGecko's top three pools for SOL were MONERO/SOL pairs reporting $1.6 billion of liquidity but trading a few hundred times a day. So the app and the settler use the same rule:
1. Take the pools where the token is traded against USDC, USDT or SOL, with at least $50,000 of liquidity.
2. Pick the one with the most trading volume in the last 24 hours. For SOL that's SOL/USDC.
3. If no pool qualifies, use the token's busiest pool of any kind.

**The price at a moment** is the close of the last 1-minute candle at or before that moment. Quiet tokens can go minutes without a trade, and the last traded price is still the market price. If a pool hasn't traded for 6 hours, there's no fair price: the bet isn't settled and both stakes are refunded.

All CoinGecko calls go through a server-side proxy (`web/functions/api/cg.js`) that only allows the endpoints above. The API key never reaches the browser. Answers are cached for 30 seconds, so many viewers cost one call per chart.

## How a bet works

1. **Post:** a token, Up or Down, a stake (0.01 to 2 SOL) and 15 minutes, 1 hour or 1 day. Your stake goes into the bet's own program account. You can cancel any time until someone takes it, and an untaken bet can't be taken after 24 hours.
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
                            ├─ /api/settle-due   settle every finished bet (needs the cron key)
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

```
cd web
npm install
npm run dev                      # the app, with VITE_PROGRAM_ID set
npm run deploy:cf                # build and deploy to Cloudflare Pages
```

Cloudflare secrets (set with `wrangler pages secret put`, never in the repo):
- `COINGECKO_API_KEY`
- `RESOLVER_SECRET`, a devnet keypair: make one with `npm run resolver:new`
- `SOLANA_RPC`, a devnet RPC URL
- `CRON_KEY`
- `FAUCET_SECRET`, make one with `npm run faucet:new`

Plain settings in `wrangler.toml`: `PROGRAM_ID`, and `COINGECKO_PRO=1` for a paid CoinGecko plan.

The program builds with Anchor 0.32 and Agave 4.3 (`cargo-build-sbf --arch v3`).

## Status and next steps

A working test-network product. Next:
- choose your own expiry for an untaken bet;
- lock the price pool when a bet is taken;
- settle on an average of the final minutes, so a last-second pump can't decide a bet;
- protect the resolver key with a multisig and a time delay.

Real money would need an external audit, a second price source alongside CoinGecko, and licensing in each country it opens in. 18+ only.
