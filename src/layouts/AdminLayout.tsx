import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Bell, ChevronDown, Globe, GraduationCap, Menu, Search, X } from 'lucide-react';
import { BrandLogo } from '@/components/common/BrandLogo';
import { ProfileMenu } from '@/layouts/StudentLayout';
import { AdminCommandPalette } from '@/components/admin/AdminCommandPalette';
import { AdminPageGuide } from '@/components/admin/AdminPageGuide';
import { useAuth } from '@/lib/auth';
import { ADMIN_QUEUE_LABEL, useAdminQueue, useMaintenanceMode } from '@/lib/admin-status';
import {
  ADMIN_NAV_GROUPS,
  isAdminNavActive,
  matchAdminNavGroup,
  matchAdminNavItem,
  type AdminNavBadge,
  type AdminNavItem,
} from '@/lib/admin-nav';
import { cn } from '@/lib/utils';

let savedScroll = 0;

function CountBadge({ count, urgent, failed }: { count: number | null; urgent?: boolean; failed?: boolean }) {
  if (failed || count == null) {
    return (
      <span
        title="Count unavailable"
        className="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-semibold text-zinc-950"
      >
        !
      </span>
    );
  }
  if (count <= 0) return null;
  return (
    <span className={cn(
      'flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums',
      urgent ? 'bg-amber-400 text-zinc-950' : 'bg-white/15 text-zinc-100',
    )}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

export function AdminLayout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, user, signOut } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const current = matchAdminNavItem(location.pathname);
  const currentGroup = matchAdminNavGroup(location.pathname);
  const [openGroup, setOpenGroup] = useState<string | null>(currentGroup?.id ?? null);
  const sidebarScrollRef = useRef<HTMLElement>(null);
  const alertsRef = useRef<HTMLDivElement>(null);
  const queueQuery = useAdminQueue();
  const queue = queueQuery.data;
  const queueFailed = queueQuery.isError || Boolean(queue?.failed);
  const { data: maintenanceMode } = useMaintenanceMode();

  useEffect(() => {
    setOpenGroup(currentGroup?.id ?? null);
    setMobileOpen(false);
    setAlertsOpen(false);
  }, [currentGroup?.id, location.pathname]);

  useEffect(() => {
    if (sidebarScrollRef.current) sidebarScrollRef.current.scrollTop = savedScroll;
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
      }
      if (event.key === 'Escape') {
        setPaletteOpen(false);
        setAlertsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!alertsOpen) return;
    const close = (event: PointerEvent) => {
      if (!alertsRef.current?.contains(event.target as Node)) setAlertsOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [alertsOpen]);

  const badgeCount = (badge?: AdminNavBadge): number | null => {
    if (!badge) return 0;
    if (queueQuery.isError) return null;
    if (!queue) return 0;
    return queue.badges[badge];
  };
  const alerts = (Object.keys(ADMIN_QUEUE_LABEL) as AdminNavBadge[])
    .map((key) => ({ key, count: badgeCount(key), failed: badgeCount(key) == null, ...ADMIN_QUEUE_LABEL[key] }))
    .filter((alert) => alert.failed || (alert.count ?? 0) > 0);
  const urgentCount = alerts.filter((a) => a.urgent && (a.count ?? 0) > 0).reduce((sum, a) => sum + (a.count ?? 0), 0);

  const handleSignOut = async () => {
    await signOut();
    navigate('/', { replace: true });
  };

  const renderItem = (item: AdminNavItem, nested: boolean) => {
    const Icon = item.icon;
    const active = isAdminNavActive(location.pathname, item);
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        title={item.hint}
        onClick={() => { savedScroll = sidebarScrollRef.current?.scrollTop ?? 0; }}
        className={cn(
          'relative flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] font-medium transition-colors',
          active ? 'bg-sky-500/15 text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-white',
        )}
      >
        {active && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-sky-400" aria-hidden />}
        {!nested && <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-sky-300' : 'text-zinc-500')} aria-hidden />}
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        {item.badge ? <CountBadge count={badgeCount(item.badge)} urgent={ADMIN_QUEUE_LABEL[item.badge].urgent} failed={badgeCount(item.badge) == null} /> : null}
      </NavLink>
    );
  };

  const sidebar = (mobile: boolean) => (
    <>
      <div className="flex h-12 items-center justify-between border-b border-white/10 px-3">
        <BrandLogo to="/admin" variant="admin" className="" />
        {mobile && (
          <button onClick={() => setMobileOpen(false)} className="rounded-md p-1.5 text-zinc-400 hover:bg-white/10" aria-label="Close menu">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <div className="p-2">
        <button
          type="button"
          onClick={() => { setMobileOpen(false); setPaletteOpen(true); }}
          className="flex h-8 w-full items-center gap-2 rounded-md border border-white/10 bg-white/[0.03] px-2 text-left text-[13px] text-zinc-500 hover:border-white/20 hover:text-zinc-300"
        >
          <Search className="h-3.5 w-3.5" aria-hidden />
          <span className="flex-1">Find a page</span>
          <kbd className="rounded border border-white/10 px-1 text-[10px]">Ctrl K</kbd>
        </button>
      </div>
      <nav ref={mobile ? undefined : sidebarScrollRef} aria-label="Admin" className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3 [overscroll-behavior:contain]">
        {ADMIN_NAV_GROUPS.map((group) => {
          if (group.id === 'overview') {
            return <div key={group.id} className="mb-2 space-y-0.5 border-b border-white/[0.06] pb-2">{group.items.map((item) => renderItem(item, false))}</div>;
          }
          const Icon = group.icon;
          const open = openGroup === group.id;
          const here = currentGroup?.id === group.id;
          const groupFailed = group.items.some((item) => item.badge && badgeCount(item.badge) == null);
          const total = group.items.reduce((sum, item) => sum + (badgeCount(item.badge) ?? 0), 0);
          const urgent = group.items.some((item) => item.badge && ADMIN_QUEUE_LABEL[item.badge].urgent && (badgeCount(item.badge) ?? 0) > 0);
          return (
            <div key={group.id}>
              <button
                type="button"
                aria-expanded={open}
                title={group.description}
                onClick={() => setOpenGroup(open ? null : group.id)}
                className={cn(
                  'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[13px] font-medium transition-colors hover:bg-white/5 hover:text-white',
                  here || open ? 'text-white' : 'text-zinc-400',
                )}
              >
                <Icon className={cn('h-4 w-4 shrink-0', here ? 'text-sky-300' : 'text-zinc-500')} aria-hidden />
                <span className="flex-1 text-left">{group.label}</span>
                {!open && <CountBadge count={groupFailed ? null : total} urgent={urgent} failed={groupFailed} />}
                <ChevronDown className={cn('h-3.5 w-3.5 text-zinc-600 transition-transform', !open && '-rotate-90')} aria-hidden />
              </button>
              {open && (
                <div className="mb-1 ml-4 mt-0.5 space-y-0.5 border-l border-white/10 pl-2">
                  {group.items.map((item) => renderItem(item, true))}
                </div>
              )}
            </div>
          );
        })}
      </nav>
      <div className="grid grid-cols-2 gap-1 border-t border-white/10 p-2">
        <Link to="/" className="flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-zinc-400 hover:bg-white/5 hover:text-white">
          <Globe className="h-3.5 w-3.5" aria-hidden /> Website
        </Link>
        <Link to="/dashboard" className="flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-zinc-400 hover:bg-white/5 hover:text-white">
          <GraduationCap className="h-3.5 w-3.5" aria-hidden /> Student view
        </Link>
      </div>
    </>
  );

  return (
    <div className="admin-console workspace-surface fixed inset-0 flex overflow-hidden bg-[#09090b] text-zinc-100">
      <aside className="relative z-30 hidden h-full w-[232px] shrink-0 flex-col border-r border-white/10 bg-[#0c0c0e] md:flex">
        {sidebar(false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[min(18rem,calc(100vw-2rem))] flex-col bg-[#0c0c0e] shadow-xl">
            {sidebar(true)}
          </aside>
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="z-20 flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-[#09090b]/95 px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white md:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <nav aria-label="Breadcrumb" className="min-w-0 truncate text-[13px] text-zinc-500">
              <Link to="/admin" className="hover:text-white">Admin</Link>
              {currentGroup && currentGroup.id !== 'overview' && (
                <>
                  <span className="px-1.5">/</span>
                  <span>{currentGroup.label}</span>
                </>
              )}
              {current && current.to !== '/admin' && (
                <>
                  <span className="px-1.5">/</span>
                  <span className="text-zinc-200">{current.label}</span>
                </>
              )}
            </nav>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              to="/admin/settings?tab=platform"
              title="Change site availability"
              className={cn(
                'hidden items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold sm:inline-flex',
                maintenanceMode ? 'bg-amber-500/15 text-amber-200' : 'bg-emerald-500/15 text-emerald-200',
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', maintenanceMode ? 'bg-amber-400' : 'bg-emerald-400')} aria-hidden />
              {maintenanceMode ? 'Maintenance' : 'Live'}
            </Link>
            <div className="relative" ref={alertsRef}>
              <button
                type="button"
                onClick={() => setAlertsOpen((value) => !value)}
                aria-expanded={alertsOpen}
                className="relative inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white"
                aria-label={queueFailed ? 'Needs attention: some queue counts failed' : `Needs attention: ${alerts.length} queues`}
              >
                <Bell className="h-4 w-4" aria-hidden />
                {(alerts.length > 0 || queueFailed) && (
                  <span className={cn('absolute right-1 top-1 h-2 w-2 rounded-full', urgentCount > 0 || queueFailed ? 'bg-amber-400' : 'bg-sky-400')} />
                )}
              </button>
              {alertsOpen && (
                <div className="absolute right-0 top-10 z-40 w-72 overflow-hidden rounded-xl border border-white/10 bg-[#111113] shadow-2xl">
                  <p className="border-b border-white/10 px-3 py-2 text-xs font-semibold text-white">Needs attention</p>
                  {queueFailed && (
                    <p className="border-b border-white/10 px-3 py-2 text-xs text-amber-200">Some queue counts could not be loaded. Open the dashboard to retry.</p>
                  )}
                  {alerts.length === 0 ? (
                    <p className="px-3 py-4 text-xs text-zinc-400">{queueFailed ? 'Queue status is incomplete until counts load.' : 'Nothing is waiting right now.'}</p>
                  ) : (
                    <ul className="divide-y divide-white/[0.06]">
                      {alerts.map((alert) => (
                        <li key={alert.key}>
                          <Link to={alert.to} className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-white/5">
                            {alert.label}
                            <CountBadge count={alert.count} urgent={alert.urgent} failed={alert.failed} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            {(profile || user) && (
              <ProfileMenu
                fullName={profile?.full_name || user?.email || ''}
                email={profile?.email || user?.email || ''}
                role={profile?.role}
                avatarUrl={profile?.avatar_url}
                onSignOut={handleSignOut}
                home="admin"
              />
            )}
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto p-4 [overscroll-behavior:contain] md:p-6">
          <div className="mx-auto w-full max-w-7xl">
            <AdminPageGuide />
            {children}
          </div>
        </main>
      </div>
      <AdminCommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
