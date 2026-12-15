import { useCallback, useEffect, useRef, useState } from "react";
import cgMark from "./assets/coingecko-mark.png";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import {
  airdrop, balanceOf, EXPLORER, fetchResult, findWallets, getBet, getBets, getConfig, phantomBrowseLink, plainError,
  PROGRAM_ID, sendIxs, settleSig, type Bet,
} from "./chain";
import { DEMO, demoNow, skip } from "./demo";
import { betPrices, betSeries, type Candle, isLookalike, isVerified, mintOf, VERIFIED, fmtPct, fmtUsd, fmtUsdShort, history, history24, isThin, LOW_LIQUIDITY_USD, search, tokenInfo, trendingSolana, type Token } from "./cg";
import {
  ixCancelBet, ixCreateBet, ixInitConfig, ixTakeBet, otherSide, OUTCOME, PRICE_SCALE, SIDE, STATUS, TIMEOUT, winnings,
} from "../lib/pools.js";

const sol = (l: bigint | number) => (Number(l) / LAMPORTS_PER_SOL).toLocaleString("en-US", { maximumFractionDigits: 3 });
const now = () => (DEMO ? demoNow() : Math.floor(Date.now() / 1000));
const clock = (ts: number) => {
  const d = new Date(ts * 1000), t = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date(now() * 1000).toDateString() ? t : `${d.toLocaleDateString("en-US", { weekday: "short" })} ${t}`;
};
const mins = (s: number) => (s >= 86400 ? `${s / 86400} day` : s >= 3600 ? `${s / 3600} hour` : `${s / 60} min`);
const LENGTHS = [{ s: 900, label: "15 minutes", short: "15 min" }, { s: 3600, label: "1 hour", short: "1 hour" }, { s: 86400, label: "1 day", short: "1 day" }];
function left(ts: number) {
  const s = Math.max(0, ts - now());
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${String(x).padStart(2, "0")}s`;
  return `${x}s`;
}
/** One format for end times everywhere: "ends 6:21 PM (in 14 min)". */
function rel(s: number) {
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 24) return r ? `${h} h ${r} min` : `${h} h`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}
const endsText = (ts: number, cap = false) => { const s = ts - now(); const w = s > 0 ? `ends ${clock(ts)} (in ${rel(s)})` : `ended ${clock(ts)}`; return cap ? w[0].toUpperCase() + w.slice(1) : w; };
const ago = (ts: number) => { const m = Math.max(0, Math.round((now() - ts) / 60)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
const agoShort = (ts: number) => { const m = Math.max(0, Math.round((now() - ts) / 60)); return m < 1 ? "now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
/** Name line used everywhere a token appears: symbol, verified tick, lookalike tag, low-liquidity dot. */
function TokenName({ t, text }: { t?: Token; text?: string }) {
  return (
    <span className="tname">
      <span className="clip">{text ?? (t?.symbol || <span className="sk sk-word" role="status"><span className="sr-only">Loading</span></span>)}</span>
      {isVerified(t) && <span className="vtick" title="Verified: checked by Boardman" aria-label="Verified">✓</span>}
      {isLookalike(t) && <span className="pill pill-off lk" title={`Not the real ${t!.symbol}: the address doesn't match`} aria-label={`Warning: not the real ${t!.symbol}`}>Lookalike</span>}
      {isThin(t) && <span className="thin-dot" title="Low liquidity: the price can move fast" aria-label="Low liquidity" />}
    </span>
  );
}
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const sideName = (s: number) => (s === SIDE.UP ? "Up" : "Down");
const NONE = PublicKey.default.toBase58();
const avatarColor = (a: string) => ["#6d4bd1", "#0d7c86", "#b4531b", "#1E5AA8", "#a6192e", "#2f7d32", "#7a4e9e", "#00695c"][[...a].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 8];

function useRoute() {
  const [h, setH] = useState(location.hash.slice(1) || "/");
  useEffect(() => {
    const f = () => { setH(location.hash.slice(1) || "/"); };
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return h;
}
/** Phone layout below 640 px: one list at a time with a bottom tab bar. Desktop is unchanged. */
function useIsPhone() {
  const q = "(max-width: 640px)";
  const [m, setM] = useState(() => typeof matchMedia !== "undefined" && matchMedia(q).matches);
  useEffect(() => { const mq = matchMedia(q); const f = () => setM(mq.matches); mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); }, []);
  return m;
}
const TABS = ["/", "/post", "/mine", "/wallet", "/results"];
const go = (h: string) => { location.hash = h; window.scrollTo(0, 0); };
function useTick(ms = 1000) {
  const [, s] = useState(0);
  useEffect(() => { const t = setInterval(() => s((x) => x + 1), ms); return () => clearInterval(t); }, [ms]);
}
type Toast = { text: string; bad?: boolean; link?: string; open?: string } | null;

// ---------------- wallet
function useWallet(toast: (t: Toast) => void) {
  const [pk, setPk] = useState<PublicKey | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [provider, setProvider] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async (k: PublicKey | null = pk) => {
    if (!k) return setBalance(null);
    try { setBalance(await balanceOf(k)); } catch { /* offline */ }
  }, [pk]);
  useEffect(() => {
    const w = findWallets()[0];
    if (!w) return;
    w.provider.connect({ onlyIfTrusted: true }).then((r: any) => {
      const k = new PublicKey((r?.publicKey || w.provider.publicKey).toString());
      setProvider(w.provider); setPk(k); refresh(k);
    }).catch(() => {});
  }, []); // eslint-disable-line
  const connect = async () => {
    const ws = findWallets();
    if (!ws.length) {
      if (/Android|iPhone|iPad/i.test(navigator.userAgent)) { location.href = phantomBrowseLink(); return; }
      toast({ text: "No Solana wallet found. Install Phantom, then come back.", bad: true, link: "https://phantom.com/download" });
      return;
    }
    setBusy(true);
    try {
      const r = await ws[0].provider.connect();
      const k = new PublicKey((r?.publicKey || ws[0].provider.publicKey).toString());
      setProvider(ws[0].provider); setPk(k); refresh(k);
    } catch (e) { toast({ text: plainError(e), bad: true }); }
    setBusy(false);
  };
  const disconnect = async () => { try { await provider?.disconnect(); } catch {} setPk(null); setBalance(null); };
  return { pk, balance, connect, disconnect, busy, provider, refresh };
}
type Wallet = ReturnType<typeof useWallet>;

// ---------------- tokens
const tokenCache = new Map<string, Token>();
function useToken(coinId?: string) {
  const [t, setT] = useState<Token | undefined>(coinId ? tokenCache.get(coinId) : undefined);
  useEffect(() => {
    if (!coinId) return;
    let live = true;
    tokenInfo(coinId).then((x) => { tokenCache.set(coinId, x); if (live) setT(x); }).catch(() => {});
    return () => { live = false; };
  }, [coinId]);
  return t;
}
function TokenIcon({ t, size = "" }: { t?: Token; size?: string }) {
  const [bad, setBad] = useState(false);
  if (t?.image && !bad) return <img className={`tok ${size}`} src={t.image} alt="" onError={() => setBad(true)} />;
  const sym = (t?.symbol || "?").replace(/[^A-Za-z0-9]/g, "") || "?";
  return <span className={`tok tok-letter ${size}`} aria-hidden="true" style={{ background: avatarColor(sym) }}>{sym.slice(0, 2).toUpperCase()}</span>;
}
function Spark({ pts }: { pts: number[] }) {
  if (pts.length < 2) return <div className="sk spark" aria-hidden="true" />;
  const min = Math.min(...pts), max = Math.max(...pts), span = max - min || 1;
  const d = pts.map((p, i) => `${(i / (pts.length - 1)) * 300},${60 - ((p - min) / span) * 56}`).join(" ");
  const up = pts[pts.length - 1] >= pts[0];
  return (
    <svg className="spark" viewBox="0 0 300 64" preserveAspectRatio="none" role="img" aria-label={`Price over the last 24 hours, ${up ? "up" : "down"}`}>
      <polyline points={d} fill="none" stroke={up ? "var(--up-bar)" : "var(--down-bar)"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
function Arrow({ up }: { up: boolean }) {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      {up ? <path d="M12 19V5M5 12l7-7 7 7" /> : <path d="M12 5v14M5 12l7 7 7-7" />}
    </svg>
  );
}
function Avatar({ a, me }: { a: string; me?: boolean }) {
  return <span aria-hidden="true" className="ava" style={{ ["--c" as string]: avatarColor(a), boxShadow: me ? "0 0 0 2px var(--card), 0 0 0 4px var(--brand)" : undefined }}>{a.slice(0, 2).toUpperCase()}</span>;
}
const Side = ({ s }: { s: number }) => <strong className={s === SIDE.UP ? "up-t" : "down-t"} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}><Arrow up={s === SIDE.UP} />{sideName(s)}</strong>;

// ---------------- alerts: watch the connected wallet's bets and say when something happens
type AlertState = "unsupported" | "default" | "granted" | "denied";
const alertPermission = (): AlertState => ("Notification" in window ? (Notification.permission as AlertState) : "unsupported");
function useBetAlerts(pk: string | undefined, toast: (t: Toast) => void) {
  const prev = useRef<Map<string, string> | null>(null);
  const unread = useRef(0);
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, "");
    const reset = () => { if (!document.hidden) { unread.current = 0; document.title = base; } };
    document.addEventListener("visibilitychange", reset);
    return () => document.removeEventListener("visibilitychange", reset);
  }, []);
  useEffect(() => {
    prev.current = null;
    if (!pk) return;
    let live = true;
    const say = (text: string, bet: string, good?: boolean) => {
      toast({ text, open: `#/b/${bet}`, bad: good === false });
      if (document.hidden) {
        unread.current += 1;
        document.title = `(${unread.current}) ${document.title.replace(/^\(\d+\) /, "")}`;
        if (alertPermission() === "granted") {
          try { const n = new Notification("Boardman Pools", { body: text, tag: bet }); n.onclick = () => { window.focus(); go(`/b/${bet}`); n.close(); }; } catch { /* some browsers only allow this from a service worker */ }
        }
      }
    };
    const check = async () => {
      let bets: Bet[];
      try { bets = await getBets(); } catch { return; }
      if (!live) return;
      const t = now();
      const next = new Map<string, string>();
      for (const b of bets) {
        const mine = b.creator.toBase58() === pk || b.taker.toBase58() === pk;
        if (!mine) continue;
        const key = b.status === STATUS.LIVE && t >= b.endTs ? "ended" : String(b.status);
        next.set(b.address, key);
        const was = prev.current?.get(b.address);
        if (!prev.current || was === key) continue;
        const sym = tokenCache.get(b.coinId)?.symbol || "your";
        const mySide = b.creator.toBase58() === pk ? b.creatorSide : otherSide(b.creatorSide);
        if (key === String(STATUS.LIVE) && was === String(STATUS.OPEN)) say(`Someone took your ${sym} bet. The ${mins(b.duration)} clock is running.`, b.address);
        else if (key === "ended") say(`Time's up on your ${sym} bet. The result is on its way.`, b.address);
        else if (key === String(STATUS.SETTLED)) {
          if (b.outcome === OUTCOME.VOID) say(`Your ${sym} bet ended level. Both stakes are back.`, b.address);
          else if (b.outcome === mySide) say(`You won your ${sym} bet. ${sol(winnings(b))} SOL is in your wallet.`, b.address, true);
          else say(`Your ${sym} bet is settled. Not this time.`, b.address, false);
        }
      }
      prev.current = next;
    };
    check();
    const id = setInterval(check, 8000);
    return () => { live = false; clearInterval(id); };
  }, [pk]); // eslint-disable-line
}

function AlertsButton() {
  const [state, setState] = useState<AlertState>(alertPermission());
  const [busy, setBusy] = useState(false);
  if (state === "unsupported") return null;
  if (state === "granted") return <span className="pill pill-on">Alerts on</span>;
  if (state === "denied") return <span className="sub">Alerts are blocked in your browser settings.</span>;
  const ask = async () => { setBusy(true); try { setState((await Notification.requestPermission()) as AlertState); } catch { setState(alertPermission()); } setBusy(false); };
  return <button type="button" className="btn btn-sm btn-secondary" onClick={ask} aria-busy={busy} disabled={busy}>{busy ? <><span className="spinner" aria-hidden="true" />Asking your browser</> : "Turn on alerts"}</button>;
}

// ================================================================ app
export default function App() {
  const route = useRoute();
  const [toastState, setToast] = useState<Toast>(null);
  const toast = useCallback((t: Toast) => { setToast(t); if (t) setTimeout(() => setToast((c) => (c === t ? null : c)), 6000); }, []);
  const wallet = useWallet(toast);
  const phone = useIsPhone();
  useBetAlerts(wallet.pk?.toBase58(), toast);

  let page;
  if (route.startsWith("/b/")) page = <BetPage address={route.slice(3)} wallet={wallet} toast={toast} />;
  else if (route.startsWith("/new/")) page = <NewBet coinId={decodeURIComponent(route.slice(5))} wallet={wallet} toast={toast} />;
  else if (route === "/setup") page = <Setup wallet={wallet} toast={toast} />;
  else if (route === "/help") page = <Help />;
  else page = <Home wallet={wallet} view={TABS.includes(route) ? route : "/"} phone={phone} />;

  return (
    <>
      {DEMO && <DemoBar phone={phone} />}
      <div className="band">
        <div className="wrap">
          <header className="top">
            <a className="logo" href="#/"><b style={{ fontWeight: 800 }}>Board<span>man</span></b><small>Pools</small></a>
            <span className="pill pill-warn"><span className="hide-xs">Solana </span>devnet</span>
            <span className="grow" />
            <WalletButton wallet={wallet} />
          </header>
          {route === "/" && phone && <h1 className="hero-phone">Up or down? Take someone on.</h1>}
          {route === "/" && !phone && (
            <div className="hero">
              <p className="caption">One on one · any token · powered by CoinGecko API</p>
              <h1 className="t-display">Up or down? Take someone on.</h1>
              <p className="ink-2">Call any token up or down for 15 minutes, an hour or a day. Someone takes the other side for the same stake. When time's up, CoinGecko's price decides and the winner takes both stakes.</p>
            </div>
          )}
        </div>
      </div>
      <main className={`wrap lift${phone ? " has-nav" : ""}${phone && route !== "/" ? " flat" : ""}`}>{!PROGRAM_ID ? <div className="card">The program address isn't set yet.</div> : page}</main>
      <footer className={`wrap foot${phone ? " has-nav" : ""}`}>
        <CgCredit />
        <p><strong>18+ only.</strong> Only bet what you can afford to lose. Pools runs on Solana's test network: test SOL has no value.</p>
        <nav aria-label="Help and rules" className="row wrap-row"><a href="#/help">Help</a><a href="#/help">How results are decided</a><a href="#/help">Terms</a></nav>
      </footer>
      {phone && <PhoneNav route={route} />}
      {toastState && (
        <div className={`toast-wrap${phone ? " above-nav" : ""}`} role="status" aria-live="polite">
          <div className={`toast${toastState.bad ? " bad" : ""}`}>
            <span className="grow">{toastState.text} {toastState.open && <a href={toastState.open}>Open</a>}{toastState.link && !DEMO && <a href={toastState.link} target="_blank" rel="noopener noreferrer">View<span className="sr-only"> (opens in a new tab)</span></a>}</span>
          </div>
        </div>
      )}
    </>
  );
}

function WalletButton({ wallet }: { wallet: Wallet }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (!wallet.pk)
    return <button className="btn btn-dark btn-sm" onClick={wallet.connect} aria-busy={wallet.busy}>{wallet.busy ? <><span className="spinner" aria-hidden="true" />Connecting</> : "Connect wallet"}</button>;
  const addr = wallet.pk.toBase58();
  const bal = wallet.balance === null ? null : wallet.balance;
  const copy = async () => { try { await navigator.clipboard.writeText(addr); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked */ } };
  return (
    <div className="wmenu" ref={ref}>
      <button className="btn btn-secondary btn-sm wbtn" onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open} aria-label={`Wallet ${short(addr)}${bal !== null ? `, ${bal.toFixed(2)} SOL` : ""}`}>
        <Avatar a={addr} />
        <span className="num wbal">{bal === null ? <span className="sk sk-word" /> : `${bal.toFixed(2)} SOL`}</span>
        <svg className="wchev" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="wpanel card stack-8" role="dialog" aria-label="Your wallet">
          <div className="row"><Avatar a={addr} /><span className="grow"><span className="hl num" style={{ display: "block" }}>{bal === null ? "Loading balance" : `${bal.toFixed(3)} SOL`}</span><span className="sub mono">{short(addr)} · test network</span></span></div>
          <button className="btn btn-secondary btn-sm" onClick={copy}>{copied ? "Address copied" : "Copy address"}</button>
          <button className="btn btn-secondary btn-sm" onClick={() => wallet.refresh()}>Refresh balance</button>
          {bal !== null && bal < 0.1 && <Faucet wallet={wallet} />}
          <button className="btn btn-quiet btn-sm" onClick={() => { setOpen(false); wallet.disconnect(); }}>Disconnect</button>
        </div>
      )}
    </div>
  );
}

// ================================================================ home
function Home({ wallet, view = "/", phone }: { wallet: Wallet; view?: string; phone?: boolean }) {
  const [sheet, setSheet] = useState(false);
  const [mineTab, setMineTab] = useState<"active" | "history">("active");
  useTick(1000);
  const [bets, setBets] = useState<Bet[] | null>(null);
  const [err, setErr] = useState(false);
  const [trend, setTrend] = useState<Token[] | null>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Token[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [len, setLen] = useState(0);
  const [fSide, setFSide] = useState(0); // the side you'd take
  const [fStake, setFStake] = useState("any");
  const [fToken, setFToken] = useState("");
  const [sort, setSort] = useState("new");
  const load = useCallback(() => { setErr(false); getBets().then(setBets).catch(() => setErr(true)); }, []);
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [load]);
  useEffect(() => { trendingSolana().then(setTrend).catch(() => setTrend([])); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setResults(null); return; }
    setSearching(true);
    const t = setTimeout(() => search(q).then(setResults).catch(() => setResults([])).finally(() => setSearching(false)), 350);
    return () => clearTimeout(t);
  }, [q]);

  const me = wallet.pk?.toBase58();
  const allOpen = (bets || []).filter((b) => b.status === STATUS.OPEN && now() < b.expiresTs);
  const SOL = 1_000_000_000n;
  const passes = (b: Bet) =>
    (!fSide || otherSide(b.creatorSide) === fSide) &&
    (fStake === "any" || (fStake === "small" ? b.stake <= SOL / 10n : b.stake >= SOL / 4n)) &&
    (!fToken || b.coinId === fToken);
  const filtered = allOpen.filter(passes);
  const open = filtered.filter((b) => !len || b.duration === len).sort((a, b) =>
    sort === "big" ? Number(b.stake - a.stake) : sort === "small" ? Number(a.stake - b.stake) : b.createdTs - a.createdTs);
  const filtersOn = !!fSide || fStake !== "any" || !!fToken;
  const tokenIds = [...new Set(allOpen.map((b) => b.coinId))];
  const clearFilters = () => { setFSide(0); setFStake("any"); setFToken(""); };
  const mine = me ? (bets || []).filter((b) => (b.creator.toBase58() === me || b.taker.toBase58() === me) && b.status !== STATUS.CANCELLED).sort((a, b) => (a.status - b.status) || (b.createdTs - a.createdTs)) : [];
  const live = (bets || []).filter((b) => b.status === STATUS.LIVE).length;
  const settled = (bets || []).filter((b) => b.status === STATUS.SETTLED).sort((a, b) => b.endTs - a.endTs).slice(0, 5);

  const postBlock = (
    <section className="card pop stack" aria-labelledby="post">
      <h2 id="post" className="hl">Post a bet on any token</h2>
      <label className="search">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <span className="sr-only">Search a token</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search: SOL, BONK, a coin that launched today" autoComplete="off" />
        {searching && <span className="spinner" aria-label="Searching" />}
      </label>
      {results && <div className="stack-8">{results.length === 0 && <p className="sub">Nothing found on Solana. Try the token's symbol.</p>}{results.map((t) => <TokenRow key={t.coinId} t={t} />)}</div>}
      {!phone && !results && trend && trend.length > 0 && (
        <div className="chips" aria-label="Trending tokens">{trend.slice(0, 6).map((t) => <a key={t.coinId} className="chip" style={{ display: "inline-flex", alignItems: "center", textDecoration: "none", color: "inherit" }} href={`#/new/${encodeURIComponent(t.coinId)}`}>{t.symbol}</a>)}</div>
      )}
    </section>
  );
  const filterFields = (
    <>
      <label className="fsel"><span>You take</span>
        <select value={fSide} onChange={(e) => setFSide(Number(e.target.value))}><option value={0}>Either side</option><option value={SIDE.UP}>Up</option><option value={SIDE.DOWN}>Down</option></select></label>
      <label className="fsel"><span>Stake</span>
        <select value={fStake} onChange={(e) => setFStake(e.target.value)}><option value="any">Any stake</option><option value="small">0.1 SOL or less</option><option value="big">0.25 SOL or more</option></select></label>
      <label className="fsel"><span>Token</span>
        <select value={fToken} onChange={(e) => setFToken(e.target.value)}><option value="">All tokens</option>{tokenIds.map((id) => <TokenOption key={id} coinId={id} />)}</select></label>
      <label className="fsel"><span>Sort</span>
        <select value={sort} onChange={(e) => setSort(e.target.value)}><option value="new">Newest first</option><option value="big">Biggest stake</option><option value="small">Smallest stake</option></select></label>
    </>
  );
  const nFilters = (fSide ? 1 : 0) + (fStake !== "any" ? 1 : 0) + (fToken ? 1 : 0);
  const openBlock = (
    <section className="stack-8" aria-labelledby="open">
      <div className="row between"><h2 id="open" className="t2">{phone ? "Open bets" : "Open bets: take the other side"}</h2>{live > 0 && <span className="sub num live-now" title="Taken and counting down. Open bets are below."><span className="live-dot-s" aria-hidden="true" />{live} {live === 1 ? "bet" : "bets"} live now</span>}</div>
      <div className={`chips${phone ? " chips-scroll" : ""}`} role="group" aria-label="Filter by length">
        <button type="button" className="chip lenchip" aria-pressed={len === 0} onClick={() => setLen(0)}>{phone ? "All" : "All lengths"} <span className="count num">{filtered.length} open</span></button>
        {LENGTHS.map((d) => <button key={d.s} type="button" className="chip lenchip" aria-pressed={len === d.s} onClick={() => setLen(d.s)}>{d.short} <span className="count num">{filtered.filter((b) => b.duration === d.s).length} open</span></button>)}
        {phone && <button type="button" className="chip" aria-haspopup="dialog" aria-expanded={sheet} onClick={() => setSheet(true)}>Filters{nFilters ? <span className="count num">{nFilters}</span> : null}</button>}
      </div>
      {!phone && (
        <div className="filters" role="group" aria-label="Filter and sort open bets">
          {filterFields}
          {filtersOn && <button type="button" className="btn btn-sm btn-secondary" onClick={clearFilters}>Clear filters</button>}
        </div>
      )}
      {phone && sheet && (
        <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) setSheet(false); }}>
          <div className="sheet stack" role="dialog" aria-modal="true" aria-labelledby="fl" onKeyDown={(e) => { if (e.key === "Escape") setSheet(false); }}>
            <div className="row between"><h2 id="fl" className="hl">Filter and sort</h2>{filtersOn && <button type="button" className="btn btn-sm btn-secondary" onClick={clearFilters}>Clear</button>}</div>
            <div className="filters">{filterFields}</div>
            <button type="button" className="btn btn-primary btn-main" autoFocus onClick={() => setSheet(false)}>Show {open.length} {open.length === 1 ? "bet" : "bets"}</button>
          </div>
        </div>
      )}
      {err && <div className="notice notice-err" role="alert">{bets ? "Can't reach Solana right now. Showing the last bets we loaded." : "Couldn't load bets. Check your connection."} <button className="btn btn-sm btn-secondary" onClick={load}>Try again</button></div>}
      {!bets && !err && <div className={phone ? "stack-8" : "grid-cards"}>{[0, 1, 2].map((i) => <div key={i} className="sk" style={{ height: phone ? 72 : 172 }} />)}</div>}
      {bets && open.length === 0 && (filtersOn
        ? <div className="card row between wrap-row"><span className="sub">No open bets match these filters.</span><button type="button" className="btn btn-sm btn-secondary" onClick={clearFilters}>Clear filters</button></div>
        : <div className="card stack-8"><span className="sub">{len ? `No open ${mins(len)} bets right now. Post one, or look at another length.` : "No open bets right now. Post the first one."}</span>{phone && <a className="btn btn-primary" href="#/post">Post a bet</a>}</div>)}
      {phone
        ? <div className="stack-8">{open.map((b) => <OpenRow key={b.address} b={b} me={me} />)}</div>
        : <div className="grid-cards">{open.map((b) => <OpenCard key={b.address} b={b} me={me} />)}</div>}
      {bets && open.length > 0 && <CgCredit className="near" />}
    </section>
  );
  const settledBlock = (
    <section className="stack-8" aria-labelledby="done">
      <div className="row head-i"><h2 id="done" className="t2">{phone ? "Results" : "Just settled"}</h2><InfoTip id="settled" label="Just settled">Real bets, decided by CoinGecko's price and paid out on Solana.</InfoTip></div>
      {settled.length === 0 ? <div className="card sub">No results yet. Finished bets show up here.</div> : <div className="stack-8">{settled.map((b) => <SettledRow key={b.address} b={b} />)}</div>}
    </section>
  );
  const mineBlock = (
    <section className="stack-8" aria-labelledby="mine">
      <div className="row between wrap-row"><h2 id="mine" className="t2">Your bets</h2>{me && <AlertsButton />}</div>
      {!me ? (
        <div className="card stack-8"><p className="sub">Connect your wallet to see your bets and get alerts when they're taken, finished and paid.</p><button type="button" className="btn btn-primary" onClick={wallet.connect}>Connect wallet</button></div>
      ) : mine.length === 0 ? (
        <div className="card stack-8"><p className="sub">No bets yet. Post one, or take someone's from the open bets.</p><a className="btn btn-primary" href={phone ? "#/post" : "#/"}>Post a bet</a></div>
      ) : (
        <>
          {!phone && <p className="sub">We'll tell you here when someone takes your bet, when time's up and when you're paid.</p>}
          <div className="stack-8">{mine.map((b) => <MineRow key={b.address} b={b} me={me!} />)}</div>
        </>
      )}
    </section>
  );
  const trendBlock = (
    <section className="stack-8" aria-labelledby="trend">
      <div className="row head-i"><h2 id="trend" className="t2">{phone ? "Trending on Solana" : "Trending on Solana right now"}</h2><InfoTip id="trend" label="Trending on Solana">The long tail: tokens people are trading today, from CoinGecko's onchain data.</InfoTip></div>
      {!trend && <div className="stack-8">{[0, 1, 2].map((i) => <div key={i} className="sk" style={{ height: 64 }} />)}</div>}
      {trend && <div className={phone ? "stack-8" : "grid-cards"}>{trend.map((t) => <TokenRow key={t.coinId} t={t} />)}</div>}
      {trend && <CgCredit className="near" />}
    </section>
  );
  const howBlock = <HowItWorks phone={false} />;

  const active = mine.filter((b) => b.status === STATUS.OPEN || b.status === STATUS.LIVE);
  const history = mine.filter((b) => b.status === STATUS.SETTLED);
  const list = mineTab === "active" ? active : history;
  const mineSplit = (
          <section className="stack-8" aria-labelledby="mine">
            <div className="row between wrap-row"><div className="row head-i"><h2 id="mine" className="t2">Your bets</h2>{me && <InfoTip id="mine" label="Your bets">We'll tell you here when someone takes your bet, when time's up and when you're paid.</InfoTip>}</div>{me && !phone && <AlertsButton />}</div>
            {!me ? (
              <div className="card stack-8"><p className="sub">Connect your wallet to see your bets and get alerts when they're taken, finished and paid.</p><button type="button" className="btn btn-primary" onClick={wallet.connect}>Connect wallet</button></div>
            ) : (
              <>
                <div className="seg seg-wide" role="tablist" aria-label="Your bets">
                  <button type="button" role="tab" aria-selected={mineTab === "active"} onClick={() => setMineTab("active")}>Active <span className="num">{active.length}</span></button>
                  <button type="button" role="tab" aria-selected={mineTab === "history"} onClick={() => setMineTab("history")}>History <span className="num">{history.length}</span></button>
                </div>
                {list.length === 0
                  ? (mineTab === "active"
                    ? <div className="card stack-8"><p className="sub">No active bets. Post one, or take someone's from the open bets.</p><div className="row wrap-row"><a className="btn btn-primary" href={phone ? "#/post" : "#/"}>Post a bet</a>{phone && <a className="btn btn-secondary" href="#/">See open bets</a>}</div></div>
                    : <div className="card sub">No finished bets yet. Your wins and losses show up here.</div>)
                  : <div className="stack-8">{list.map((b) => <MineRow key={b.address} b={b} me={me!} />)}</div>}
              </>
            )}
          </section>
  );

  if (phone) {
    if (view === "/post") return <div className="stack">{postBlock}{!results && trendBlock}</div>;
    if (view === "/mine") return <div className="stack">{mineSplit}</div>;
    if (view === "/wallet") return <div className="stack"><WalletTab wallet={wallet} mine={mine} /></div>;
    return (
      <div className="stack">
        <GetStarted wallet={wallet} />
        {gsGone() && wallet.pk && <Faucet wallet={wallet} />}
        {openBlock}
        {settled.length > 0 && (
          <section className="stack-8" aria-labelledby="done">
            <div className="row head-i"><h2 id="done" className="t2">Just settled</h2><InfoTip id="settled" label="Just settled">Real bets, decided by CoinGecko's price and paid out on Solana.</InfoTip></div>
            <div className="stack-8">{settled.slice(0, 3).map((b) => <SettledRow key={b.address} b={b} />)}</div>
          </section>
        )}
        <HowItWorks phone />
      </div>
    );
  }

  return (
    <div className="cols">
      <div className="stack">
        <GetStarted wallet={wallet} />
        {openBlock}
        {settled.length > 0 && settledBlock}
        {me && mineSplit}
        {trendBlock}
      </div>
      <aside className="stack sticky" aria-label="Post a bet and how it works">
        {postBlock}
        {gsGone() && wallet.pk && <Faucet wallet={wallet} />}
        {howBlock}
      </aside>
    </div>
  );
}

// When the person last touched, clicked or scrolled; info tips wait for a quiet moment before opening.
let lastInput = 0;
if (typeof window !== "undefined") for (const ev of ["pointerdown", "touchstart", "wheel", "scroll", "keydown"]) window.addEventListener(ev, () => { lastInput = Date.now(); }, { passive: true, capture: true });

/** CoinGecko's required credit, placed next to the data it covers (CoinGecko attribution guide). */
const CG_URL = "https://www.coingecko.com/en/api?utm_source=boardman-pools&utm_medium=referral";
function CgCredit({ className = "" }: { className?: string }) {
  return <p className={`cg-credit ${className}`}><a href={CG_URL} target="_blank" rel="noopener noreferrer"><img src={cgMark} alt="" width="16" height="16" className="cg-mark" />Powered by CoinGecko API<span className="sr-only"> (opens in a new tab)</span></a></p>;
}

/** "i" button that explains a section. Shows once by itself when the section scrolls into view, then hides; tap to show again. */
function InfoTip({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const hold = useRef(false);
  const timer = useRef<number>();
  const wrap = useRef<HTMLSpanElement>(null);
  const tipId = `tip-${id}`;
  const close = useCallback(() => { window.clearTimeout(timer.current); setOpen(false); }, []);
  const autoHide = useCallback(() => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { if (!hold.current) setOpen(false); }, 5000); }, []);
  useEffect(() => {
    const el = wrap.current?.closest("section") ?? wrap.current;
    if (!el || !("IntersectionObserver" in window)) return;
    let seen = false;
    try { seen = sessionStorage.getItem(`pools.tip.${id}`) === "1"; } catch { /* storage blocked */ }
    if (seen) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        io.disconnect();
        try { sessionStorage.setItem(`pools.tip.${id}`, "1"); } catch { /* storage blocked */ }
        // Open only once the person has stopped touching and scrolling for a moment, so the list
        // never moves under a finger that's about to tap.
        const tryOpen = () => { if (Date.now() - lastInput < 1200) { timer.current = window.setTimeout(tryOpen, 400); return; } setOpen(true); autoHide(); };
        timer.current = window.setTimeout(tryOpen, 600);
      }
    }, { threshold: 0.6 });
    io.observe(el);
    return () => { io.disconnect(); window.clearTimeout(timer.current); };
  }, [id, autoHide]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const onDown = (e: PointerEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) close(); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, [open, close]);
  return (
    <span className="itip" ref={wrap} onPointerEnter={() => { hold.current = true; }} onPointerLeave={() => { hold.current = false; if (open) autoHide(); }}>
      <button type="button" className="itip-btn" aria-label={`About ${label}`} aria-expanded={open} aria-controls={tipId}
        onClick={() => { hold.current = false; if (open) close(); else { setOpen(true); window.clearTimeout(timer.current); } }}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M12 10.5v6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /><circle cx="12" cy="7.6" r="1.2" fill="currentColor" /></svg>
      </button>
      <span id={tipId} role="note" className={`itip-pop${open ? " on" : ""}`} aria-hidden={!open}><span className="itip-in"><span className="itip-box callout">{children}</span></span></span>
    </span>
  );
}

/** How it works: hide or show any time; the choice is remembered. */
function HowItWorks({ phone }: { phone: boolean }) {
  const key = "pools.how";
  const [open, setOpen] = useState(() => { try { const v = localStorage.getItem(key); return v ? v === "open" : !phone; } catch { return !phone; } });
  const toggle = () => { const n = !open; setOpen(n); try { localStorage.setItem(key, n ? "open" : "closed"); } catch { /* storage blocked */ } };
  return (
    <section className="card how-card" aria-labelledby="how-h">
      <div className="row between">
        <h2 id="how-h" className="hl">How it works</h2>
        <button type="button" className="btn btn-quiet btn-sm how-tog" aria-expanded={open} aria-controls="how-body" onClick={toggle}>
          {open ? "Hide" : "Show"}<svg className={`chev${open ? " up" : ""}`} viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>
      <div id="how-body" className="stack-8" hidden={!open} style={{ marginTop: 12 }}>
        <ol className="stack-8 callout ink-2" style={{ margin: 0, paddingLeft: 20 }}>
          <li>Post a bet: a token, <strong className="up-t">Up</strong> or <strong className="down-t">Down</strong>, a stake, and 15 minutes, 1 hour or 1 day.</li>
          <li>Anyone can take the other side for the same stake. Then it's locked: just the two of you.</li>
          <li>The clock starts when it's taken. CoinGecko's price then and at the end decides it.</li>
          <li>The winner gets both stakes, less 3%, paid automatically. Same price: both refunded.</li>
        </ol>
        <p className="sub">Stakes wait in a Solana program, not with Boardman. Cancel your own bet any time until someone takes it.</p>
      </div>
    </section>
  );
}

/** Phone: one compact row per open bet. */
function OpenRow({ b, me }: { b: Bet; me?: string }) {
  const t = useToken(b.coinId);
  const mineBet = b.creator.toBase58() === me;
  const take = otherSide(b.creatorSide);
  return (
    <a className="tile orow orow3" href={`#/b/${b.address}`}>
      <span className="or-icon"><TokenIcon t={t} /></span>
      <span className="or-name hl"><TokenName t={t} /></span>
      <span className="or-move"><PriceMove t={t} secs={b.duration} /></span>
      <span className="or-meta sub clip">{mins(b.duration)} · {mineBet ? "You say" : "Says"} <span className={b.creatorSide === SIDE.UP ? "up-t" : "down-t"} style={{ fontWeight: 600 }}>{sideName(b.creatorSide)}</span> · {agoShort(b.createdTs)}</span>
      <span className="or-act">
        {mineBet ? <><span className="num callout">{sol(b.stake)} SOL</span><span className="sub">Yours: waiting for a taker</span></> : <>
          <span className="num hl win">Win {sol(winnings(b))} SOL</span>
          <span className={`take ${take === SIDE.UP ? "take-up" : "take-down"}`}><Arrow up={take === SIDE.UP} />Take {sideName(take)} · {sol(b.stake)}</span>
        </>}
      </span>
    </a>
  );
}

/** Phone: the Wallet tab. Balance, address, test SOL and your totals. */
function WalletTab({ wallet, mine }: { wallet: Wallet; mine: Bet[] }) {
  const [copied, setCopied] = useState(false);
  if (!wallet.pk) return (
    <section className="card stack-8" aria-labelledby="wt">
      <h2 id="wt" className="t2">Wallet</h2>
      <p className="sub">Connect Phantom, Solflare or Backpack on Solana's test network to see your balance and get free test SOL.</p>
      <button type="button" className="btn btn-primary" onClick={wallet.connect} aria-busy={wallet.busy}>{wallet.busy ? <><span className="spinner" aria-hidden="true" />Connecting</> : "Connect wallet"}</button>
    </section>
  );
  const addr = wallet.pk.toBase58();
  const me = addr;
  const done = mine.filter((b) => b.status === STATUS.SETTLED && b.outcome !== OUTCOME.VOID);
  const sideOf = (b: Bet) => (b.creator.toBase58() === me ? b.creatorSide : otherSide(b.creatorSide));
  const won = done.filter((b) => b.outcome === sideOf(b)).length;
  const inPlay = mine.filter((b) => b.status === STATUS.OPEN || b.status === STATUS.LIVE).reduce((n, b) => n + Number(b.stake) / 1e9, 0);
  const copy = async () => { try { await navigator.clipboard.writeText(addr); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked */ } };
  return (
    <>
      <section className="card stack" aria-labelledby="wt">
        <div className="row"><Avatar a={addr} /><span className="grow"><h2 id="wt" className="hl">Wallet</h2><span className="sub mono">{short(addr)} · test network</span></span></div>
        <div>
          <p className="caption ink-2" style={{ margin: 0 }}>Balance</p>
          <p className="t-display num" style={{ margin: 0 }}>{wallet.balance === null ? <span className="sk sk-word" role="status"><span className="sr-only">Loading balance</span></span> : `${wallet.balance.toFixed(3)} SOL`}</p>
        </div>
        <dl className="facts callout num" style={{ margin: 0 }}>
          <div><dt>In play</dt><dd>{inPlay.toFixed(2)} SOL</dd></div>
          <div><dt>Won</dt><dd>{won} of {done.length}</dd></div>
        </dl>
        <div className="row wrap-row">
          <button type="button" className="btn btn-secondary btn-sm" onClick={copy}>{copied ? "Address copied" : "Copy address"}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => wallet.refresh()}>Refresh</button>
          <a className="btn btn-secondary btn-sm" href={EXPLORER("address", addr)} target="_blank" rel="noopener noreferrer">Explorer<span className="sr-only"> (opens in a new tab)</span></a>
        </div>
        <div className="row between wrap-row"><span className="callout ink-2">Bet alerts</span><AlertsButton /></div>
        <button type="button" className="btn btn-quiet btn-sm" style={{ alignSelf: "flex-start", paddingLeft: 0 }} onClick={wallet.disconnect}>Disconnect</button>
      </section>
      <Faucet wallet={wallet} />
    </>
  );
}

function PhoneNav({ route }: { route: string }) {
  const items: [string, string, JSX.Element][] = [
    ["/", "Bets", <path key="a" d="M4 6h16M4 12h16M4 18h10" />],
    ["/post", "Post", <path key="b" d="M12 5v14M5 12h14" />],
    ["/mine", "Mine", <g key="c"><circle cx="12" cy="8" r="4" /><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6" /></g>],
    ["/wallet", "Wallet", <g key="d"><rect x="3" y="6" width="18" height="13" rx="3" /><path d="M16 12.5h2M3 9h18" /></g>],
  ];
  const here = TABS.includes(route) ? route : "";
  return (
    <nav className="phone-nav" aria-label="Main">
      {items.map(([to, label, icon]) => (
        <a key={to} href={`#${to}`} aria-current={here === to ? "page" : undefined} className={to === "/post" ? "pn-post" : undefined}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
          <span>{label}</span>
        </a>
      ))}
    </nav>
  );
}

function OpenCard({ b, me }: { b: Bet; me?: string }) {
  const t = useToken(b.coinId);
  const mineBet = b.creator.toBase58() === me;
  const take = otherSide(b.creatorSide);
  return (
    <a className="card ocard" href={`#/b/${b.address}`}>
      <div className="row ocard-top">
        <TokenIcon t={t} />
        <div className="grow">
          <div className="hl"><TokenName t={t} /></div>
          <div className="sub clip num">{mins(b.duration)} · {t ? `${fmtUsd(t.price)} now` : " "}</div>
        </div>
        <span className="num hl ocard-stake">{sol(b.stake)} SOL</span>
      </div>
      <PriceMove t={t} secs={b.duration} wide />
      <div className="row callout ocard-who">
        <Avatar a={b.creator.toBase58()} me={mineBet} />
        <span className="grow clip" title={mineBet ? "Your bet" : `Posted by ${short(b.creator.toBase58())}`}>{mineBet ? "You say" : "Says"} <Side s={b.creatorSide} /></span>
        <span className="sub num">{agoShort(b.createdTs)}</span>
      </div>
      {mineBet
        ? <span className="btn btn-sm btn-secondary ocard-cta">Yours: waiting for a taker</span>
        : <span className={`btn btn-sm ocard-cta ${take === SIDE.UP ? "btn-up" : "btn-down"}`}><Arrow up={take === SIDE.UP} />Take {sideName(take)} · win {sol(winnings(b))} SOL</span>}
    </a>
  );
}

/** How a bet is going: a small price line since it was taken, the move in %, and green when
 *  your side is ahead, red when behind. Live bets refresh every 30 s; settled bets use the
 *  prices recorded on chain. */
function Move({ b, t, mySide }: { b: Bet; t?: Token; mySide: number }) {
  const settled = b.status === STATUS.SETTLED && b.startPrice > 0n;
  const [pts, setPts] = useState<number[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (settled || b.status !== STATUS.LIVE || !t) return;
    let live = true;
    const load = () => betPrices(t, b.matchTs, Math.min(now(), b.endTs))
      .then((p) => { if (live) { setPts(p); setFailed(false); } })
      .catch(() => { if (live) setFailed(true); });
    load();
    const id = setInterval(() => { if (now() < b.endTs + 60) load(); }, 30_000);
    return () => { live = false; clearInterval(id); };
  }, [b.address, b.status, t?.pool]); // eslint-disable-line
  if (b.status !== STATUS.LIVE && !settled) return null;
  let series = settled ? [Number(b.startPrice), Number(b.endPrice)] : pts;
  // Just started, or a quiet token: finish the line on the live price, like the bet page's chart.
  if (series && !settled && series.length < 2 && t?.price && isFinite(t.price)) series = series.length ? [series[0], t.price] : [t.price, t.price];
  if (!series) return failed ? null : <span className="move sk" role="status"><span className="sr-only">Loading price move</span></span>;
  if (series.length < 2) return <span className="move sub">No trades yet</span>;
  const first = series[0], last = series[series.length - 1];
  const pct = first ? ((last - first) / first) * 100 : 0;
  const flat = Math.abs(pct) < 0.005;
  const winning = !flat && (pct > 0) === (mySide === SIDE.UP);
  const tone = flat ? "flat" : pct > 0 ? "ahead" : "behind"; // colour = price direction
  const min = Math.min(...series), max = Math.max(...series), span = max - min || 1;
  const d = series.map((p, i) => `${(i / (series.length - 1)) * 60},${22 - ((p - min) / span) * 20}`).join(" ");
  const words = `${t?.symbol || "Price"} ${flat ? "flat" : pct > 0 ? "up" : "down"} ${Math.abs(pct).toFixed(2)}% since the bet started. ${flat ? "Level" : winning ? "You're ahead" : "You're behind"}${settled ? "" : " right now"}.`;
  return (
    <span className={`move ${tone}`} role="img" aria-label={words} title={words}>
      <svg viewBox="0 0 60 24" width="60" height="24" aria-hidden="true" preserveAspectRatio="none">
        <polyline points={d} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      <span className="num" aria-hidden="true">{pct > 0 ? "+" : pct < 0 ? "−" : ""}{Math.abs(pct).toFixed(2)}%</span>
      {!settled && !flat && <span className={`pill ${winning ? "pill-on" : "pill-off"}`} aria-hidden="true">{winning ? "Ahead" : "Behind"}</span>}
    </span>
  );
}

function TokenOption({ coinId }: { coinId: string }) {
  const t = useToken(coinId);
  return <option value={coinId}>{t?.symbol || t?.name || "Loading token"}</option>;
}

function SettledRow({ b }: { b: Bet }) {
  const t = useToken(b.coinId);
  const s0 = Number(b.startPrice) / PRICE_SCALE, s1 = Number(b.endPrice) / PRICE_SCALE;
  const pct = s0 ? ((s1 - s0) / s0) * 100 : 0;
  const voided = b.outcome === OUTCOME.VOID;
  const winner = voided ? "" : (b.outcome === b.creatorSide ? b.creator : b.taker).toBase58();
  return (
    <a className="tile" href={`#/b/${b.address}`}>
      <TokenIcon t={t} />
      <span className="grow">
        <span className="hl" style={{ display: "block" }}>{t?.symbol || <span className="sk sk-word" role="status"><span className="sr-only">Loading</span></span>} {voided ? <span className="ink-2">no change</span> : <><Side s={b.outcome} /> won</>}</span>
        <span className="sub num">{mins(b.duration)} · {ago(b.endTs)}{winner ? ` · paid ${short(winner)}` : " · both refunded"}</span>
      </span>
      <span className={`move ${pct > 0 ? "ahead" : pct < 0 ? "behind" : "flat"}`}><span className="num">{pct > 0 ? "+" : pct < 0 ? "−" : ""}{Math.abs(pct).toFixed(2)}%</span></span>
    </a>
  );
}

function MineRow({ b, me }: { b: Bet; me: string }) {
  const t = useToken(b.coinId);
  const mySide = b.creator.toBase58() === me ? b.creatorSide : otherSide(b.creatorSide);
  let status;
  if (b.status === STATUS.OPEN) status = <span className="pill pill-none">Waiting</span>;
  else if (b.status === STATUS.LIVE) status = now() < b.endTs ? null : <span className="pill pill-warn">Paying the winner</span>;
  else if (b.outcome === OUTCOME.VOID) status = <span className="pill pill-none">Refunded</span>;
  else status = b.outcome === mySide ? <span className="pill pill-on">Won</span> : <span className="pill pill-off">Lost</span>;
  return (
    <a className="tile" href={`#/b/${b.address}`}>
      <TokenIcon t={t} />
      <span className="grow"><span className="hl row" style={{ gap: 6 }}><TokenName t={t} /> <Side s={mySide} /></span><span className="sub num clip" style={{ display: "block" }}>{sol(b.stake)} SOL · {mins(b.duration)}</span>{b.status === STATUS.LIVE && now() < b.endTs ? <span className="sub num clip" style={{ display: "block" }}>{endsText(b.endTs, true)}</span> : b.status === STATUS.OPEN ? <span className="sub clip" style={{ display: "block" }}>Waiting for a taker</span> : null}</span>
      <span className="tile-end"><Move b={b} t={t} mySide={mySide} />{status}</span>
    </a>
  );
}

/** First visit: three steps to a first bet. Connect and test SOL are checked automatically; the
 *  wallet's network can't be read by a website, so that step is ticked by the person. */
/** True when the Get started card isn't showing (hidden by the person, or the network step done). */
const gsGone = () => { try { return localStorage.getItem("pools.gs.hide") === "1" || localStorage.getItem("pools.devnet") === "1"; } catch { return true; } };
function GetStarted({ wallet }: { wallet: Wallet }) {
  const read = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };
  const save = (k: string) => { try { localStorage.setItem(k, "1"); } catch { /* private mode */ } };
  const [net, setNet] = useState(() => read("pools.devnet"));
  const [hidden, setHidden] = useState(() => read("pools.gs.hide"));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const connected = !!wallet.pk;
  const funded = connected && wallet.balance !== null && wallet.balance >= 0.1;
  if (hidden || (net && connected && funded)) return null;
  const done = [net, connected, funded].filter(Boolean).length;
  const getSol = async () => { setBusy(true); setErr(""); try { await airdrop(wallet.pk!); wallet.refresh(); } catch (e) { setErr((e as Error)?.message || "The test-SOL tap didn't answer. Try again in a minute."); } setBusy(false); };
  const next = !net ? 1 : !connected ? 2 : 3;
  const Step = ({ n, ok, title, children }: { n: number; ok: boolean; title: string; children?: React.ReactNode }) => (
    <li className={`gs-step${ok ? " ok" : ""}${n === next ? " now" : ""}`} aria-current={n === next ? "step" : undefined}>
      <span className="gs-n" aria-hidden="true">{ok ? "✓" : n}</span>
      <div className="grow stack-8"><span className="callout gs-t">{title}{ok && <span className="sr-only"> (done)</span>}</span>{n === next && children}</div>
    </li>
  );
  return (
    <section className="card stack-8 gs" aria-labelledby="gs">
      <div className="row between"><h2 id="gs" className="hl">Get started <span className="pill pill-none num">{done} of 3</span></h2><button type="button" className="btn btn-quiet btn-sm" onClick={() => { save("pools.gs.hide"); setHidden(true); }}>Hide</button></div>
      <p className="sub" style={{ margin: 0 }}>Test network. Nothing here costs real money.</p>
      <ol className="gs-list">
        <Step n={1} ok={net} title="Switch your wallet to the test network">
          <p className="sub"><strong>Phantom:</strong> Settings, Developer Settings, turn on Testnet Mode, then choose Solana Devnet.</p>
          <details className="sub gs-more"><summary>Solflare or Backpack</summary>Solflare: Settings, Network, Devnet. Backpack: Settings, Preferences, Solana, Devnet.</details>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { save("pools.devnet"); setNet(true); }}>I've done this</button>
        </Step>
        <Step n={2} ok={connected} title="Connect your wallet">
          <button type="button" className="btn btn-primary btn-sm" onClick={wallet.connect} aria-busy={wallet.busy}>{wallet.busy ? <><span className="spinner" aria-hidden="true" />Connecting</> : "Connect wallet"}</button>
        </Step>
        <Step n={3} ok={funded} title="Get free test SOL">
          {connected
            ? <><button type="button" className="btn btn-primary btn-sm" onClick={getSol} aria-busy={busy} disabled={busy}>{busy ? <><span className="spinner" aria-hidden="true" />Sending test SOL</> : "Get 0.3 test SOL"}</button>{err && <p className="sub" role="alert">{err} <a href="https://faucet.solana.com" target="_blank" rel="noopener noreferrer">faucet.solana.com<span className="sr-only"> (opens in a new tab)</span></a></p>}</>
            : <span className="sub">Connect first, then one tap.</span>}
        </Step>
      </ol>
    </section>
  );
}

function Faucet({ wallet }: { wallet: Wallet }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);
  if (!msg?.ok && wallet.balance !== null && wallet.balance >= 0.1) return null;
  const ask = async () => {
    setBusy(true); setMsg(null);
    try { const n = await airdrop(wallet.pk!); setMsg({ text: `${n} test SOL is in your wallet. You're ready to bet.`, ok: true }); wallet.refresh(); }
    catch (e) { setMsg({ text: (e as Error)?.message || "The test-SOL tap didn't answer. Try again in a minute." }); }
    setBusy(false);
  };
  return (
    <section className="card stack-8" aria-labelledby="tsol">
      <h2 id="tsol" className="hl">Need test SOL?</h2>
      <p className="sub">Pools runs on Solana's test network. Test SOL is free and has no value. Get enough for a few bets in one tap.</p>
      {msg?.ok
        ? <p className="callout win" role="status">{msg.text}</p>
        : <button className="btn btn-primary" onClick={ask} aria-busy={busy} disabled={busy}>{busy ? <><span className="spinner" aria-hidden="true" />Sending test SOL</> : "Get free test SOL"}</button>}
      {msg && !msg.ok && <p className="sub" role="alert">{msg.text} <a href="https://faucet.solana.com" target="_blank" rel="noopener noreferrer">faucet.solana.com<span className="sr-only"> (opens in a new tab)</span></a></p>}
    </section>
  );
}

/** Verified tick for well-known tokens, a red warning for lookalikes. */
function TrustBadge({ t }: { t?: Token }) {
  if (isVerified(t)) return <span className="pill pill-on vbadge" title="Checked by Boardman: this is the real token address" aria-label="Verified token">✓ Verified</span>;
  if (isLookalike(t)) return <span className="pill pill-off" title={`Not the well-known ${t!.symbol}: the address doesn't match`} aria-label={`Warning: not the real ${t!.symbol}`}>Not the real {t!.symbol}</span>;
  return null;
}
/** Token address with a link to Solana Explorer, and the full lookalike warning. */
function TokenFacts({ t }: { t?: Token }) {
  const mint = mintOf(t?.coinId);
  if (!t || !mint) return null;
  return (
    <div className="stack-8">
      {isLookalike(t) && <p className="notice notice-err callout lk-note" role="alert"><strong>Careful: this is not the {VERIFIED[Object.keys(VERIFIED).find((k) => VERIFIED[k] === (t.symbol || "").toUpperCase().replace(/[^A-Z0-9]/g, "")) || ""] || t.symbol} most people know.</strong> Its address doesn't match the real one, so whoever made it may control its price. Don't bet on it unless you're sure.</p>}
      <p className="sub num">Token <a className="mono" href={EXPLORER("address", mint)} target="_blank" rel="noopener noreferrer">{short(mint)}<span className="sr-only"> (opens in a new tab)</span></a>{isVerified(t) ? " · checked by Boardman" : " · not checked by Boardman"}</p>
    </div>
  );
}

/** "Low liquidity": the token's top pool holds little money, so its price is easier to move. */
function ThinBadge({ t, long }: { t?: Token; long?: boolean }) {
  if (!isThin(t)) return null;
  const words = `Low liquidity: only ${fmtUsdShort(t!.liquidity!)} in its main pool, so the price can move fast.`;
  return long
    ? <p className="notice notice-warn callout" role="note"><strong>Low liquidity.</strong> Only {fmtUsdShort(t!.liquidity!)} sits in this token's main trading pool (under {fmtUsdShort(LOW_LIQUIDITY_USD)}), so a few trades can move the price a lot. Bet small.</p>
    : <span className="pill pill-warn" title={words} aria-label={words}>Low liquidity</span>;
}

/** Small 24-hour price line for a trending row. Colour follows the price: up green, down red. */
/** How the token moved over the same length of time as the bet (last 15 min, 1 hour or 24 hours):
 *  a small price line and the % move, green up, red down. Loads when it scrolls into view and
 *  refreshes every minute. */
function PriceMove({ t, secs, wide }: { t?: Token; secs: number; wide?: boolean }) {
  const [pts, setPts] = useState<number[] | null>(null);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const label = secs <= 15 * 60 ? "15m" : secs <= 3600 ? "1h" : "24h";
  const words = secs <= 15 * 60 ? "in the last 15 minutes" : secs <= 3600 ? "in the last hour" : "in the last 24 hours";
  useEffect(() => {
    if (!t) return;
    let live = true, id: number | undefined;
    const go = () => betPrices(t, now() - secs, now()).then((p) => { if (live) { setPts(p); setFailed(false); } }).catch(() => { if (live) setFailed(true); });
    const start = () => { go(); id = window.setInterval(go, 60_000); };
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) { start(); return () => { live = false; window.clearInterval(id); }; }
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { io.disconnect(); start(); } }, { rootMargin: "200px" });
    io.observe(el);
    return () => { live = false; io.disconnect(); window.clearInterval(id); };
  }, [t?.coinId, t?.pool, secs]); // eslint-disable-line
  const cls = `pmove${wide ? " pmove-wide" : ""}`;
  const fallback = secs > 3600 && t?.change24h !== undefined && isFinite(t.change24h) ? t.change24h : undefined;
  if (failed && !pts && fallback === undefined) return <span ref={ref} className={cls}><span className="sub pm-24">Price unavailable</span></span>;
  if (!t || (!pts && !failed)) return <span ref={ref} className={cls}><span className="mini sk" aria-hidden="true" /><span className="sr-only">Loading price move</span></span>;
  // Fall back to CoinGecko's own 24h figure when the 24h series can't load.
  const series = pts ?? [];
  const ch = series.length >= 2 && series[0] ? ((series[series.length - 1] - series[0]) / series[0]) * 100 : fallback;
  if (ch === undefined) return <span ref={ref} className={cls}><span className="sub pm-24">No trades in the last {label}</span></span>;
  const flat = Math.abs(ch) < 0.05;
  const up = ch >= 0;
  const tone = flat ? "ink-3" : up ? "up-t" : "down-t";
  let line = null;
  if (series.length >= 2) {
    const min = Math.min(...series), max = Math.max(...series), span = max - min || 1;
    const d = series.map((p, i) => `${((i / (series.length - 1)) * 64).toFixed(1)},${(22 - ((p - min) / span) * 20).toFixed(1)}`).join(" ");
    line = <svg viewBox="0 0 64 24" width="64" height="24" preserveAspectRatio="none"><polyline points={d} fill="none" stroke="currentColor" strokeWidth="1.75" vectorEffect="non-scaling-stroke" strokeLinejoin="round" /></svg>;
  }
  return (
    <span ref={ref} className={cls}>
      <span className={`mini ${tone}`} aria-hidden="true">{line}</span>
      <span className={`num callout pm-pct ${tone}`} aria-hidden="true">{flat ? "0.0%" : fmtPct(ch)}</span>
      <span className="pm-24" aria-hidden="true">{label}</span>
      <span className="sr-only">{`${t.symbol} ${flat ? `flat ${words}` : `${up ? "up" : "down"} ${Math.abs(ch).toFixed(1)}% ${words}`}.`}</span>
    </span>
  );
}

function MiniSpark({ t }: { t: Token }) {
  const [pts, setPts] = useState<number[] | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let live = true;
    const el = ref.current;
    const go = () => history(t).then((p) => live && setPts(p)).catch(() => live && setPts([]));
    if (!el || !("IntersectionObserver" in window)) { go(); return () => { live = false; }; }
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { io.disconnect(); go(); } }, { rootMargin: "200px" });
    io.observe(el);
    return () => { live = false; io.disconnect(); };
  }, [t.coinId, t.pool]); // eslint-disable-line
  if (!pts) return <span ref={ref} className="mini sk" aria-hidden="true" />;
  if (pts.length < 2) return <span ref={ref} className="mini" aria-hidden="true" />;
  const min = Math.min(...pts), max = Math.max(...pts), span = max - min || 1;
  const d = pts.map((p, i) => `${((i / (pts.length - 1)) * 64).toFixed(1)},${(22 - ((p - min) / span) * 20).toFixed(1)}`).join(" ");
  return (
    <span ref={ref} className={`mini ${pts[pts.length - 1] >= pts[0] ? "up-t" : "down-t"}`} aria-hidden="true">
      <svg viewBox="0 0 64 24" width="64" height="24" preserveAspectRatio="none"><polyline points={d} fill="none" stroke="currentColor" strokeWidth="1.75" vectorEffect="non-scaling-stroke" strokeLinejoin="round" /></svg>
    </span>
  );
}

function TokenRow({ t }: { t: Token }) {
  const ch = t.change24h !== undefined && isFinite(t.change24h) ? t.change24h : undefined;
  return (
    <a className="tile" href={`#/new/${encodeURIComponent(t.coinId)}`} aria-label={`Post a bet on ${t.name}, ${t.symbol}${t.price ? `, ${fmtUsd(t.price)}` : ""}${ch !== undefined ? `, ${ch >= 0 ? "up" : "down"} ${Math.abs(ch).toFixed(1)}% in 24 hours` : ""}${isVerified(t) ? ", verified" : ""}${isLookalike(t) ? `, warning: not the real ${t.symbol}` : ""}${isThin(t) ? ", low liquidity" : ""}`}>
      <TokenIcon t={t} />
      <span className="grow">
        <span className="hl" style={{ display: "block" }}><TokenName t={t} text={t.name} /></span>
        <span className="sub clip num" style={{ display: "block" }}>{t.symbol}{t.price ? ` · ${fmtUsd(t.price)}` : ""}</span>
      </span>
      <span className="trend-end" aria-hidden="true">
        <MiniSpark t={t} />
        {ch !== undefined && <span className={`num callout ${ch >= 0 ? "up-t" : "down-t"}`} style={{ fontWeight: 600 }}>{fmtPct(ch)}</span>}
      </span>
      <svg className="chev" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
    </a>
  );
}

// ================================================================ post a bet
function NewBet({ coinId, wallet, toast }: { coinId: string; wallet: Wallet; toast: (t: Toast) => void }) {
  const t = useToken(coinId);
  const [side, setSide] = useState<number>(0);
  const [needSide, setNeedSide] = useState(false);
  const sidesRef = useRef<HTMLDivElement>(null);
  const [stake, setStake] = useState(0.1);
  const [dur, setDur] = useState(900);
  const [busy, setBusy] = useState(false);
  const lamports = BigInt(Math.round(stake * LAMPORTS_PER_SOL));
  const win = (lamports * 2n * 9700n) / 10000n;

  const short_ = wallet.pk && wallet.balance !== null && wallet.balance < stake + 0.01;
  // A bet can only be decided from a CoinGecko onchain trading pool. A token without one (too new,
  // or not traded on Solana yet) would never settle, so it can't be posted.
  const noMarket = !!t && (!coinId.startsWith("onchain:") || !t.pool || !(t.price && t.price > 0));
  const post = async () => {
    if (noMarket) return;
    if (!side) { setNeedSide(true); sidesRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); (sidesRef.current?.querySelector("button") as HTMLButtonElement | null)?.focus(); return; }
    if (!wallet.pk) return wallet.connect();
    if (short_) return;
    setBusy(true);
    try {
      const cfg = await getConfig();
      if (!cfg) throw new Error("not configured");
      const { bet, ix } = ixCreateBet(PROGRAM_ID, wallet.pk, cfg.nextBetId, coinId, side, lamports, dur);
      const sig = await sendIxs(wallet.provider, wallet.pk, [ix]);
      toast({ text: "Bet posted. Share it, or wait for someone to take it.", link: EXPLORER("tx", sig) });
      wallet.refresh();
      go(`/b/${bet.toBase58()}`);
    } catch (e) { toast({ text: /already in use/i.test(String(e)) ? "Someone posted at the same moment. Try again." : plainError(e), bad: true }); }
    setBusy(false);
  };

  return (
    <div className="cols">
      <section className="card pop stack" aria-labelledby="nb">
        <a href="#/" className="callout back">Back</a>
        <div className="row">
          <TokenIcon t={t} size="lg" />
          <div className="grow"><h1 id="nb" className="t1 clip">{t ? t.name : "Loading token"}</h1><p className="sub">{t?.symbol}{t?.price ? ` · ${fmtUsd(t.price)} now` : ""}</p>{(isVerified(t) || isLookalike(t)) && <div className="row badges" style={{ marginTop: 4 }}><TrustBadge t={t} /></div>}</div>
        </div>
        <TokenFacts t={t} />
        {noMarket && (
          <div className="notice notice-warn stack-8" role="alert" style={{ flexDirection: "column" }}>
            <strong>You can't bet on this token yet</strong>
            <span>CoinGecko has no trading price for it on Solana, so a bet couldn't be decided. This usually means it's brand new or hasn't been traded yet. Try again later, or pick another token.</span>
            <a className="btn btn-secondary btn-sm" href="#/post" style={{ alignSelf: "flex-start" }}>Pick another token</a>
          </div>
        )}
        {!noMarket && <>
        <BetChart b={PREVIEW_BET} t={t} mySide={0} />
        <ThinBadge t={t} long />
        <div className="stack-8">
          <span className="callout" style={{ fontWeight: 600 }}>Your call</span>
          <div className="sides" role="group" aria-label="Your call" ref={sidesRef} aria-describedby={needSide ? "side-err" : undefined}>
            <button className="side up" aria-pressed={side === SIDE.UP} onClick={() => { setSide(SIDE.UP); setNeedSide(false); }}><span className="hl up-t"><Arrow up />Up</span><span className="sub">Higher at the end</span></button>
            <button className="side down" aria-pressed={side === SIDE.DOWN} onClick={() => { setSide(SIDE.DOWN); setNeedSide(false); }}><span className="hl down-t"><Arrow up={false} />Down</span><span className="sub">Lower at the end</span></button>
          </div>
          <p id="side-err" className="field-msg" role={needSide ? "alert" : undefined}>{needSide ? "Pick Up or Down first." : ""}</p>
        </div>
        <div className="stack-8">
          <span className="callout" style={{ fontWeight: 600 }}>How long</span>
          <div className="chips four" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>{LENGTHS.map((d) => <button key={d.s} type="button" className="chip" aria-pressed={dur === d.s} onClick={() => setDur(d.s)}>{d.label}</button>)}</div>
        </div>
        <div className="stack-8">
          <div className="row head-i"><span className="callout" style={{ fontWeight: 600 }}>Your stake</span><InfoTip id="post-terms" label="how a bet pays">If you're right, you get both stakes, less a 3% fee. The clock starts when someone takes your bet. Same price at the end: both stakes are refunded. You can cancel any time before it's taken.</InfoTip></div>
          <div className="chips four">{[0.05, 0.1, 0.25, 0.5].map((v) => <button key={v} type="button" className="chip num" aria-pressed={stake === v} onClick={() => setStake(v)}>{v} SOL</button>)}</div>
        </div>
        <div className="summary callout">
          <div className="row between"><span className="ink-2">The other person stakes</span><strong className="num">{stake} SOL{side ? ` on ${sideName(otherSide(side))}` : ""}</strong></div>
          <div className="row between"><span className="ink-2">If you're right you get</span><strong className="win num">{sol(win)} SOL <span className="sub">(3% fee)</span></strong></div>
          <div className="row between"><span className="ink-2">If you're wrong you lose</span><strong className="num down-t">{stake} SOL</strong></div>
        </div>
        {wallet.pk && wallet.balance !== null && (
          <p className={`callout num ${short_ ? "down-t" : "ink-2"}`} role={short_ ? "alert" : undefined}>
            {short_ ? `Not enough SOL: you have ${wallet.balance.toFixed(3)} SOL. Pick a smaller stake or get free test SOL below.` : `Your balance: ${wallet.balance.toFixed(3)} SOL`}
          </p>
        )}
        {short_ && <Faucet wallet={wallet} />}
        </>}
        <button className="btn btn-primary btn-main" onClick={post} aria-busy={busy} disabled={busy || !t || noMarket}>
          {busy ? <><span className="spinner" aria-hidden="true" />Posting bet</> : noMarket ? "Can't bet on this token yet" : !side ? "Pick Up or Down" : !wallet.pk ? "Connect wallet to post" : short_ ? "Not enough SOL" : `Post bet: ${sideName(side)} for ${stake} SOL`}
        </button>
      </section>
      <aside className="card stack-8 sticky">
        <h2 className="hl">Powered by CoinGecko API</h2>
        <p className="sub">Every token, from SOL to a coin that launched this morning, settles on CoinGecko's onchain price from its busiest trading pool, minute by minute.</p>
      </aside>
    </div>
  );
}

// ================================================================ a bet

/** The bet page chart. Before anyone takes the bet: the last 24 hours. Once it's running:
 *  only the bet window (start to end), a dotted line at the starting price, the area between
 *  price and start shaded green or red, and the move in %. Settled bets end on the prices
 *  recorded on chain. */
/** A not-yet-taken bet: makes BetChart show the token's last 24 hours (new bet page). */
const PREVIEW_BET = { status: STATUS.OPEN, startPrice: 0n, endPrice: 0n, matchTs: 0, endTs: 0, address: "preview" } as unknown as Bet;
function BetChart({ b, t, mySide }: { b: Bet; t?: Token; mySide: number }) {
  const started = b.status === STATUS.LIVE || (b.status === STATUS.SETTLED && b.startPrice > 0n);
  const settled = b.status === STATUS.SETTLED && b.startPrice > 0n;
  const [series, setSeries] = useState<Candle[] | null>(null);
  const [mode, setMode] = useState<"line" | "candles">(() => { try { return localStorage.getItem("pools.chart") === "candles" ? "candles" : "line"; } catch { return "line"; } });
  const [hover, setHover] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const pick = (m: "line" | "candles") => { setMode(m); try { localStorage.setItem("pools.chart", m); } catch { /* private mode */ } };
  useEffect(() => {
    if (!t) return;
    let live = true;
    // A running bet also loads the same length of time before it started, so the chart shows the
    // price action leading in, not an empty box.
    const load = () => (started ? betSeries(t, b.matchTs - b.duration, Math.min(now(), b.endTs)) : history24(t))
      .then((s) => { if (live) setSeries(s); })
      .catch(() => { if (live) setSeries((c) => c || []); });
    load();
    const id = setInterval(() => { if (!settled) load(); }, 15_000);
    return () => { live = false; clearInterval(id); };
  }, [t?.pool, b.status]); // eslint-disable-line

  if (!series) return <div className="sk chart-sk" role="status"><span className="sr-only">Loading the price chart</span></div>;
  let pts: Candle[] = series.slice();
  // Before the start (faded lead-in) and from the start on.
  // Candle length the chart loaded (see betSeries): a candle only counts as "before the start" once
  // it had fully closed, the same rule the settler uses for the start price.
  const cstep = b.duration > 3600 ? 900 : 60;
  let hist: Candle[] = started ? pts.filter((p) => p[0] + cstep <= b.matchTs) : [];
  if (started) {
    const after = pts.filter((p) => p[0] > b.matchTs);
    const s0 = settled ? Number(b.startPrice) / PRICE_SCALE : hist.length ? hist[hist.length - 1][1] : after.length ? after[0][1] : t?.price;
    if (s0 === undefined || !isFinite(s0)) pts = after;
    else if (settled) pts = [[b.matchTs, s0], ...after.filter((p) => p[0] < b.endTs), [b.endTs, Number(b.endPrice) / PRICE_SCALE]];
    else pts = [[b.matchTs, s0], ...after];
    hist = hist.filter((p) => p[0] >= b.matchTs - b.duration);
  }
  // Running bet: carry the line on to now. "Ahead" and "behind" must match how the settler will
  // decide, so once a 1-minute price exists after the start we extend the last closed price; the
  // token's quoted price is only a stand-in for the first minute, before any candle has closed.
  if (started && !settled) {
    const ts = Math.min(now(), b.endTs);
    const closedAfter = pts.length > 1 && pts[pts.length - 1][0] > b.matchTs;
    const live = closedAfter ? pts[pts.length - 1][1] : t?.price;
    if (live !== undefined && isFinite(live)) {
      if (!pts.length) pts = [[b.matchTs, live]];
      if (ts > pts[pts.length - 1][0]) pts.push([ts, live]);
    }
  }
  if (pts.length < 2) return <p className="sub chart-empty">{started ? "No trades in this window yet. The chart fills in as CoinGecko publishes prices." : "No price history for this token yet."}</p>;

  const W = 600, H = 170, pad = 10;
  const tNow = now();
  const x0 = started ? b.matchTs - b.duration : pts[0][0];
  const x1 = started ? b.endTs : pts[pts.length - 1][0];
  const base = pts[0][1];
  const last = pts[pts.length - 1][1];
  const candles = hist.concat(pts).filter((p) => p[2] !== undefined && isFinite(p[2]!));
  const vals = pts.concat(hist).map((p) => p[1]).concat(base, ...(mode === "candles" ? candles.flatMap((c) => [c[3]!, c[4]!]) : []));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  // Never stretch a tiny move to the full height: show at least about ±0.4% around the start price.
  const minHalf = Math.abs(base) * 0.004;
  if (hi - lo < 2 * minHalf) { const mid = (hi + lo) / 2; lo = mid - minHalf; hi = mid + minHalf; }
  const m = (hi - lo) * 0.18 || hi * 0.002 || 1; lo -= m; hi += m;
  const X = (ts: number) => ((Math.min(Math.max(ts, x0), x1) - x0) / (x1 - x0 || 1)) * W;
  const Y = (v: number) => pad + (1 - (v - lo) / (hi - lo)) * (H - 2 * pad);
  const xy = pts.map((p) => [X(p[0]), Y(p[1])] as [number, number]);
  // Smooth line through the points without overshooting (monotone curve).
  const smooth = (q: [number, number][]) => {
    if (q.length < 3) return `M${q.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" L")}`;
    let d = `M${q[0][0].toFixed(1)},${q[0][1].toFixed(1)}`;
    for (let i = 0; i < q.length - 1; i++) {
      const [xA, yA] = q[i], [xB, yB] = q[i + 1];
      const dx = (xB - xA) / 3;
      const sA = i > 0 ? (yB - q[i - 1][1]) / ((xB - q[i - 1][0]) || 1) : (yB - yA) / ((xB - xA) || 1);
      const sB = i < q.length - 2 ? (q[i + 2][1] - yA) / ((q[i + 2][0] - xA) || 1) : (yB - yA) / ((xB - xA) || 1);
      const lim = (v: number) => Math.max(Math.min(v, Math.max(yA, yB)), Math.min(yA, yB));
      d += ` C${(xA + dx).toFixed(1)},${lim(yA + sA * dx).toFixed(1)} ${(xB - dx).toFixed(1)},${lim(yB - sB * dx).toFixed(1)} ${xB.toFixed(1)},${yB.toFixed(1)}`;
    }
    return d;
  };
  const path = smooth(xy);
  const histXY = hist.length ? [...hist, pts[0]].map((p) => [X(p[0]), Y(p[1])] as [number, number]) : [];
  const histPath = histXY.length >= 2 ? smooth(histXY) : "";
  const startX = started ? X(b.matchTs) : 0;
  const yb = Y(base);
  const area = `${path} L${xy[xy.length - 1][0].toFixed(1)},${yb.toFixed(1)} L${xy[0][0].toFixed(1)},${yb.toFixed(1)} Z`;
  const pct = base ? ((last - base) / base) * 100 : 0;
  const flat = Math.abs(pct) < 0.005;
  const leading = flat ? 0 : pct > 0 ? SIDE.UP : SIDE.DOWN;
  const tone = flat ? "flat" : pct > 0 ? "ahead" : "behind"; // colour = price direction
  const verdict = !started || flat || !mySide ? "" : leading === mySide ? "win-c" : "lose-c"; // colour = you win or lose
  const sign = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "");
  const label = started
    ? `${flat ? "Level" : `${sideName(leading)} ${settled ? "won" : "is winning"}`}${mySide && !flat ? (leading === mySide ? settled ? ": you called it" : ": you're ahead" : settled ? ": not this time" : ": you're behind") : ""}`
    : "Last 24 hours";
  const [ex, ey] = xy[xy.length - 1];
  const nowX = started && !settled && tNow < b.endTs ? X(tNow) : W;
  // Time ticks: every 5 min (15 min bets), 15 min (1 hour), 6 hours (1 day and the 24 h view).
  const span = x1 - x0, step = span <= 1800 ? 300 : span <= 7200 ? 900 : span <= 86400 ? 6 * 3600 : 12 * 3600;
  const ticks: number[] = []; for (let tk = Math.ceil(x0 / step) * step; tk < x1; tk += step) if (tk - x0 > span * 0.18 && x1 - tk > span * 0.25 && (!started || Math.abs(tk - b.matchTs) > step / 2)) ticks.push(tk);
  const cw = Math.max(2, Math.min(14, (W / Math.max(1, started ? span / (span > 7200 ? 900 : 60) : candles.length)) * 0.6));
  const h = hover !== null ? pts[Math.min(hover, pts.length - 1)] : null;
  const hx = h ? X(h[0]) : 0, hy = h ? Y(h[1]) : 0;
  const hp = h && base ? ((h[1] - base) / base) * 100 : 0;
  const scrubTo = (clientX: number) => {
    const el = plotRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * W;
    let best = 0; for (let i = 1; i < xy.length; i++) if (Math.abs(xy[i][0] - x) < Math.abs(xy[best][0] - x)) best = i;
    setHover(best);
  };
  const pctOf = (x: number) => `${(x / W) * 100}%`, topOf = (y: number) => `${(y / H) * 100}%`;
  return (
    <figure className={`chart ${started ? tone : last >= pts[0][1] ? "ahead" : "behind"}`} aria-label={`${t?.symbol || "Price"} ${started ? "since the bet started" : "over the last 24 hours"}: ${sign(pct)}${Math.abs(pct).toFixed(2)}%. ${label}.`}>
      <div className="chart-head">
        <span className="chart-pct num" aria-hidden="true">{sign(started ? pct : last - pts[0][1])}{Math.abs(started ? pct : ((last - pts[0][1]) / pts[0][1]) * 100).toFixed(2)}%</span>
        <span className={`chart-label ${verdict}`} aria-hidden="true">{label}</span>
        <span className="chart-tools">
          {started && !settled && (tNow < b.endTs ? <span className="pill pill-warn live-dot">Live</span> : <span className="pill pill-none">Paying the winner</span>)}
          <span className="seg" role="group" aria-label="Chart type">
            <button type="button" aria-pressed={mode === "line"} onClick={() => pick("line")}>Line</button>
            <button type="button" aria-pressed={mode === "candles"} onClick={() => pick("candles")} disabled={candles.length < 2} title={candles.length < 2 ? "Not enough trades yet" : undefined}>Candles</button>
          </span>
        </span>
      </div>
      <div
        className="chart-plot" ref={plotRef} tabIndex={0} role="img"
        aria-label={`Price chart. ${h ? `${fmtUsd(h[1])} at ${clock(h[0])}, ${sign(hp)}${Math.abs(hp).toFixed(2)}% from the start.` : "Drag across it, or use the arrow keys, to read prices."}`}
        onPointerMove={(e) => scrubTo(e.clientX)} onPointerDown={(e) => scrubTo(e.clientX)} onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setHover((i) => Math.max(0, Math.min(pts.length - 1, (i ?? pts.length - 1) + (e.key === "ArrowLeft" ? -1 : 1)))); } if (e.key === "Escape") setHover(null); }}
        onBlur={() => setHover(null)}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {ticks.map((tk) => <line key={tk} x1={X(tk)} x2={X(tk)} y1="0" y2={H} className="chart-grid" vectorEffect="non-scaling-stroke" />)}
          {nowX < W && <rect x={nowX} y="0" width={W - nowX} height={H} className="chart-future" />}
          {started && mode === "line" && <path d={area} className="chart-area" />}
          {started && startX > 0 && <rect x="0" y="0" width={startX} height={H} className="chart-before" />}
          {started && startX > 0 && <line x1={startX} x2={startX} y1="0" y2={H} className="chart-startline" vectorEffect="non-scaling-stroke" />}
          {started && <line x1={startX} x2={W} y1={yb} y2={yb} className="chart-base" vectorEffect="non-scaling-stroke" />}
          {mode === "line" && histPath && <path d={histPath} className="chart-line chart-pre" vectorEffect="non-scaling-stroke" />}
          {mode === "line"
            ? <path d={path} className="chart-line" vectorEffect="non-scaling-stroke" />
            : candles.map((c) => {
                const cx = X(c[0]), up = c[1] >= c[2]!;
                const top = Y(Math.max(c[1], c[2]!)), bot = Y(Math.min(c[1], c[2]!));
                return <g key={c[0]} className={`${up ? "cdl-up" : "cdl-down"}${started && c[0] < b.matchTs ? " cdl-pre" : ""}`}>
                  <line x1={cx} x2={cx} y1={Y(c[3]!)} y2={Y(c[4]!)} vectorEffect="non-scaling-stroke" />
                  <rect x={cx - cw / 2} y={top} width={cw} height={Math.max(1.5, bot - top)} />
                </g>;
              })}
          {h && <line x1={hx} x2={hx} y1="0" y2={H} className="chart-cross" vectorEffect="non-scaling-stroke" />}
        </svg>
        {started && (() => {
          // Early in a bet the live price tag sits right after the start line, so put the start tag on
          // the other side of the line (over the faded run-up) to keep both readable.
          const before = startX > W * 0.2 && ex - startX < W * 0.35;
          return <span className="chart-tag chart-start num" style={{ top: topOf(yb), left: before ? `calc(${pctOf(startX)} - 4px)` : `calc(${pctOf(startX)} + 4px)`, transform: before ? "translate(-100%, -50%)" : undefined }} aria-hidden="true">Start {fmtUsd(base)}</span>;
        })()}
        {!h && mode === "line" && <span className={`chart-dot${started && !settled && tNow < b.endTs ? " pulse" : ""}`} style={{ left: pctOf(ex), top: topOf(ey) }} aria-hidden="true" />}
        {!h && <span className={`chart-tag chart-now num${ex > W * 0.7 ? " flip" : ""}`} style={{ top: topOf(ey), left: pctOf(ex) }} aria-hidden="true">{fmtUsd(last)}</span>}
        {h && <span className="chart-dot" style={{ left: pctOf(hx), top: topOf(hy) }} aria-hidden="true" />}
        {h && (
          <span className={`chart-tip num${hx > W * 0.6 ? " left" : ""}`} style={{ left: pctOf(hx) }} aria-hidden="true">
            <strong>{fmtUsd(h[1])}</strong> · {clock(h[0])}{started && <> · <span className={hp > 0 ? "up-t" : hp < 0 ? "down-t" : ""}>{sign(hp)}{Math.abs(hp).toFixed(2)}%</span></>}
          </span>
        )}
      </div>
      <div className="chart-axis sub num" aria-hidden="true">
        <span style={{ left: 0 }}>{started ? clock(x0) : "24 h ago"}</span>
        {started && <span className="mid start-tick" style={{ left: pctOf(startX) }}>start</span>}
        {ticks.map((tk) => <span key={tk} className="mid" style={{ left: pctOf(X(tk)) }}>{clock(tk).replace(/^.*?, /, "")}</span>)}
        <span style={{ right: 0 }}>{started ? (settled ? clock(x1) : `ends ${clock(x1)}`) : "now"}</span>
      </div>
      <CgCredit className="near chart-credit" />
    </figure>
  );
}

function BetPage({ address, wallet, toast }: { address: string; wallet: Wallet; toast: (t: Toast) => void }) {
  const isPhone = useIsPhone();
  useTick(1000);
  const [b, setB] = useState<Bet | null | undefined>(undefined);
  const [busy, setBusy] = useState("");
  const [proof, setProof] = useState<string | null>(null);
  const t = useToken(b?.coinId);
  const load = useCallback(async () => {
    try { setB(await getBet(address)); } catch { setB((c) => (c === undefined ? null : c)); }
  }, [address]);
  useEffect(() => { load(); const i = setInterval(load, 3000); return () => clearInterval(i); }, [load]);
  const settledNow = b?.status === STATUS.SETTLED;
  useEffect(() => { if (settledNow) settleSig(address).then(setProof).catch(() => {}); }, [settledNow, address]);

  if (b === undefined) return <div className="stack">{[0, 1].map((i) => <div key={i} className="sk" style={{ height: 160 }} />)}</div>;
  if (b === null) return <div className="card stack-8"><h1 className="t2">This bet doesn't exist</h1><p className="sub">The link may be cut short.</p><a className="btn btn-secondary" href="#/">See open bets</a></div>;

  const me = wallet.pk?.toBase58();
  const creator = b.creator.toBase58(), taker = b.taker.toBase58();
  const iAmCreator = me === creator, iAmTaker = me === taker;
  const mySide = iAmCreator ? b.creatorSide : iAmTaker ? otherSide(b.creatorSide) : 0;
  const takeSide = otherSide(b.creatorSide);
  const ts = now();
  const expired = b.status === STATUS.OPEN && ts >= b.expiresTs;
  const ended = b.status === STATUS.LIVE && ts >= b.endTs;
  const timedOut = b.status === STATUS.LIVE && ts > b.endTs + TIMEOUT;
  const winnerSide = b.status === STATUS.SETTLED && b.outcome !== OUTCOME.VOID ? b.outcome : 0;
  const winnerAddr = winnerSide ? (winnerSide === b.creatorSide ? creator : taker) : "";
  const shareUrl = DEMO ? `${location.origin}${location.pathname}#/b/${address}` : `${location.origin}/b/${address}`;

  const run = async (what: string, fn: () => Promise<any>, ok: string) => {
    setBusy(what);
    try { const sig = await fn(); toast({ text: ok, link: typeof sig === "string" ? EXPLORER("tx", sig) : undefined }); wallet.refresh(); load(); }
    catch (e) { toast({ text: what === "result" ? ((e as any)?.message || "Couldn't get the result. Try again in a minute.") : plainError(e), bad: true }); }
    setBusy("");
  };
  const take = () => wallet.pk ? run("take", () => sendIxs(wallet.provider, wallet.pk!, [ixTakeBet(PROGRAM_ID, address, wallet.pk!)]), `You're in. The clock is running: ${mins(b.duration)}.`) : wallet.connect();
  const cancel = () => run("cancel", () => sendIxs(wallet.provider, wallet.pk!, [ixCancelBet(PROGRAM_ID, address, wallet.pk!)]), "Bet cancelled. Your stake is back.");
  const result = () => run("result", () => fetchResult(address), "Result in. The winner has been paid.");
  const share = async () => {
    const text = `${t?.symbol || "This token"}: I say ${sideName(b.creatorSide)} in ${mins(b.duration)}. Take me on for ${sol(b.stake)} SOL:`;
    try {
      if (navigator.share) await navigator.share({ title: "Boardman Pools", text, url: shareUrl });
      else { await navigator.clipboard.writeText(`${text} ${shareUrl}`); toast({ text: "Link copied. Send it to a friend." }); }
    } catch { /* closed */ }
  };
  const startP = Number(b.startPrice) / PRICE_SCALE, endP = Number(b.endPrice) / PRICE_SCALE;

  const Seat = ({ s, who }: { s: number; who: string }) => {
    const free = who === NONE;
    const won = winnerSide === s;
    return (
      <div className={`seat${won ? " won" : ""}${free ? " free" : ""}`}>
        <Side s={s} />
        {free ? <span className="tok" style={{ width: 40, height: 40, border: "1px dashed var(--ink-3)", background: "transparent" }} aria-hidden="true" /> : <Avatar a={who} me={who === me} />}
        <span className="callout">{free ? "Open seat" : who === me ? "You" : short(who)}</span>
        {won && <span className="pill pill-on">Winner</span>}
      </div>
    );
  };

  const showStickyTake = isPhone && b.status === STATUS.OPEN && !expired && !iAmCreator;
  return (
    <div className="cols">
      {showStickyTake && (
        <div className="sticky-take">
          <button className={`btn btn-main ${takeSide === SIDE.UP ? "btn-up" : "btn-down"}`} onClick={take} aria-busy={busy === "take"} disabled={!!busy}>
            {busy === "take" ? <><span className="spinner" aria-hidden="true" />Taking the bet</> : wallet.pk ? <><Arrow up={takeSide === SIDE.UP} />Take {sideName(takeSide)} · win {sol(winnings(b))} SOL</> : "Connect wallet to take it"}
          </button>
        </div>
      )}
      <div className="stack">
        <section className="card pop stack" aria-labelledby="bt">
          <a href="#/" className="callout back">All bets</a>
          <div className="row">
            <TokenIcon t={t} size="lg" />
            <div className="grow"><h1 id="bt" className="t1">{b.status === STATUS.SETTLED ? (b.outcome === OUTCOME.VOID ? `${t?.symbol || "Token"}: no change, both refunded` : `${t?.symbol || "Token"}: ${sideName(winnerSide)} won`) : `${t?.symbol || "Token"} up or down in ${mins(b.duration)}?`}</h1><p className="sub">{t?.name}{t?.price ? ` · ${fmtUsd(t.price)} now` : ""}</p>{(isThin(t) || isVerified(t) || isLookalike(t)) && <div className="row badges" style={{ marginTop: 4 }}><TrustBadge t={t} /><ThinBadge t={t} /></div>}</div>
          </div>
          <TokenFacts t={t} />
          <BetChart b={b} t={t} mySide={mySide} />
          <div className="seats"><Seat s={b.creatorSide} who={creator} /><span className="vs" aria-hidden="true">vs</span><Seat s={takeSide} who={taker} /></div>
          <div className="row between">
            <span className="callout num">{sol(b.stake)} SOL each · winner gets <strong className="win">{sol(winnings(b))} SOL</strong></span>
            <button className="btn btn-sm btn-secondary" onClick={share}>Share</button>
          </div>
        </section>

        {b.status === STATUS.SETTLED && (
          <section className={`card stack-8 ${mySide && winnerSide === mySide ? "hero-win" : ""}`}>
            {b.outcome === OUTCOME.VOID ? <><h2 className="t2">No change: both refunded</h2><p className="sub">The price was the same at the start and the end, so both stakes went back. No fee.</p></> : (
              <>
                <h2 className="t2">{winnerSide === mySide ? "You called it." : mySide ? "Not this time." : `${sideName(winnerSide)} won`}</h2>
                {winnerSide === mySide && <p className="big-win num popwin">+{sol(winnings(b))} SOL</p>}
                <dl className="facts callout num">
                  <div><dt>Start</dt><dd>{fmtUsd(startP)} at {clock(b.matchTs)}</dd></div>
                  <div><dt>End</dt><dd>{fmtUsd(endP)} at {clock(b.endTs)}</dd></div>
                  <div><dt>Move</dt><dd>{endP > startP ? "+" : endP < startP ? "−" : ""}{Math.abs(startP ? ((endP - startP) / startP) * 100 : 0).toFixed(2)}%</dd></div>
                  <div><dt>Paid</dt><dd>{sol(winnings(b))} SOL to {winnerSide === mySide ? "you" : short(winnerAddr)}</dd></div>
                </dl>
                <p className="sub">Prices from CoinGecko's onchain data. Paid automatically by the Solana program in the same transaction.</p>
              </>
            )}
          </section>
        )}
      </div>

      <aside className="stack sticky" aria-label="This bet">
        {b.status === STATUS.OPEN && !expired && !iAmCreator && (
          <section className="card stack">
            <div className="row head-i"><h2 className="t2">Take {sideName(takeSide)}</h2><InfoTip id="take-terms" label="how this bet pays">If you're right, you get both stakes, less a 3% fee. The clock starts the moment you take it and runs {mins(b.duration)}. Same price at the end: both stakes are refunded.</InfoTip></div>
            <div className="summary callout">
              <div className="row between"><span className="ink-2">Your stake</span><strong className="num">{sol(b.stake)} SOL</strong></div>
              <div className="row between"><span className="ink-2">If you're right you get</span><strong className="win num">{sol(winnings(b))} SOL</strong></div>
              <div className="row between"><span className="ink-2">If you're wrong you lose</span><strong className="num down-t">{sol(b.stake)} SOL</strong></div>
            </div>
            {wallet.pk && wallet.balance !== null && wallet.balance < Number(b.stake) / 1e9 + 0.01 && <Faucet wallet={wallet} />}
            {!showStickyTake && <button className={`btn btn-main ${takeSide === SIDE.UP ? "btn-up" : "btn-down"}`} onClick={take} aria-busy={busy === "take"} disabled={!!busy}>
              {busy === "take" ? <><span className="spinner" aria-hidden="true" />Taking the bet</> : wallet.pk ? <><Arrow up={takeSide === SIDE.UP} />Take {sideName(takeSide)} for {sol(b.stake)} SOL</> : "Connect wallet to take it"}
            </button>}
          </section>
        )}
        {b.status === STATUS.OPEN && iAmCreator && (
          <section className="card stack-8">
            <h2 className="hl">{expired ? "Nobody took it" : "Waiting for someone to take it"}</h2>
            <p className="sub">{expired ? "This bet has expired. Cancel it to get your stake back." : "Share the link so a friend can take the other side. You can cancel any time before that."}</p>
            {!expired && <button className="btn btn-primary" onClick={share}>Share the bet</button>}
            <button className="btn btn-secondary" onClick={cancel} aria-busy={busy === "cancel"} disabled={!!busy}>{busy === "cancel" ? <><span className="spinner" aria-hidden="true" />Cancelling</> : `Cancel and get ${sol(b.stake)} SOL back`}</button>
          </section>
        )}
        {b.status === STATUS.OPEN && expired && !iAmCreator && <section className="card sub">This bet expired before anyone took it.</section>}
        {b.status === STATUS.LIVE && !ended && (
          <section className="card stack-8">
            <h2 className="hl">Running</h2>
            <p className="t-display num">{left(b.endTs)}</p>
            <p className="sub num">Started {clock(b.matchTs)}, {endsText(b.endTs)}. The bet is locked between {mySide ? "you and the other person" : "these two people"}.</p>
          </section>
        )}
        {ended && !timedOut && (
          <section className="card stack-8" aria-live="polite">
            <h2 className="hl row" style={{ gap: 8 }}><span className="spinner" aria-hidden="true" />Paying the winner</h2>
            <p className="sub">Time's up. CoinGecko's price at {clock(b.matchTs)} and {clock(b.endTs)} decides it, and the winner is paid automatically, usually within a minute. This page updates by itself.</p>
            {ts >= b.endTs + 180 && (
              <div className="stack-8">
                <p className="sub">Taking longer than usual?</p>
                <button className="btn btn-secondary" onClick={result} aria-busy={busy === "result"} disabled={!!busy}>{busy === "result" ? <><span className="spinner" aria-hidden="true" />Getting the result</> : "Get the result now"}</button>
              </div>
            )}
          </section>
        )}
        {b.status === STATUS.CANCELLED && <section className="card sub">The poster cancelled this bet and got their stake back.</section>}
        {b.status === STATUS.SETTLED && !DEMO && (
          <a className="btn btn-secondary" href={proof ? EXPLORER("tx", proof) : EXPLORER("address", address)} target="_blank" rel="noopener noreferrer">
            View the payout on Solana Explorer<span className="sr-only"> (opens in a new tab)</span>
          </a>
        )}
        <p className="sub">Bet <a className="mono" href={EXPLORER("address", address)} target="_blank" rel="noopener noreferrer">{short(address)}<span className="sr-only"> (opens in a new tab)</span></a> on Solana devnet. Powered by CoinGecko API.</p>
      </aside>
    </div>
  );
}

// ================================================================ one-time setup (admin)
function Help() {
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <a href="#/" className="callout back">All bets</a>
      <section className="card stack-8" aria-labelledby="h-start">
        <h1 id="h-start" className="t1">Help</h1>
        <h2 className="hl">Getting started</h2>
        <ol className="callout ink-2 stack-8" style={{ margin: 0, paddingLeft: 20 }}>
          <li>Switch your wallet to Solana's test network. Phantom: Settings, Developer Settings, Testnet Mode, then Solana Devnet. Solflare: Settings, Network, Devnet. Backpack: Settings, Preferences, Solana, Devnet.</li>
          <li>Connect your wallet on Pools. On a phone, open Pools inside your wallet app's browser.</li>
          <li>Tap "Get free test SOL". You get 0.3 test SOL once a day. Test SOL has no value.</li>
          <li>Post a bet, or take the other side of an open one.</li>
        </ol>
      </section>
      <section className="card stack-8" aria-labelledby="h-rules">
        <h2 id="h-rules" className="t2">How results are decided</h2>
        <ul className="callout ink-2 stack-8" style={{ margin: 0, paddingLeft: 20 }}>
          <li>Prices come from CoinGecko's onchain data for the token's main trading pool on Solana, in US dollars.</li>
          <li>The start price is the closing price of the 1-minute candle in which the bet was taken. The end price is the closing price of the 1-minute candle in which the time runs out.</li>
          <li>Higher at the end: Up wins. Lower: Down wins. The same: both stakes are refunded and no fee is taken.</li>
          <li>The winner gets both stakes less a 3% fee, paid automatically by the Solana program, usually within a minute of the end.</li>
          <li>If no result can be posted within 3 days, anyone can return both stakes.</li>
          <li>Open bets can be taken for 24 hours. The poster can cancel any time before someone takes it.</li>
        </ul>
      </section>
      <section className="card stack-8" aria-labelledby="h-terms">
        <h2 id="h-terms" className="t2">Terms</h2>
        <ul className="callout ink-2 stack-8" style={{ margin: 0, paddingLeft: 20 }}>
          <li>18+ only. Only bet what you can afford to lose.</li>
          <li>This version runs on Solana's test network for the CoinGecko Long Tail hackathon. Test SOL has no value and can't be cashed out.</li>
          <li>Stakes are held by a Solana program, not by Boardman. Boardman can't move your stake except as the rules above say.</li>
          <li>Tokens marked "Verified" have been checked by address. Other tokens are listed from CoinGecko as they are: check the address before you bet.</li>
        </ul>
      </section>
    </div>
  );
}

function Setup({ wallet, toast }: { wallet: Wallet; toast: (t: Toast) => void }) {
  const [cfg, setCfg] = useState<Awaited<ReturnType<typeof getConfig>> | undefined>(undefined);
  const [resolver, setResolver] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { getConfig().then(setCfg).catch(() => setCfg(null)); }, []);
  const init = async () => {
    if (!wallet.pk) return wallet.connect();
    setBusy(true);
    try {
      const sig = await sendIxs(wallet.provider, wallet.pk, [ixInitConfig(PROGRAM_ID, wallet.pk, 300, new PublicKey(resolver.trim()), wallet.pk)]);
      toast({ text: "Bets are set up.", link: EXPLORER("tx", sig) });
      setCfg(await getConfig());
    } catch (e) { toast({ text: /public key/i.test(String(e)) ? "That resolver address isn't valid." : plainError(e), bad: true }); }
    setBusy(false);
  };
  if (cfg === undefined) return <div className="sk" style={{ height: 160 }} />;
  if (cfg) return <section className="card stack-8"><h1 className="t2">Set up</h1><p className="sub">Resolver <span className="mono">{short(cfg.resolver.toBase58())}</span> · Fee wallet <span className="mono">{short(cfg.treasury.toBase58())}</span> · Fee {cfg.feeBps / 100}%</p><a className="btn btn-secondary" href="#/">Go to bets</a></section>;
  return (
    <section className="card stack">
      <h1 className="t2">One-time setup</h1>
      <p className="sub">Your connected wallet becomes the admin and the fee wallet. Paste the resolver address (the key that posts CoinGecko prices).</p>
      <label className="stack-8"><span className="callout" style={{ fontWeight: 600 }}>Resolver address</span><input className="search" value={resolver} onChange={(e) => setResolver(e.target.value)} placeholder="Resolver public key" /></label>
      <button className="btn btn-primary btn-main" onClick={init} aria-busy={busy} disabled={busy}>{busy ? <><span className="spinner" aria-hidden="true" />Setting up</> : wallet.pk ? "Set up (3% fee)" : "Connect wallet"}</button>
    </section>
  );
}

// ================================================================ prototype controls
function DemoBar({ phone }: { phone?: boolean }) {
  const [, force] = useState(0);
  const jump = (s: number) => { skip(s); force((x) => x + 1); };
  return (
    <div className={`banner${phone ? " demo-phone" : ""}`} role="region" aria-label="Prototype controls" style={phone ? undefined : { display: "flex", gap: 8, alignItems: "center", justifyContent: "center", flexWrap: "wrap" }}>
      <span><strong>Prototype</strong>{phone ? "" : " · fake data, nothing on chain"}</span>
      <button className="btn btn-sm btn-secondary" onClick={() => jump(5 * 60)}>Skip 5 min</button>
      <button className="btn btn-sm btn-secondary" onClick={() => jump(15 * 60)}>Skip 15 min</button>
      <button className="btn btn-sm btn-secondary" onClick={() => jump(60 * 60)}>Skip 1 hour</button>
      <button className="btn btn-sm btn-secondary" onClick={() => jump(86400)}>Skip 1 day</button>
    </div>
  );
}
