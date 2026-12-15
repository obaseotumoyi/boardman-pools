// POST /api/settle?bet=<bet address>  Anyone can ask for a finished bet's result (the app's
// "Get the result" button). See server/settle.js.
//
// Cloudflare settings: secrets RESOLVER_SECRET (JSON byte array of the resolver keypair),
// COINGECKO_API_KEY, SOLANA_RPC; vars PROGRAM_ID, COINGECKO_PRO.
import { json } from "../../server/cg.js";
import { settleBet } from "../../server/settle.js";

export async function onRequestPost({ request, env }) {
  return settleBet(env, new URL(request.url).searchParams.get("bet"));
}

export const onRequest = () => json(405, { error: "POST only" });
