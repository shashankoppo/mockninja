import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export type AdminTone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';

const TONE: Record<AdminTone, string> = {
  neutral: 'border-white/10 bg-white/5 text-zinc-300',
  good: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200',
  warn: 'border-amber-400/25 bg-amber-500/10 text-amber-200',
  bad: 'border-red-400/25 bg-red-500/10 text-red-200',
  info: 'border-sky-400/25 bg-sky-500/10 text-sky-200',
};

const DOT: Record<AdminTone, string> = {
  neutral: 'bg-zinc-400',
  good: 'bg-emerald-400',
  warn: 'bg-amber-400',
  bad: 'bg-red-400',
  info: 'bg-sky-400',
};

export function AdminTag({ tone = 'neutral', children, dot = false, className }: {
  tone?: AdminTone;
  children: ReactNode;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4', TONE[tone], className)}>
      {dot && <span className={cn('h-1.5 w-1.5 rounded-full', DOT[tone])} aria-hidden />}
      {children}
    </span>
  );
}

export function AdminStepNumber({ value, done = false, active = false }: { value: number; done?: boolean; active?: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums',
        done
          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
          : active
            ? 'border-sky-400 bg-sky-500 text-white'
            : 'border-white/15 bg-white/5 text-zinc-300',
      )}
      aria-hidden
    >
      {done ? '✓' : value}
    </span>
  );
}

export function AdminPageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-white">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-zinc-400">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function AdminPanel({ title, description, action, children, className, flush = false }: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section className={cn('overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]', className)}>
      {(title || action) && (
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-zinc-400">{description}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  );
}

export function AdminMetric({ label, value, hint, icon: Icon, to }: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: LucideIcon;
  to?: string;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
        <span className="truncate">{label}</span>
        {Icon && <Icon className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />}
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums text-white">{value}</p>
      {hint && <p className="mt-0.5 truncate text-[11px] text-zinc-500">{hint}</p>}
    </>
  );
  const cls = 'block rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3';
  return to
    ? <Link to={to} className={cn(cls, 'transition-colors hover:border-white/20 hover:bg-white/[0.06]')}>{body}</Link>
    : <div className={cls}>{body}</div>;
}

export function AdminLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 text-xs font-medium text-sky-300 hover:text-sky-200">
      {children}
      <ArrowRight className="h-3 w-3" aria-hidden />
    </Link>
  );
}

export function AdminInlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-red-400/25 bg-red-500/10 px-3 py-2.5 text-xs text-red-100">
      <AlertTriangle className="h-4 w-4 shrink-0 text-red-300" aria-hidden />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="rounded-md border border-red-300/30 px-2 py-1 font-medium hover:bg-red-400/10">
          Try again
        </button>
      )}
    </div>
  );
}

export function AdminTabs<T extends string>({ tabs, value, onChange, label }: {
  tabs: { id: T; label: string; mark?: ReactNode }[];
  value: T;
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-white/10">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          onClick={() => onChange(tab.id)}
          className={cn(
            '-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
            value === tab.id ? 'border-sky-400 text-white' : 'border-transparent text-zinc-400 hover:text-zinc-200',
          )}
        >
          {tab.label}
          {tab.mark}
        </button>
      ))}
    </div>
  );
}

export function AdminBarChart({ data, color = 'bg-sky-400', unit }: {
  data: { date: string; count: number }[];
  color?: string;
  unit: string;
}) {
  if (data.length === 0) return <p className="py-10 text-center text-sm text-zinc-500">No data for this period.</p>;
  const peak = Math.max(0, ...data.map((d) => Number(d.count) || 0));
  const max = Math.max(1, peak);
  const fmt = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return (
    <div>
      <div className="flex h-32 items-end gap-px border-b border-white/10" role="img" aria-label={`${unit} per day, peak ${peak}`}>
        {data.map((d) => {
          const count = Number(d.count) || 0;
          return (
            <div key={d.date} className="group relative flex h-full min-w-0 flex-1 items-end" title={`${fmt(d.date)}: ${count} ${unit}`}>
              <div
                className={cn('w-full rounded-t-sm transition-opacity group-hover:opacity-80', count > 0 ? color : 'bg-white/10')}
                style={{ height: count > 0 ? `${Math.max((count / max) * 100, 4)}%` : '2px' }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-zinc-500">
        <span>{fmt(data[0].date)}</span>
        <span>Peak {peak}</span>
        <span>{fmt(data[data.length - 1].date)}</span>
      </div>
    </div>
  );
}

export function errorMessage(error: unknown, fallback = 'This section could not be loaded.'): string {
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string') {
    return (error as { message: string }).message || fallback;
  }
  return fallback;
}

export function humanizeStatus(value: string | null | undefined): string {
  if (!value) return 'Unknown';
  const text = value.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
