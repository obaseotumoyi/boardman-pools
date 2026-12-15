// Shared CoinGecko fetch for the Vercel functions. The key lives only in Vercel's environment
// (COINGECKO_API_KEY). With COINGECKO_PRO=1 the paid (Analyst) endpoint is used; otherwise the
// free Demo endpoint.
export async function cg(path) {
  const key = (process.env.COINGECKO_API_KEY || "").trim();
  const pro = process.env.COINGECKO_PRO === "1";
  const base = pro ? "https://pro-api.coingecko.com/api/v3/" : "https://api.coingecko.com/api/v3/";
  const headers = { accept: "application/json" };
  if (key) headers[pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = key;
  const r = await fetch(base + path, { headers });
  const text = await r.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { error: text.slice(0, 200) }; }
  return { status: r.status, body };
}
