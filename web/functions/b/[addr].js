// GET /b/<bet address>  The shareable bet link. Link previews (X, WhatsApp, Telegram) don't run
// JavaScript, so this returns the app page with the bet's own title and description in its
// preview tags. People who open it land on the bet itself (the app reads the path).
import { cg } from "../../server/cg.js";
import { b64, rpc } from "../../server/settle.js";
import { decodeBet, STATUS, winnings } from "../../lib/pools.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const mins = (s) => (s >= 86400 ? `${s / 86400} day` : s >= 3600 ? `${s / 3600} hour` : `${s / 60} min`);
const sol = (l) => (Number(l) / 1e9).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");

export async function onRequestGet({ request, env, params }) {
  const url = new URL(request.url);
  const page = await env.ASSETS.fetch(new URL("/", url));
  let html = await page.text();
  let title = "Boardman Pools: up or down? Take someone on.";
  let desc = "Call any Solana token up or down for 15 minutes, an hour or a day. Someone takes the other side. CoinGecko's price decides.";
  try {
    const addr = String(params.addr || "");
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr)) throw new Error("bad address");
    const call = rpc(env.SOLANA_RPC || "https://api.devnet.solana.com");
    const info = (await call("getAccountInfo", [addr, { encoding: "base64", commitment: "confirmed" }])).value;
    const b = info && info.owner === env.PROGRAM_ID ? decodeBet(Buffer.from(b64(info.data[0]))) : null;
    if (b) {
      let sym = "This token";
      const [, network, mint] = b.coinId.split(":");
      if (network && mint) {
        const t = await cg(env, `onchain/networks/${network}/tokens/${mint}?include=top_pools`);
        sym = t.body?.data?.attributes?.symbol || sym;
      }
      const side = b.creatorSide === 1 ? "Up" : "Down", take = b.creatorSide === 1 ? "Down" : "Up";
      title = `${sym} up or down in ${mins(b.duration)}? ${sol(b.stake)} SOL`;
      desc = b.status === STATUS.OPEN
        ? `I say ${side}. Take ${take} and win ${sol(winnings(b))} SOL. CoinGecko's price decides, paid out on Solana.`
        : b.status === STATUS.SETTLED ? `Settled on Solana. Prices by CoinGecko.` : `One-on-one bet on Boardman Pools. Prices by CoinGecko.`;
    }
  } catch { /* fall back to the general preview */ }
  const img = `${url.origin}/og.png`;
  const tags = `<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Boardman Pools">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url.href)}"><meta property="og:image" content="${img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${img}">`;
  html = html.replace(/<title>[\s\S]*?<\/title>/, "").replace(/<meta name="description"[^>]*>/, "").replace(/<meta property="og:[^>]*>\s*/g, "").replace(/<meta name="twitter:[^>]*>\s*/g, "").replace("</head>", `${tags}\n</head>`);
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=60" } });
}
