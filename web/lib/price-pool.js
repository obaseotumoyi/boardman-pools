// Which trading pool decides a token's price. Shared by the app (charts, the price shown) and
// the settler (the result), so both always read the same pool.
//
// Why not CoinGecko's "top pool": that list is ranked by liquidity, which can be faked. For SOL it
// returned three MONERO/SOL pools reporting $1.6 billion of liquidity but trading a few hundred
// times a day, so SOL's price froze for an hour at a time. Instead we take the pools where the
// token itself is traded (it's the base token) against USDC, USDT or SOL with at least $50k of
// liquidity, and pick the one with the most trading volume in the last 24 hours.
export const MAJORS = new Set([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "So11111111111111111111111111111111111111112", // SOL
]);
export const MIN_POOL_LIQUIDITY = 50_000;

/** CoinGecko onchain path listing a token's pools, busiest first. */
export const poolsPath = (network, address) => `onchain/networks/${network}/tokens/${address}/pools?sort=h24_volume_usd_desc`;

const tail = (id) => String(id || "").split("_").slice(1).join("_");

/** Pick the pool from a poolsPath() response. Returns null when the token has no pool it's the base of. */
export function pickPool(json, address) {
  const rows = (json?.data || []).map((p) => {
    const a = p.attributes || {};
    return {
      pool: a.address || tail(p.id),
      base: tail(p.relationships?.base_token?.data?.id),
      quote: tail(p.relationships?.quote_token?.data?.id),
      volume: Number(a.volume_usd?.h24) || 0,
      liquidity: Number(a.reserve_in_usd) || 0,
      price: Number(a.base_token_price_usd),
      change24h: Number(a.price_change_percentage?.h24),
    };
  }).filter((r) => r.pool && r.base === address && r.price > 0);
  const byVolume = (x, y) => y.volume - x.volume;
  const strong = rows.filter((r) => MAJORS.has(r.quote) && r.quote !== address && r.liquidity >= MIN_POOL_LIQUIDITY).sort(byVolume);
  const pick = strong[0] || rows.sort(byVolume)[0];
  return pick || null;
}
