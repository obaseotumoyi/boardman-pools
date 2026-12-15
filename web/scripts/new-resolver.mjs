// Makes a fresh test-network keypair for posting results. Writes it to .resolver.json (never
// commit or share that file) and prints only the public address.
// Then add it to Vercel:  npx vercel env add RESOLVER_SECRET production < .resolver.json
import { Keypair } from "@solana/web3.js";
import { writeFileSync, existsSync } from "node:fs";
if (existsSync(".resolver.json")) { console.log("A .resolver.json already exists. Delete it first if you want a new one."); process.exit(1); }
const k = Keypair.generate();
writeFileSync(".resolver.json", JSON.stringify(Array.from(k.secretKey)), { mode: 0o600 });
console.log("Resolver address (paste this on the /setup page):", k.publicKey.toBase58());
