import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ExtLink, Mono, Pill, Skeleton, Spinner } from "./ui";
import { ActivityIcon, ChevronDown, ProofIcon, RefreshIcon, SendIcon, ShieldIcon } from "./icons";
import { IDS, expertAccount, expertContract } from "../config";
import { fmtXlm } from "../lib/format";
import { balanceSource, type Balance, type BalanceState } from "../lib/useBalance";

export const CLIENT_LABEL = "Reference Smart Account Client";
export const CLIENT_SUB = "powered by MemoOutbox + ClearShield";

function accountKind(address: string, connected: boolean) {
  if (connected) return { label: "Freighter G…", tone: "sky" as const };
  return address.startsWith("C") ? { label: "Smart account C…", tone: "violet" as const } : { label: "Demo sender G…", tone: "sky" as const };
}

export function Avatar({ address, size = "md" }: { address: string; size?: "sm" | "md" }) {
  const isC = address.startsWith("C");
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full font-mono font-bold ring-1 ring-inset ${size === "sm" ? "h-8 w-8 text-[11px]" : "h-10 w-10 text-xs"} ${
        isC ? "bg-violet-500/15 text-violet-300 ring-violet-500/30" : "bg-sky-500/15 text-sky-300 ring-sky-500/30"
      }`}
    >
      {address.slice(0, 1)}
    </span>
  );
}

/** The balance figure. Shows a skeleton, the real value, or an honest fallback. */
export function BalanceValue({ state, size = "lg", onColor = false, unit: code = "XLM" }: { state: BalanceState; size?: "sm" | "lg" | "xl"; onColor?: boolean; unit?: string }) {
  const num = size === "xl" ? "text-4xl sm:text-5xl" : size === "lg" ? "text-xl" : "text-sm";
  const unit = size === "xl" ? "text-lg" : size === "lg" ? "text-sm" : "text-xs";
  const muted = onColor ? "text-white/75" : "text-slate-400";
  if (state.phase === "loading") return <Skeleton className={`${size === "xl" ? "h-12 w-44" : size === "lg" ? "h-7 w-28" : "h-4 w-16"} ${onColor ? "bg-white/20" : ""}`} />;
  if (state.phase === "error")
    return (
      <span className={`font-semibold ${muted} ${size === "xl" ? "text-3xl" : unit}`} title={state.message}>
        Unavailable
      </span>
    );
  const r = state.result;
  if (r.kind === "unfunded") return <span className={`font-semibold ${muted} ${size === "xl" ? "text-3xl" : unit}`}>Not funded</span>;
  if (r.kind === "no_trustline")
    return (
      <span className={`font-semibold ${muted} ${size === "xl" ? "text-3xl" : unit}`} title={`This account has no ${code} trustline, so it holds none.`}>
        No trustline
      </span>
    );
  return (
    <span className={`font-mono font-semibold tabular-nums tracking-tight ${onColor ? "text-white" : "text-slate-50"} ${num}`}>
      {`${r.kind === "ok" ? fmtXlm(r.stroops) : "0"} `}<span className={`font-sans font-medium ${muted} ${unit}`}>{code}</span>
    </span>
  );
}

/** Refreshes every balance passed in (XLM and, when shown, USDC). */
function RefreshButton({ balance, also }: { balance: Balance; also?: Balance }) {
  const busy = balance.refreshing || Boolean(also?.refreshing);
  return (
    <button
      type="button"
      onClick={() => {
        balance.refresh();
        also?.refresh();
      }}
      disabled={busy}
      aria-label={also ? "Refresh balances" : "Refresh balance"}
      title={also ? "Refresh balances" : "Refresh balance"}
      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-800 hover:text-slate-200 disabled:cursor-default disabled:hover:bg-transparent"
    >
      {busy ? <Spinner className="h-3.5 w-3.5" /> : <RefreshIcon className="h-4 w-4" />}
    </button>
  );
}

const ASSET_META = {
  XLM: { name: "Stellar Lumens", sub: "native", glyph: "X", tone: "bg-slate-800 text-slate-200 ring-slate-700" },
  USDC: { name: "USD Coin", sub: "Circle · Testnet", glyph: "$", tone: "bg-sky-500/15 text-sky-300 ring-sky-500/30" },
} as const;

export type AssetCode = keyof typeof ASSET_META;
const ASSET_CODES: AssetCode[] = ["XLM", "USDC"];

function AssetGlyph({ asset, size = "md" }: { asset: AssetCode; size?: "sm" | "md" }) {
  const m = ASSET_META[asset];
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full font-mono font-bold ring-1 ring-inset ${size === "sm" ? "h-6 w-6 text-[11px]" : "h-9 w-9 text-sm"} ${m.tone}`}>
      {m.glyph}
    </span>
  );
}

/** Glyph, code + name, live amount + source. Shared by the asset list and the picker menu. */
function AssetRowBody({ asset, balance }: { asset: AssetCode; balance: Balance }) {
  const m = ASSET_META[asset];
  return (
    <>
      <AssetGlyph asset={asset} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-slate-100">{asset}</span>
        <span className="block truncate text-[11px] text-slate-500">{`${m.name} · ${m.sub}`}</span>
      </span>
      <span className="text-right">
        <BalanceValue state={balance.state} size="sm" unit={asset} />
        <span className="block text-[10px] text-slate-500">{balanceSource(balance.state, balance.isC, asset).replace(/^Live · /, "")}</span>
      </span>
    </>
  );
}

/** One token row, wallet-style: glyph, name, live amount. */
export function AssetRow({ asset, balance }: { asset: AssetCode; balance: Balance }) {
  return (
    <li className="flex items-center gap-3 py-2.5" aria-live="polite" aria-busy={balance.state.phase === "loading"}>
      <AssetRowBody asset={asset} balance={balance} />
    </li>
  );
}

/**
 * Asset dropdown (XLM / USDC). The menu reuses the asset-list row design.
 * Keyboard: Enter/Space/↓ opens, ↑↓ Home End move, Enter selects, Esc closes.
 */
export function AssetPicker({
  value,
  onChange,
  balances,
  anchor = "self",
}: {
  value: AssetCode;
  onChange: (a: AssetCode) => void;
  balances: Record<AssetCode, Balance>;
  /** "self": menu right-aligned under the button. "parent": menu left-aligned to the nearest positioned ancestor (full-width rows on phones). */
  anchor?: "self" | "parent";
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(ASSET_CODES.indexOf(value));
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    list.current?.focus();
    const away = (e: MouseEvent | TouchEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("touchstart", away);
    };
  }, [open]);

  const show = () => {
    setActive(ASSET_CODES.indexOf(value));
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const pick = (a: AssetCode) => {
    onChange(a);
    close();
  };

  const onButtonKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      show();
    }
  };
  const onListKey = (e: KeyboardEvent) => {
    const last = ASSET_CODES.length - 1;
    if (e.key === "ArrowDown") setActive((i) => Math.min(last, i + 1));
    else if (e.key === "ArrowUp") setActive((i) => Math.max(0, i - 1));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(last);
    else if (e.key === "Enter" || e.key === " ") pick(ASSET_CODES[active]!);
    else if (e.key === "Escape") close();
    else if (e.key === "Tab") return close(false);
    else return;
    e.preventDefault();
  };

  return (
    <div ref={root} className={anchor === "self" ? "relative" : ""}>
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-label={`Showing ${value} balance. Change asset`}
        onClick={() => (open ? close() : show())}
        onKeyDown={onButtonKey}
        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/[0.04] pl-1.5 pr-2.5 text-xs font-semibold text-slate-200 ring-1 ring-inset ring-slate-700 transition-colors hover:bg-white/[0.08] hover:text-slate-50"
      >
        <AssetGlyph asset={value} size="sm" />
        {value}
        <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </button>
      <ul
        ref={list}
        id={`${id}-list`}
        role="listbox"
        tabIndex={-1}
        hidden={!open}
        aria-label="Asset"
        aria-activedescendant={open ? `${id}-${ASSET_CODES[active]}` : undefined}
        onKeyDown={onListKey}
        className={`absolute top-full z-30 mt-2 w-72 rounded-xl ${anchor === "self" ? "right-0 max-w-[calc(100vw-2.5rem)]" : "left-0 max-w-full"} border border-slate-800 bg-slate-950 p-1 shadow-[0_20px_40px_-12px_rgb(0_0_0/0.8)] focus:outline-none`}
      >
        {ASSET_CODES.map((a, i) => (
          <li
            key={a}
            id={`${id}-${a}`}
            role="option"
            aria-selected={a === value}
            onClick={() => pick(a)}
            onMouseEnter={() => setActive(i)}
            className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 transition-colors ${i === active ? "bg-white/[0.06]" : ""} ${a === value ? "ring-1 ring-inset ring-emerald-500/40" : ""}`}
          >
            <AssetRowBody asset={a} balance={balances[a]} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** XLM + USDC holdings, read live from chain. */
export function AssetList({ xlm, usdc }: { xlm: Balance; usdc: Balance }) {
  return (
    <ul aria-label="Assets" className="divide-y divide-slate-800/70">
      <AssetRow asset="XLM" balance={xlm} />
      <AssetRow asset="USDC" balance={usdc} />
    </ul>
  );
}

/** Home screen hero: who you are, what you hold (live), what you can do. */
export function AccountHero({ address, connected, balance, usdc }: { address: string; connected: boolean; balance: Balance; usdc?: Balance }) {
  const kind = accountKind(address, connected);
  const isDemo = address === IDS.demoSmartAccount;
  const [asset, setAsset] = useState<AssetCode>("XLM");
  const shown = asset === "USDC" && usdc ? usdc : balance;
  // No overflow-hidden here: the asset menu must be able to extend past the card.
  return (
    <section aria-labelledby="account-hero-title" className="rounded-2xl border border-slate-800 bg-slate-900/60">
      <div className="px-5 pb-5 pt-5 sm:px-6 sm:pt-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Avatar address={address} />
          <div className="min-w-0">
            <h2 id="account-hero-title" className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-100">
              {isDemo ? "Demo smart account" : connected ? "Connected wallet" : "Demo sender"} <Pill tone={kind.tone}>{kind.label}</Pill>
            </h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2">
              <Mono value={address} n={4} />
              <ExtLink href={address.startsWith("C") ? expertContract(address) : expertAccount(address)}>Explorer</ExtLink>
            </div>
          </div>
        </div>
        {isDemo && <p className="mt-3 text-xs text-amber-300/90">DEMO ONLY, not an audited wallet</p>}

        <div className="mt-6">
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Testnet balance</div>
          <div className="relative mt-1 flex flex-wrap items-center gap-2">
            <span aria-live="polite" aria-busy={shown.state.phase === "loading"}>
              <BalanceValue state={shown.state} size="xl" unit={usdc ? asset : "XLM"} />
            </span>
            <span className="flex items-center gap-1">
              {usdc && <AssetPicker value={asset} onChange={setAsset} balances={{ XLM: balance, USDC: usdc }} anchor="parent" />}
              <RefreshButton balance={balance} also={usdc} />
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500">{balanceSource(shown.state, shown.isC, usdc ? asset : "XLM")}</div>
        </div>

        <nav aria-label="Wallet actions" className="mt-6 grid grid-cols-4 gap-2 sm:max-w-md">
          <Action href="#/send" icon={<SendIcon />} primary>
            Send
          </Action>
          <Action href="#/shield" icon={<ShieldIcon />}>
            Spam Inbox
          </Action>
          <Action href="#/activity" icon={<ActivityIcon />}>
            Activity
          </Action>
          <Action href="#/proofs" icon={<ProofIcon />}>
            Proofs
          </Action>
        </nav>
      </div>
      <p className="rounded-b-2xl border-t border-slate-800 bg-slate-950/40 px-5 py-2.5 text-[11px] text-slate-500 sm:px-6">
        <span className="font-medium text-slate-300">{CLIENT_LABEL}</span> — {CLIENT_SUB} <span className="text-slate-400">(never holds your keys)</span>
      </p>
    </section>
  );
}

function Action({ href, icon, primary, children }: { href: string; icon: ReactNode; primary?: boolean; children: string }) {
  return (
    <a href={href} className="group flex min-h-11 flex-col items-center gap-1.5 rounded-xl py-1 text-center text-[11px] font-medium text-slate-300 transition-colors hover:text-slate-50">
      <span
        aria-hidden="true"
        className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors duration-150 ${
          primary ? "bg-emerald-500 text-slate-950 group-hover:bg-emerald-400" : "bg-slate-800/80 text-emerald-300 ring-1 ring-inset ring-slate-700 group-hover:bg-slate-700/80"
        }`}
      >
        {icon}
      </span>
      {children}
    </a>
  );
}

/** Compact account card for the desktop sidebar. */
export function AccountCard({ address, connected, balance, usdc }: { address: string; connected: boolean; balance: Balance; usdc?: Balance }) {
  const kind = accountKind(address, connected);
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
      <div className="flex items-center gap-2.5">
        <Avatar address={address} size="sm" />
        <div className="min-w-0">
          <Pill tone={kind.tone}>{kind.label}</Pill>
          <div className="mt-0.5">
            <Mono value={address} n={4} />
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2" aria-live="polite">
        <BalanceValue state={balance.state} size="lg" />
        <RefreshButton balance={balance} also={usdc} />
      </div>
      {usdc && (
        <div className="mt-0.5" aria-live="polite">
          <BalanceValue state={usdc.state} size="sm" unit="USDC" />
        </div>
      )}
      {address === IDS.demoSmartAccount && <p className="mt-1 text-[11px] text-amber-300/90">DEMO ONLY, not an audited wallet</p>}
    </div>
  );
}

/** "Available: 17 XLM · 1 USDC" chip for screen headers (Send). */
export function BalanceChip({ balance, usdc }: { balance: Balance; usdc?: Balance }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-full bg-slate-900 px-3 py-1 text-xs text-slate-400 ring-1 ring-inset ring-slate-800">
      Available <BalanceValue state={balance.state} size="sm" />
      {usdc && (
        <>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <BalanceValue state={usdc.state} size="sm" unit="USDC" />
        </>
      )}
    </span>
  );
}

/** "Card" face of the account, as in a banking app, on the dark charcoal surface. Accent: violet = smart account C…, sky = G…. */
export function BalanceCard({ address, connected, balance, usdc }: { address: string; connected: boolean; balance: Balance; usdc?: Balance }) {
  const kind = accountKind(address, connected);
  const isC = address.startsWith("C");
  const isDemo = address === IDS.demoSmartAccount;
  const masked = `${address.slice(0, 4)}  ••••  ••••  ${address.slice(-4)}`;
  const accent = isC
    ? { ring: "border-violet-500/25", glow: "bg-violet-500/15", glow2: "bg-violet-500/[0.07]", label: "text-violet-300", edge: "from-violet-400/60" }
    : { ring: "border-sky-500/25", glow: "bg-sky-500/15", glow2: "bg-sky-500/[0.07]", label: "text-sky-300", edge: "from-sky-400/60" };
  const softBtn = "bg-white/[0.04] text-slate-300 ring-1 ring-inset ring-slate-700 transition-colors hover:bg-white/[0.08] hover:text-slate-50";
  const [asset, setAsset] = useState<AssetCode>("XLM");
  const shown = asset === "USDC" && usdc ? usdc : balance;
  return (
    <section
      aria-label="Account balance card"
      className={`relative isolate rounded-2xl border bg-gradient-to-br from-slate-900 via-slate-900 to-slate-950 p-5 text-slate-100 shadow-[0_24px_48px_-24px_rgb(0_0_0/0.9)] ${accent.ring}`}
    >
      {/* Decorative: a thin accent edge and soft arcs, clipped in their own layer so the asset menu is not. */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-2xl">
        <span className={`absolute inset-x-0 top-0 h-px bg-gradient-to-r ${accent.edge} via-transparent to-transparent`} />
        <span className={`absolute -right-16 -top-20 h-56 w-56 rounded-full blur-2xl ${accent.glow}`} />
        <span className={`absolute -bottom-24 right-10 h-48 w-48 rounded-full ${accent.glow2}`} />
      </span>

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className={`text-[11px] font-semibold uppercase tracking-[0.08em] ${accent.label}`}>{kind.label}</div>
          <div className="mt-0.5 text-sm font-semibold text-slate-50">{isDemo ? "Demo smart account" : connected ? "Connected wallet" : "Demo sender"}</div>
        </div>
        <span className="flex shrink-0 items-center gap-1.5">
        {usdc && <AssetPicker value={asset} onChange={setAsset} balances={{ XLM: balance, USDC: usdc }} />}
        <button
          type="button"
          onClick={() => {
            balance.refresh();
            usdc?.refresh();
          }}
          disabled={balance.refreshing || Boolean(usdc?.refreshing)}
          aria-label="Refresh balances"
          title="Refresh balances"
          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full disabled:cursor-default ${softBtn}`}
        >
          {balance.refreshing || usdc?.refreshing ? <Spinner className="h-4 w-4" /> : <RefreshIcon className="h-4 w-4" />}
        </button>
        </span>
      </div>

      <div className="mt-6" aria-live="polite" aria-busy={shown.state.phase === "loading"}>
        <BalanceValue state={shown.state} size="xl" unit={usdc ? asset : "XLM"} />
      </div>

      <div className="mt-5 font-mono text-sm tracking-[0.18em] text-slate-300" title={address}>
        <span aria-hidden="true">{masked}</span>
        <span className="sr-only">{address}</span>
      </div>

      <div className="mt-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <dl className="flex gap-5">
          <div>
            <dt className="text-[10px] uppercase tracking-[0.08em] text-slate-500">Network</dt>
            <dd className="text-xs font-medium text-slate-200">Testnet</dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-[0.08em] text-slate-500">Source</dt>
            <dd className="text-xs font-medium text-slate-200">{shown.isC ? `Soroban RPC · ${usdc ? asset : "XLM"} SAC` : "Horizon"}</dd>
          </div>
        </dl>
        <a
          href={isC ? expertContract(address) : expertAccount(address)}
          target="_blank"
          rel="noreferrer"
          className={`inline-flex min-h-8 items-center rounded-full px-3 text-xs font-medium ${softBtn}`}
        >
          Explorer <span aria-hidden="true">&nbsp;↗</span>
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
      {isDemo && <p className="mt-3 text-[11px] font-medium text-amber-300/90">DEMO ONLY, not an audited wallet</p>}
    </section>
  );
}
