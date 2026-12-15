// Settling a bet, shared by /api/settle and /api/settle-due.
// It asks CoinGecko for the token's onchain USD price when the bet was taken and at the end
// (1-minute candles from the token's busiest pool), then posts both prices with the resolver key;
// the program pays the winner in the same transaction. Callers give only a bet address, never a
// price, so calling it can't change a result.
import bs58 from "bs58";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { cg, json } from "./cg.js";
import { pickPool, poolsPath } from "../lib/price-pool.js";
import { BET_DISC, configPda, decodeBet, decodeConfig, ixRefundExpired, ixSettle, PRICE_SCALE, STATUS, TIMEOUT } from "../lib/pools.js";

/** The token's price at ts: the close of the last 1-minute candle that had fully closed by ts.
 *  CoinGecko only has candles for minutes with trades, so on a quiet token the last trade can be
 *  several minutes old; that last traded price is still the market price at ts. If the pool
 *  hasn't traded for 6 hours there's no fair price, so we return null and the bet is refunded
 *  after the timeout. */
const MAX_STALE = 6 * 3600;
async function priceAt(env, network, pool, address, ts) {
  const r = await cg(env, `onchain/networks/${network}/pools/${pool}/ohlcv/minute?aggregate=1&limit=10&before_timestamp=${ts + 1}&token=${address}`);
  const list = r.body?.data?.attributes?.ohlcv_list || [];
  let best = null;
  // Only minutes that had fully closed by ts, so no trade made after the moment can count.
  for (const c of list) if (c[0] + 60 <= ts && ts - c[0] <= MAX_STALE && (!best || c[0] > best[0])) best = c;
  return best ? Number(best[4]) : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Plain JSON-RPC over fetch. web3.js's Connection doesn't work reliably in this runtime.
export function rpc(url) {
  return async (method, params) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || "RPC error");
    return j.result;
  };
}
export const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Settle one bet. Returns a Response. Used by /api/settle (anyone) and /api/settle-due (the scheduled job). */
export async function settleBet(env, betAddress) {
  const secret = env.RESOLVER_SECRET;
  const programIdStr = env.PROGRAM_ID;
  if (!secret || !programIdStr) return json(503, { error: "Results aren't set up on this site yet." });

  let betKey;
  try { betKey = new PublicKey(betAddress || ""); }
  catch { return json(400, { error: "Bad bet address" }); }

  const programId = new PublicKey(programIdStr);
  const call = rpc(env.SOLANA_RPC || "https://api.devnet.solana.com");
  let info, cfgInfo;
  try {
    const res = await call("getMultipleAccounts", [[betKey.toBase58(), configPda(programId).toBase58()], { encoding: "base64", commitment: "confirmed" }]);
    const conv = (a) => a && { owner: new PublicKey(a.owner), data: Buffer.from(b64(a.data[0])) };
    [info, cfgInfo] = res.value.map(conv);
  } catch (e) { return json(502, { error: "Couldn't reach Solana. Try again in a minute.", detail: String(e.message || e).slice(0, 200) }); }
  if (!info || !info.owner.equals(programId)) return json(404, { error: "Bet not found" });
  const bet = decodeBet(info.data);
  const cfg = cfgInfo && decodeConfig(cfgInfo.data);
  if (!bet || !cfg) return json(404, { error: "Bet not found" });
  if (bet.status === STATUS.SETTLED) return json(200, { settled: true, already: true });
  if (bet.status !== STATUS.LIVE) return json(409, { error: "This bet isn't running." });

  const now = Math.floor(Date.now() / 1000);
  if (now < bet.endTs) return json(409, { error: "Time isn't up yet." });
  if (now > bet.endTs + TIMEOUT) return json(409, { error: "Too late for a result. Both stakes can be refunded." });
  if (!bet.coinId.startsWith("onchain:")) return json(409, { error: "Unsupported token" });

  const [, network, address] = bet.coinId.split(":");
  let prices;
  try {
    // The pool is chosen by the shared rule in lib/price-pool.js, the same one the app shows.
    const list = await cg(env, poolsPath(network, address));
    let pool = list.status === 200 ? pickPool(list.body, address)?.pool : null;
    if (!pool) {
      const tok = await cg(env, `onchain/networks/${network}/tokens/${address}?include=top_pools`);
      pool = tok.body?.data?.relationships?.top_pools?.data?.[0]?.id?.split("_").slice(1).join("_");
    }
    if (!pool) throw new Error("No trading pool found for this token");
    prices = [await priceAt(env, network, pool, address, bet.matchTs), await priceAt(env, network, pool, address, bet.endTs)];
  } catch (e) {
    return json(502, { error: e.message || "CoinGecko didn't answer. Try again in a minute." });
  }
  if (prices.some((p) => !(p > 0))) return json(409, { error: "CoinGecko hasn't published the closing price yet. Try again in a minute or two." });

  const [start, end] = prices.map((p) => BigInt(Math.round(p * PRICE_SCALE)));
  const resolver = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(secret)));
  const tx = new Transaction().add(ixSettle(programId, betKey, bet.creator, bet.taker, cfg.treasury, resolver.publicKey, start, end));
  try {
    const { value: { blockhash } } = await call("getLatestBlockhash", [{ commitment: "confirmed" }]);
    tx.recentBlockhash = blockhash;
    tx.feePayer = resolver.publicKey;
    tx.sign(resolver);
    const sig = await call("sendTransaction", [Buffer.from(tx.serialize()).toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }]);
    for (let i = 0; i < 20; i++) {
      const st = (await call("getSignatureStatuses", [[sig]])).value[0];
      if (st?.err) return json(500, { error: "Posting the result failed. Try again.", detail: JSON.stringify(st.err).slice(0, 200) });
      if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) break;
      await sleep(1000);
    }
    return json(200, { settled: true, signature: sig, startPrice: prices[0], endPrice: prices[1] });
  } catch (e) {
    return json(500, { error: "Posting the result failed. Try again.", detail: String(e.message || e).slice(0, 200) });
  }
}

/** Live bets whose time is up (with a minute's grace so CoinGecko has the closing candle), and
 *  untaken bets past their expiry, whose stakes go back to their posters. */
export async function dueBets(env) {
  const call = rpc(env.SOLANA_RPC || "https://api.devnet.solana.com");
  const res = await call("getProgramAccounts", [env.PROGRAM_ID, { encoding: "base64", commitment: "confirmed", filters: [{ memcmp: { offset: 0, bytes: bs58.encode(Uint8Array.from(BET_DISC)) } }] }]);
  const now = Math.floor(Date.now() / 1000);
  const out = [];
  const expired = [];
  for (const a of res || []) {
    const b = decodeBet(Buffer.from(b64(a.account.data[0])));
    if (!b) continue;
    if (b.status === STATUS.LIVE && now >= b.endTs + 60 && now <= b.endTs + TIMEOUT) out.push(a.pubkey);
    else if (b.status === STATUS.OPEN && now >= b.expiresTs + 30) expired.push({ bet: a.pubkey, creator: b.creator.toBase58() });
  }
  out.expired = expired;
  return out;
}

/** Send an expired, untaken bet's stake back to its poster (program instruction refund_expired).
 *  The resolver only pays the network fee; the program sends the money to the poster and nowhere else. */
export async function refundExpiredBet(env, bet, creator) {
  const secret = env.RESOLVER_SECRET;
  if (!secret || !env.PROGRAM_ID) return { ok: false, error: "not set up" };
  const call = rpc(env.SOLANA_RPC || "https://api.devnet.solana.com");
  const resolver = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(secret)));
  const tx = new Transaction().add(ixRefundExpired(new PublicKey(env.PROGRAM_ID), new PublicKey(bet), new PublicKey(creator), resolver.publicKey));
  try {
    const { value: { blockhash } } = await call("getLatestBlockhash", [{ commitment: "confirmed" }]);
    tx.recentBlockhash = blockhash;
    tx.feePayer = resolver.publicKey;
    tx.sign(resolver);
    // The preflight check stops a refund the program would refuse (for example before the
    // program upgrade that added refund_expired), so a refused refund costs no fee.
    const sig = await call("sendTransaction", [Buffer.from(tx.serialize()).toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }]);
    return { ok: true, signature: sig };
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 160) };
  }
}
