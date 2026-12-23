import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, CircleHelp } from 'lucide-react';
import { matchAdminNavItem } from '@/lib/admin-nav';
import { cn } from '@/lib/utils';

export function AdminPageGuide() {
  const { pathname } = useLocation();
  const item = matchAdminNavItem(pathname);
  const [open, setOpen] = useState(false);

  if (!item) return null;

  return (
    <section className="mb-4 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-navy-400">How this page works</p>
          <p className="mt-1 text-sm text-navy-200">{item.guide}</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-xs font-semibold text-navy-200 hover:bg-white/5 hover:text-white"
          aria-expanded={open}
        >
          <CircleHelp className="h-3.5 w-3.5" aria-hidden />
          {open ? 'Hide steps' : 'Show steps'}
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </div>
      {open && (
        <div className="mt-3 space-y-3 border-t border-white/10 pt-3">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-navy-300">
            {item.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {item.next && item.next.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {item.next.map((link) => (
                <Link
                  key={link.to}
                  to={link.to}
                  className="inline-flex min-h-9 items-center rounded-lg border border-govt-400/30 bg-govt-500/10 px-3 text-xs font-semibold text-govt-200 hover:bg-govt-500/20"
                >
                  {link.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
