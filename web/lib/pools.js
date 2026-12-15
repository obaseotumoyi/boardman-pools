// Boardman Pools: shared client for the Solana program (browser and Vercel functions).
// One-on-one bets: a poster picks Up or Down, anyone takes the other side, winner takes both.
// Instructions and accounts are encoded by hand (Anchor discriminators + Borsh), so the app
// needs no IDL file and no Anchor client.
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";

export const PRICE_SCALE = 1e12; // prices on chain are USD x 1e12
export const TIMEOUT = 3 * 86400;
export const SIDE = { UP: 1, DOWN: 2 };
export const OUTCOME = { NONE: 0, UP: 1, DOWN: 2, VOID: 3 };
export const STATUS = { OPEN: 1, LIVE: 2, SETTLED: 3, CANCELLED: 4 };
export const DURATIONS = [900, 3600, 86400];
/** How long an untaken bet stays open: 1 hour, 6 hours, 24 hours (the default) or 3 days. */
export const OPEN_FORS = [3600, 21600, 86400, 259200];
export const DEFAULT_OPEN_FOR = 86400;

const D = {
  init_config: [23, 235, 115, 232, 168, 96, 1, 231],
  create_bet: [197, 42, 153, 2, 59, 63, 143, 246],
  take_bet: [207, 80, 174, 65, 3, 89, 181, 188],
  cancel_bet: [17, 248, 130, 128, 153, 227, 231, 9],
  settle: [175, 42, 185, 87, 144, 131, 102, 212],
  refund_timeout: [142, 147, 135, 70, 231, 198, 23, 207],
  create_bet_v2: [238, 82, 74, 80, 30, 235, 121, 192],
  refund_expired: [118, 153, 164, 244, 40, 128, 242, 250],
  Config: [155, 12, 170, 224, 30, 250, 204, 130],
  Bet: [147, 23, 35, 59, 15, 75, 155, 32],
};
export const BET_DISC = D.Bet;
export const IX = D;

class W {
  constructor() { this.b = []; }
  bytes(a) { for (const x of a) this.b.push(x); return this; }
  u8(n) { this.b.push(n & 255); return this; }
  u16(n) { return this.u8(n).u8(n >> 8); }
  u64(n) { let v = BigInt(n); for (let i = 0; i < 8; i++) { this.b.push(Number(v & 255n)); v >>= 8n; } return this; }
  i64(n) { let v = BigInt.asUintN(64, BigInt(n)); for (let i = 0; i < 8; i++) { this.b.push(Number(v & 255n)); v >>= 8n; } return this; }
  pk(p) { return this.bytes(new PublicKey(p).toBytes()); }
  str(s) { const e = new TextEncoder().encode(s); this.b.push(e.length & 255, (e.length >> 8) & 255, 0, 0); return this.bytes(e); }
  out() { return Uint8Array.from(this.b); }
}
class R {
  constructor(data) { this.d = data; this.o = 8; }
  u8() { return this.d[this.o++]; }
  u16() { const v = this.d[this.o] | (this.d[this.o + 1] << 8); this.o += 2; return v; }
  u32() { const v = (this.d[this.o] | (this.d[this.o + 1] << 8) | (this.d[this.o + 2] << 16)) + this.d[this.o + 3] * 2 ** 24; this.o += 4; return v; }
  u64() { let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(this.d[this.o + i]); this.o += 8; return v; }
  i64() { return BigInt.asIntN(64, this.u64()); }
  pk() { const p = new PublicKey(this.d.slice(this.o, this.o + 32)); this.o += 32; return p; }
  str() { const n = this.u32(); const s = new TextDecoder().decode(this.d.slice(this.o, this.o + n)); this.o += n; return s; }
}
const startsWith = (data, disc) => disc.every((x, i) => data[i] === x);

export const configPda = (programId) => PublicKey.findProgramAddressSync([Buffer.from("config")], programId)[0];
export const betPda = (programId, id) => PublicKey.findProgramAddressSync([Buffer.from("bet"), new W().u64(id).out()], programId)[0];

export function decodeConfig(data) {
  if (!startsWith(data, D.Config)) return null;
  const r = new R(data);
  return { admin: r.pk(), resolver: r.pk(), treasury: r.pk(), feeBps: r.u16(), nextBetId: r.u64() };
}
export function decodeBet(data) {
  if (!startsWith(data, D.Bet)) return null;
  const r = new R(data);
  return {
    id: r.u64(), creator: r.pk(), taker: r.pk(), coinId: r.str(), creatorSide: r.u8(), stake: r.u64(),
    duration: Number(r.i64()), feeBps: r.u16(), createdTs: Number(r.i64()), expiresTs: Number(r.i64()),
    matchTs: Number(r.i64()), endTs: Number(r.i64()), status: r.u8(), outcome: r.u8(), startPrice: r.u64(), endPrice: r.u64(),
  };
}

const sys = { pubkey: SystemProgram.programId, isSigner: false, isWritable: false };
const acc = (k, w = true, s = false) => ({ pubkey: new PublicKey(k), isSigner: s, isWritable: w });

export function ixCreateBet(programId, creator, nextBetId, coinId, side, stake, duration, openFor = DEFAULT_OPEN_FOR) {
  const bet = betPda(programId, nextBetId);
  // 24 hours uses the original instruction, so posting keeps working on a program without v2.
  const data = openFor === DEFAULT_OPEN_FOR
    ? new W().bytes(D.create_bet).str(coinId).u8(side).u64(stake).i64(duration).out()
    : new W().bytes(D.create_bet_v2).str(coinId).u8(side).u64(stake).i64(duration).i64(openFor).out();
  return {
    bet,
    ix: new TransactionInstruction({
      programId,
      keys: [acc(configPda(programId)), acc(bet), acc(creator, true, true), sys],
      data: Buffer.from(data),
    }),
  };
}
/** Sends an expired, untaken bet's stake back to its poster. Anyone can send it (the scheduled job does). */
export const ixRefundExpired = (programId, bet, creator, payer) =>
  new TransactionInstruction({ programId, keys: [acc(bet), acc(creator), acc(payer, false, true)], data: Buffer.from(D.refund_expired) });
export const ixTakeBet = (programId, bet, taker) =>
  new TransactionInstruction({ programId, keys: [acc(bet), acc(taker, true, true), sys], data: Buffer.from(D.take_bet) });
export const ixCancelBet = (programId, bet, creator) =>
  new TransactionInstruction({ programId, keys: [acc(bet), acc(creator, true, true)], data: Buffer.from(D.cancel_bet) });
export const ixSettle = (programId, bet, creator, taker, treasury, resolver, startPrice, endPrice) =>
  new TransactionInstruction({
    programId,
    keys: [acc(configPda(programId), false), acc(bet), acc(creator), acc(taker), acc(treasury), acc(resolver, false, true)],
    data: Buffer.from(new W().bytes(D.settle).u64(startPrice).u64(endPrice).out()),
  });
export const ixRefund = (programId, bet, creator, taker, payer) =>
  new TransactionInstruction({ programId, keys: [acc(bet), acc(creator), acc(taker), acc(payer, false, true)], data: Buffer.from(D.refund_timeout) });
export const ixInitConfig = (programId, admin, feeBps, resolver, treasury) =>
  new TransactionInstruction({
    programId,
    keys: [acc(configPda(programId)), acc(admin, true, true), sys],
    data: Buffer.from(new W().bytes(D.init_config).u16(feeBps).pk(resolver).pk(treasury).out()),
  });

/** What the winner receives: both stakes less the fee. */
export const winnings = (bet) => (bet.stake * 2n * BigInt(10000 - bet.feeBps)) / 10000n;
export const otherSide = (side) => (side === SIDE.UP ? SIDE.DOWN : SIDE.UP);
