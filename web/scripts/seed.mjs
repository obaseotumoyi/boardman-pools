// Posts a handful of open bets from a "house" test wallet, so the live board isn't empty for
// the demo. Test network (devnet) only.
//   npm run seed:new   makes .seed.json (private, never share) and prints its address; send it ~0.6 test SOL
//   npm run seed       posts the bets below (needs SOLANA_RPC in your shell, or uses the public devnet one)
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { configPda, decodeConfig, ixCreateBet, SIDE } from "../lib/pools.js";

const PROGRAM_ID = new PublicKey(process.env.PROGRAM_ID || "8nFTfjMgbtG95ziZy9PNci7NkxeNdUnY6osQtxJMbq5A");
const RPC = process.env.SOLANA_RPC || "https://api.devnet.solana.com";

if (process.argv[2] === "new") {
  if (existsSync(".seed.json")) { console.log("A .seed.json already exists."); process.exit(1); }
  const k = Keypair.generate();
  writeFileSync(".seed.json", JSON.stringify(Array.from(k.secretKey)), { mode: 0o600 });
  console.log("Seed wallet address (send it about 0.6 test SOL):", k.publicKey.toBase58());
  process.exit(0);
}

const tok = (mint) => `onchain:solana:${mint}`;
const BETS = [ // token, side, stake (SOL), length (seconds)
  [tok("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"), SIDE.UP, 0.05, 900],      // BONK, 15 min
  [tok("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"), SIDE.DOWN, 0.1, 3600],    // WIF, 1 hour
  [tok("7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr"), SIDE.DOWN, 0.05, 900],    // POPCAT, 15 min
  [tok("So11111111111111111111111111111111111111112"), SIDE.UP, 0.1, 86400],      // SOL, 1 day
  [tok("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"), SIDE.UP, 0.05, 3600],      // JUP, 1 hour
];

const me = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(".seed.json", "utf8"))));
const conn = new Connection(RPC, "confirmed");
console.log("Posting from", me.publicKey.toBase58(), "balance", (await conn.getBalance(me.publicKey)) / 1e9, "SOL");
for (const [coinId, side, stake, duration] of BETS) {
  const cfg = decodeConfig((await conn.getAccountInfo(configPda(PROGRAM_ID))).data);
  const { ix, bet } = ixCreateBet(PROGRAM_ID, me.publicKey, cfg.nextBetId, coinId, side, BigInt(Math.round(stake * 1e9)), duration);
  const tx = new Transaction().add(ix);
  try {
    const sig = await conn.sendTransaction(tx, [me]);
    await conn.confirmTransaction(sig, "confirmed");
    console.log("Posted", bet.toBase58(), side === SIDE.UP ? "Up" : "Down", stake, "SOL", duration / 60, "min");
  } catch (e) { console.log("Couldn't post one bet:", String(e.message || e).slice(0, 160)); }
}
