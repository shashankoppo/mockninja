import type { LucideIcon } from 'lucide-react';
import {
  Activity, BarChart3, BookMarked, ClipboardCheck, ClipboardList, Cog, CreditCard,
  Droplet, FileQuestion, FolderOpen, Globe, Layers, LayoutDashboard, LayoutTemplate,
  LifeBuoy, ListChecks, Mail, Megaphone, MessageSquareText, Receipt, Settings, ShieldCheck,
  Sparkles, Tag, Trophy, Upload, Users,
} from 'lucide-react';

export type AdminNavBadge = 'open-inquiries' | 'ai-review' | 'expiring-subscriptions';

export interface AdminNavLink {
  label: string;
  to: string;
}

export interface AdminNavItem {
  to: string;
  label: string;
  hint: string;
  guide: string;
  steps: string[];
  next?: AdminNavLink[];
  icon: LucideIcon;
  end?: boolean;
  badge?: AdminNavBadge;
  keywords: string[];
}

export interface AdminNavGroup {
  id: string;
  label: string;
  items: AdminNavItem[];
}

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: 'overview',
    label: 'Home',
    items: [
      {
        to: '/admin',
        label: 'Dashboard',
        hint: 'Counts, alerts, and the next job to do.',
        guide: 'This is the control room. Check the numbers, follow the checklist, then open the page you need from the menu or search.',
        steps: [
          'Look at open inquiries, expiring plans, and AI questions waiting for review.',
          'Use Quick actions for the most common jobs.',
          'Search the side menu if you cannot remember a page name.',
        ],
        next: [
          { label: 'Open AI Question Studio', to: '/admin/ai' },
          { label: 'Review question bank', to: '/admin/questions' },
        ],
        icon: LayoutDashboard,
        end: true,
        keywords: ['home', 'overview', 'stats'],
      },
    ],
  },
  {
    id: 'create',
    label: 'Content',
    items: [
      {
        to: '/admin/ai',
        label: 'AI studio',
        hint: 'Generate drafts with LiteLLM, then review before students see them.',
        guide: 'Studio only creates drafts. Nothing reaches students until a human reviews the questions and publishes the test.',
        steps: [
          'Confirm the server can generate with LiteLLM.',
          'Pick chapters, difficulty, and a title.',
          'Generate, then review the questions on this page, then publish the draft test.',
        ],
        next: [
          { label: 'Review AI questions', to: '/admin/ai' },
          { label: 'Publish draft tests', to: '/admin/mocks?status=DRAFT' },
        ],
        icon: Sparkles,
        badge: 'ai-review',
        keywords: ['ai', 'generate', 'litellm', 'studio', 'draft'],
      },
      {
        to: '/admin/questions',
        label: 'Question bank',
        hint: 'Write, review, and publish every question.',
        guide: 'Filter by Review to see drafts. Publish a question only after the statement, options, answer, and licence look right.',
        steps: [
          'Search or filter by subject, status, or source.',
          'Open a question, check KaTeX, answer, and licence.',
          'Set status to Published when it is ready for tests.',
        ],
        next: [
          { label: 'Import in bulk', to: '/admin/questions/import' },
          { label: 'Generate with AI', to: '/admin/ai' },
        ],
        icon: FileQuestion,
        keywords: ['questions', 'bank', 'review', 'publish'],
      },
      {
        to: '/admin/questions/import',
        label: 'Import',
        hint: 'Upload CSV or JSON, preview, then confirm.',
        guide: 'Import is for bulk loading. Preview first. Imported questions still need review before they go live.',
        steps: [
          'Download or follow the sample format on this page.',
          'Upload the file and read the preview errors.',
          'Confirm import, then review the new rows in the question bank.',
        ],
        next: [{ label: 'Open question bank', to: '/admin/questions' }],
        icon: Upload,
        keywords: ['csv', 'json', 'bulk', 'upload'],
      },
      {
        to: '/admin/topics',
        label: 'Topics',
        hint: 'Subjects, chapters, and topic maps.',
        guide: 'AI studio and practice both depend on this map. Add chapters before generating or importing questions.',
        steps: [
          'Check that Physics, Chemistry, and Mathematics chapters exist.',
          'Add missing chapters with the correct subject.',
          'Then generate or import questions into those chapters.',
        ],
        next: [{ label: 'Open AI Question Studio', to: '/admin/ai' }],
        icon: BookMarked,
        keywords: ['chapters', 'subjects', 'syllabus'],
      },
      {
        to: '/admin/question-reports',
        label: 'Question reports',
        hint: 'Student flags on wrong or unclear questions.',
        guide: 'Students report problems here. Fix the question, then close the report so the same issue does not pile up.',
        steps: [
          'Open the newest unresolved report.',
          'Edit the question in the bank if the report is valid.',
          'Mark the report handled.',
        ],
        next: [{ label: 'Open question bank', to: '/admin/questions' }],
        icon: ClipboardCheck,
        keywords: ['flags', 'errors', 'reports'],
      },
      {
        to: '/admin/content',
        label: 'Chapter notes',
        hint: 'Write chapter notes for the revision vault.',
        guide: 'Draft notes stay hidden. Publish a note only after the explanation is complete.',
        steps: [
          'Create or edit a chapter note.',
          'Check the chapter and the wording.',
          'Publish it for paid students.',
        ],
        next: [{ label: 'Formula cards', to: '/admin/resources' }],
        icon: FolderOpen,
        keywords: ['notes', 'revision', 'chapters', 'cms'],
      },
      {
        to: '/admin/resources',
        label: 'Formula cards',
        hint: 'Create formula flashcards for revision.',
        guide: 'Draft cards stay hidden. Publish a card only after the front and back are correct.',
        steps: [
          'Create or edit a flashcard.',
          'Pick the subject and chapter.',
          'Publish it for paid students.',
        ],
        next: [{ label: 'Chapter notes', to: '/admin/content' }],
        icon: FolderOpen,
        keywords: ['flashcards', 'formula', 'revision', 'materials'],
      },
    ],
  },
  {
    id: 'tests',
    label: 'Tests',
    items: [
      {
        to: '/admin/mocks',
        label: 'Mock tests',
        hint: 'Create the papers students sit as exams.',
        guide: 'This is where mock tests live. Students open a published paper and start the exam. Exam settings only change timing and marking.',
        steps: [
          'Create or open a draft mock test.',
          'Attach published questions and set duration and marking.',
          'Publish when the paper is complete. Students then find it under Mock tests.',
        ],
        next: [
          { label: 'Review AI drafts', to: '/admin/questions?status=REVIEW&source=AI_GENERATED' },
          { label: 'Test series', to: '/admin/test-series' },
        ],
        icon: ClipboardList,
        keywords: ['mocks', 'tests', 'exam', 'exams', 'publish', 'paper'],
      },
      {
        to: '/admin/pyq',
        label: 'PYQ library',
        hint: 'Upload previous-year PDFs. Students can view; paid users can download.',
        guide: 'Upload the official PDF, set year and exam, then publish. Viewing stays on-site. Download is a premium action.',
        steps: [
          'Upload a PDF and fill year, exam, and title.',
          'Publish the paper so it appears in the public library.',
          'Keep unpublished drafts hidden until metadata is correct.',
        ],
        next: [{ label: 'Public PYQ page', to: '/previous-year-papers' }],
        icon: FileQuestion,
        keywords: ['pyq', 'pdf', 'previous year', 'papers'],
      },
      {
        to: '/admin/test-series',
        label: 'Test series',
        hint: 'Group mocks into a named series.',
        guide: 'A series is a folder of mocks. Add published mocks, then publish the series.',
        steps: [
          'Create a series with a clear name.',
          'Attach published mocks in the order students should see.',
          'Publish the series.',
        ],
        next: [{ label: 'Mock builder', to: '/admin/mocks' }],
        icon: Layers,
        keywords: ['series', 'bundle', 'pack'],
      },
      {
        to: '/admin/test-feedback',
        label: 'Test feedback',
        hint: 'What students said after a test.',
        guide: 'Read feedback after attempts. Use it to fix papers, timing, or unclear questions.',
        steps: [
          'Scan recent comments.',
          'Open the related mock or question if something is wrong.',
          'Close the loop by fixing the content.',
        ],
        icon: MessageSquareText,
        keywords: ['feedback', 'comments', 'ratings'],
      },
    ],
  },
  {
    id: 'students',
    label: 'Customers',
    items: [
      {
        to: '/admin/attempts',
        label: 'Attempts',
        hint: 'Every started and submitted test.',
        guide: 'Use this to see who started a test, who submitted, and scores. It is the live record of student work.',
        steps: [
          'Filter by mock or status if the list is long.',
          'Open an attempt when a student reports a scoring issue.',
        ],
        icon: ListChecks,
        keywords: ['attempts', 'scores', 'submissions'],
      },
      {
        to: '/admin/rankings',
        label: 'Rankings',
        hint: 'Leaderboard rows and ranking checks.',
        guide: 'Rankings use opted-in handles. Review odd scores here before changing leaderboard settings.',
        steps: [
          'Check the latest ranks after a popular mock.',
          'If a score looks wrong, open Attempts.',
        ],
        next: [{ label: 'Leaderboard settings', to: '/admin/settings/leaderboard' }],
        icon: Trophy,
        keywords: ['leaderboard', 'rank', 'top'],
      },
      {
        to: '/admin/users',
        label: 'Users',
        hint: 'Accounts, roles, and access.',
        guide: 'Search a student by email. Change role only when you mean to. Students should stay students.',
        steps: [
          'Search by name or email.',
          'Confirm the account before changing role or access.',
        ],
        next: [{ label: 'Deletion requests', to: '/admin/users/deletions' }],
        icon: Users,
        end: true,
        keywords: ['users', 'accounts', 'roles'],
      },
      {
        to: '/admin/users/deletions',
        label: 'Deletion requests',
        hint: 'Students asking to remove their account.',
        guide: 'Handle deletion requests carefully. Confirm the request, then complete or reject it.',
        steps: [
          'Read the request and the account email.',
          'Complete deletion only after you are sure it is genuine.',
        ],
        icon: Users,
        keywords: ['delete', 'gdpr', 'remove account'],
      },
      {
        to: '/admin/reports',
        label: 'Reports',
        hint: 'Scores, subject strength, and recent attempts.',
        guide: 'Reports summarise how the platform is performing. Use them after students start submitting tests.',
        steps: [
          'Check average score and daily attempts.',
          'Open a weak subject if many students miss the same area.',
        ],
        icon: BarChart3,
        keywords: ['reports', 'performance', 'analytics'],
      },
      {
        to: '/admin/support',
        label: 'Support',
        hint: 'Student inquiries waiting for a reply.',
        guide: 'Open tickets first. Reply, then close. The red badge in the menu is the open count.',
        steps: [
          'Open the oldest unanswered inquiry.',
          'Reply in a way the student can act on.',
          'Mark it closed when done.',
        ],
        icon: LifeBuoy,
        badge: 'open-inquiries',
        keywords: ['support', 'inbox', 'tickets', 'help'],
      },
      {
        to: '/admin/mail',
        label: 'Mail outbox',
        hint: 'Queued, sent, and failed product emails.',
        guide: 'In-app notifications enqueue here. Process the queue after Resend is configured, and retry failed rows.',
        steps: [
          'Check failed or skipped mail first.',
          'Process the queue after a deploy or a Resend outage.',
        ],
        icon: Mail,
        keywords: ['email', 'outbox', 'resend', 'notifications'],
      },
    ],
  },
  {
    id: 'site',
    label: 'Website',
    items: [
      {
        to: '/admin/homepage',
        label: 'Homepage',
        hint: 'Public landing copy and sections.',
        guide: 'Edit what visitors see first. Save, then open the website to confirm the change.',
        steps: [
          'Update the section you want to change.',
          'Save.',
          'Open the public homepage and check it.',
        ],
        next: [{ label: 'Open website', to: '/' }],
        icon: LayoutTemplate,
        keywords: ['homepage', 'landing', 'hero'],
      },
      {
        to: '/admin/announcement',
        label: 'Announcement bar',
        hint: 'The banner at the top of the site.',
        guide: 'Keep the announcement short. Turn it off when the message is no longer true.',
        steps: [
          'Write one clear sentence.',
          'Turn the bar on.',
          'Turn it off when the event is over.',
        ],
        icon: Megaphone,
        keywords: ['banner', 'notice', 'announcement'],
      },
      {
        to: '/admin/settings/site',
        label: 'Site settings',
        hint: 'Contact desks, social links, and global site copy.',
        guide: 'These values appear on public pages. Save, then check Contact and the footer.',
        steps: [
          'Update contact or social fields.',
          'Save and open the public page that shows them.',
        ],
        icon: Globe,
        keywords: ['site', 'contact', 'social', 'footer'],
      },
      {
        to: '/admin/settings/leaderboard',
        label: 'Leaderboard settings',
        hint: 'Who can appear on public ranks.',
        guide: 'Leaderboard settings control visibility. Students still opt in with a handle.',
        steps: [
          'Read the current visibility rules.',
          'Save only if you intend to change who appears.',
        ],
        icon: Trophy,
        keywords: ['leaderboard', 'privacy', 'opt in'],
      },
    ],
  },
  {
    id: 'billing',
    label: 'Revenue',
    items: [
      {
        to: '/admin/billing',
        label: 'Billing',
        hint: 'Subscriptions, payments, and refunds overview.',
        guide: 'Start here for money questions. Transactions and user subscriptions hold the detailed rows.',
        steps: [
          'Check whether payments are configured.',
          'Open Transactions for a specific payment.',
        ],
        next: [
          { label: 'User subscriptions', to: '/admin/user-subscriptions' },
          { label: 'Transactions', to: '/admin/transactions' },
        ],
        icon: CreditCard,
        keywords: ['billing', 'payments', 'razorpay'],
      },
      {
        to: '/admin/subscriptions',
        label: 'Subscription plans',
        hint: 'Plan names, prices, and AI DPP quotas.',
        guide: 'Plans control what students can buy. AI DPP monthly limits live on each plan.',
        steps: [
          'Open the plan you want to change.',
          'Set price, duration, and AI DPP quota.',
          'Save and check the public Pricing page.',
        ],
        icon: CreditCard,
        keywords: ['plans', 'pricing', 'quota'],
      },
      {
        to: '/admin/user-subscriptions',
        label: 'User subscriptions',
        hint: 'Who is paid, and whose plan is about to expire.',
        guide: 'The bell in the header counts plans expiring soon. Open this page to see those students.',
        steps: [
          'Filter expiring or active plans.',
          'Confirm payment status before changing access by hand.',
        ],
        icon: CreditCard,
        badge: 'expiring-subscriptions',
        keywords: ['paid', 'expiry', 'premium'],
      },
      {
        to: '/admin/transactions',
        label: 'Transactions',
        hint: 'Payment rows and refunds.',
        guide: 'Match a student payment here. Refund only after you confirm the transaction id.',
        steps: [
          'Search by email or payment id.',
          'Refund only if the payment should be reversed.',
        ],
        icon: Receipt,
        keywords: ['transactions', 'refunds', 'payments'],
      },
      {
        to: '/admin/reconciliation',
        label: 'Reconciliation',
        hint: 'Match gateway payments with local records.',
        guide: 'Use this when a student paid but access did not update. Do not invent a payment that the gateway does not show.',
        steps: [
          'Find the unmatched payment.',
          'Confirm it on the gateway side.',
          'Reconcile only matching records.',
        ],
        icon: Activity,
        keywords: ['reconcile', 'mismatch', 'webhook'],
      },
      {
        to: '/admin/promo-codes',
        label: 'Promo codes',
        hint: 'Discount codes and their limits.',
        guide: 'Create a code with a clear expiry and usage limit. Turn it off when the campaign ends.',
        steps: [
          'Create the code, discount, and limit.',
          'Share it only with the intended audience.',
          'Disable it after the campaign.',
        ],
        icon: Tag,
        keywords: ['promo', 'coupon', 'discount'],
      },
    ],
  },
  {
    id: 'safety',
    label: 'Safety',
    items: [
      {
        to: '/admin/exam-settings',
        label: 'Exam settings',
        hint: 'Timing and marking for papers you already created.',
        guide: 'This page is not the paper list. Create and publish papers under Mock tests. Use this page only to change mode, duration, marks, or access.',
        steps: [
          'Open Mock tests if the paper does not exist yet.',
          'Change one setting at a time, then save.',
        ],
        next: [{ label: 'Mock tests', to: '/admin/mocks' }],
        icon: Settings,
        keywords: ['exam', 'marking', 'rules'],
      },
      {
        to: '/admin/proctoring',
        label: 'Proctoring',
        hint: 'Fullscreen exits and watch events.',
        guide: 'Proctoring logs help you review suspicious attempts. They are a signal, not an automatic fail.',
        steps: [
          'Open recent events.',
          'Compare with the attempt if a student disputes a flag.',
        ],
        next: [{ label: 'Integrity review', to: '/admin/integrity' }],
        icon: ShieldCheck,
        keywords: ['proctor', 'fullscreen', 'cheat'],
      },
      {
        to: '/admin/integrity',
        label: 'Integrity review',
        hint: 'Cases that need a human decision.',
        guide: 'Review integrity cases with the attempt and proctoring events together.',
        steps: [
          'Open the flagged case.',
          'Decide with the evidence on screen.',
        ],
        icon: ClipboardCheck,
        keywords: ['integrity', 'flags', 'review'],
      },
      {
        to: '/admin/settings/watermark',
        label: 'Watermarks',
        hint: 'Student ID overlay during tests.',
        guide: 'Watermarks discourage sharing screenshots. Keep them on for live exams.',
        steps: [
          'Confirm the overlay text and opacity.',
          'Save, then start a test as a student to check.',
        ],
        icon: Droplet,
        keywords: ['watermark', 'overlay', 'leak'],
      },
    ],
  },
  {
    id: 'system',
    label: 'System',
    items: [
      {
        to: '/admin/analytics',
        label: 'Analytics',
        hint: 'Platform-wide usage charts.',
        guide: 'Analytics is for trends. For a single student or test, use Attempts or Reports.',
        steps: [
          'Pick the date range.',
          'Use Reports if you need student-level detail.',
        ],
        icon: BarChart3,
        keywords: ['analytics', 'charts', 'usage'],
      },
      {
        to: '/admin/settings',
        label: 'Settings',
        hint: 'Platform switches, including maintenance mode.',
        guide: 'Maintenance mode hides the student site. Turn it on only during planned work, then turn it off.',
        steps: [
          'Change one setting at a time.',
          'If you enable maintenance, tell students first when you can.',
        ],
        next: [{ label: 'Dashboard maintenance switch', to: '/admin' }],
        icon: Cog,
        keywords: ['settings', 'maintenance', 'platform'],
      },
    ],
  },
];

export const ADMIN_NAV_ITEMS: AdminNavItem[] = ADMIN_NAV_GROUPS.flatMap((group) => group.items);

export function matchAdminNavItem(pathname: string): AdminNavItem | undefined {
  const exact = ADMIN_NAV_ITEMS.find((item) => item.to === pathname);
  if (exact) return exact;
  return ADMIN_NAV_ITEMS
    .filter((item) => !item.end && pathname.startsWith(`${item.to}/`))
    .sort((a, b) => b.to.length - a.to.length)[0];
}

export function isAdminNavActive(pathname: string, item: AdminNavItem): boolean {
  return matchAdminNavItem(pathname)?.to === item.to;
}

export function matchAdminNavGroup(pathname: string): AdminNavGroup | undefined {
  const item = matchAdminNavItem(pathname);
  if (!item) return undefined;
  return ADMIN_NAV_GROUPS.find((group) => group.items.some((entry) => entry.to === item.to));
}

export function filterAdminNavGroups(query: string): AdminNavGroup[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return ADMIN_NAV_GROUPS;
  return ADMIN_NAV_GROUPS
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        const haystack = [item.label, item.hint, item.to, group.label, ...item.keywords].join(' ').toLowerCase();
        return haystack.includes(needle);
      }),
    }))
    .filter((group) => group.items.length > 0);
}
