import "./polyfill";
// Prototype mode (VITE_DEMO=1): a pretend chain, wallet and CoinGecko feed in the browser, so
// the whole flow can be clicked through with nothing on chain.
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { IX, OUTCOME, PRICE_SCALE, STATUS, betPda } from "../lib/pools.js";

export const DEMO = import.meta.env.VITE_DEMO === "1";
let offset = 0;
export const demoNow = () => Math.floor(Date.now() / 1000) + offset;
export const skip = (s: number) => { offset += s; };

const L = 1_000_000_000n;
const key = (n: number) => new PublicKey(new Uint8Array(32).fill(n));
export const ME = key(9);
const PID = new PublicKey("BoardPoo1s1111111111111111111111111111111111");
const tok = (mint: string) => `onchain:solana:${mint}`;
const SOL = tok("So11111111111111111111111111111111111111112");
const BONK = tok("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const WIF = tok("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");
const POPCAT = tok("7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr");
const MOODENG = tok("ED5nyyWEzpPPiWimP8vYm7sD7TD3LAt3Q3gRTWHzPJBY");
const FART = tok("9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump");

type DBet = {
  id: bigint; creator: PublicKey; taker: PublicKey; coinId: string; creatorSide: number; stake: bigint; duration: number; feeBps: number;
  createdTs: number; expiresTs: number; matchTs: number; endTs: number; status: number; outcome: number; startPrice: bigint; endPrice: bigint; address: string;
};
const t0 = Math.floor(Date.now() / 1000);
let nextId = 1n;
const NONE = PublicKey.default;
function mk(creator: PublicKey, coinId: string, side: number, stakeCents: number, duration: number, agoMin: number): DBet {
  const id = nextId++;
  const created = t0 - agoMin * 60;
  return { id, creator, taker: NONE, coinId, creatorSide: side, stake: (BigInt(stakeCents) * L) / 100n, duration, feeBps: 300, createdTs: created, expiresTs: created + 86400, matchTs: 0, endTs: 0, status: STATUS.OPEN, outcome: OUTCOME.NONE, startPrice: 0n, endPrice: 0n, address: betPda(PID, id).toBase58() };
}
const bets: DBet[] = [
  mk(key(4), BONK, 1, 10, 900, 2),
  mk(key(5), WIF, 2, 25, 3600, 6),
  mk(key(6), POPCAT, 1, 5, 900, 11),
  mk(key(7), SOL, 2, 50, 3600, 18),
  mk(key(8), MOODENG, 1, 10, 900, 25),
  mk(key(3), FART, 2, 20, 900, 31),
  mk(key(2), SOL, 1, 100, 86400, 40),
  mk(key(5), BONK, 2, 25, 86400, 55),
  mk(key(8), POPCAT, 2, 10, 3600, 3),
  mk(key(3), "onchain:solana:BNKfkzvhW8a7xT2yQ3mPrs9dJcVuEo4kgH6iN5bRqZpW", 1, 50, 900, 14),
];
{ // one live bet you're in, one that already paid you
  const live = mk(key(4), WIF, 1, 10, 900, 9);
  Object.assign(live, { taker: ME, status: STATUS.LIVE, matchTs: t0 - 7 * 60, endTs: t0 + 8 * 60, startPrice: 0n });
  const done = mk(ME, BONK, 1, 25, 3600, 140);
  Object.assign(done, { taker: key(6), status: STATUS.SETTLED, matchTs: t0 - 125 * 60, endTs: t0 - 65 * 60, outcome: OUTCOME.UP, startPrice: BigInt(Math.round(0.00002801 * PRICE_SCALE)), endPrice: BigInt(Math.round(0.00002914 * PRICE_SCALE)) });
  // and one of yours that expired with no taker, refunded
  const gone = mk(ME, POPCAT, 2, 10, 900, 26 * 60);
  Object.assign(gone, { status: STATUS.CANCELLED });
  // and two of yours still waiting for a taker
  const w1 = mk(ME, SOL, 1, 10, 3600, 35);
  const w2 = mk(ME, MOODENG, 2, 5, 900, 300);
  Object.assign(w2, { expiresTs: t0 + 40 * 60 });
  bets.push(live, done, gone, w1, w2);
}
let balance = 2.48;
const same = (a: number[], b: Uint8Array) => a.every((x, i) => b[i] === x);

// Prototype stand-in for the scheduled job: settle bets 30 s after their time is up.
async function autoSettle() {
  const t = demoNow();
  for (const b of bets) if (b.status === STATUS.LIVE && t >= b.endTs + 30) { try { await demoChain.settle(b.address); } catch { /* already settled */ } }
  // Stand-in for refund_expired: an untaken bet past its expiry goes back to its poster.
  for (const b of bets) if (b.status === STATUS.OPEN && t >= b.expiresTs + 30) { b.status = STATUS.CANCELLED; if (b.creator.equals(ME)) balance += Number(b.stake) / 1e9; }
}

export const demoChain = {
  getConfig: async () => ({ admin: key(1), resolver: key(2), treasury: key(1), feeBps: 300, nextBetId: nextId }),
  getBets: async () => { await autoSettle(); return bets.map((b) => ({ ...b })); },
  getBet: async (a: string) => { await autoSettle(); const b = bets.find((x) => x.address === a); return b ? { ...b } : null; },
  getBalance: async () => balance,
  airdrop: async () => { await new Promise((r) => setTimeout(r, 900)); balance += 0.3; },
  wallet: {
    publicKey: ME,
    connect: async (o?: any) => { if (o?.onlyIfTrusted) throw new Error("not trusted"); return { publicKey: ME }; },
    disconnect: async () => {},
    signTransaction: async (t: any) => t,
  },
  async send(ixs: TransactionInstruction[], payer: PublicKey) {
    await new Promise((r) => setTimeout(r, 900));
    const now = demoNow();
    for (const ix of ixs) {
      const d = ix.data;
      if (same(IX.create_bet, d) || same(IX.create_bet_v2, d)) {
        const n = d.readUInt32LE(8);
        const coinId = new TextDecoder().decode(d.subarray(12, 12 + n));
        const side = d[12 + n], stake = d.readBigUInt64LE(13 + n), duration = Number(d.readBigInt64LE(21 + n));
        const openFor = same(IX.create_bet_v2, d) ? Number(d.readBigInt64LE(29 + n)) : 86400;
        const b = mk(payer, coinId, side, 0, duration, 0);
        Object.assign(b, { stake, createdTs: now, expiresTs: now + openFor });
        bets.unshift(b); balance -= Number(stake) / 1e9;
        // Prototype: someone takes your bet a few seconds later.
        setTimeout(() => { if (b.status === STATUS.OPEN) Object.assign(b, { taker: key(5), status: STATUS.LIVE, matchTs: demoNow(), endTs: demoNow() + b.duration }); }, 6000);
      } else if (same(IX.take_bet, d)) {
        const b = bets.find((x) => x.address === ix.keys[0].pubkey.toBase58())!;
        if (b.status !== STATUS.OPEN) throw new Error("NotOpen");
        Object.assign(b, { taker: payer, status: STATUS.LIVE, matchTs: now, endTs: now + b.duration });
        balance -= Number(b.stake) / 1e9;
      } else if (same(IX.cancel_bet, d)) {
        const b = bets.find((x) => x.address === ix.keys[0].pubkey.toBase58())!;
        b.status = STATUS.CANCELLED; balance += Number(b.stake) / 1e9;
      }
    }
    return "DemoTx" + Math.random().toString(36).slice(2, 10);
  },
  async settle(address: string) {
    await new Promise((r) => setTimeout(r, 1200));
    const b = bets.find((x) => x.address === address)!;
    const start = mockPrice(b.coinId);
    // Prototype: the price moves your way, so the win can be seen.
    const mySide = b.creator.equals(ME) ? b.creatorSide : b.creatorSide === 1 ? 2 : 1;
    const up = mySide === 1;
    b.startPrice = BigInt(Math.round(start * PRICE_SCALE));
    b.endPrice = BigInt(Math.round(start * (up ? 1.023 : 0.981) * PRICE_SCALE));
    b.outcome = up ? OUTCOME.UP : OUTCOME.DOWN;
    b.status = STATUS.SETTLED;
    balance += (Number(b.stake) * 2 * 0.97) / 1e9;
    return { settled: true, signature: "DemoTx" };
  },
};

// ---------- CoinGecko
const TOKENS: Record<string, [string, string, number, number]> = {
  So11111111111111111111111111111111111111112: ["Solana", "SOL", 141.2, 1.8],
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: ["Bonk", "BONK", 0.00002914, 6.2],
  EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm: ["dogwifhat", "WIF", 1.84, -3.1],
  "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr": ["Popcat", "POPCAT", 0.412, 11.4],
  "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump": ["Fartcoin", "FARTCOIN", 0.73, -8.2],
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: ["Jupiter", "JUP", 0.58, 2.4],
  ED5nyyWEzpPPiWimP8vYm7sD7TD3LAt3Q3gRTWHzPJBY: ["Moo Deng", "MOODENG", 0.0961, 24.9],
  // A lookalike: same symbol as BONK, different address. Shows the "Not the real BONK" warning.
  BNKfkzvhW8a7xT2yQ3mPrs9dJcVuEo4kgH6iN5bRqZpW: ["Bonk Official", "BONK", 0.0000301, 312.5],
};
const DEMO_LIQ: Record<string, number> = { MOODENG: 31_000, FARTCOIN: 18_500, "Bonk Official": 4_200 };
const COINS: Record<string, [string, string, number, number]> = { solana: ["Solana", "sol", 141.2, 1.8], bitcoin: ["Bitcoin", "btc", 104310, -0.4], bonk: ["Bonk", "bonk", 0.00002914, 6.2] };
function mockPrice(coinId: string) {
  if (coinId.startsWith("onchain:")) return (TOKENS[coinId.split(":")[2]] || ["", "", 0.412])[2];
  return (COINS[coinId] || ["", "", 1])[2];
}
const series = (base: number, n: number, drift: number) => Array.from({ length: n }, (_, i) => base * (1 + (drift * i) / n + 0.015 * Math.sin(i / 2.3) + 0.01 * Math.sin(i / 0.9)));

export async function demoCg(p: string): Promise<any> {
  await new Promise((r) => setTimeout(r, 250));
  if (p.startsWith("onchain/networks/solana/trending_pools")) {
    const list = Object.entries(TOKENS);
    return {
      data: list.map(([a, t], i) => ({ id: "solana_p" + i, attributes: { address: "Pool" + i, base_token_price_usd: String(t[2]), price_change_percentage: { h24: String(t[3]) }, reserve_in_usd: String(DEMO_LIQ[t[0]] ?? DEMO_LIQ[t[1]] ?? 2_000_000) }, relationships: { base_token: { data: { id: "solana_" + a } } } })),
      included: list.map(([a, t]) => ({ id: "solana_" + a, attributes: { address: a, name: t[0], symbol: t[1], image_url: "missing.png" } })),
    };
  }
  if (p.startsWith("onchain/simple/networks/solana/token_price/")) {
    const mints = p.split("token_price/")[1].split("?")[0].split(",");
    const tp: Record<string, string> = {}, ch: Record<string, string> = {};
    for (const m of mints) { const t = TOKENS[m]; if (t) { tp[m] = String(t[2]); ch[m] = String(t[3]); } }
    return { data: { id: "x", type: "simple_token_price", attributes: { token_prices: tp, h24_price_change_percentage: ch } } };
  }
  if (p.startsWith("onchain/networks/solana/pools?")) {
    // Busiest pools: page 1 only in the prototype.
    if (!p.endsWith("page=1")) return { data: [], included: [] };
    const byTrades = p.includes("tx_count");
    const list = Object.entries(TOKENS).filter(([, t]) => t[0] !== "Bonk Official")
      .map(([a, t], i) => ({ a, t, trades: [412000, 168000, 96000, 121000, 88000, 54000, 39000][i] || 20000, vol: [912e6, 48e6, 31e6, 22e6, 61e6, 18e6, 9e6][i] || 5e6 }))
      .sort((x, y) => (byTrades ? y.trades - x.trades : y.vol - x.vol));
    return {
      data: list.map(({ a, t, trades, vol }, i) => ({ id: "solana_t" + i, attributes: { address: "Top" + i, base_token_price_usd: String(t[2]), price_change_percentage: { h24: String(t[3]) }, reserve_in_usd: String(DEMO_LIQ[t[0]] ?? DEMO_LIQ[t[1]] ?? 2_000_000), volume_usd: { h24: String(vol) }, transactions: { h24: { buys: Math.round(trades * 0.52), sells: Math.round(trades * 0.48) } } }, relationships: { base_token: { data: { id: "solana_" + a } } } })),
      included: list.map(({ a, t }) => ({ id: "solana_" + a, attributes: { address: a, name: t[0], symbol: t[1], image_url: "missing.png" } })),
    };
  }
  if (p.startsWith("onchain/networks/solana/tokens/") && p.includes("/pools?")) {
    // Pools list: one busy pool against USDC, so the demo uses the same pick rule as the live site.
    const a = p.split("/")[4];
    const t = TOKENS[a] || ["Token", "TKN", 0.5, 1];
    return { data: [{ id: "solana_Pool" + a.slice(0, 4), attributes: { address: "Pool" + a.slice(0, 4), base_token_price_usd: String(t[2]), price_change_percentage: { h24: String(t[3]) }, reserve_in_usd: String(DEMO_LIQ[t[0]] ?? DEMO_LIQ[t[1]] ?? 2_000_000), volume_usd: { h24: "1000000" } }, relationships: { base_token: { data: { id: "solana_" + a } }, quote_token: { data: { id: "solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" } } } }] };
  }
  if (p.startsWith("onchain/networks/solana/tokens/")) {
    const a = p.split("/")[4].split("?")[0];
    const t = TOKENS[a] || ["Token", "TKN", 0.5, 1];
    return { data: { attributes: { name: t[0], symbol: t[1], price_usd: String(t[2]), image_url: "missing.png" }, relationships: { top_pools: { data: [{ id: "solana_Pool" + a.slice(0, 4) }] } } }, included: [{ attributes: { price_change_percentage: { h24: String(t[3]) }, reserve_in_usd: String(DEMO_LIQ[t[0]] ?? DEMO_LIQ[t[1]] ?? 2_000_000) } }] };
  }
  if (p.includes("/ohlcv/")) {
    const a = p.match(/token=([A-Za-z0-9]+)/)?.[1] || "";
    const t = TOKENS[a] || ["", "", 0.5, 1];
    const bt = Number(p.match(/before_timestamp=(\d+)/)?.[1] || 0);
    const now = bt ? Math.min(bt, demoNow()) : demoNow();
    const step = p.includes("/minute") ? Number(p.match(/aggregate=(\d+)/)?.[1] || 1) * 60 : 3600;
    const n = Math.min(100, Number(p.match(/limit=(\d+)/)?.[1] || 24));
    const sr = series(t[2], n + 1, (t[3] / 100) * Math.min(1, Math.sqrt((n * step) / 86400))); // shorter windows move less, like real prices
    const list = sr.slice(1).map((c, i) => { const o = sr[i]; const w = Math.abs(c - o) * 0.6 + c * 0.002; return [o, Math.max(o, c) + w, Math.min(o, c) - w, c]; });
    return { data: { attributes: { ohlcv_list: list.reverse().map(([o, h, l, c], i) => [Math.floor(now / step) * step - i * step, o, h, l, c, 1]) } } };
  }
  if (p.startsWith("coins/markets")) {
    const id = p.match(/ids=([^&]+)/)![1];
    const c = COINS[id] || [id, id, 1, 0];
    return [{ id, name: c[0], symbol: c[1], current_price: c[2], price_change_percentage_24h: c[3] }];
  }
  if (p.includes("market_chart")) {
    const id = p.split("/")[1];
    const c = COINS[id] || ["", "", 1, 0];
    return { prices: series(c[2], 96, c[3] / 100).map((v, i) => [Date.now() - (96 - i) * 9e5, v]) };
  }
  if (p.startsWith("search")) {
    const q = decodeURIComponent(p.split("=")[1] || "").toLowerCase();
    return { coins: Object.entries(COINS).filter(([id, c]) => id.includes(q) || c[0].toLowerCase().includes(q) || c[1].includes(q)).map(([id, c]) => ({ id, name: c[0], symbol: c[1] })) };
  }
  if (p.startsWith("onchain/search")) {
    const q = decodeURIComponent(p.split("query=")[1].split("&")[0]).toLowerCase();
    const list = Object.entries(TOKENS).filter(([, t]) => t[0].toLowerCase().includes(q) || t[1].toLowerCase().includes(q));
    return {
      data: list.map(([a, t], i) => ({ id: "s" + i, attributes: { address: "Pool" + i, base_token_price_usd: String(t[2]), price_change_percentage: { h24: String(t[3]) } }, relationships: { base_token: { data: { id: "solana_" + a } } } })),
      included: list.map(([a, t]) => ({ id: "solana_" + a, attributes: { address: a, name: t[0], symbol: t[1], image_url: "missing.png" } })),
    };
  }
  return {};
}
