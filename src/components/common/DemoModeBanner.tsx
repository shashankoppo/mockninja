import { isDbConfigured } from '@/lib/supabase';

export function DemoModeBanner() {
  if (isDbConfigured) return null;

  return (
    <div className="demo-mode-banner fixed inset-x-0 top-0 z-[9999] flex items-center justify-center gap-2 bg-amber-500/95 px-4 py-2 text-center text-xs font-semibold text-amber-950 shadow-lg sm:text-sm">
      <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      </svg>
      <span>Demo Mode — connect a database to enable accounts, tests, and data persistence.</span>
    </div>
  );
}
