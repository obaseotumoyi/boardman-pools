import { Buffer } from "buffer";
(globalThis as any).Buffer = (globalThis as any).Buffer || Buffer;
import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { DEMO, demoChain } from "./demo";
import { BET_DISC, configPda, decodeBet, decodeConfig, type BetData } from "../lib/pools.js";

export const RPC = import.meta.env.VITE_SOLANA_RPC || "https://api.devnet.solana.com";
export const PROGRAM_ID_STR: string = import.meta.env.VITE_PROGRAM_ID || (DEMO ? "BoardPoo1s1111111111111111111111111111111111" : "");
export const PROGRAM_ID = PROGRAM_ID_STR ? new PublicKey(PROGRAM_ID_STR) : null;
export const conn = new Connection(RPC, "confirmed");
export const EXPLORER = (kind: "tx" | "address", id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
export type Bet = BetData & { address: string };

export async function getConfig() {
  if (DEMO) return demoChain.getConfig();
  if (!PROGRAM_ID) return null;
  const info = await conn.getAccountInfo(configPda(PROGRAM_ID));
  return info ? decodeConfig(info.data) : null;
}

export async function getBets(): Promise<Bet[]> {
  if (DEMO) return demoChain.getBets();
  if (!PROGRAM_ID) return [];
  const accs = await conn.getProgramAccounts(PROGRAM_ID, {
    filters: [{ memcmp: { offset: 0, bytes: bs58.encode(Uint8Array.from(BET_DISC)) } }],
  });
  return accs.map((a) => { const b = decodeBet(a.account.data); return b ? { ...b, address: a.pubkey.toBase58() } : null; }).filter(Boolean) as Bet[];
}

export async function getBet(address: string): Promise<Bet | null> {
  if (DEMO) return demoChain.getBet(address);
  const info = await conn.getAccountInfo(new PublicKey(address));
  if (!info || !PROGRAM_ID || !info.owner.equals(PROGRAM_ID)) return null;
  const b = decodeBet(info.data);
  return b ? { ...b, address } : null;
}

/** The transaction that settled a bet (the newest one touching its account), for the proof link. */
export async function settleSig(address: string): Promise<string | null> {
  if (DEMO) return null;
  const sigs = await conn.getSignaturesForAddress(new PublicKey(address), { limit: 1 });
  return sigs[0]?.signature || null;
}

type Provider = { publicKey?: PublicKey | null; connect: (o?: any) => Promise<any>; disconnect: () => Promise<void>; signTransaction: (tx: Transaction) => Promise<Transaction> };

export function findWallets(): { name: string; provider: Provider }[] {
  if (DEMO) return [{ name: "Demo wallet", provider: demoChain.wallet as any }];
  const w = window as any;
  const out: { name: string; provider: Provider }[] = [];
  if (w.phantom?.solana) out.push({ name: "Phantom", provider: w.phantom.solana });
  if (w.solflare?.isSolflare) out.push({ name: "Solflare", provider: w.solflare });
  if (w.backpack?.solana) out.push({ name: "Backpack", provider: w.backpack.solana });
  if (!out.length && w.solana) out.push({ name: "Wallet", provider: w.solana });
  return out;
}
export const phantomBrowseLink = () => `https://phantom.app/ul/browse/${encodeURIComponent(location.href)}?ref=${encodeURIComponent(location.origin)}`;

export async function sendIxs(provider: Provider, payer: PublicKey, ixs: TransactionInstruction[]) {
  if (DEMO) return demoChain.send(ixs, payer);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(...ixs);
  const signed = await provider.signTransaction(tx);
  const raw = signed.serialize();
  let sig: string;
  try {
    sig = await conn.sendRawTransaction(raw, { preflightCommitment: "confirmed", maxRetries: 5 });
  } catch (e: any) {
    // The public devnet RPC is load-balanced: the node that checks the transaction can lag behind the
    // one that gave us the blockhash. The signed transaction is still good, so send it once more without
    // that check instead of failing (and instead of blaming the wallet's network).
    if (!/blockhash not found/i.test(String(e?.message || e))) throw e;
    sig = await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 5 });
  }
  const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (res.value.err) throw Object.assign(new Error("Transaction failed: " + JSON.stringify(res.value.err)), { sig });
  return sig;
}
export async function balanceOf(k: PublicKey) {
  if (DEMO) return demoChain.getBalance();
  return (await conn.getBalance(k)) / 1e9;
}
/** Test SOL from Pools' own tap (/api/drip). Returns the amount sent. */
export async function airdrop(k: PublicKey): Promise<number> {
  if (DEMO) { await demoChain.airdrop(); return 0.3; }
  const res = await fetch("/api/drip", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to: k.toBase58() }) });
  let j: any = {};
  try { j = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw new Error(j.error || "The test-SOL tap didn't answer. Try again in a minute.");
  return j.sent;
}
export async function fetchResult(address: string) {
  if (DEMO) return demoChain.settle(address);
  const res = await fetch(`/api/settle?bet=${address}`, { method: "POST" });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error);
  return j;
}

/** The steps to put Phantom on the test network, shown wherever a wallet error suggests it's on the wrong one. */
export const DEVNET_STEPS = "In Phantom: Settings, Developer Settings, turn on Testnet Mode, then choose Solana Devnet.";
export function plainError(e: any): string {
  const m = String(e?.message || e || "") + " " + String(e?.logs?.join(" ") || "");
  // Keep the real reason in the console, so a report can include it.
  try { console.error("[pools] wallet/transaction error:", m, e); } catch { /* ignore */ }
  if (/reject|declin|cancel/i.test(m)) return "You cancelled it in your wallet.";
  // The program's own errors (Anchor codes 6000+).
  if (/Expired|0x1777\b/i.test(m)) return "This bet has expired, so it can't be taken any more. Pick another one.";
  if (/NotOpen|0x1776\b/i.test(m)) return "Someone took this bet first.";
  if (/OwnBet|0x1778\b/i.test(m)) return "You can't take your own bet.";
  if (/StakeTooSmall|0x1774\b/i.test(m)) return "The stake is below the 0.01 SOL minimum.";
  if (/StakeTooLarge|0x1775\b/i.test(m)) return "The stake is above the 2 SOL maximum.";
  if (/already in use|0x0\b/i.test(m)) return "Someone posted at the same moment. Try again.";
  if (/ConstraintSeeds|0x7d6\b/i.test(m)) return "Someone posted at the same moment. Try again.";
  if (/blockhash not found|block height exceeded|TransactionExpired|expired/i.test(m)) return "The network was slow. Please try again.";
  if (/insufficient|0x1\b/i.test(m)) return "Not enough test SOL in your wallet.";
  // No SOL on devnet at all: the account the wallet pays from doesn't exist here.
  if (/Attempt to debit an account|no record of a prior credit/i.test(m)) return `Your wallet has no test SOL on Solana Devnet. Get free test SOL from the Wallet tab. If you already have some, check your wallet is on Devnet. ${DEVNET_STEPS}`;
  if (/custom program error: 0x17[0-9a-f]{2}/i.test(m)) return "This bet changed while you were looking. Refresh and try again.";
  if (/429|Too many requests|rate/i.test(m)) return "The test network is busy. Wait a few seconds and try again.";
  if (/failed to fetch|NetworkError|timeout|timed out/i.test(m)) return "Can't reach the network. Check your connection.";
  const why = m.replace(/\s+/g, " ").trim().slice(0, 140);
  return `That didn't go through${why ? `: ${why}` : ""}. Please try again.`;
}
