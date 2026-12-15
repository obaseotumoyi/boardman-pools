// POST /api/drip  {"to": "<wallet address>"}
// Pools' own test-SOL tap for the Solana test network (devnet), so visitors and judges can try a
// bet without fighting the public faucet. Sends DRIP_SOL (default 0.3) from the faucet wallet.
// Limits, so nobody can empty it:
//   - only to wallets holding less than 0.1 test SOL;
//   - one drip per wallet and 3 per network address every 24 hours (Cloudflare cache counters);
//   - the faucet keeps 0.05 SOL back for fees, and says so plainly when it runs dry.
// Cloudflare settings: secret FAUCET_SECRET (JSON byte array of the faucet keypair, devnet only),
// secret SOLANA_RPC; var DRIP_SOL (optional).
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { json } from "../../server/cg.js";
import { rpc } from "../../server/settle.js";

const DAY = 86400;
const LAMPORTS = 1_000_000_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function counter(key) {
  const cache = caches.default;
  const req = new Request(`https://drip.internal/${encodeURIComponent(key)}`);
  const hit = await cache.match(req);
  const n = hit ? Number(await hit.text()) || 0 : 0;
  return {
    n,
    bump: () => cache.put(req, new Response(String(n + 1), { headers: { "Cache-Control": `max-age=${DAY}` } })),
  };
}

export async function onRequestPost({ request, env }) {
  if (!env.FAUCET_SECRET) return json(503, { error: "The test-SOL tap isn't set up on this site yet. Use faucet.solana.com." });
  let to;
  try { to = new PublicKey(((await request.json()) || {}).to || ""); }
  catch { return json(400, { error: "That doesn't look like a Solana wallet address." }); }

  const amount = Math.round(Math.min(Number(env.DRIP_SOL) || 0.3, 1) * LAMPORTS);
  const call = rpc(env.SOLANA_RPC || "https://api.devnet.solana.com");
  let faucet;
  try { faucet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(env.FAUCET_SECRET))); }
  catch { return json(503, { error: "The test-SOL tap isn't set up correctly. Use faucet.solana.com." }); }
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const perWallet = await counter(`w:${to.toBase58()}`);
  const perIp = await counter(`ip:${ip}`);
  if (perWallet.n >= 1) return json(429, { error: "This wallet already got test SOL today. Try again tomorrow, or use faucet.solana.com." });
  if (perIp.n >= 3) return json(429, { error: "Test SOL has already gone to a few wallets from this network today. Try again tomorrow, or use faucet.solana.com." });

  try {
    const [{ value: mine }, { value: tap }] = await Promise.all([call("getBalance", [to.toBase58(), { commitment: "confirmed" }]), call("getBalance", [faucet.publicKey.toBase58(), { commitment: "confirmed" }])]);
    if (mine >= 0.1 * LAMPORTS) return json(400, { error: "You already have enough test SOL to bet." });
    if (tap < amount + 0.05 * LAMPORTS) return json(503, { error: "Our test-SOL tap is empty right now. Use faucet.solana.com, then come back." });

    await perWallet.bump(); await perIp.bump(); // count first so double taps can't both get through
    const { value: { blockhash } } = await call("getLatestBlockhash", [{ commitment: "confirmed" }]);
    const tx = new Transaction({ feePayer: faucet.publicKey, recentBlockhash: blockhash }).add(SystemProgram.transfer({ fromPubkey: faucet.publicKey, toPubkey: to, lamports: amount }));
    tx.sign(faucet);
    const sig = await call("sendTransaction", [Buffer.from(tx.serialize()).toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }]);
    for (let i = 0; i < 20; i++) {
      const st = (await call("getSignatureStatuses", [[sig]])).value[0];
      if (st?.err) return json(500, { error: "Sending test SOL failed. Try again in a minute." });
      if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) break;
      await sleep(1000);
    }
    return json(200, { sent: amount / LAMPORTS, signature: sig });
  } catch {
    return json(502, { error: "Couldn't reach Solana. Try again in a minute." });
  }
}

export const onRequest = () => json(405, { error: "POST only" });
