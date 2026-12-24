import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { STUDENT_NAV_ITEMS, filterStudentNavGroups } from '@/lib/student-nav';
import { cn } from '@/lib/utils';

export function StudentCommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const results = useMemo(() => {
    const groups = filterStudentNavGroups(query);
    return groups.flatMap((group) => group.items.map((item) => ({ ...item, group: group.label })));
  }, [query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  if (!open) return null;

  const go = (to: string) => {
    navigate(to);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/60 px-4 pt-[12vh]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search student portal"
        className="w-full max-w-xl overflow-hidden rounded-xl border border-white/10 bg-[#111113] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <label className="flex items-center gap-2 border-b border-white/10 px-3">
          <Search className="h-4 w-4 text-zinc-500" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onClose();
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((value) => Math.min(results.length - 1, value + 1));
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((value) => Math.max(0, value - 1));
              }
              if (event.key === 'Enter' && results[active]) go(results[active].to);
            }}
            placeholder="Search mocks, PYQs, progress, billing…"
            className="h-12 w-full bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
          />
          <kbd className="hidden rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-zinc-500 sm:inline">Esc</kbd>
        </label>
        <ul className="max-h-80 overflow-y-auto py-2">
          {results.length === 0 && (
            <li className="px-4 py-6 text-sm text-zinc-500">No page matches that search.</li>
          )}
          {results.map((item, index) => {
            const Icon = item.icon;
            return (
              <li key={item.to}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(index)}
                  onClick={() => go(item.to)}
                  className={cn(
                    'flex w-full items-center gap-3 px-4 py-2.5 text-left',
                    index === active ? 'bg-white/10 text-white' : 'text-zinc-300 hover:bg-white/5',
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{item.label}</span>
                    <span className="block truncate text-xs text-zinc-500">{item.group} · {item.hint}</span>
                  </span>
                  <span className="hidden font-mono text-[11px] text-zinc-600 sm:inline">{item.to}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="border-t border-white/10 px-4 py-2 text-[11px] text-zinc-500">
          {STUDENT_NAV_ITEMS.length} pages · ↑↓ to move · Enter to open
        </p>
      </div>
    </div>
  );
}
