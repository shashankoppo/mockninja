import { type ReactNode, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, ChevronDown, Globe, Menu, Search, X } from 'lucide-react';
import { BrandLogo } from '@/components/common/BrandLogo';
import { ProfileMenu } from '@/layouts/StudentLayout';
import { AdminCommandPalette } from '@/components/admin/AdminCommandPalette';
import { AdminPageGuide } from '@/components/admin/AdminPageGuide';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { countExpiringPaidSubscriptions } from '@/lib/subscription-expiry';
import {
  filterAdminNavGroups,
  isAdminNavActive,
  matchAdminNavGroup,
  matchAdminNavItem,
  type AdminNavBadge,
  type AdminNavItem,
} from '@/lib/admin-nav';
import { cn } from '@/lib/utils';

const GROUP_STATE_KEY = 'mockninja-admin-nav-groups';

function readGroupState(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(GROUP_STATE_KEY) || '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

export function AdminLayout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, user, signOut } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => readGroupState());
  const sidebarScrollRef = useRef<HTMLElement>(null);
  const savedScrollRef = useRef(0);
  const current = matchAdminNavItem(location.pathname);
  const currentGroup = matchAdminNavGroup(location.pathname);
  const groups = useMemo(() => filterAdminNavGroups(''), []);

  useLayoutEffect(() => {
    if (sidebarScrollRef.current) {
      sidebarScrollRef.current.scrollTop = savedScrollRef.current;
    }
  }, [location.pathname]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
      }
      if (event.key === 'Escape') setPaletteOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleNavClick = () => {
    if (sidebarScrollRef.current) {
      savedScrollRef.current = sidebarScrollRef.current.scrollTop;
    }
    setMobileOpen(false);
  };

  const toggleGroup = (id: string) => {
    setCollapsed((currentState) => {
      const next = { ...currentState, [id]: !currentState[id] };
      localStorage.setItem(GROUP_STATE_KEY, JSON.stringify(next));
      return next;
    });
  };

  const { data: openInquiries } = useQuery({
    queryKey: ['admin-open-inquiries-badge'],
    queryFn: async () => {
      const result = await supabase
        .from('support_inquiries')
        .select('*', { count: 'exact', head: true })
        .in('status', ['OPEN', 'IN_PROGRESS']);
      if (result.error) throw new Error(result.error.message);
      return result.count ?? 0;
    },
    refetchInterval: 60_000,
  });

  const { data: reviewQueue } = useQuery({
    queryKey: ['admin-ai-review-badge'],
    queryFn: async () => {
      const result = await supabase
        .from('questions')
        .select('*', { count: 'exact', head: true })
        .eq('source', 'AI_GENERATED')
        .eq('review_status', 'REVIEW');
      if (result.error) throw new Error(result.error.message);
      return result.count ?? 0;
    },
    refetchInterval: 60_000,
  });

  const { data: expiringSubscriptions } = useQuery({
    queryKey: ['admin-expiring-subscriptions-badge'],
    queryFn: countExpiringPaidSubscriptions,
    refetchInterval: 60_000,
  });

  const { data: maintenanceMode } = useQuery({
    queryKey: ['admin-dashboard-maintenance'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'maintenance_mode')
        .maybeSingle();
      if (error) throw error;
      return data?.value?.enabled === true;
    },
    refetchInterval: 60_000,
  });

  const badgeCount = (badge?: AdminNavBadge) => {
    if (badge === 'open-inquiries') return openInquiries ?? 0;
    if (badge === 'ai-review') return reviewQueue ?? 0;
    if (badge === 'expiring-subscriptions') return expiringSubscriptions ?? 0;
    return 0;
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/', { replace: true });
  };

  const renderItem = (item: AdminNavItem, mobile: boolean) => {
    const Icon = item.icon;
    const active = isAdminNavActive(location.pathname, item);
    const badge = badgeCount(item.badge);
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        title={item.hint}
        onClick={mobile ? () => setMobileOpen(false) : handleNavClick}
        className={cn(
          'flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] font-medium transition-colors',
          active ? 'bg-white/10 text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-white',
        )}
      >
        <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-white' : 'text-zinc-500')} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        {badge > 0 && (
          <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-zinc-100 px-1 text-[10px] font-semibold text-zinc-900">
            {badge}
          </span>
        )}
      </NavLink>
    );
  };

  const renderNavGroups = (mobile: boolean) => (
    <>
      {groups.map((group) => {
        const closed = collapsed[group.id];
        return (
          <div key={group.id} className="space-y-0.5">
            <button
              type="button"
              onClick={() => toggleGroup(group.id)}
              className="flex h-7 w-full items-center justify-between px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300"
            >
              {group.label}
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', closed && '-rotate-90')} />
            </button>
            {!closed && group.items.map((item) => renderItem(item, mobile))}
          </div>
        );
      })}
    </>
  );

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
      <div className="border-b border-white/10 p-2">
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="flex h-8 w-full items-center gap-2 rounded-md border border-white/10 bg-white/[0.03] px-2 text-left text-[13px] text-zinc-500 hover:border-white/20 hover:text-zinc-300"
        >
          <Search className="h-3.5 w-3.5" aria-hidden />
          <span className="flex-1">Search</span>
          <kbd className="rounded border border-white/10 px-1 text-[10px]">Ctrl K</kbd>
        </button>
      </div>
      <nav ref={mobile ? undefined : sidebarScrollRef} className="flex-1 space-y-3 overflow-y-auto p-2 [overscroll-behavior:contain]">
        {renderNavGroups(mobile)}
      </nav>
      <div className="space-y-1 border-t border-white/10 p-2">
        <Link to="/" className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-zinc-400 hover:bg-white/5 hover:text-white">
          <Globe className="h-4 w-4" />
          View website
        </Link>
        <Link to="/dashboard" className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-zinc-400 hover:bg-white/5 hover:text-white">
          Student portal
        </Link>
      </div>
    </>
  );

  return (
    <div className="admin-console workspace-surface fixed inset-0 flex overflow-hidden bg-[#09090b] text-zinc-100">
      <aside className="relative z-30 hidden h-full w-[240px] shrink-0 flex-col border-r border-white/10 bg-[#0c0c0e] md:flex">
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
            <span className={cn(
              'hidden rounded-full px-2 py-0.5 text-[11px] font-semibold sm:inline',
              maintenanceMode ? 'bg-amber-500/15 text-amber-200' : 'bg-emerald-500/15 text-emerald-200',
            )}>
              {maintenanceMode ? 'Maintenance' : 'Live'}
            </span>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden h-8 items-center gap-2 rounded-md border border-white/10 px-2 text-[12px] text-zinc-400 hover:bg-white/5 hover:text-white sm:inline-flex"
            >
              <Search className="h-3.5 w-3.5" />
              Search
            </button>
            <Link
              to="/admin/user-subscriptions"
              className="relative inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white"
              aria-label={`Subscription expiry alerts: ${expiringSubscriptions ?? 0} expiring soon`}
              title="Paid plans expiring soon"
            >
              <Bell className="h-4 w-4" aria-hidden />
              {(expiringSubscriptions ?? 0) > 0 && (
                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-400" />
              )}
            </Link>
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
