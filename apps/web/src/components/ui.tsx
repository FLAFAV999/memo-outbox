import { useState, type ReactNode } from "react";
import { short } from "../lib/format";

type Tone = "green" | "amber" | "red" | "slate" | "sky" | "violet";

const TONES: Record<Tone, string> = {
  green: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30",
  amber: "bg-amber-500/10 text-amber-300 ring-amber-500/30",
  red: "bg-rose-500/10 text-rose-300 ring-rose-500/30",
  slate: "bg-slate-500/10 text-slate-300 ring-slate-500/30",
  sky: "bg-sky-500/10 text-sky-300 ring-sky-500/30",
  violet: "bg-violet-500/10 text-violet-300 ring-violet-500/30",
};

export function Pill({ tone = "slate", children, dot }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${TONES[tone]}`}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function Card({ title, subtitle, right, children, className = "" }: { title?: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-lg shadow-black/20 ${className}`}>
      {(title || right) && (
        <header className="mb-3 flex items-start justify-between gap-3">
          <div>
            {title && <h3 className="text-sm font-semibold tracking-wide text-slate-100">{title}</h3>}
            {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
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
      className="rounded px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-100"
      title="Copy"
    >
      {done ? "copied" : "copy"}
    </button>
  );
}

export function Mono({ value, full, n = 6 }: { value: string; full?: boolean; n?: number }) {
  return (
    <span className="inline-flex items-center gap-1">
      <code className="font-mono text-xs text-slate-200 break-all" title={value}>
        {full ? value : short(value, n)}
      </code>
      <CopyButton value={value} />
    </span>
  );
}

export function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-xs font-medium text-sky-300 underline-offset-2 hover:underline">
      {children} ↗
    </a>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center justify-between text-xs font-medium text-slate-400">
        {label}
        {hint && <span className="font-normal">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export const inputCls =
  "w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500";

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
      ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:bg-slate-700 disabled:text-slate-400"
      : tone === "danger"
        ? "bg-rose-500/15 text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/25"
        : "bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-50";
  return (
    <button type="button" title={title} onClick={onClick} disabled={disabled} className={`shrink-0 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-semibold transition disabled:cursor-not-allowed ${cls}`}>
      {children}
    </button>
  );
}

export function Chip({ children, onClick, active }: { children: ReactNode; onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full px-3 py-1 text-xs font-medium ring-1 transition ${active ? "bg-emerald-500/15 text-emerald-200 ring-emerald-500/50" : "bg-slate-800/70 text-slate-300 ring-slate-700 hover:ring-slate-500"}`}
    >
      {children}
    </button>
  );
}

const STATUS_ICON = { pass: "✓", warn: "!", fail: "✕" } as const;
const STATUS_TONE = { pass: "text-emerald-400", warn: "text-amber-400", fail: "text-rose-400" } as const;

export function CheckRow({ status, label, message }: { status: "pass" | "warn" | "fail"; label: string; message: string }) {
  return (
    <li className="flex gap-2.5 py-1.5 text-sm">
      <span className={`mt-0.5 w-4 shrink-0 text-center font-bold ${STATUS_TONE[status]}`}>{STATUS_ICON[status]}</span>
      <span>
        <span className="font-mono text-xs text-slate-500">{label}</span>
        <span className="block text-slate-300">{message}</span>
      </span>
    </li>
  );
}

export function riskTone(level: "safe" | "caution" | "high"): Tone {
  return level === "safe" ? "green" : level === "caution" ? "amber" : "red";
}
