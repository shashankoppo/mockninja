import type { LucideIcon } from 'lucide-react';
import {
  Award, BarChart3, Bell, BookOpen, Bookmark, Calendar, ClipboardList,
  CreditCard, Flag, Flame, History, Home, Layers, NotebookPen, Receipt,
  Settings, Sparkles, Target, TrendingUp, Trophy, User,
} from 'lucide-react';

export interface StudentNavItem {
  to: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  end?: boolean;
  keywords: string[];
  access?: 'paid' | 'elite';
}

export interface StudentNavGroup {
  id: string;
  label: string;
  items: StudentNavItem[];
}

export const STUDENT_NAV_GROUPS: StudentNavGroup[] = [
  {
    id: 'home',
    label: 'Home',
    items: [
      {
        to: '/dashboard',
        label: 'Dashboard',
        hint: 'Today, streak, resume, and next practice.',
        icon: Home,
        end: true,
        keywords: ['home', 'overview', 'start'],
      },
    ],
  },
  {
    id: 'practice',
    label: 'Practice',
    items: [
      {
        to: '/mocks',
        label: 'Mock tests',
        hint: 'Pick a paper here. Start opens the exam screen.',
        icon: ClipboardList,
        keywords: ['mocks', 'tests', 'exam', 'exams', 'sit', 'paper'],
      },
      {
        to: '/dpp',
        label: 'Daily practice',
        hint: 'Today’s DPP and custom chapter sets.',
        icon: Flame,
        keywords: ['dpp', 'daily', 'practice'],
      },
      {
        to: '/dpp/custom',
        label: 'Build a DPP',
        hint: 'Choose chapters and build a question-bank set.',
        icon: BookOpen,
        keywords: ['custom', 'dpp', 'chapters', 'bank'],
      },
      {
        to: '/dpp/custom/history',
        label: 'Your DPPs',
        hint: 'Open sets you already built.',
        icon: History,
        keywords: ['history', 'custom', 'dpp'],
      },
      {
        to: '/dpp/ai',
        label: 'AI practice',
        hint: 'Generate a short set from the chapters you pick.',
        icon: Sparkles,
        keywords: ['ai', 'generate', 'dpp', 'practice'],
      },
      {
        to: '/chapters',
        label: 'Chapter practice',
        hint: 'Pick a chapter and start questions.',
        icon: BookOpen,
        keywords: ['chapters', 'pcm', 'topics'],
      },
      {
        to: '/previous-year-papers',
        label: 'PYQ library',
        hint: 'View published previous-year papers.',
        icon: BookOpen,
        keywords: ['pyq', 'previous year', 'papers'],
      },
      {
        to: '/series',
        label: 'Test series',
        hint: 'Grouped mock packs in order.',
        icon: Layers,
        keywords: ['series', 'pack'],
      },
      {
        to: '/attempted-tests',
        label: 'Attempted tests',
        hint: 'Every started and submitted paper.',
        icon: History,
        keywords: ['history', 'attempts', 'results'],
      },
    ],
  },
  {
    id: 'review',
    label: 'Review',
    items: [
      {
        to: '/mastery',
        label: 'Mastery',
        hint: 'Belt level for every chapter.',
        icon: Award,
        keywords: ['belts', 'chapters'],
      },
      {
        to: '/focus',
        label: 'Focus',
        hint: 'Weak topics that need the next session.',
        icon: Target,
        keywords: ['weak', 'topics'],
      },
      {
        to: '/mistake-notebook',
        label: 'Mistake notebook',
        hint: 'Wrong answers ready to retry.',
        icon: NotebookPen,
        keywords: ['mistakes', 'wrong'],
      },
      {
        to: '/bookmarks',
        label: 'Saved questions',
        hint: 'Questions you marked to revisit.',
        icon: Bookmark,
        keywords: ['bookmarks', 'saved'],
      },
      {
        to: '/resources',
        label: 'Resources',
        hint: 'Notes, formulas, and revision tools.',
        icon: BookOpen,
        keywords: ['notes', 'formulas', 'vault'],
      },
    ],
  },
  {
    id: 'insights',
    label: 'Insights',
    items: [
      {
        to: '/performance',
        label: 'Progress',
        hint: 'Score trend and chapter strengths. Paid plans.',
        icon: BarChart3,
        keywords: ['progress', 'scores'],
        access: 'paid',
      },
      {
        to: '/analytics',
        label: 'Analytics',
        hint: 'Accuracy, speed, and subject split. Paid plans.',
        icon: TrendingUp,
        keywords: ['analytics', 'accuracy'],
        access: 'paid',
      },
      {
        to: '/leaderboard',
        label: 'Leaderboard',
        hint: 'Opted-in subject ranks and per-mock ranks.',
        icon: Trophy,
        keywords: ['rank', 'leaderboard'],
      },
      {
        to: '/study-plan',
        label: 'Study plan',
        hint: 'Recommended chapters and daily goals. Elite plan.',
        icon: Calendar,
        keywords: ['plan', 'schedule'],
        access: 'elite',
      },
    ],
  },
  {
    id: 'account',
    label: 'Account',
    items: [
      {
        to: '/subscription',
        label: 'Plans',
        hint: 'Free, Pro, and Elite access.',
        icon: CreditCard,
        keywords: ['subscription', 'pricing', 'upgrade'],
      },
      {
        to: '/billing',
        label: 'Billing',
        hint: 'Payments, invoices, and plan status.',
        icon: Receipt,
        keywords: ['payments', 'invoice'],
      },
      {
        to: '/notifications',
        label: 'Notifications',
        hint: 'Reminders, support replies, and alerts.',
        icon: Bell,
        keywords: ['alerts', 'inbox'],
      },
      {
        to: '/report-question',
        label: 'Report a question',
        hint: 'Flag a wrong or unclear item.',
        icon: Flag,
        keywords: ['report', 'flag'],
      },
      {
        to: '/settings',
        label: 'Profile',
        hint: 'Name, language, and study settings.',
        icon: User,
        keywords: ['profile', 'settings'],
      },
      {
        to: '/account',
        label: 'Account',
        hint: 'Email, security, and data controls.',
        icon: Settings,
        keywords: ['account', 'password', 'privacy'],
      },
    ],
  },
];

export const STUDENT_NAV_ITEMS = STUDENT_NAV_GROUPS.flatMap((group) => group.items);

export interface StudentNavDoor {
  id: string;
  label: string;
  hint: string;
  to: string;
  icon: LucideIcon;
  groupIds: string[];
}

export const STUDENT_NAV_DOORS: StudentNavDoor[] = [
  {
    id: 'today',
    label: 'Today',
    hint: 'Next practice, streak, and resume.',
    to: '/dashboard',
    icon: Home,
    groupIds: ['home'],
  },
  {
    id: 'practice',
    label: 'Practice',
    hint: 'Mocks, daily practice, chapters, PYQs, and series.',
    to: '/mocks',
    icon: ClipboardList,
    groupIds: ['practice'],
  },
  {
    id: 'review',
    label: 'Review',
    hint: 'Mistakes, saved questions, mastery, and notes.',
    to: '/mistake-notebook',
    icon: NotebookPen,
    groupIds: ['review'],
  },
  {
    id: 'progress',
    label: 'Progress',
    hint: 'Scores, analytics, study plan, and ranks.',
    to: '/performance',
    icon: TrendingUp,
    groupIds: ['insights'],
  },
  {
    id: 'account',
    label: 'Account',
    hint: 'Plans, billing, profile, and support.',
    to: '/settings',
    icon: User,
    groupIds: ['account'],
  },
];

export function isStudentNavActive(pathname: string, item: StudentNavItem) {
  if (item.end || item.to === '/dashboard') return pathname === item.to;
  if (item.to === '/mocks') {
    return pathname === '/mocks' || pathname.startsWith('/mocks/') || pathname.startsWith('/exam/');
  }
  if (item.to === '/attempted-tests') {
    return pathname === '/attempted-tests' || pathname.startsWith('/results/') || pathname.startsWith('/solution');
  }
  if (item.to === '/previous-year-papers') {
    return pathname === item.to || pathname.startsWith('/previous-year-papers/') || pathname === '/pyqs';
  }
  if (item.to === '/performance') return pathname === '/performance' || pathname === '/progress';
  if (item.to === '/series') return pathname === '/series' || pathname === '/test-series';
  if (item.to === '/dpp') {
    return pathname === '/dpp';
  }
  if (item.to === '/dpp/custom') {
    return pathname === '/dpp/custom';
  }
  if (item.to === '/dpp/custom/history') {
    return pathname === '/dpp/custom/history';
  }
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

export function matchStudentNavItem(pathname: string) {
  return STUDENT_NAV_ITEMS.find((item) => isStudentNavActive(pathname, item));
}

export function matchStudentNavGroup(pathname: string) {
  return STUDENT_NAV_GROUPS.find((group) => group.items.some((item) => isStudentNavActive(pathname, item)));
}

export function matchStudentNavDoor(pathname: string) {
  const group = matchStudentNavGroup(pathname);
  if (!group) return STUDENT_NAV_DOORS[0];
  return STUDENT_NAV_DOORS.find((door) => door.groupIds.includes(group.id)) ?? STUDENT_NAV_DOORS[0];
}

export function isStudentNavDoorActive(pathname: string, door: StudentNavDoor) {
  return matchStudentNavDoor(pathname)?.id === door.id;
}

export function studentNavDoorItems(door: StudentNavDoor) {
  return STUDENT_NAV_GROUPS
    .filter((group) => door.groupIds.includes(group.id))
    .flatMap((group) => group.items);
}

export function filterStudentNavGroups(query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return STUDENT_NAV_GROUPS;
  return STUDENT_NAV_GROUPS
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        `${item.label} ${item.hint} ${item.to} ${item.keywords.join(' ')}`.toLowerCase().includes(needle),
      ),
    }))
    .filter((group) => group.items.length > 0);
}
