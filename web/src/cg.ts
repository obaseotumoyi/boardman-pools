import { DEMO, demoCg, demoNow } from "./demo";
import { pickPool, poolsPath } from "../lib/price-pool.js";
// CoinGecko data through our /api/cg proxy (the key stays on the server).
export type Token = {
  coinId: string; // CoinGecko coin id, or "onchain:<network>:<address>"
  name: string;
  symbol: string;
  image?: string;
  price?: number;
  change24h?: number;
  pool?: string; // top pool for onchain tokens
  liquidity?: number; // USD held in the top pool (CoinGecko reserve_in_usd)
  trades24h?: number; // buys + sells in that pool over 24 hours
  volume24h?: number; // USD traded in that pool over 24 hours
};

/** Below this much money in its top pool, a token's price is easy to push around. */
export const LOW_LIQUIDITY_USD = 50_000;
export const isThin = (t?: Token) => !!t && t.liquidity !== undefined && isFinite(t.liquidity) && t.liquidity < LOW_LIQUIDITY_USD;
export function fmtUsdShort(v: number) {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${Math.round(v / 1e3)}k`;
  return `$${Math.round(v)}`;
}
/** +3659.1 -> "+3.7k%", 53.7 -> "+53.7%". */
export function fmtPct(v: number) {
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  const a = Math.abs(v);
  return `${sign}${a >= 1000 ? `${(a / 1000).toFixed(1)}k` : a.toFixed(1)}%`;
}

const cache = new Map<string, { t: number; v: any }>();
async function get(p: string, ttl = 30_000): Promise<any> {
  const hit = cache.get(p);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  let v;
  if (DEMO) v = await demoCg(p);
  else {
    const r = await fetch(`/api/cg?p=${encodeURIComponent(p)}`);
    if (!r.ok) throw new Error(`CoinGecko ${r.status}`);
    v = await r.json();
  }
  cache.set(p, { t: Date.now(), v });
  return v;
}

export const onchainId = (network: string, address: string) => `onchain:${network}:${address}`;
export const isOnchain = (id: string) => id.startsWith("onchain:");

/** Base tokens of a CoinGecko onchain pools list, one row per token. Stablecoins and wrapped
 *  dollars are left out: there's nothing to call up or down. */
const STABLE = /^(USDC|USDT|USDS|USDE|PYUSD|USDG|USD1|USDH|UXD|FDUSD|DAI|EURC|USDY|SUSD|USDSTAR|USD\*)$/i;
function poolsToTokens(j: any): Token[] {
  const toks = new Map<string, any>();
  for (const inc of j.included || []) toks.set(inc.id, inc.attributes);
  const out: Token[] = [];
  const seen = new Set<string>();
  for (const p of j.data || []) {
    const t = toks.get(p.relationships?.base_token?.data?.id);
    if (!t || seen.has(t.address) || STABLE.test(t.symbol || "")) continue;
    seen.add(t.address);
    const a = p.attributes || {};
    const tx = a.transactions?.h24;
    out.push({
      coinId: onchainId("solana", t.address),
      name: t.name,
      symbol: (t.symbol || "").toUpperCase(),
      image: t.image_url && t.image_url !== "missing.png" ? t.image_url : undefined,
      price: Number(a.base_token_price_usd),
      change24h: a.price_change_percentage?.h24 !== undefined ? Number(a.price_change_percentage.h24) : undefined,
      pool: a.address,
      liquidity: a.reserve_in_usd !== undefined ? Number(a.reserve_in_usd) : undefined,
      trades24h: tx ? Number(tx.buys || 0) + Number(tx.sells || 0) : undefined,
      volume24h: a.volume_usd?.h24 !== undefined ? Number(a.volume_usd.h24) : undefined,
    });
  }
  return out;
}

export async function trendingSolana(): Promise<Token[]> {
  const j = await get("onchain/networks/solana/trending_pools?include=base_token&duration=24h", 60_000);
  return poolsToTokens(j).slice(0, 12);
}

/** Solana's busiest pools from CoinGecko: by number of trades ("most traded") or by dollar volume
 *  (the "All tokens" list). Page 1 to 3 here covers CoinGecko's first 9 pages. */
export type TopSort = "trades" | "volume";
export async function topSolana(sort: TopSort, page = 1): Promise<Token[]> {
  const s = sort === "trades" ? "h24_tx_count_desc" : "h24_volume_usd_desc";
  // CoinGecko sends 20 pools a page; after the filter below only a few are left, so one "page" here
  // is three CoinGecko pages fetched together (pages 1-3, 4-6, 7-9).
  const pages = [0, 1, 2].map((i) => (page - 1) * 3 + 1 + i).filter((n) => n <= 10);
  const all = await Promise.all(pages.map((n) => get(`onchain/networks/solana/pools?include=base_token&sort=${s}&page=${n}`, 60_000).catch(() => ({ data: [], included: [] }))));
  const j = { data: all.flatMap((x: any) => x.data || []), included: all.flatMap((x: any) => x.included || []) };
  // Keep these lists to tokens worth betting on: a pool with real money in it (the same $50k bar as
  // the low-liquidity warning), no dollar-pegged coins, and one row per name (copycats share names).
  const names = new Set<string>();
  return poolsToTokens(j).filter((t) => {
    if (t.liquidity !== undefined && isFinite(t.liquidity) && t.liquidity < LOW_LIQUIDITY_USD) return false;
    if (t.price && t.price > 0.97 && t.price < 1.03 && Math.abs(t.change24h ?? 0) < 1.5) return false;
    const n = t.name.toLowerCase(), sym = `$${t.symbol.toLowerCase()}`;
    if (names.has(n) || names.has(sym)) return false;
    names.add(n); names.add(sym);
    return true;
  });
}

export async function search(q: string): Promise<Token[]> {
  const query = encodeURIComponent(q.trim().slice(0, 60));
  const [coins, pools] = await Promise.allSettled([
    get(`search?query=${query}`),
    get(`onchain/search/pools?query=${query}&network=solana&include=base_token`),
  ]);
  const out: Token[] = [];
  void coins; // short rounds need minute prices, so only onchain tokens are listed
  if (pools.status === "fulfilled") out.push(...poolsToTokens({ ...pools.value, data: (pools.value.data || []).slice(0, 10) }));
  return out;
}

/** Price and 24 h change for many Solana tokens in one call (CoinGecko onchain simple token price),
 *  up to 30 addresses a request. Used for lists of saved tokens (favourites), where one call per
 *  token would be slow on a phone. Keys are mint addresses. */
export async function pricesFor(mints: string[]): Promise<Record<string, { price?: number; change24h?: number }>> {
  const out: Record<string, { price?: number; change24h?: number }> = {};
  const uniq = [...new Set(mints)].filter((m) => /^[A-Za-z0-9]{20,64}$/.test(m));
  for (let i = 0; i < uniq.length; i += 30) {
    const part = uniq.slice(i, i + 30).sort();
    const j = await get(`onchain/simple/networks/solana/token_price/${part.join(",")}?include_24hr_price_change=true`, 30_000);
    const a = j?.data?.attributes || {};
    const pick = (o: any, m: string) => (o ? o[m] ?? o[m.toLowerCase()] : undefined);
    for (const m of part) {
      const p = pick(a.token_prices, m), c = pick(a.h24_price_change_percentage, m);
      out[m] = { price: p !== undefined && p !== null ? Number(p) : undefined, change24h: c !== undefined && c !== null ? Number(c) : undefined };
    }
  }
  return out;
}

/** Name, symbol, image and live price for any coin id. */
export async function tokenInfo(coinId: string): Promise<Token> {
  if (isOnchain(coinId)) {
    const [, network, address] = coinId.split(":");
    const [j, pools] = await Promise.all([
      get(`onchain/networks/${network}/tokens/${address}?include=top_pools`),
      get(poolsPath(network, address)).catch(() => null),
    ]);
    const a = j.data?.attributes || {};
    // The same pool the settler uses decides the price shown here (see lib/price-pool.js).
    const picked = pickPool(pools, address);
    const pool = picked?.pool ?? j.data?.relationships?.top_pools?.data?.[0]?.id?.split("_").slice(1).join("_");
    const poolAttr = (j.included || [])[0]?.attributes;
    return {
      coinId,
      name: a.name || address.slice(0, 6),
      symbol: (a.symbol || "").toUpperCase(),
      image: a.image_url && a.image_url !== "missing.png" ? a.image_url : undefined,
      price: picked ? picked.price : Number(a.price_usd),
      change24h: picked && isFinite(picked.change24h) ? picked.change24h : poolAttr ? Number(poolAttr.price_change_percentage?.h24) : undefined,
      pool,
      liquidity: picked ? picked.liquidity : poolAttr?.reserve_in_usd !== undefined ? Number(poolAttr.reserve_in_usd) : undefined,
    };
  }
  const j = await get(`coins/markets?vs_currency=usd&ids=${coinId}&price_change_percentage=24h`);
  const c = j[0] || {};
  return { coinId, name: c.name || coinId, symbol: (c.symbol || "").toUpperCase(), image: c.image, price: c.current_price, change24h: c.price_change_percentage_24h };
}

/** Last 24 hours of [unix seconds, price], for the chart before a bet starts. */
/** [unix seconds, close, open, high, low]. */
export type Candle = [number, number, number?, number?, number?];
export async function history24(t: Token): Promise<Candle[]> {
  if (!isOnchain(t.coinId) || !t.pool) return [];
  const [, network, address] = t.coinId.split(":");
  const j = await get(`onchain/networks/${network}/pools/${t.pool}/ohlcv/hour?aggregate=1&limit=24&token=${address}`, 120_000);
  return (j.data?.attributes?.ohlcv_list || []).map((c: number[]) => [c[0], Number(c[4]), Number(c[1]), Number(c[2]), Number(c[3])] as Candle).sort((a: Candle, b: Candle) => a[0] - b[0]);
}

/** Last 24 hours of prices, for the sparkline. */
export async function history(t: Token): Promise<number[]> {
  if (isOnchain(t.coinId)) {
    if (!t.pool) return [];
    const [, network, address] = t.coinId.split(":");
    const j = await get(`onchain/networks/${network}/pools/${t.pool}/ohlcv/hour?aggregate=1&limit=24&token=${address}`, 120_000);
    return (j.data?.attributes?.ohlcv_list || []).map((c: number[]) => c[4]).reverse();
  }
  const j = await get(`coins/${t.coinId}/market_chart?vs_currency=usd&days=1`, 120_000);
  return (j.prices || []).map((p: number[]) => p[1]);
}

/** Prices since a bet was taken (oldest first), from 1-minute (or 15-minute for 1-day bets)
 *  candles of the token's top pool. Empty when CoinGecko has nothing yet. */
export async function betPrices(t: Token, fromTs: number, toTs: number): Promise<number[]> {
  return (await betSeries(t, fromTs, toTs)).map((c) => c[1]);
}
/** Same as betPrices, as [unix seconds, price] pairs. */
export async function betSeries(t: Token, fromTs: number, toTs: number): Promise<Candle[]> {
  if (!isOnchain(t.coinId) || !t.pool) return [];
  const [, network, address] = t.coinId.split(":");
  const agg = toTs - fromTs > 2 * 3600 ? 15 : 1;
  const step = agg * 60;
  const limit = Math.min(100, Math.max(2, Math.ceil((toTs - fromTs) / step) + 2));
  // A window that ended a while ago (a finished bet) is asked for by its end time; otherwise the
  // newest candles would push it out and the chart would be a straight line from start to end.
  const ended = (DEMO ? demoNow() : Math.floor(Date.now() / 1000)) - toTs > 2 * step;
  const before = ended ? `&before_timestamp=${Math.ceil((toTs + step) / step) * step}` : "";
  const j = await get(`onchain/networks/${network}/pools/${t.pool}/ohlcv/minute?aggregate=${agg}&limit=${limit}&token=${address}${before}`, ended ? 3600_000 : 25_000);
  const list: number[][] = j.data?.attributes?.ohlcv_list || [];
  const sorted = [...list].sort((a, b) => a[0] - b[0]);
  // Start from the last candle that had fully closed by fromTs, the same rule the settler uses for
  // the start price. Quiet tokens can go minutes without a trade, so that candle may be older than fromTs.
  let seed = -1;
  for (let i = 0; i < sorted.length; i++) if (sorted[i][0] + step <= fromTs) seed = i;
  const kept = sorted.filter((c, i) => (seed >= 0 ? i >= seed : c[0] >= fromTs - step) && c[0] <= toTs);
  return kept.map((c, i) => [i === 0 && seed >= 0 ? Math.max(c[0], fromTs - step) : c[0], Number(c[4]), Number(c[1]), Number(c[2]), Number(c[3])] as Candle);
}

export function fmtUsd(p?: number) {
  if (p === undefined || !isFinite(p)) return "";
  if (p >= 1000) return "$" + p.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (p >= 1) return "$" + p.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (p >= 0.01) return "$" + p.toFixed(4);
  return "$" + p.toPrecision(3);
}

/** Well-known Solana tokens Boardman has checked by address. A token whose symbol copies one of
 *  these but whose address differs is a lookalike, the most common way to cheat a taker. */
export const VERIFIED: Record<string, string> = {
  So11111111111111111111111111111111111111112: "SOL",
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: "BONK",
  EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm: "WIF",
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: "JUP",
  "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr": "POPCAT",
  HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3: "PYTH",
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": "RAY",
  orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE: "ORCA",
  "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump": "FARTCOIN",
  ED5nyyWEzpPPiWimP8vYm7sD7TD3LAt3Q3gRTWHzPJBY: "MOODENG",
};
const VERIFIED_SYMBOLS = new Set(Object.values(VERIFIED));
export const mintOf = (coinId?: string) => (coinId && coinId.startsWith("onchain:") ? coinId.split(":")[2] : "");
export const isVerified = (t?: Token) => !!t && !!VERIFIED[mintOf(t.coinId)];
/** Same symbol as a verified token (ignoring case, spaces and a leading $), different address. */
export const isLookalike = (t?: Token) => {
  if (!t || isVerified(t)) return false;
  const sym = (t.symbol || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return VERIFIED_SYMBOLS.has(sym) || (sym === "WSOL");
};
