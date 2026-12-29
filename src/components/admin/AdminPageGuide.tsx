import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertTriangle, ArrowRight, ChevronDown, CircleHelp, Route, X } from 'lucide-react';
import { ADMIN_KIND_LABEL, matchAdminNavItem, workflowForPath, type AdminNavKind } from '@/lib/admin-nav';
import { readActiveWorkflow, readActiveWorkflowStep, readGuideOpen, setActiveWorkflow, writeGuideOpen } from '@/lib/admin-guide-state';
import { AdminStepNumber, AdminTag, type AdminTone } from '@/components/admin/AdminUi';
import { cn } from '@/lib/utils';

const KIND_TONE: Record<AdminNavKind, AdminTone> = {
  setup: 'warn',
  create: 'good',
  review: 'info',
  monitor: 'neutral',
  settings: 'neutral',
};

export function AdminPageGuide() {
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(readGuideOpen);
  const [activeWorkflow, setActive] = useState(readActiveWorkflow);
  const [activeStep, setActiveStep] = useState(readActiveWorkflowStep);
  const item = matchAdminNavItem(pathname);
  if (!item || item.to === '/admin' || item.to === '/admin/workflows') return null;

  const match = workflowForPath(pathname, activeWorkflow, activeStep, search);
  const following = match && match.workflow.id === activeWorkflow ? match : undefined;
  const nextStep = following?.workflow.steps[following.index + 1];

  const toggle = () => {
    setOpen((value) => {
      writeGuideOpen(!value);
      return !value;
    });
  };

  return (
    <section aria-label="Page guide" className="mb-5 overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
      {following && (
        <div className="flex flex-wrap items-center gap-2 border-b border-sky-400/20 bg-sky-500/[0.08] px-3 py-2 text-xs">
          <Route className="h-3.5 w-3.5 text-sky-300" aria-hidden />
          <Link to={`/admin/workflows?id=${following.workflow.id}`} className="font-medium text-sky-200 hover:underline">
            {following.workflow.title}
          </Link>
          <span className="text-sky-200/70">
            Step {following.index + 1} of {following.workflow.steps.length}: {following.workflow.steps[following.index].title}
          </span>
          <span className="flex-1" />
          {nextStep ? (
            <Link
              to={nextStep.to}
              onClick={() => {
                setActiveWorkflow(following.workflow.id, following.index + 1);
                setActiveStep(following.index + 1);
              }}
              className="inline-flex items-center gap-1 rounded-md bg-sky-500/20 px-2 py-1 font-medium text-sky-100 hover:bg-sky-500/30">
              Next: {nextStep.title} <ArrowRight className="h-3 w-3" aria-hidden />
            </Link>
          ) : (
            <Link to="/admin/workflows" onClick={() => setActiveWorkflow(null)} className="rounded-md bg-emerald-500/20 px-2 py-1 font-medium text-emerald-100">
              Finish workflow
            </Link>
          )}
          <button
            type="button"
            aria-label="Leave workflow"
            onClick={() => { setActiveWorkflow(null); setActive(null); }}
            className="rounded p-1 text-sky-200/70 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-white/[0.03]">
        <CircleHelp className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden />
        <AdminTag tone={KIND_TONE[item.kind]}>{ADMIN_KIND_LABEL[item.kind]}</AdminTag>
        <span className="min-w-0 flex-1 truncate text-xs text-zinc-400">{item.guide}</span>
        <span className="hidden shrink-0 text-xs font-medium text-zinc-300 sm:inline">{open ? 'Hide guide' : 'Show guide'}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-zinc-500 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="grid gap-4 border-t border-white/[0.06] px-4 py-3 md:grid-cols-[1fr_16rem]">
          <div>
            <p className="mb-2 text-xs text-zinc-300 sm:hidden">{item.guide}</p>
            <ol className="space-y-2">
              {item.steps.map((step, index) => (
                <li key={step} className="flex items-start gap-2.5 text-sm text-zinc-200">
                  <AdminStepNumber value={index + 1} />
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            {item.caution && (
              <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden />
                {item.caution}
              </p>
            )}
          </div>
          <div className="space-y-2">
            {item.next && item.next.length > 0 && (
              <>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Go next</p>
                {item.next.map((link) => (
                  <Link key={link.to} to={link.to} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/5">
                    {link.label}
                    <ArrowRight className="h-3.5 w-3.5 text-zinc-500" aria-hidden />
                  </Link>
                ))}
              </>
            )}
            {match && !following && (
              <Link
                to={`/admin/workflows?id=${match.workflow.id}`}
                className="flex items-center gap-2 rounded-lg border border-dashed border-white/15 px-3 py-2 text-xs text-zinc-300 hover:bg-white/5"
              >
                <Route className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden />
                Part of “{match.workflow.title}”
              </Link>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
