import { Buffer as NodeBuffer } from "node:buffer";
globalThis.Buffer = globalThis.Buffer || NodeBuffer;
// Shared CoinGecko fetch for the Cloudflare Pages functions. The key lives only in Cloudflare's
// encrypted secrets (COINGECKO_API_KEY). With COINGECKO_PRO=1 the paid (Analyst) endpoint is used.
export async function cg(env, path) {
  const key = String(env.COINGECKO_API_KEY || "").trim();
  const pro = String(env.COINGECKO_PRO || "") === "1";
  const base = pro ? "https://pro-api.coingecko.com/api/v3/" : "https://api.coingecko.com/api/v3/";
  const headers = { accept: "application/json" };
  if (key) headers[pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = key;
  const r = await fetch(base + path, { headers });
  const text = await r.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { error: text.slice(0, 200) }; }
  return { status: r.status, body };
}

export const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });
