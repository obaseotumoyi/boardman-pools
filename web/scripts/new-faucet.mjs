// Makes a fresh test-network (devnet) keypair for Pools' own test-SOL tap. Writes it to
// .faucet.json (never commit or share that file) and prints only the public address.
// Then: npx wrangler@4 pages secret put FAUCET_SECRET --project-name boardman-pools < .faucet.json
import { Keypair } from "@solana/web3.js";
import { writeFileSync, existsSync } from "node:fs";
if (existsSync(".faucet.json")) { console.log("A .faucet.json already exists. Delete it first if you want a new one."); process.exit(1); }
const k = Keypair.generate();
writeFileSync(".faucet.json", JSON.stringify(Array.from(k.secretKey)), { mode: 0o600 });
console.log("Faucet address (send devnet SOL here to fill the tap):", k.publicKey.toBase58());
