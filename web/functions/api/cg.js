// GET /api/cg?p=<path>  Read-only CoinGecko proxy, limited to the endpoints the app uses, so the
// API key never reaches the browser and the proxy can't be used for anything else.
import { cg, json } from "../../server/cg.js";

const ALLOWED = [
  /^search\?query=[^&]{1,60}$/,
  /^coins\/markets\?vs_currency=usd&ids=[a-z0-9,_.-]{1,400}(&sparkline=true)?(&price_change_percentage=24h)?$/,
  /^coins\/[a-z0-9_.-]{1,80}\/market_chart\?vs_currency=usd&days=(1|7)$/,
  /^onchain\/networks\/solana\/trending_pools\?include=base_token(&duration=(1h|6h|24h))?$/,
  /^onchain\/networks\/[a-z0-9_-]{1,30}\/tokens\/[A-Za-z0-9]{20,64}\?include=top_pools$/,
  /^onchain\/networks\/[a-z0-9_-]{1,30}\/tokens\/[A-Za-z0-9]{20,64}\/pools\?sort=h24_volume_usd_desc$/,
  /^onchain\/networks\/[a-z0-9_-]{1,30}\/pools\/[A-Za-z0-9]{20,64}\/ohlcv\/(minute|hour)\?aggregate=(1|5|15)&limit=\d{1,3}&token=[A-Za-z0-9]{20,64}(&before_timestamp=\d{9,11})?$/,
  /^onchain\/networks\/solana\/pools\?include=base_token&sort=(h24_tx_count_desc|h24_volume_usd_desc)&page=([1-9]|10)$/,
  /^onchain\/simple\/networks\/solana\/token_price\/[A-Za-z0-9]{20,64}(,[A-Za-z0-9]{20,64}){0,29}\?include_24hr_price_change=true$/,
  /^onchain\/search\/pools\?query=[^&]{1,60}&network=solana&include=base_token$/,
];

export async function onRequestGet({ request, env }) {
  const p = new URL(request.url).searchParams.get("p") || "";
  if (!ALLOWED.some((re) => re.test(p))) return json(400, { error: "Not an allowed request" });
  // Every viewer asks for the same few charts each minute. Pages Functions aren't cached by
  // Cache-Control, so keep good answers in Cloudflare's cache for 30 s: one CoinGecko call per
  // chart per data centre, however many people are watching.
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(`https://cg-cache.boardman/${encodeURIComponent(p)}`);
  try {
    const hit = cache && (await cache.match(key));
    if (hit) return hit;
  } catch { /* cache unavailable: go to CoinGecko */ }
  try {
    const { status, body } = await cg(env, p);
    const res = json(status, body, status === 200 ? { "Cache-Control": "public, max-age=30" } : {});
    if (status === 200 && cache) { try { await cache.put(key, res.clone()); } catch { /* best effort */ } }
    return res;
  } catch {
    return json(502, { error: "CoinGecko didn't answer. Try again." });
  }
}

export const onRequest = () => json(405, { error: "GET only" });
