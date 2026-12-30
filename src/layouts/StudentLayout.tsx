import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Bell, ChevronDown, ClipboardList, Flame, Globe, Home, LogOut, Menu,
  Search, Settings, ShieldCheck, TrendingUp, User, X,
} from 'lucide-react';
import { BrandLogo } from '@/components/common/BrandLogo';
import { GradCapAvatar } from '@/components/common/GradCapAvatar';
import { LanguageSwitcher } from '@/components/common/LanguageSwitcher';
import { ThemeSwitcher } from '@/components/common/ThemeSwitcher';
import { StudentCommandPalette } from '@/components/student/StudentCommandPalette';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import {
  isStudentNavActive,
  isStudentNavDoorActive,
  matchStudentNavDoor,
  matchStudentNavItem,
  STUDENT_NAV_DOORS,
  STUDENT_NAV_GROUPS,
  studentNavDoorItems,
} from '@/lib/student-nav';

const GROUP_STATE_KEY = 'mockninja-student-nav-groups';

const mobileNavItems = STUDENT_NAV_DOORS;

function readGroupState(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(GROUP_STATE_KEY) || '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

interface NotifItem {
  icon: typeof Bell;
  title: string;
  desc: string;
  to: string;
  color: string;
}

const NOTIF_TYPE_LABELS: Record<string, { title: string; icon: typeof Bell; color: string }> = {
  INACTIVE_2D: { title: 'Inactivity reminder', icon: TrendingUp, color: 'text-amber-300 bg-amber-500/15' },
  INACTIVE_3D: { title: 'Final inactivity reminder', icon: TrendingUp, color: 'text-amber-300 bg-amber-500/15' },
  GUARDIAN_CONSENT: { title: 'Guardian consent', icon: ShieldCheck, color: 'text-vibe-300 bg-vibe-500/15' },
  UNSUBSCRIBE: { title: 'Unsubscribe confirmation', icon: Bell, color: 'text-navy-300 bg-white/10' },
  SUPPORT_INQUIRY: { title: 'Support ticket received', icon: Bell, color: 'text-govt-300 bg-govt-500/15' },
  SUPPORT_REPLY: { title: 'Support reply received', icon: Bell, color: 'text-govt-300 bg-govt-500/15' },
  PAYMENT_SUCCESS: { title: 'Payment successful', icon: Bell, color: 'text-emerald-300 bg-emerald-500/15' },
  PAYMENT_FAILED: { title: 'Payment failed', icon: Bell, color: 'text-red-300 bg-red-500/15' },
  PLAN_RENEWED: { title: 'Plan renewed', icon: Bell, color: 'text-emerald-300 bg-emerald-500/15' },
  PLAN_UPGRADED: { title: 'Plan upgraded', icon: Bell, color: 'text-govt-300 bg-govt-500/15' },
  PLAN_EXPIRING: { title: 'Plan ending soon', icon: Bell, color: 'text-amber-300 bg-amber-500/15' },
  PLAN_EXPIRED: { title: 'Paid plan ended', icon: Bell, color: 'text-amber-300 bg-amber-500/15' },
  REFUND_APPROVED: { title: 'Refund approved', icon: Bell, color: 'text-govt-300 bg-govt-500/15' },
  REFUND_REJECTED: { title: 'Refund declined', icon: Bell, color: 'text-amber-300 bg-amber-500/15' },
  DAILY_PRACTICE: { title: 'Daily practice', icon: Bell, color: 'text-saffron-300 bg-saffron-500/15' },
  AMOUNT_MISMATCH: { title: 'Payment amount mismatch', icon: Bell, color: 'text-red-300 bg-red-500/15' },
  WEEKLY_REPORT: { title: 'Weekly performance report', icon: Bell, color: 'text-govt-300 bg-govt-500/15' },
  NEW_TEST: { title: 'New mock test', icon: Bell, color: 'text-saffron-300 bg-saffron-500/15' },
  NEW_MOCK: { title: 'New mock test', icon: Bell, color: 'text-saffron-300 bg-saffron-500/15' },
  LEADERBOARD_RANK: { title: 'Leaderboard rank', icon: TrendingUp, color: 'text-emerald-300 bg-emerald-500/15' },
  LEADERBOARD_OVERTAKE: { title: 'Leaderboard rank changed', icon: TrendingUp, color: 'text-amber-300 bg-amber-500/15' },
  ADMIN_NOTICE: { title: 'Notice from Mock Ninja', icon: Bell, color: 'text-saffron-300 bg-saffron-500/15' },
  ADMIN_BROADCAST: { title: 'Notice from Mock Ninja', icon: Bell, color: 'text-saffron-300 bg-saffron-500/15' },
  ADMIN_MESSAGE: { title: 'Message from Mock Ninja', icon: Bell, color: 'text-saffron-300 bg-saffron-500/15' },
};

function NotificationDropdown({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const ref = useRef<HTMLDivElement>(null);

  const { data: notifLog = [], isError: logError, refetch: refetchLog } = useQuery({
    queryKey: ['notification-log-recent', user?.id],
    queryFn: async () => {
      if (!user) return [];
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await supabase
        .from('notification_log')
        .select('id, type, sent_at')
        .eq('user_id', user.id)
        .gte('sent_at', sevenDaysAgo)
        .order('sent_at', { ascending: false })
        .limit(10);
      if (error) throw error;
      return (data || []) as { id: string; type: string; sent_at: string }[];
    },
    enabled: !!user,
  });

  const { data: inProgress = [], isError: progressError, refetch: refetchProgress } = useQuery({
    queryKey: ['notif-in-progress', user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from('attempts')
        .select('id, mock_test:mock_test_id(title)')
        .eq('user_id', user.id)
        .eq('status', 'IN_PROGRESS')
        .limit(2);
      if (error) throw error;
      return (data || []) as { id: string; mock_test: { title?: string } | null }[];
    },
    enabled: !!user,
  });

  const { data: dailyMock, isError: dailyError, refetch: refetchDaily } = useQuery({
    queryKey: ['notif-daily-mock', user?.id],
    queryFn: async () => {
      if (!user) return null;
      const { data, error } = await supabase
        .from('user_daily_mocks')
        .select('mock_test_id, for_date')
        .eq('user_id', user.id)
        .eq('for_date', new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()))
        .maybeSingle();
      if (error) throw error;
      return data as { mock_test_id: string; for_date: string } | null;
    },
    enabled: !!user,
  });

  const loadFailed = logError || progressError || dailyError;
  const items: NotifItem[] = [];

  (inProgress || []).forEach((a) => {
    items.push({
      icon: ClipboardList,
      title: 'Resume your test',
      desc: a.mock_test?.title || 'In-progress attempt',
      to: `/exam/${a.id}`,
      color: 'text-govt-300 bg-govt-500/15',
    });
  });

  if (dailyMock) {
    items.push({
      icon: Flame,
      title: 'Daily mock ready',
      desc: "Today's target mock is waiting",
      to: '/dashboard',
      color: 'text-saffron-300 bg-saffron-500/15',
    });
  }

  (notifLog || []).forEach((n) => {
    const label = NOTIF_TYPE_LABELS[n.type] || { title: n.type, icon: Bell, color: 'text-navy-300 bg-white/10' };
    items.push({
      icon: label.icon,
      title: label.title,
      desc: new Date(n.sent_at).toLocaleString(),
      to: '/notifications',
      color: label.color,
    });
  });

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  return (
    <div ref={ref} className="absolute right-0 top-full z-50 mt-2 w-[min(20rem,calc(100vw-2rem))] origin-top-right rounded-xl border border-white/10 bg-[#111113] text-white shadow-[0_18px_50px_-20px_rgba(0,0,0,.8)]">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <p className="text-sm font-semibold text-white">Notifications</p>
        <Link to="/notifications" onClick={onClose} className="text-xs font-medium text-zinc-300 hover:text-white">
          View all
        </Link>
      </div>
      <div className="max-h-80 overflow-y-auto p-2">
        {loadFailed ? (
          <div className="space-y-2 px-3 py-6 text-center">
            <p className="text-sm text-red-200">Notifications could not be loaded.</p>
            <button
              type="button"
              className="text-xs font-medium text-zinc-200 underline"
              onClick={() => {
                void refetchLog();
                void refetchProgress();
                void refetchDaily();
              }}
            >
              Try again
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <Bell className="h-6 w-6 text-zinc-600" />
            <p className="text-sm text-zinc-400">No notifications yet</p>
          </div>
        ) : (
          items.map((n, i) => {
            const Icon = n.icon;
            return (
              <Link
                key={`${n.to}-${i}`}
                to={n.to}
                onClick={onClose}
                className="flex items-start gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-white/5"
              >
                <div className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', n.color)}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white">{n.title}</p>
                  <p className="truncate text-xs text-zinc-400">{n.desc}</p>
                </div>
              </Link>
            );
          })
        )}
      </div>
    </div>
  );
}

export function ProfileMenu({ fullName, email, role, avatarUrl, onSignOut, home = 'student' }: { fullName: string; email: string; role?: string; avatarUrl?: string | null; onSignOut: () => void; home?: 'admin' | 'student' }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 items-center gap-1.5 rounded-full py-1 pl-1 pr-1.5 text-zinc-200 transition-colors hover:bg-white/10 hover:text-white sm:gap-2 sm:pr-2"
      >
        <GradCapAvatar name={fullName || 'Student'} avatarUrl={avatarUrl} size="sm" />
        <span className="hidden max-w-28 truncate text-sm font-medium text-zinc-200 xl:inline xl:max-w-36">
          {fullName || 'Student'}
        </span>
        <ChevronDown className={cn('hidden h-4 w-4 text-zinc-400 transition-transform sm:block', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-[min(16rem,calc(100vw-1.5rem))] origin-top-right rounded-xl border border-white/10 bg-[#111113] text-white shadow-[0_18px_50px_-20px_rgba(0,0,0,.8)]">
          <div className="border-b border-white/10 px-4 py-3">
            <p className="truncate text-sm font-semibold text-white">{fullName || 'Student'}</p>
            <p className="truncate text-xs text-zinc-500">{email}</p>
          </div>
          <div className="p-2">
            <Link
              to="/"
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium text-zinc-300 transition-colors hover:bg-white/5 hover:text-white"
            >
              <Globe className="h-4 w-4 text-zinc-500" />
              {t('nav.website')}
            </Link>
            <Link
              to={home === 'admin' ? '/admin' : '/dashboard'}
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium text-zinc-300 transition-colors hover:bg-white/5 hover:text-white"
            >
              <Home className="h-4 w-4 text-zinc-500" />
              {home === 'admin' ? 'Admin dashboard' : 'Dashboard'}
            </Link>
            {home === 'admin' && (
              <Link
                to="/dashboard"
                onClick={() => setOpen(false)}
                className="flex min-h-11 items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium text-zinc-300 transition-colors hover:bg-white/5 hover:text-white"
              >
                <Home className="h-4 w-4 text-zinc-500" />
                Student portal
              </Link>
            )}
            <Link
              to="/settings"
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium text-zinc-300 transition-colors hover:bg-white/5 hover:text-white"
            >
              <User className="h-4 w-4 text-zinc-500" />
              {t('nav.myProfile')}
            </Link>
            <Link
              to="/account"
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium text-zinc-300 transition-colors hover:bg-white/5 hover:text-white"
            >
              <Settings className="h-4 w-4 text-zinc-500" />
              Account
            </Link>
            {role === 'ADMIN' && (
              <Link
                to="/admin"
                onClick={() => setOpen(false)}
                className="flex min-h-11 items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/5 hover:text-white"
              >
                <ShieldCheck className="h-4 w-4 text-zinc-300" />
                Admin Console
              </Link>
            )}
            <div className="my-1 border-t border-white/10" />
            <button
              onClick={onSignOut}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium text-red-300 transition-colors hover:bg-red-500/10 hover:text-red-200"
            >
              <LogOut className="h-4 w-4" />
              {t('common.logout')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function NotifBadge() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: count = 0, isError } = useQuery({
    queryKey: ['notification-unread-count', user?.id],
    queryFn: async () => {
      if (!user) return 0;
      const { count: c, error } = await supabase
        .from('notification_log')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .is('read_at', null);
      if (error) throw error;
      return c ?? 0;
    },
    enabled: !!user,
    refetchInterval: 30_000,
  });
  const markAllRead = async () => {
    if (!user) return;
    const { error } = await supabase
      .from('notification_log')
      .update({ read_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .is('read_at', null);
    if (error) return;
    queryClient.invalidateQueries({ queryKey: ['notification-unread-count', user.id] });
    queryClient.invalidateQueries({ queryKey: ['notification-log-recent', user.id] });
  };
  if (isError) {
    return <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-amber-400" title="Notification count unavailable" />;
  }
  if (count === 0) return null;
  return (
    <button
      onClick={(e) => { e.stopPropagation(); void markAllRead(); }}
      className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-zinc-100 px-1 text-[10px] font-bold text-zinc-900"
      aria-label="Mark all notifications as read"
    >
      {count > 9 ? '9+' : count}
    </button>
  );
}

export function StudentLayout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, user, signOut } = useAuth();
  const [notifOpen, setNotifOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => readGroupState());
  const sidebarScrollRef = useRef<HTMLElement>(null);
  const savedScrollRef = useRef(0);
  const current = matchStudentNavItem(location.pathname);
  const currentDoor = matchStudentNavDoor(location.pathname);
  const groups = useMemo(() => STUDENT_NAV_GROUPS, []);
  const [showAllPages, setShowAllPages] = useState(false);

  useLayoutEffect(() => {
    if (sidebarScrollRef.current) {
      sidebarScrollRef.current.scrollTop = savedScrollRef.current;
    }
  }, [location.pathname]);

  useEffect(() => {
    setMobileOpen(false);
    setNotifOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
      }
      if (event.key === 'Escape') {
        setPaletteOpen(false);
        setNotifOpen(false);
      }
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

  const handleSignOut = async () => {
    await signOut();
    navigate('/', { replace: true });
  };

  const renderItem = (item: (typeof STUDENT_NAV_GROUPS)[number]['items'][number], mobile: boolean) => {
    const Icon = item.icon;
    const active = isStudentNavActive(location.pathname, item);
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
      </NavLink>
    );
  };

  const renderDoors = (mobile: boolean) => (
    <div className="space-y-0.5">
      {STUDENT_NAV_DOORS.map((door) => {
        const Icon = door.icon;
        const active = isStudentNavDoorActive(location.pathname, door);
        return (
          <NavLink
            key={door.id}
            to={door.to}
            end={door.to === '/dashboard'}
            title={door.hint}
            onClick={mobile ? () => setMobileOpen(false) : handleNavClick}
            className={cn(
              'flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] font-medium transition-colors',
              active ? 'bg-white/10 text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-white',
            )}
          >
            <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-white' : 'text-zinc-500')} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{door.label}</span>
          </NavLink>
        );
      })}
    </div>
  );

  const renderDoorChildren = (mobile: boolean) => {
    if (!currentDoor || currentDoor.id === 'today') return null;
    const items = studentNavDoorItems(currentDoor);
    if (items.length === 0) return null;
    return (
      <div className="space-y-0.5">
        <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{currentDoor.label}</p>
        {items.map((item) => renderItem(item, mobile))}
      </div>
    );
  };

  const renderNavGroups = (mobile: boolean) => (
    <>
      {renderDoors(mobile)}
      {renderDoorChildren(mobile)}
      <div className="space-y-0.5 pt-1">
        <button
          type="button"
          onClick={() => setShowAllPages((value) => !value)}
          className="flex h-7 w-full items-center justify-between px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300"
        >
          All pages
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', !showAllPages && '-rotate-90')} />
        </button>
        {showAllPages && groups.map((group) => {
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
      </div>
    </>
  );

  const sidebar = (mobile: boolean) => (
    <>
      <div className="flex h-12 items-center justify-between border-b border-white/10 px-3">
        <BrandLogo to="/dashboard" variant="admin" className="" />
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
        <div className="flex items-center gap-2 px-1 pb-1 md:hidden">
          <ThemeSwitcher />
          <LanguageSwitcher className="text-zinc-400 hover:bg-white/10 hover:text-white" />
        </div>
        <Link to="/" className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-zinc-400 hover:bg-white/5 hover:text-white">
          <Globe className="h-4 w-4" />
          View website
        </Link>
      </div>
    </>
  );

  return (
    <div className="student-portal student-console workspace-surface fixed inset-0 flex overflow-hidden bg-[#09090b] text-zinc-100">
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
              <Link to="/dashboard" className="hover:text-white">Portal</Link>
              {currentDoor && currentDoor.id !== 'today' && (
                <>
                  <span className="px-1.5">/</span>
                  <span>{currentDoor.label}</span>
                </>
              )}
              {current && current.to !== '/dashboard' && (
                <>
                  <span className="px-1.5">/</span>
                  <span className="text-zinc-200">{current.label}</span>
                </>
              )}
            </nav>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden h-8 items-center gap-2 rounded-md border border-white/10 px-2 text-[12px] text-zinc-400 hover:bg-white/5 hover:text-white sm:inline-flex"
            >
              <Search className="h-3.5 w-3.5" />
              Search
            </button>
            <ThemeSwitcher className="hidden md:block" />
            <LanguageSwitcher className="hidden text-zinc-400 hover:bg-white/10 hover:text-white lg:inline-flex" />
            <div className="relative">
              <button
                onClick={() => setNotifOpen((v) => !v)}
                className="relative inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                <NotifBadge />
              </button>
              {notifOpen && <NotificationDropdown onClose={() => setNotifOpen(false)} />}
            </div>
            {(profile || user) && (
              <ProfileMenu
                fullName={profile?.full_name || user?.email || ''}
                email={profile?.email || user?.email || ''}
                role={profile?.role}
                avatarUrl={profile?.avatar_url}
                onSignOut={handleSignOut}
              />
            )}
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto p-4 pb-24 [overscroll-behavior:contain] md:p-6 md:pb-6">
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>
      </div>

      <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-white/10 bg-[#09090b]/95 pb-[max(0.35rem,env(safe-area-inset-bottom))] md:hidden">
        <div className="mx-auto flex max-w-lg items-stretch justify-around">
          {mobileNavItems.map((tab) => {
            const active = isStudentNavDoorActive(location.pathname, tab);
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.id}
                to={tab.to}
                className={cn(
                  'flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-semibold leading-tight transition-colors',
                  active ? 'text-white' : 'text-zinc-500',
                )}
              >
                <Icon className={cn('h-5 w-5', active ? 'text-white' : 'text-zinc-500')} aria-hidden />
                <span className="max-w-full truncate">{tab.label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>
      <StudentCommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
