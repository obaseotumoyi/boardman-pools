// POST /api/settle?bet=<bet address>
// Anyone can call it (the app's "Get the result" button, or a scheduled job). Once a bet's time
// is up it asks CoinGecko for the token's onchain USD price at the moment the bet was taken and
// at the end (1-minute candles from the token's busiest pool), then posts both prices with the
// resolver key; the program pays the winner in the same transaction. The caller supplies only
// the bet address, never a price, so calling it can't change a result.
//
// Environment (Vercel): RESOLVER_SECRET (JSON byte array of a devnet keypair, the program's
// resolver), PROGRAM_ID, SOLANA_RPC (defaults to devnet), COINGECKO_API_KEY, COINGECKO_PRO.
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { cg } from "./_cg.js";
import { configPda, decodeBet, decodeConfig, ixSettle, PRICE_SCALE, STATUS, TIMEOUT } from "../lib/pools.js";

const json = (res, code, body) => {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
};

/** Close of the latest 1-minute candle that started at or before ts (within 5 minutes). */
async function priceAt(network, pool, address, ts) {
  const r = await cg(`onchain/networks/${network}/pools/${pool}/ohlcv/minute?aggregate=1&limit=10&before_timestamp=${ts + 1}&token=${address}`);
  const list = r.body?.data?.attributes?.ohlcv_list || [];
  let best = null;
  for (const c of list) if (c[0] <= ts && ts - c[0] <= 300 && (!best || c[0] > best[0])) best = c;
  return best ? Number(best[4]) : null;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  const secret = process.env.RESOLVER_SECRET;
  const programIdStr = process.env.PROGRAM_ID || process.env.VITE_PROGRAM_ID;
  if (!secret || !programIdStr) return json(res, 503, { error: "Results aren't set up on this site yet." });

  let betKey;
  try { betKey = new PublicKey(new URL(req.url, "http://x").searchParams.get("bet") || ""); }
  catch { return json(res, 400, { error: "Bad bet address" }); }

  const programId = new PublicKey(programIdStr);
  const conn = new Connection(process.env.SOLANA_RPC || "https://api.devnet.solana.com", "confirmed");
  const [info, cfgInfo] = await conn.getMultipleAccountsInfo([betKey, configPda(programId)]);
  if (!info || !info.owner.equals(programId)) return json(res, 404, { error: "Bet not found" });
  const bet = decodeBet(info.data);
  const cfg = cfgInfo && decodeConfig(cfgInfo.data);
  if (!bet || !cfg) return json(res, 404, { error: "Bet not found" });
  if (bet.status === STATUS.SETTLED) return json(res, 200, { settled: true, already: true });
  if (bet.status !== STATUS.LIVE) return json(res, 409, { error: "This bet isn't running." });

  const now = Math.floor(Date.now() / 1000);
  if (now < bet.endTs) return json(res, 409, { error: "Time isn't up yet." });
  if (now > bet.endTs + TIMEOUT) return json(res, 409, { error: "Too late for a result. Both stakes can be refunded." });
  if (!bet.coinId.startsWith("onchain:")) return json(res, 409, { error: "Unsupported token" });

  const [, network, address] = bet.coinId.split(":");
  let prices;
  try {
    const tok = await cg(`onchain/networks/${network}/tokens/${address}?include=top_pools`);
    const pool = tok.body?.data?.relationships?.top_pools?.data?.[0]?.id?.split("_").slice(1).join("_");
    if (!pool) throw new Error("No trading pool found for this token");
    prices = [await priceAt(network, pool, address, bet.matchTs), await priceAt(network, pool, address, bet.endTs)];
  } catch (e) {
    return json(res, 502, { error: e.message || "CoinGecko didn't answer. Try again in a minute." });
  }
  if (prices.some((p) => !(p > 0))) return json(res, 409, { error: "CoinGecko hasn't published the closing price yet. Try again in a minute or two." });

  const [start, end] = prices.map((p) => BigInt(Math.round(p * PRICE_SCALE)));
  const resolver = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(secret)));
  const tx = new Transaction().add(ixSettle(programId, betKey, bet.creator, bet.taker, cfg.treasury, resolver.publicKey, start, end));
  try {
    const sig = await conn.sendTransaction(tx, [resolver]);
    await conn.confirmTransaction(sig, "confirmed");
    return json(res, 200, { settled: true, signature: sig, startPrice: prices[0], endPrice: prices[1] });
  } catch (e) {
    return json(res, 500, { error: "Posting the result failed. Try again.", detail: String(e.message || e).slice(0, 200) });
  }
}
