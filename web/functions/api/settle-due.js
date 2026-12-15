// POST /api/settle-due  Settles every live bet whose time is up, and refunds untaken bets past their expiry. Called once a minute by the
// boardman-pools-cron Worker. Needs the header x-cron-key matching the CRON_KEY secret, so only
// the scheduled job can make the site loop over all bets.
import { json } from "../../server/cg.js";
import { dueBets, refundExpiredBet, settleBet } from "../../server/settle.js";

const same = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

export async function onRequestPost({ request, env }) {
  if (!env.CRON_KEY || !same(request.headers.get("x-cron-key"), env.CRON_KEY)) return json(401, { error: "Not allowed" });
  let due;
  try { due = await dueBets(env); }
  catch (e) { return json(502, { error: "Couldn't list bets", detail: String(e.message || e).slice(0, 200) }); }
  const results = [];
  for (const bet of due.slice(0, 10)) {
    const r = await settleBet(env, bet);
    let body = {};
    try { body = await r.json(); } catch {}
    results.push({ bet, status: r.status, settled: !!body.settled, error: body.error });
  }
  // Untaken bets past their expiry: stakes back to their posters, a few each minute.
  const refunds = [];
  for (const x of (due.expired || []).slice(0, 5)) refunds.push({ bet: x.bet, ...(await refundExpiredBet(env, x.bet, x.creator)) });
  return json(200, { checked: due.length, results, refunds });
}

export const onRequest = () => json(405, { error: "POST only" });
