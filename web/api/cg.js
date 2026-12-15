// GET /api/cg?p=<path>  A read-only CoinGecko proxy for the browser, limited to the few
// endpoints the app uses, so the API key never reaches the browser and the proxy can't be used
// for anything else.
import { cg } from "./_cg.js";

const ALLOWED = [
  /^search\?query=[^&]{1,60}$/,
  /^coins\/markets\?vs_currency=usd&ids=[a-z0-9,_.-]{1,400}(&sparkline=true)?(&price_change_percentage=24h)?$/,
  /^coins\/[a-z0-9_.-]{1,80}\/market_chart\?vs_currency=usd&days=(1|7)$/,
  /^onchain\/networks\/solana\/trending_pools\?include=base_token(&duration=(1h|6h|24h))?$/,
  /^onchain\/networks\/[a-z0-9_-]{1,30}\/tokens\/[A-Za-z0-9]{20,64}\?include=top_pools$/,
  /^onchain\/networks\/[a-z0-9_-]{1,30}\/pools\/[A-Za-z0-9]{20,64}\/ohlcv\/(minute|hour)\?aggregate=(1|5|15)&limit=\d{1,3}&token=[A-Za-z0-9]{20,64}$/,
  /^onchain\/search\/pools\?query=[^&]{1,60}&network=solana&include=base_token$/,
];

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json");
  if (req.method !== "GET") {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: "GET only" }));
  }
  const p = new URL(req.url, "http://x").searchParams.get("p") || "";
  if (!ALLOWED.some((re) => re.test(p))) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: "Not an allowed request" }));
  }
  try {
    const { status, body } = await cg(p);
    res.statusCode = status;
    res.setHeader("Cache-Control", status === 200 ? "public, s-maxage=30, stale-while-revalidate=60" : "no-store");
    res.end(JSON.stringify(body));
  } catch {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: "CoinGecko didn't answer. Try again." }));
  }
}
