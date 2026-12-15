# Boardman Pools

**Stake against another trader on where any Solana token goes next.**

Pick a token, call it up or down, and wait for someone to take the other side. When time runs out, CoinGecko's price settles it and a Solana program pays the winner.

[Try it ↗](https://boardman-pools.pages.dev) · [Watch the demo ↗](https://youtu.be/L3C4ondg_U4) · [Run it locally](#10--run-it-yourself) · [What works today](#11--what-works-today) · [Long Tail hackathon ↗](https://superteam.fun/earn/hackathon/long-tail)

SOLANA DEVNET / ANCHOR 0.32 / COINGECKO ONCHAIN API / CLOUDFLARE PAGES + WORKERS / REACT

| Home, with the walkthrough for new players | Tokens: the most traded on Solana |
|---|---|
| ![Home with the walkthrough for new players](docs/home-tour.jpg) | ![The Tokens page: most traded on Solana, from CoinGecko](docs/tokens.jpg) |
| **A finished stake, settled on CoinGecko's price** | **The payout on Solana Explorer** |
| ![A finished bet, settled on CoinGecko's price](docs/bet-result.jpg) | ![The payout transaction on Solana Explorer: winner +0.194 SOL, fee +0.006 SOL](docs/payout-explorer.jpg) |

Powered by [CoinGecko API](https://www.coingecko.com/en/api?utm_source=boardman-pools&utm_medium=referral).

---

## Contents

| | |
|---|---|
| [01 · Where this comes from](#01--where-this-comes-from) | Boardman, and why Pools exists |
| [02 · The idea](#02--the-idea) | Two people, one token, one window of time |
| [03 · The life of a stake](#03--the-life-of-a-stake) | Post, take, settle, refund |
| [04 · How the CoinGecko API is used](#04--how-the-coingecko-api-is-used) | Every endpoint, and the pricing rule |
| [05 · How Solana is used](#05--how-solana-is-used) | The program, the instructions, who can move money |
| [06 · Architecture](#06--architecture) | What runs where |
| [07 · Engineering decisions](#07--engineering-decisions) | The things that broke, and what I changed |
| [08 · Built for the hackathon](#08--built-for-the-hackathon) | Everything here is from December 2026 |
| [09 · Repository map](#09--repository-map) | Where the code lives |
| [10 · Run it yourself](#10--run-it-yourself) | Setup, keys, deploy |
| [11 · What works today](#11--what-works-today) | Proven on chain, and what isn't yet |

---

## 01 · Where this comes from

Boardman is a one-on-one staking product. Two people disagree about an outcome, both put money down, the stakes wait in escrow, and the winner is paid automatically when the result is known. No house setting odds, no pool of strangers. You against one other person, on terms you both saw before you agreed.

The first version of Boardman was built around sports and events. The question I kept getting from traders was simpler: *can I do this on a price?* Not a prediction market with order books and liquidity providers. Just me saying BONK is going down in the next hour, and somebody who thinks otherwise putting the same amount against me.

Boardman Pools is that. It lets users and traders stake against their peers on the market movement of any token CoinGecko tracks on Solana, including tokens that started trading this morning.

## 02 · The idea

You post a stake:

- **a token:** anything with a CoinGecko onchain price on Solana;
- **a direction:** Up or Down;
- **an amount:** 0.01 to 2 SOL on devnet;
- **a length:** 15 minutes, 1 hour or 1 day;
- **how long it stays open:** 1 hour, 6 hours, 24 hours (the default) or 3 days.

It goes on a public board. Anyone can take the opposite side for the same amount. The moment they do, the stake is locked between the two of you and the clock starts. When it ends, the price at the start and the price at the end decide it. The winner gets both stakes less a 3% fee. Same price, both get their money back.

If nobody takes it before it expires, the stake goes back to you without you doing anything.

That's the whole product. Everything else in this repository is there to make those few sentences true and checkable.

## 03 · The life of a stake

| Stage | Who acts | What happens on chain |
|---|---|---|
| **Post** | You, in your own wallet | `create_bet_v2` makes a program account for this stake and moves your SOL into it. The expiry you picked is stored in the account. |
| **Take** | Anyone else, in their wallet | `take_bet` moves the same amount in from the taker. The start time is recorded. Nobody else can take it now. |
| **Settle** | The settler, a minute after the end | `settle` carries two prices: the one at the start and the one at the end. The program checks the times and pays the winner and the fee in the same transaction. |
| **Refund (no taker)** | Anyone, after expiry | `refund_expired` sends the stake back to the poster. It can't send it anywhere else. A scheduled job calls it every minute. |
| **Refund (no result)** | Anyone, 3 days after the end | `refund_timeout` returns both stakes if a result never arrived. |

You can also cancel your own stake any time before someone takes it (`cancel_bet`).

What the poster and taker see along the way: a live chart with the start price marked, a plain "you're ahead" or "you're behind", a countdown, and afterwards a result page with a link to the payout on Solana Explorer.

## 04 · How the CoinGecko API is used

Everything runs on CoinGecko's onchain (GeckoTerminal) data. That's what makes the long tail work: a token that launched today already has pools, a price and 1-minute candles, long before anyone lists it anywhere else.

| What it's for | Endpoint |
|---|---|
| Trending tokens on Home and Tokens | `/onchain/networks/solana/trending_pools` |
| "Most traded" and "All tokens" | `/onchain/networks/solana/pools?sort=h24_tx_count_desc` and `sort=h24_volume_usd_desc` |
| Pricing a whole favourites list in one call | `/onchain/simple/networks/solana/token_price/{addresses}?include_24hr_price_change=true` |
| Search any Solana token | `/onchain/search/pools` |
| Token name, logo, live price | `/onchain/networks/{network}/tokens/{address}` |
| Choosing the pool that prices a token | `/onchain/networks/{network}/tokens/{address}/pools?sort=h24_volume_usd_desc` |
| Charts on cards and stake pages | `/onchain/networks/{network}/pools/{pool}/ohlcv/minute` and `/ohlcv/hour` |
| Settling: the price at the start and at the end | `/onchain/networks/{network}/pools/{pool}/ohlcv/minute` with `before_timestamp` |

**Which pool decides the price.** A token trades in many pools, and a pool's reported liquidity can be meaningless. The app and the settler share one rule (`web/lib/price-pool.js`):

1. Keep the pools where the token is the base, quoted in USDC, USDT or SOL, with at least $50,000 of liquidity.
2. Of those, use the one with the most 24-hour volume.
3. If none qualifies, fall back to the token's busiest pool of any kind.

**The price at a moment** is the close of the last 1-minute candle that had fully closed by then. A trade that happens after the stake was taken can't leak into its start price. If a pool hasn't traded for 6 hours, there is no fair price, nothing is settled, and the refund path applies.

**Where the key lives.** Every CoinGecko call goes through a small proxy (`web/functions/api/cg.js`) with an allow-list of exactly these endpoints. The API key is a Cloudflare secret and never reaches a browser. Answers are cached for 30 seconds, so a hundred people watching one chart cost one call.

**Attribution.** CoinGecko's logo and "Powered by CoinGecko API", linked to CoinGecko, sit directly under every list and chart that shows their data, following their [attribution guide](https://brand.coingecko.com/resources/attribution-guide).

## 05 · How Solana is used

The money never sits with Boardman. It sits in a program, `boardman_pools` (Anchor 0.32, built for sBPF v3), at [`8nFTfjMgbtG95ziZy9PNci7NkxeNdUnY6osQtxJMbq5A`](https://explorer.solana.com/address/8nFTfjMgbtG95ziZy9PNci7NkxeNdUnY6osQtxJMbq5A?cluster=devnet) on devnet.

Each stake is its own program account, addressed by its number. Players sign everything that touches their own money in their own wallet: Phantom, Solflare or Backpack. The app never holds a player's key.

| Instruction | Signed by | What it can do |
|---|---|---|
| `create_bet` / `create_bet_v2` | The poster | Open a stake and move the poster's SOL in. v2 takes the expiry. |
| `take_bet` | The taker | Move the same amount in, start the clock. Not your own stake, not twice. |
| `cancel_bet` | The poster | Before it's taken: stake back to the poster. |
| `settle` | The resolver key | Once, after the end: post two prices. The program decides the winner. |
| `refund_expired` | Anyone | After expiry, untaken: stake back to the poster only. |
| `refund_timeout` | Anyone | 3 days after the end with no result: both stakes back. |

The rules I care most about are in the program, not in the app:

- A stake can only ever go to its winner, back to its own two players, or to the fee account fixed when it was posted (at most 5%; 3% is set).
- The resolver key can post two prices for a finished stake, once. It can't pick the winner, change the fee, or send money anywhere.
- Nobody can pass their own prices to the settle endpoint. It takes only a stake's address and looks the prices up itself.

## 06 · Architecture

```mermaid
flowchart LR
  P[Player's wallet] -->|sign: post, take, cancel| S[(boardman_pools program<br/>Solana devnet)]
  B[Browser<br/>React + Vite] --> CF[Cloudflare Pages]
  CF -->|/api/cg allow-listed| CG[CoinGecko onchain API]
  CR[Cron Worker<br/>every minute] --> D[/api/settle-due/]
  D -->|prices| CG
  D -->|settle, refund_expired| S
  B -->|read stakes| S
```

| Piece | Where | Job |
|---|---|---|
| App | `web/src` on Cloudflare Pages | Board, tokens, charts, posting and taking, My bets, Settings |
| CoinGecko proxy | `web/functions/api/cg.js` | Allow-list, server-side key, 30 s cache |
| Settler | `web/functions/api/settle-due.js`, `web/server/settle.js` | Settles finished stakes, refunds expired ones |
| Cron | `web/cron` (Cloudflare Worker) | Calls the settler every minute |
| Faucet | `web/functions/api/drip.js` | 0.3 test SOL for new wallets, limited per wallet and IP |
| Share links | `web/functions/b/[addr].js` | A preview card when a stake is shared |

There is no database. The board, your stakes, your history and your activity are all read from the program's accounts.

## 07 · Engineering decisions

**1. Don't trust the top pool.** The first time I priced SOL, CoinGecko's top pools for it were MONERO/SOL pairs claiming $1.6 billion of liquidity. They traded a few hundred times a day. SOL/USDC traded around 73,000 times. A settlement price from a pool like that is a price anyone could nudge. That's where the base-token, quote-currency and volume rule in chapter 04 came from.

**2. Only closed minutes count.** On an early SKYNET test, the start price on the page moved a few seconds after the stake was taken, because the minute it fell in hadn't closed. The page said "you're ahead" and the result went the other way. Now the app and the settler both use the last *closed* 1-minute candle, so what you see live is exactly what will settle.

**3. Quiet tokens still have a price.** A POPCAT stake didn't settle because nobody traded it in the five minutes around the end, and I had a five-minute freshness cap. On a long-tail token, minutes without a trade are normal, and the last traded price is the market. The cap is now 6 hours.

**4. Finished charts were flat lines.** History showed every past stake as a straight line from start to end. CoinGecko returns the newest candles, so a stake that ended this morning had none of its own minutes in the answer. Charts for finished stakes now ask for their own window with `before_timestamp`.

**5. "Switch to Devnet" was usually a lie.** Posting sometimes failed with a message telling people their wallet was on the wrong network. It wasn't. The public devnet RPC is load-balanced, and the node checking the transaction could be a few seconds behind the one that gave us the blockhash. Signed transactions now get re-sent once when that happens, and every other error shows its real reason.

**6. Expiry needed a program upgrade, and Playground's build was refused.** Letting posters choose how long a stake stays open meant a new instruction and a refund path. The build from Solana Playground came out in an older bytecode format, and devnet rejected it (`Detected sbpf_version required by the executable which are not enabled`). I built it with Agave 4.3.2 and `cargo-build-sbf --arch v3` instead, tested it on a local validator, and upgraded the live program. A 24-hour stake still uses the old instruction, so the site kept working through the upgrade.

**7. Lists only show tokens worth staking on.** The raw "most traded" list on Solana is full of very thin tokens, copycats sharing a name, and dollar-pegged coins. Most traded and All now keep tokens with at least $50,000 in their pool, drop $1 coins, and show one row per name. Search still finds anything.

**8. The money logic lives in the program.** It would be easy to let the settler work out the winner and send a transfer. Instead, the settler can only post two prices and the program does the rest. If the settler's key leaked, the worst it could do is post a wrong price for a finished stake, and every one of those is public on Explorer.

## 08 · Built for the hackathon

Boardman existed before December as a one-on-one staking app for events, on Base. Pools is a new product. Nothing in this repository existed before 1 December 2026. I started it on 14 December for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail) (CoinGecko API x Superteam), Consumer Apps track.

Built in that time:

- the Solana program, its upgrade to add chosen expiry and automatic refunds, and the settler that runs every minute;
- the web app for phone and desktop: Home, Tokens (search, all, trending, most traded, favourites), stake pages with zoomable line and candle charts, My bets (active, history, activity), Settings, a five-step walkthrough, alerts and share links;
- the pricing rule and the CoinGecko proxy;
- trust signals in the UI: verified tokens, a "Lookalike" warning on copycats, a low-liquidity warning, and no staking on tokens without a CoinGecko price;
- a test-SOL faucet, so anyone can try it without hunting for devnet SOL.

Reused from Boardman: the brand, the design system and the copy rules.

## 09 · Repository map

```
program/            the Anchor program, boardman_pools
web/src/            the app: App.tsx, cg.ts (CoinGecko), chain.ts (Solana), demo.ts
web/lib/            shared by app and server: instructions, the pool rule
web/functions/      Cloudflare Pages functions: proxy, settle, settle-due, faucet, share links
web/server/         settlement and CoinGecko helpers
web/cron/           the every-minute Worker
web/scripts/        devnet helpers: resolver and faucet keys, seeding the board
docs/               the screenshots above
```

## 10 · Run it yourself

The fastest way to judge it is the live app. To try it there:

1. In Phantom: Settings → Developer Settings → Testnet Mode on → **Solana Devnet**. Solflare and Backpack work too.
2. Open [boardman-pools.pages.dev](https://boardman-pools.pages.dev) and connect.
3. Tap **Get free test SOL**.
4. Take a stake from the board, or post your own.

To run your own copy:

```bash
cd web
npm install
cp .env.example .env              # the program address, already filled in
cp .dev.vars.example .dev.vars    # put your own CoinGecko API key here
npm run local                     # builds, then serves the app and its API on http://localhost:8788
```

Without a resolver key the app runs fully (board, charts, posting and taking with your wallet), but it won't pay out finished stakes. On the live site that's done by the real settler.

Deploying to Cloudflare Pages is `npm run deploy:cf`. Secrets go in with `wrangler pages secret put`, never in the repo:

| Secret | What it is |
|---|---|
| `COINGECKO_API_KEY` | Your CoinGecko API key |
| `RESOLVER_SECRET` | A devnet keypair for the settler: `npm run resolver:new` |
| `SOLANA_RPC` | A devnet RPC URL |
| `CRON_KEY` | Shared with the cron Worker |
| `FAUCET_SECRET` | The faucet's keypair: `npm run faucet:new` |

`.env`, `.dev.vars` and every key file are ignored by git. Only the `.example` files, with placeholders, are committed.

The program builds with Anchor 0.32 and Agave 4.3: `cargo-build-sbf --arch v3`.

## 11 · What works today

**Seen on chain (devnet):**

| What | Proof |
|---|---|
| A stake settled automatically: winner +0.194 SOL, fee +0.006 SOL | [`3nLijcbG…8mhy`](https://explorer.solana.com/tx/3nLijcbGmuJ9ZQfQNffbz9o8o3mNtFCGXN2x1kZ1mGT5gQxzqzwMrwv5Z6NwkKfiNW3Yr969hpRUPk31fhWN8mhy?cluster=devnet) |
| BONK, 15 minutes: Up won by 0.63%, paid in one transaction | [`58M9wrxR…Z7R5p`](https://explorer.solana.com/tx/58M9wrxRkamSqePGCctfHuAUMjcHxFZPNEZ1bHfgKHHxG9igTxbgJbgqKgpqKkv6LW2KvUt1Wvny6tUD7XWZ7R5p?cluster=devnet) |
| Stakes on POPCAT, BONK, BROK, SKYNET and others | All settled within about 2 minutes of ending, 3% fee every time |
| Posting with a 1-hour and a 3-day expiry | Live stakes on the program since the upgrade |
| A PUNCH stake expired with no taker: the stake came back on its own | Shown in My bets › Activity as "Expired with no taker: stake back", and in the demo video |

**Deliberately not here:** mainnet, real money, and a second price source. This is a devnet product. Test SOL has no value.

**Next:**

- live charts over CoinGecko's WebSocket (onchain trades and 1-minute candles), through a relay that keeps the key on the server;
- locking the pricing pool into the stake when it's taken;
- settling on an average of the last minutes, so a last-second pump can't decide a stake;
- the resolver key behind a multisig with a time delay.

Real money would need an external audit, a second price source next to CoinGecko, and a licence in every country it opens in. 18+ only.

<a id="demo"></a>
**Demo video (3 min):** [youtu.be/L3C4ondg_U4](https://youtu.be/L3C4ondg_U4)

[![Boardman Pools demo video](docs/demo-thumbnail.jpg)](https://youtu.be/L3C4ondg_U4)

---

**Boardman Pools** · built for [Long Tail](https://superteam.fun/earn/hackathon/long-tail) · [Back to top](#boardman-pools)
