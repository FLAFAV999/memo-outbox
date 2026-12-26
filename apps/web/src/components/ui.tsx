import { useState, type ReactNode } from "react";
import { short } from "../lib/format";

type Tone = "green" | "amber" | "red" | "slate" | "sky" | "violet";

/* Semantic tones: green = safe/done, amber = review, red = blocked, sky = info/live, violet = smart account C…. */
const TONES: Record<Tone, string> = {
  green: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/25",
  amber: "bg-amber-500/10 text-amber-300 ring-amber-500/25",
  red: "bg-rose-500/10 text-rose-300 ring-rose-500/25",
  slate: "bg-white/[0.04] text-slate-300 ring-white/10",
  sky: "bg-sky-500/10 text-sky-300 ring-sky-500/25",
  violet: "bg-violet-500/10 text-violet-300 ring-violet-500/25",
};

export function Pill({ tone = "slate", children, dot }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-5 ring-1 ring-inset tabular-nums ${TONES[tone]}`}>
      {dot && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function Card({ title, subtitle, right, children, className = "" }: { title?: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-slate-800 bg-slate-900/50 p-4 sm:p-5 ${className}`}>
      {(title || right) && (
        <header className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h3 className="text-[13px] font-semibold tracking-tight text-slate-100">{title}</h3>}
            {subtitle && <p className="mt-1 text-xs leading-relaxed text-slate-400">{subtitle}</p>}
          </div>
          {right && <div className="shrink-0">{right}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** Screen title row inside the wallet shell (one h2 per screen; cards use h3). */
export function PageHeader({ title, children, right }: { title: string; children?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 max-w-3xl">
        <h2 className="text-xl font-semibold tracking-tight text-slate-50">{title}</h2>
        {children && <p className="mt-1 text-sm leading-relaxed text-slate-400">{children}</p>}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}

/** Small uppercase label used to separate groups inside a card. */
export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">{children}</div>;
}

export function Spinner({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`shrink-0 motion-safe:animate-spin ${className}`}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`rounded-md bg-slate-800/70 motion-safe:animate-pulse ${className}`} />;
}

/** Calm empty state: what is missing and what to do next. */
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-slate-800 px-4 py-6 text-center">
      <div className="text-sm font-medium text-slate-300">{title}</div>
      {children && <div className="mt-1 text-xs text-slate-500">{children}</div>}
    </div>
  );
}

export function CopyButton({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
      className={`rounded px-1.5 py-0.5 text-[11px] transition-colors hover:bg-slate-800 ${done ? "text-emerald-300" : "text-slate-500 hover:text-slate-200"}`}
      title="Copy"
      aria-label={done ? "Copied" : `Copy ${value}`}
    >
      {done ? "copied" : "copy"}
    </button>
  );
}

export function Mono({ value, full, n = 6 }: { value: string; full?: boolean; n?: number }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <code className="min-w-0 font-mono text-xs text-slate-200" title={value}>
        {full ? value : short(value, n)}
      </code>
      <CopyButton value={value} />
    </span>
  );
}

export function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-medium text-sky-300 underline-offset-2 transition-colors hover:text-sky-200 hover:underline">
      {children} <span aria-hidden="true">↗</span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-slate-400">
        {label}
        {hint && <span className="font-normal">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export const inputCls =
  "h-10 w-full rounded-lg border border-slate-700/80 bg-slate-950 px-3 font-mono text-sm text-slate-100 placeholder:text-slate-600 transition-colors hover:border-slate-600 focus:border-emerald-500/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/20";

export function Button({
  children,
  onClick,
  disabled,
  tone = "primary",
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: "primary" | "ghost" | "danger";
  title?: string;
}) {
  const cls =
    tone === "primary"
      ? "bg-emerald-500 text-slate-950 shadow-[inset_0_1px_0_rgb(255_255_255/0.25)] hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500 disabled:shadow-none"
      : tone === "danger"
        ? "bg-rose-500/15 text-rose-200 ring-1 ring-inset ring-rose-500/40 hover:bg-rose-500/25"
        : "bg-slate-800/80 text-slate-200 ring-1 ring-inset ring-slate-700 hover:bg-slate-700/80 disabled:opacity-50";
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-4 text-sm font-semibold transition-[background-color,color,transform] duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:active:translate-y-0 ${cls}`}
    >
      {children}
    </button>
  );
}

export function Chip({ children, onClick, active }: { children: ReactNode; onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active ?? false}
      className={`inline-flex min-h-8 items-center rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors duration-150 ${active ? "bg-emerald-500/10 text-emerald-200 ring-emerald-500/50" : "bg-white/[0.03] text-slate-300 ring-slate-700 hover:bg-white/[0.06] hover:ring-slate-500"}`}
    >
      {children}
    </button>
  );
}

const STATUS_ICON = { pass: "✓", warn: "!", fail: "✕" } as const;
const STATUS_TEXT = { pass: "passed", warn: "warning", fail: "failed" } as const;
const STATUS_TONE = {
  pass: "bg-emerald-500/15 text-emerald-300",
  warn: "bg-amber-500/15 text-amber-300",
  fail: "bg-rose-500/15 text-rose-300",
} as const;

export function CheckRow({ status, label, message }: { status: "pass" | "warn" | "fail"; label: string; message: string }) {
  return (
    <li className="flex gap-3 py-2 text-sm">
      <span aria-hidden="true" className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${STATUS_TONE[status]}`}>
        {STATUS_ICON[status]}
      </span>
      <span className="min-w-0">
        <span className="font-mono text-[11px] text-slate-500">
          {label}
          <span className="sr-only"> {STATUS_TEXT[status]}</span>
        </span>
        <span className="block leading-snug text-slate-300">{message}</span>
      </span>
    </li>
  );
}

export function riskTone(level: "safe" | "caution" | "high"): Tone {
  return level === "safe" ? "green" : level === "caution" ? "amber" : "red";
}
