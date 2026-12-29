import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Search } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { AdminPageHeader, AdminPanel, AdminStepNumber, AdminTabs, AdminTag } from '@/components/admin/AdminUi';
import { ADMIN_KIND_LABEL, ADMIN_WORKFLOWS, filterAdminNavGroups } from '@/lib/admin-nav';
import { setActiveWorkflow } from '@/lib/admin-guide-state';
import { useWorkflowChecks } from '@/lib/admin-status';
import { cn } from '@/lib/utils';

type Tab = 'workflows' | 'pages';

export function AdminWorkflowsPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'pages' ? 'pages' : 'workflows';
  const selectedId = params.get('id') ?? ADMIN_WORKFLOWS[0].id;
  const selected = ADMIN_WORKFLOWS.find((w) => w.id === selectedId) ?? ADMIN_WORKFLOWS[0];
  const [query, setQuery] = useState('');
  const { checks } = useWorkflowChecks();
  const groups = filterAdminNavGroups(query);

  const progress = (workflow: (typeof ADMIN_WORKFLOWS)[number]) => {
    const tracked = workflow.steps.filter((s) => s.check);
    const done = tracked.filter((s) => s.check && checks[s.check]).length;
    return { done, total: tracked.length };
  };

  const firstOpen = selected.steps.findIndex((s) => s.check && checks[s.check] === false);

  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader title="Workflows" description="Choose a job and follow the numbered steps. Each step opens the right page." />
        <AdminTabs
          label="Workflow views"
          value={tab}
          onChange={(next) => setParams(next === 'pages' ? { tab: 'pages' } : {}, { replace: true })}
          tabs={[{ id: 'workflows', label: 'Guided workflows' }, { id: 'pages', label: 'All pages' }]}
        />

        {tab === 'workflows' ? (
          <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
            <ul className="space-y-1.5">
              {ADMIN_WORKFLOWS.map((workflow) => {
                const Icon = workflow.icon;
                const { done, total } = progress(workflow);
                const active = workflow.id === selected.id;
                return (
                  <li key={workflow.id}>
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => setParams({ id: workflow.id }, { replace: true })}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
                        active ? 'border-sky-400/50 bg-sky-500/10' : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.05]',
                      )}
                    >
                      <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-sky-300' : 'text-zinc-500')} aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">{workflow.title}</span>
                      {total > 0 && <AdminTag tone={done === total ? 'good' : 'neutral'}>{done}/{total}</AdminTag>}
                    </button>
                  </li>
                );
              })}
            </ul>

            <AdminPanel title={selected.title} description={selected.summary} flush>
              <ol className="divide-y divide-white/[0.06]">
                {selected.steps.map((step, index) => {
                  const state = step.check ? checks[step.check] : undefined;
                  const isNext = index === (firstOpen >= 0 ? firstOpen : -1);
                  return (
                    <li key={`${step.title}-${index}`}>
                      <Link
                        to={step.to}
                        onClick={() => setActiveWorkflow(selected.id, index)}
                        className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/[0.04]"
                      >
                        <AdminStepNumber value={index + 1} done={state === true} active={isNext} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-white">{step.title}</span>
                            {state === true && <AdminTag tone="good">Done</AdminTag>}
                            {state === false && <AdminTag tone="warn">{isNext ? 'Do this next' : 'To do'}</AdminTag>}
                            {!step.check && <AdminTag>Manual step</AdminTag>}
                          </span>
                          <span className="mt-0.5 block text-xs text-zinc-400">{step.detail}</span>
                        </span>
                        <ArrowRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </AdminPanel>
          </div>
        ) : (
          <div className="space-y-5">
            <label className="relative block max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Find a page"
                aria-label="Find a page"
                className="h-9 w-full rounded-lg border pl-9 pr-3 text-sm"
              />
            </label>
            {groups.length === 0 && <p className="text-sm text-zinc-400">No page matches that search.</p>}
            {groups.map((group) => (
              <section key={group.id}>
                <h2 className="text-sm font-semibold text-white">{group.label}</h2>
                <p className="mb-2 text-xs text-zinc-500">{group.description}</p>
                <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {group.items.map((page) => {
                    const Icon = page.icon;
                    return (
                      <li key={page.to}>
                        <Link to={page.to} className="flex h-full gap-3 rounded-lg border border-white/10 bg-white/[0.02] p-3 hover:border-white/20 hover:bg-white/[0.05]">
                          <Icon className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span className="truncate text-sm font-medium text-white">{page.label}</span>
                              <AdminTag>{ADMIN_KIND_LABEL[page.kind]}</AdminTag>
                            </span>
                            <span className="mt-0.5 block text-xs text-zinc-400">{page.hint}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
