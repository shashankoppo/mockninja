import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { filterAdminNavGroups } from '@/lib/admin-nav';

export function AdminPageDirectory() {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => filterAdminNavGroups(query), [query]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>All admin pages</CardTitle>
        <CardDescription>Same list as the side menu. Search by name, job, or web address.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <label className="relative block max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-500" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search pages"
            className="h-10 w-full rounded-lg border border-white/10 bg-white/5 pl-9 pr-3 text-sm text-white placeholder:text-navy-500 focus:border-govt-500 focus:outline-none"
          />
        </label>
        {groups.length === 0 && (
          <p className="text-sm text-navy-400">No page matches that search.</p>
        )}
        {groups.map((group) => (
          <section key={group.id}>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-navy-500">{group.label}</h3>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {group.items.map((page) => (
                <li key={page.to}>
                  <Link
                    to={page.to}
                    className="block rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 transition-colors hover:border-govt-400/40 hover:bg-white/[0.06]"
                  >
                    <p className="text-sm font-semibold text-white">{page.label}</p>
                    <p className="text-xs text-navy-400">{page.hint}</p>
                    <p className="truncate font-mono text-[11px] text-navy-500">{page.to}</p>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </CardContent>
    </Card>
  );
}
