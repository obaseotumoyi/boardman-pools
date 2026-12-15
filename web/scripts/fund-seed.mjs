// Sends 0.6 test SOL from the test-SOL tap (.faucet.json) to the seed wallet (.seed.json).
// Test network (devnet) only. Both key files stay on this computer; nothing secret is printed.
//   npm run seed:fund
import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction } from "@solana/web3.js";
import { readFileSync, existsSync } from "node:fs";

const AMOUNT = 0.6;
const RPC = process.env.SOLANA_RPC || "https://api.devnet.solana.com";
if (!RPC.includes("devnet")) { console.log("This only runs on the test network (devnet)."); process.exit(1); }
for (const f of [".faucet.json", ".seed.json"]) if (!existsSync(f)) { console.log(`Missing ${f}. Run this from the web folder${f === ".seed.json" ? " after npm run seed:new" : ""}.`); process.exit(1); }
const load = (f) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(f, "utf8"))));
const tap = load(".faucet.json"), seed = load(".seed.json");
const conn = new Connection(RPC, "confirmed");
const before = await conn.getBalance(tap.publicKey);
console.log("Tap", tap.publicKey.toBase58(), "has", before / LAMPORTS_PER_SOL, "SOL");
if (before < (AMOUNT + 0.5) * LAMPORTS_PER_SOL) { console.log("The tap is too low to spare", AMOUNT, "SOL. Stopping."); process.exit(1); }
const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: tap.publicKey, toPubkey: seed.publicKey, lamports: Math.round(AMOUNT * LAMPORTS_PER_SOL) }));
const sig = await conn.sendTransaction(tx, [tap]);
await conn.confirmTransaction(sig, "confirmed");
console.log("Sent", AMOUNT, "test SOL to seed wallet", seed.publicKey.toBase58());
console.log("Tap now has", (await conn.getBalance(tap.publicKey)) / LAMPORTS_PER_SOL, "SOL");
console.log("Explorer: https://explorer.solana.com/tx/" + sig + "?cluster=devnet");
