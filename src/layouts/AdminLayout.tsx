import { type ReactNode, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Bell, ChevronRight, Globe, Menu, Search, X } from 'lucide-react';
import { BrandLogo } from '@/components/common/BrandLogo';
import { ProfileMenu } from '@/layouts/StudentLayout';
import { LanguageSwitcher } from '@/components/common/LanguageSwitcher';
import { ThemeSwitcher } from '@/components/common/ThemeSwitcher';
import { AdminPageGuide } from '@/components/admin/AdminPageGuide';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { countExpiringPaidSubscriptions } from '@/lib/subscription-expiry';
import {
  filterAdminNavGroups,
  isAdminNavActive,
  matchAdminNavItem,
  type AdminNavBadge,
  type AdminNavItem,
} from '@/lib/admin-nav';
import { cn } from '@/lib/utils';

export function AdminLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, user, signOut } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [query, setQuery] = useState('');
  const sidebarScrollRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const savedScrollRef = useRef(0);
  const current = matchAdminNavItem(location.pathname);
  const groups = useMemo(() => filterAdminNavGroups(query), [query]);

  useLayoutEffect(() => {
    if (sidebarScrollRef.current) {
      sidebarScrollRef.current.scrollTop = savedScrollRef.current;
    }
  }, [location.pathname]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        (mobileOpen ? mobileSearchRef.current : searchRef.current)?.focus();
      }
      if (event.key === 'Escape') setQuery('');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  const handleNavClick = () => {
    if (sidebarScrollRef.current) {
      savedScrollRef.current = sidebarScrollRef.current.scrollTop;
    }
    setMobileOpen(false);
  };

  const { data: openInquiries } = useQuery({
    queryKey: ['admin-open-inquiries-badge'],
    queryFn: async () => {
      const result = await supabase
        .from('support_inquiries')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'OPEN');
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

  const renderSearch = (mobile: boolean) => (
    <label className="relative block">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-500" aria-hidden />
      <input
        ref={mobile ? mobileSearchRef : searchRef}
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Find a page  Ctrl+K"
        className="h-10 w-full rounded-lg border border-white/10 bg-white/5 pl-9 pr-3 text-sm text-white placeholder:text-navy-500 focus:border-govt-500 focus:outline-none"
        aria-label="Search admin pages"
      />
    </label>
  );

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
          mobile
            ? 'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors'
            : 'group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-200 tap-target',
          mobile && (active ? 'bg-white/10 text-white' : 'text-navy-300 hover:bg-white/5 hover:text-white'),
          !mobile && (active
            ? 'bg-gradient-to-r from-govt-500/20 to-vibe-500/10 text-white shadow-[inset_3px_0_0_#22d3ee]'
            : 'text-navy-300 hover:bg-white/5 hover:text-white'),
        )}
      >
        <Icon
          className={cn(
            'h-5 w-5 shrink-0',
            !mobile && cn('transition-colors', active ? 'text-govt-300' : 'text-navy-500 group-hover:text-govt-300'),
          )}
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{item.label}</span>
          {(query || active) && (
            <span className="block truncate text-[11px] font-normal text-navy-400">{item.hint}</span>
          )}
        </span>
        {badge > 0 && (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white">
            {badge}
          </span>
        )}
        {!mobile && active && <ChevronRight className="h-3.5 w-3.5 text-govt-600" />}
      </NavLink>
    );
  };

  const renderNavGroups = (mobile: boolean) => (
    <>
      {groups.length === 0 && (
        <p className="px-3 py-4 text-sm text-navy-400">No page matches “{query}”. Try AI, PYQ, billing, or users.</p>
      )}
      {groups.map((group) => (
        <div key={group.id} className={mobile ? 'mb-3 px-3 pt-3' : undefined}>
          <p className={cn('mb-1.5 px-3 text-[10px] font-bold uppercase tracking-wider', mobile ? 'text-navy-500' : 'text-navy-400')}>
            {group.label}
          </p>
          <div className="space-y-0.5">
            {group.items.map((item) => renderItem(item, mobile))}
          </div>
        </div>
      ))}
    </>
  );

  const navList = (
    <nav ref={sidebarScrollRef} className="flex-1 space-y-4 overflow-y-auto p-3 [overscroll-behavior:contain]">
      {renderSearch(false)}
      {renderNavGroups(false)}
    </nav>
  );

  return (
    <div className="workspace-surface fixed inset-0 flex overflow-hidden bg-[#0d0e15] text-white">
      <div className="tricolor-bar fixed top-0 left-0 right-0 z-40" aria-hidden>
        <span /><span /><span />
      </div>

      <aside className="relative z-30 hidden h-full w-72 shrink-0 flex-col border-r border-white/10 bg-[#101117]/95 pt-1.5 shadow-[12px_0_30px_-28px_rgba(0,0,0,.8)] backdrop-blur md:flex">
        <BrandLogo to="/admin" variant="admin" className="h-16 border-b border-white/10 px-4" />
        {navList}
        <div className="space-y-1 border-t border-white/10 p-3">
          <Link to="/" className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-navy-300 transition-colors hover:bg-white/5 hover:text-white">
            <Globe className="h-5 w-5 text-navy-500" />
            {t('nav.website')}
          </Link>
          <LanguageSwitcher className="w-full justify-start text-navy-300 hover:bg-white/10 hover:text-white" />
        </div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-navy-900/60" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[min(20rem,calc(100vw-2rem))] flex-col bg-navy-900 pt-1.5 shadow-xl animate-slide-in-left">
            <div className="flex h-16 items-center justify-between border-b border-white/10 px-5">
              <BrandLogo to="/admin" variant="admin" className="" />
              <button onClick={() => setMobileOpen(false)} className="rounded-lg p-2 text-navy-400 hover:bg-white/10" aria-label="Close menu">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="border-b border-white/10 p-3">
              {renderSearch(true)}
            </div>
            <div className="flex-1 overflow-y-auto bg-navy-900">
              {renderNavGroups(true)}
            </div>
            <div className="space-y-2 border-t border-white/10 p-3">
              <Link to="/" onClick={() => setMobileOpen(false)} className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-navy-200 transition-colors hover:bg-white/10 hover:text-white">
                <Globe className="h-5 w-5" />
                {t('nav.website')}
              </Link>
              <ThemeSwitcher />
              <LanguageSwitcher className="w-full justify-start text-navy-300 hover:bg-white/10 hover:text-white" />
            </div>
          </aside>
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="z-20 flex h-14 shrink-0 items-center justify-between border-b border-white/10 bg-[#0d0e15]/90 px-3 text-white backdrop-blur-xl sm:px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="tap-target inline-flex shrink-0 items-center justify-center rounded-lg text-navy-300 hover:bg-white/10 hover:text-white md:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-wide text-navy-200">
                {current?.label ?? 'Admin Console'}
              </p>
              <p className="hidden truncate text-[11px] text-navy-500 sm:block">
                {current?.hint ?? 'Search the menu to find a page.'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            <Link
              to="/admin/user-subscriptions"
              className="tap-target relative inline-flex items-center justify-center rounded-lg text-navy-300 transition-colors hover:bg-white/10 hover:text-white"
              aria-label={`Subscription expiry alerts: ${expiringSubscriptions ?? 0} expiring soon`}
              title="Paid plans expiring soon"
            >
              <Bell className="h-5 w-5" aria-hidden />
              {(expiringSubscriptions ?? 0) > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-bold text-navy-900">
                  {expiringSubscriptions}
                </span>
              )}
            </Link>
            <ThemeSwitcher className="hidden md:block" />
            <Link to="/" className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-navy-200 transition-colors hover:bg-white/10 hover:text-white">
              <Globe className="h-4 w-4" />
              <span className="hidden lg:inline">{t('nav.website')}</span>
            </Link>
            <Link to="/dashboard" className="hidden text-sm font-semibold text-govt-300 transition-colors hover:text-white md:inline">
              Student portal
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
        <main className="min-h-0 flex-1 overflow-y-auto p-3 [overscroll-behavior:contain] sm:p-4 md:p-6 lg:p-8">
          <AdminPageGuide />
          {children}
        </main>
      </div>
    </div>
  );
}
