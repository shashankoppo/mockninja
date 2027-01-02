import type { LucideIcon } from 'lucide-react';
import {
  Activity, BarChart3, BookMarked, BookOpen, ClipboardCheck, ClipboardList, Cog, CreditCard,
  Droplet, Eye, FileQuestion, FileText, Flag, FolderOpen, Globe, Layers, LayoutDashboard,
  LayoutTemplate, LifeBuoy, ListChecks, Mail, Megaphone, MessageSquareText, PieChart, Receipt,
  Route, Settings2, ShieldCheck, Sparkles, Tag, Trophy, Upload, UserMinus, UserCheck, Users, Wallet,
  Bell, Database, Gift, History, ShieldAlert, Target,
} from 'lucide-react';

export type AdminNavBadge =
  | 'open-inquiries'
  | 'ai-review'
  | 'expiring-subscriptions'
  | 'question-reports'
  | 'refunds'
  | 'deletions'
  | 'reconciliation'
  | 'failed-mail'
  | 'integrity-review';

/** What kind of work a page is for. Shown as a small marking beside the page. */
export type AdminNavKind = 'setup' | 'create' | 'review' | 'monitor' | 'settings';

export const ADMIN_KIND_LABEL: Record<AdminNavKind, string> = {
  setup: 'Setup',
  create: 'Create',
  review: 'Review',
  monitor: 'Monitor',
  settings: 'Settings',
};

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
  caution?: string;
  kind: AdminNavKind;
  icon: LucideIcon;
  end?: boolean;
  badge?: AdminNavBadge;
  keywords: string[];
}

export interface AdminNavGroup {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  items: AdminNavItem[];
}

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: 'overview',
    label: 'Home',
    description: 'Start here each day.',
    icon: LayoutDashboard,
    items: [
      {
        to: '/admin',
        label: 'Dashboard',
        kind: 'monitor',
        hint: 'What needs attention today.',
        guide: 'Clear the work queue first, then finish any open launch checks.',
        steps: ['Clear items marked Needs action.', 'Finish open launch checks.', 'Start a workflow for bigger jobs.'],
        icon: LayoutDashboard,
        end: true,
        keywords: ['home', 'overview', 'stats'],
      },
      {
        to: '/admin/workflows',
        label: 'Workflows',
        kind: 'setup',
        hint: 'Step-by-step guides for common jobs.',
        guide: 'Pick the job you want to do and follow its numbered steps in order.',
        steps: ['Choose a workflow.', 'Open each step in order.', 'Come back here to see what is left.'],
        icon: Route,
        keywords: ['guide', 'help', 'how to', 'checklist', 'onboarding', 'process'],
      },
    ],
  },
  {
    id: 'create',
    label: 'Questions',
    description: 'Build and maintain the question bank.',
    icon: FileQuestion,
    items: [
      {
        to: '/admin/topics',
        label: 'Syllabus topics',
        kind: 'setup',
        hint: 'Subjects and chapters.',
        guide: 'Every question belongs to a chapter. Set up chapters before adding questions.',
        steps: ['Check Physics, Chemistry, and Mathematics chapters.', 'Add any missing chapter under the right subject.', 'Move on to adding questions.'],
        next: [{ label: 'Import questions', to: '/admin/questions/import' }, { label: 'AI studio', to: '/admin/ai' }],
        icon: BookMarked,
        keywords: ['topics', 'chapters', 'subjects', 'syllabus'],
      },
      {
        to: '/admin/questions/import',
        label: 'Import questions',
        kind: 'create',
        hint: 'Upload a CSV or JSON file.',
        guide: 'Load many questions at once. Check the preview before you confirm.',
        steps: ['Follow the sample format on this page.', 'Upload the file and fix any preview errors.', 'Confirm the import, then review the new questions.'],
        next: [{ label: 'Review imported questions', to: '/admin/questions' }],
        icon: Upload,
        keywords: ['csv', 'json', 'bulk', 'upload', 'import'],
      },
      {
        to: '/admin/ai',
        label: 'AI studio',
        kind: 'create',
        hint: 'Generate draft questions with AI.',
        guide: 'AI only creates drafts. A person must review them before students see them.',
        steps: ['Confirm the LiteLLM model on the Provider tab.', 'Generate a draft for chosen chapters.', 'Review each question, then publish the draft test.'],
        next: [{ label: 'Connect provider', to: '/admin/ai?tab=provider' }, { label: 'Draft tests', to: '/admin/mocks?status=DRAFT' }],
        icon: Sparkles,
        badge: 'ai-review',
        keywords: ['ai', 'generate', 'litellm', 'studio', 'draft'],
      },
      {
        to: '/admin/questions',
        label: 'Question bank',
        kind: 'review',
        hint: 'Edit, review, and publish questions.',
        guide: 'Only published questions can be used in tests. Check each one before publishing.',
        steps: ['Filter by Review to find waiting questions.', 'Check the statement, options, answer, and licence.', 'Publish the question so tests can use it.'],
        next: [{ label: 'Waiting for review', to: '/admin/questions?status=REVIEW' }, { label: 'Build a mock test', to: '/admin/mocks' }],
        icon: FileQuestion,
        keywords: ['questions', 'bank', 'review', 'publish'],
      },
      {
        to: '/admin/question-reports',
        label: 'Reported questions',
        kind: 'review',
        hint: 'Problems students flagged.',
        guide: 'Students flag wrong or unclear questions here. Fix the question, then close the report.',
        steps: ['Open an unresolved report.', 'Fix the question if the report is valid.', 'Mark the report resolved or dismissed.'],
        next: [{ label: 'Question bank', to: '/admin/questions' }],
        icon: Flag,
        badge: 'question-reports',
        keywords: ['flags', 'errors', 'reports', 'question reports'],
      },
    ],
  },
  {
    id: 'tests',
    label: 'Tests',
    description: 'Assemble and publish exam papers.',
    icon: ClipboardList,
    items: [
      {
        to: '/admin/mocks',
        label: 'Mock tests',
        kind: 'create',
        hint: 'Create and publish exam papers.',
        guide: 'Build a paper from published questions. Students see it only after you publish.',
        steps: ['Create or open a draft mock test.', 'Add published questions and set duration and marks.', 'Publish the paper.'],
        next: [{ label: 'Exam rules', to: '/admin/exam-settings' }, { label: 'Test series', to: '/admin/test-series' }],
        icon: ClipboardList,
        keywords: ['mocks', 'tests', 'exam', 'exams', 'publish', 'paper'],
      },
      {
        to: '/admin/exam-settings',
        label: 'Exam rules',
        kind: 'settings',
        hint: 'Timing, marks, and access per paper.',
        guide: 'Adjust timing, marks, and free or premium access for papers that already exist.',
        steps: ['Find the paper.', 'Change timing, marks, or access.', 'Save the row.'],
        next: [{ label: 'Mock tests', to: '/admin/mocks' }],
        icon: Settings2,
        keywords: ['exam', 'marking', 'rules', 'exam settings', 'premium'],
      },
      {
        to: '/admin/test-series',
        label: 'Test series',
        kind: 'create',
        hint: 'Group mock tests into a series.',
        guide: 'A series is an ordered set of mock tests.',
        steps: ['Create a series with a clear name.', 'Add published mock tests in order.', 'Publish the series.'],
        next: [{ label: 'Mock tests', to: '/admin/mocks' }],
        icon: Layers,
        keywords: ['series', 'bundle', 'pack'],
      },
      {
        to: '/admin/pyq',
        label: 'PYQ library',
        kind: 'create',
        hint: 'Previous-year paper PDFs.',
        guide: 'Upload previous-year PDFs. Viewing is on the site and downloading is a paid feature.',
        steps: ['Upload a PDF and fill in year, exam, and title.', 'Check the details.', 'Publish the paper.'],
        next: [{ label: 'View public PYQ page', to: '/previous-year-papers' }, { label: 'Recent downloads', to: '/admin/practice' }],
        icon: FileText,
        keywords: ['pyq', 'pdf', 'previous year', 'papers'],
      },
    ],
  },
  {
    id: 'revision',
    label: 'Revision',
    description: 'Study material for students.',
    icon: BookOpen,
    items: [
      {
        to: '/admin/content',
        label: 'Chapter notes',
        kind: 'create',
        hint: 'Revision notes per chapter.',
        guide: 'Draft notes stay hidden. Publish a note once the explanation is complete.',
        steps: ['Create or edit a note.', 'Check the chapter and wording.', 'Publish it.'],
        next: [{ label: 'Formula cards', to: '/admin/resources' }],
        icon: BookOpen,
        keywords: ['notes', 'revision', 'chapters', 'cms'],
      },
      {
        to: '/admin/resources',
        label: 'Formula cards',
        kind: 'create',
        hint: 'Formula flashcards.',
        guide: 'Draft cards stay hidden. Publish a card once both sides are correct.',
        steps: ['Create or edit a flashcard.', 'Pick the subject and chapter.', 'Publish it.'],
        next: [{ label: 'Chapter notes', to: '/admin/content' }],
        icon: FolderOpen,
        keywords: ['flashcards', 'formula', 'revision', 'materials'],
      },
    ],
  },
  {
    id: 'students',
    label: 'Students',
    description: 'Accounts, support, and email.',
    icon: Users,
    items: [
      {
        to: '/admin/users',
        label: 'Students',
        kind: 'monitor',
        hint: 'Find accounts and manage access.',
        guide: 'Search for an account by name or email and open its profile to see everything about that student.',
        steps: ['Search by name or email.', 'Open the student’s profile.', 'Confirm you have the right account before changing anything.'],
        caution: 'Changing a role to Admin gives full control of this panel.',
        next: [{ label: 'Student plans', to: '/admin/user-subscriptions' }, { label: 'Attempts', to: '/admin/attempts' }],
        icon: Users,
        keywords: ['users', 'accounts', 'roles'],
      },
      {
        to: '/admin/support',
        label: 'Support inbox',
        kind: 'review',
        hint: 'Student questions waiting for a reply.',
        guide: 'Answer open tickets, oldest first, then mark them resolved.',
        steps: ['Open the oldest unanswered ticket.', 'Write a reply the student can act on.', 'Mark the ticket resolved.'],
        next: [{ label: 'Email delivery', to: '/admin/mail' }],
        icon: LifeBuoy,
        badge: 'open-inquiries',
        keywords: ['support', 'inbox', 'tickets', 'help'],
      },
      {
        to: '/admin/notifications',
        label: 'Notifications',
        kind: 'create',
        hint: 'Message one student or a group.',
        guide: 'Send an in-app notice, optionally with an email, and review what has been sent.',
        steps: ['Choose the audience.', 'Write a short title and message.', 'Send and check the sent list.'],
        caution: 'A group notification reaches every matching student at once.',
        next: [{ label: 'Email delivery', to: '/admin/mail' }],
        icon: Bell,
        keywords: ['notifications', 'broadcast', 'message', 'notice', 'push'],
      },
      {
        to: '/admin/mail',
        label: 'Email delivery',
        kind: 'monitor',
        hint: 'Sent, queued, and failed emails.',
        guide: 'Product emails are queued here and sent through Resend.',
        steps: ['Connect Resend on the Setup tab.', 'Check failed or bounced emails.', 'Retry failures or process the queue.'],
        next: [{ label: 'Email setup', to: '/admin/mail?tab=setup' }],
        icon: Mail,
        badge: 'failed-mail',
        keywords: ['email', 'outbox', 'resend', 'mail'],
      },
      {
        to: '/admin/users/deletions',
        label: 'Deletion requests',
        kind: 'review',
        hint: 'Students asking to delete their account.',
        guide: 'Confirm each request before deleting an account.',
        steps: ['Read the request and check the account email.', 'Complete or reject the request.'],
        caution: 'Deleting an account cannot be undone.',
        icon: UserMinus,
        badge: 'deletions',
        keywords: ['delete', 'gdpr', 'remove account'],
      },
    ],
  },
  {
    id: 'insights',
    label: 'Insights',
    description: 'Results, trends, and exam fairness.',
    icon: BarChart3,
    items: [
      {
        to: '/admin/analytics',
        label: 'Analytics',
        kind: 'monitor',
        hint: 'Usage trends over time.',
        guide: 'See how sign-ups, activity, and test completion change over time.',
        steps: ['Choose a date range.', 'Look for drops or gaps.', 'Open Attempts or Performance reports for detail.'],
        next: [{ label: 'Performance reports', to: '/admin/reports' }, { label: 'Attempts', to: '/admin/attempts' }],
        icon: BarChart3,
        keywords: ['analytics', 'charts', 'usage', 'trends'],
      },
      {
        to: '/admin/reports',
        label: 'Performance reports',
        kind: 'monitor',
        hint: 'Scores by subject and recent results.',
        guide: 'Find weak subjects and imbalances in question difficulty.',
        steps: ['Check the average score.', 'Find the weakest subject.', 'Add or fix content for that area.'],
        next: [{ label: 'Question bank', to: '/admin/questions' }],
        icon: PieChart,
        keywords: ['reports', 'performance', 'scores'],
      },
      {
        to: '/admin/practice',
        label: 'Practice and mastery',
        kind: 'monitor',
        hint: 'Daily practice, custom sets, and weak chapters.',
        guide: 'See what students practise and which chapters need better content.',
        steps: ['Choose a period.', 'Find the weakest and most chosen chapters.', 'Add notes or questions for those chapters.'],
        next: [{ label: 'Chapter notes', to: '/admin/content' }, { label: 'AI studio', to: '/admin/ai' }],
        icon: Target,
        keywords: ['practice', 'dpp', 'daily', 'mastery', 'belts', 'focus', 'study plan', 'downloads'],
      },
      {
        to: '/admin/attempts',
        label: 'Attempts',
        kind: 'monitor',
        hint: 'Every started and submitted test.',
        guide: 'Look up who took which test and what they scored.',
        steps: ['Search for a student or test.', 'Open an attempt to review its answers.'],
        next: [{ label: 'Proctoring', to: '/admin/proctoring' }],
        icon: ListChecks,
        keywords: ['attempts', 'scores', 'submissions'],
      },
      {
        to: '/admin/rankings',
        label: 'Rankings',
        kind: 'monitor',
        hint: 'Leaderboard positions.',
        guide: 'Rankings show students who opted in with a public handle.',
        steps: ['Review the latest ranks.', 'If a score looks wrong, check Attempts.'],
        next: [{ label: 'Moderate handles', to: '/admin/moderation' }, { label: 'Leaderboard settings', to: '/admin/settings/leaderboard' }],
        icon: Trophy,
        keywords: ['leaderboard', 'rank', 'top'],
      },
      {
        to: '/admin/moderation',
        label: 'Leaderboard moderation',
        kind: 'review',
        hint: 'Hide handles and block names.',
        guide: 'Keep public rankings clean by hiding unsuitable handles.',
        steps: ['Find the handle.', 'Hide it from the leaderboard.', 'Block names that should never be used.'],
        next: [{ label: 'Rankings', to: '/admin/rankings' }],
        icon: ShieldAlert,
        keywords: ['moderation', 'handles', 'blocklist', 'hide', 'abuse'],
      },
      {
        to: '/admin/test-feedback',
        label: 'Test feedback',
        kind: 'review',
        hint: 'What students said after a test.',
        guide: 'Use feedback to improve papers, timing, or unclear questions.',
        steps: ['Read recent comments.', 'Open the related test or question.', 'Fix the issue.'],
        next: [{ label: 'Mock tests', to: '/admin/mocks' }],
        icon: MessageSquareText,
        keywords: ['feedback', 'comments', 'ratings'],
      },
      {
        to: '/admin/proctoring',
        label: 'Proctoring',
        kind: 'monitor',
        hint: 'Fullscreen exits and watch events.',
        guide: 'Proctoring events are signals to investigate. They do not fail a student automatically.',
        steps: ['Open recent events.', 'Compare them with the attempt.'],
        next: [{ label: 'Integrity review', to: '/admin/integrity' }],
        icon: Eye,
        keywords: ['proctor', 'fullscreen', 'cheat'],
      },
      {
        to: '/admin/integrity',
        label: 'Integrity review',
        kind: 'review',
        hint: 'Decide on attempts that logged events.',
        guide: 'Review attempts with integrity events and record a decision. A penalty reduces a submitted score by 25%. Invalidating sets the score to 0.',
        steps: ['Open a flagged case.', 'Check the evidence.', 'Record your decision.'],
        next: [{ label: 'Watermarks', to: '/admin/settings/watermark' }],
        icon: ClipboardCheck,
        badge: 'integrity-review',
        keywords: ['integrity', 'flags', 'review'],
      },
    ],
  },
  {
    id: 'billing',
    label: 'Revenue',
    description: 'Plans, payments, and refunds.',
    icon: Wallet,
    items: [
      {
        to: '/admin/billing',
        label: 'Billing',
        kind: 'setup',
        hint: 'Sales overview and Razorpay setup.',
        guide: 'Connect Razorpay here and track sales.',
        steps: ['Connect Razorpay keys and webhook.', 'Check sales for this month.', 'Open Payments for a specific charge.'],
        next: [{ label: 'Plans and pricing', to: '/admin/subscriptions' }, { label: 'Payments', to: '/admin/transactions' }],
        icon: Wallet,
        keywords: ['billing', 'payments', 'razorpay', 'sales'],
      },
      {
        to: '/admin/subscriptions',
        label: 'Plans and pricing',
        kind: 'settings',
        hint: 'Plan names, prices, and limits.',
        guide: 'Plans control what students can buy and how much practice they get.',
        steps: ['Open the plan you want to change.', 'Set price, duration, and practice limits.', 'Save and check the public pricing page.'],
        next: [{ label: 'View pricing page', to: '/pricing' }, { label: 'Promo codes', to: '/admin/promo-codes' }],
        icon: CreditCard,
        keywords: ['plans', 'pricing', 'quota', 'subscription plans'],
      },
      {
        to: '/admin/user-subscriptions',
        label: 'Student plans',
        kind: 'monitor',
        hint: 'Who is on a paid plan and when it ends.',
        guide: 'See each student’s plan and which paid plans end soon.',
        steps: ['Filter for active or expiring plans.', 'Check the payment before changing access by hand.'],
        next: [{ label: 'Payments', to: '/admin/transactions' }],
        icon: UserCheck,
        badge: 'expiring-subscriptions',
        keywords: ['paid', 'expiry', 'premium', 'user subscriptions'],
      },
      {
        to: '/admin/transactions',
        label: 'Payments',
        kind: 'review',
        hint: 'Payment history, invoices, and refunds.',
        guide: 'Find a payment, download its invoice, or decide on a refund request.',
        steps: ['Search by email, invoice, or payment ID.', 'Open the payment to see details.', 'Approve or reject refund requests.'],
        caution: 'Refunds return money to the student.',
        next: [{ label: 'Payment issues', to: '/admin/reconciliation' }],
        icon: Receipt,
        badge: 'refunds',
        keywords: ['transactions', 'refunds', 'payments', 'invoice'],
      },
      {
        to: '/admin/reconciliation',
        label: 'Payment issues',
        kind: 'review',
        hint: 'Stuck or mismatched payments.',
        guide: 'Use this when a student paid but their plan did not update.',
        steps: ['Find the stuck payment.', 'Confirm it in the Razorpay dashboard.', 'Resolve only payments that match.'],
        caution: 'Only confirm payments that Razorpay shows as captured.',
        icon: Activity,
        badge: 'reconciliation',
        keywords: ['reconcile', 'reconciliation', 'mismatch', 'webhook'],
      },
      {
        to: '/admin/promo-codes',
        label: 'Promo codes',
        kind: 'create',
        hint: 'Discount codes and limits.',
        guide: 'Give each code an expiry date and a usage limit.',
        steps: ['Create the code, discount, and limit.', 'Share it with the intended students.', 'Turn it off when the offer ends.'],
        icon: Tag,
        keywords: ['promo', 'coupon', 'discount'],
      },
      {
        to: '/admin/referrals',
        label: 'Referrals',
        kind: 'monitor',
        hint: 'Invitations and referred revenue.',
        guide: 'See which students bring in others and how many become paying students.',
        steps: ['Check referred sign-ups and revenue.', 'Open a referrer to see their account.'],
        next: [{ label: 'Payments', to: '/admin/transactions' }],
        icon: Gift,
        keywords: ['referral', 'invite', 'growth'],
      },
    ],
  },
  {
    id: 'site',
    label: 'Website',
    description: 'What visitors see.',
    icon: Globe,
    items: [
      {
        to: '/admin/homepage',
        label: 'Homepage',
        kind: 'settings',
        hint: 'Landing page text and sections.',
        guide: 'Edit what visitors see first on the website.',
        steps: ['Update the section you want to change.', 'Save.', 'Open the website to check.'],
        next: [{ label: 'View website', to: '/' }],
        icon: LayoutTemplate,
        keywords: ['homepage', 'landing', 'hero'],
      },
      {
        to: '/admin/announcement',
        label: 'Announcement bar',
        kind: 'settings',
        hint: 'Banner at the top of the site.',
        guide: 'Show a short notice across the website.',
        steps: ['Write one clear sentence.', 'Turn the bar on.', 'Turn it off when it is out of date.'],
        icon: Megaphone,
        keywords: ['banner', 'notice', 'announcement'],
      },
      {
        to: '/admin/settings/site',
        label: 'Site details',
        kind: 'settings',
        hint: 'Contact, legal, invoice, and social details.',
        guide: 'These details appear on public pages and on invoices.',
        steps: ['Update contact, legal, or social details.', 'Save a draft.', 'Publish to make the changes live.'],
        next: [{ label: 'View contact page', to: '/contact' }],
        icon: Globe,
        keywords: ['site', 'contact', 'social', 'footer', 'gstin', 'invoice', 'site settings'],
      },
    ],
  },
  {
    id: 'system',
    label: 'Settings',
    description: 'Platform controls.',
    icon: Cog,
    items: [
      {
        to: '/admin/settings',
        label: 'Platform settings',
        kind: 'settings',
        hint: 'Feature switches, maintenance, and your account.',
        guide: 'Turn student features on or off and manage maintenance mode.',
        steps: ['Choose a tab.', 'Change one setting at a time.'],
        caution: 'Maintenance mode closes the site to students.',
        icon: Cog,
        keywords: ['settings', 'maintenance', 'platform', 'features'],
      },
      {
        to: '/admin/settings/leaderboard',
        label: 'Leaderboard settings',
        kind: 'settings',
        hint: 'Who appears on public rankings.',
        guide: 'Control whether the leaderboard is shown and who qualifies.',
        steps: ['Review the current rules.', 'Save your changes.'],
        next: [{ label: 'Rankings', to: '/admin/rankings' }],
        icon: Trophy,
        keywords: ['leaderboard', 'privacy', 'opt in'],
      },
      {
        to: '/admin/settings/watermark',
        label: 'Watermarks',
        kind: 'settings',
        hint: 'Student ID overlay during tests.',
        guide: 'Watermarks discourage sharing screenshots of tests.',
        steps: ['Set the overlay text and opacity.', 'Save and check it in a test.'],
        icon: Droplet,
        keywords: ['watermark', 'overlay', 'leak'],
      },
      {
        to: '/admin/audit',
        label: 'Audit log',
        kind: 'monitor',
        hint: 'Who changed what and when.',
        guide: 'Every recorded admin change is listed here with its before and after values.',
        steps: ['Search for an action or target.', 'Open an entry to see what changed.'],
        icon: History,
        keywords: ['audit', 'history', 'log', 'changes', 'activity'],
      },
      {
        to: '/admin/system',
        label: 'Database and system',
        kind: 'monitor',
        hint: 'Tables, functions, migrations, and jobs.',
        guide: 'Check that the database is up to date and inspect how data is stored and protected.',
        steps: ['Confirm migrations are up to date.', 'Check that background jobs succeeded.', 'Open a table to see its columns and access rules.'],
        next: [{ label: 'Migrations', to: '/admin/system?tab=migrations' }, { label: 'Background jobs', to: '/admin/system?tab=jobs' }],
        icon: Database,
        keywords: ['database', 'schema', 'tables', 'migrations', 'cron', 'jobs', 'storage', 'system', 'sql'],
      },
    ],
  },
];

export const ADMIN_NAV_ITEMS: AdminNavItem[] = ADMIN_NAV_GROUPS.flatMap((group) => group.items);

export interface AdminWorkflowStep {
  title: string;
  detail: string;
  to: string;
  /** Key into the live workflow status map. Steps without a key are manual. */
  check?: AdminWorkflowCheck;
}

export type AdminWorkflowCheck =
  | 'chapters' | 'questions' | 'review' | 'mocks' | 'premium' | 'series' | 'pyq'
  | 'ai' | 'payments' | 'mail' | 'mailDispatch' | 'invoice' | 'site' | 'schema';

export interface AdminWorkflow {
  id: string;
  title: string;
  summary: string;
  icon: LucideIcon;
  steps: AdminWorkflowStep[];
}

export const ADMIN_WORKFLOWS: AdminWorkflow[] = [
  {
    id: 'publish-test',
    title: 'Publish a mock test',
    summary: 'Go from syllabus to a live paper students can take.',
    icon: ClipboardList,
    steps: [
      { title: 'Set up syllabus', detail: 'Make sure the chapters exist.', to: '/admin/topics', check: 'chapters' },
      { title: 'Add questions', detail: 'Import a file or generate drafts with AI.', to: '/admin/questions/import', check: 'questions' },
      { title: 'Review questions', detail: 'Publish the questions waiting for review.', to: '/admin/questions?status=REVIEW', check: 'review' },
      { title: 'Build the paper', detail: 'Create a mock test and add questions.', to: '/admin/mocks', check: 'mocks' },
      { title: 'Set exam rules', detail: 'Check timing, marks, and free or premium access.', to: '/admin/exam-settings' },
      { title: 'Group into a series', detail: 'Optionally add the paper to a test series.', to: '/admin/test-series', check: 'series' },
    ],
  },
  {
    id: 'take-payments',
    title: 'Start taking payments',
    summary: 'Connect Razorpay and put paid plans on sale.',
    icon: Wallet,
    steps: [
      { title: 'Connect Razorpay', detail: 'Save the API keys and webhook secret.', to: '/admin/billing?tab=setup', check: 'payments' },
      { title: 'Check plans', detail: 'Confirm prices and practice limits.', to: '/admin/subscriptions' },
      { title: 'Add invoice details', detail: 'Set the legal name and GSTIN shown on invoices.', to: '/admin/settings/site', check: 'invoice' },
      { title: 'Publish premium tests', detail: 'Give paid students premium papers.', to: '/admin/exam-settings', check: 'premium' },
      { title: 'Watch payments', detail: 'Review payments and refund requests.', to: '/admin/transactions' },
    ],
  },
  {
    id: 'email',
    title: 'Turn on email',
    summary: 'Send receipts, support replies, and reminders.',
    icon: Mail,
    steps: [
      { title: 'Connect Resend', detail: 'Save the Resend API key and sender address.', to: '/admin/mail?tab=setup', check: 'mail' },
      { title: 'Enable automatic sending', detail: 'Save a dispatch secret so the queue sends itself.', to: '/admin/mail?tab=setup', check: 'mailDispatch' },
      { title: 'Process the queue', detail: 'Send waiting emails and retry failures.', to: '/admin/mail' },
    ],
  },
  {
    id: 'ai-content',
    title: 'Create questions with AI',
    summary: 'Generate drafts and turn them into a live test.',
    icon: Sparkles,
    steps: [
      { title: 'Connect LiteLLM', detail: 'Choose the AI model.', to: '/admin/ai?tab=provider', check: 'ai' },
      { title: 'Generate drafts', detail: 'Pick chapters and difficulty.', to: '/admin/ai' },
      { title: 'Review drafts', detail: 'Approve or reject each AI question.', to: '/admin/questions?status=REVIEW&source=AI_GENERATED' },
      { title: 'Publish the test', detail: 'Publish the draft mock test.', to: '/admin/mocks?status=DRAFT' },
    ],
  },
  {
    id: 'help-student',
    title: 'Help a student',
    summary: 'Resolve a support, payment, or scoring problem.',
    icon: LifeBuoy,
    steps: [
      { title: 'Read the ticket', detail: 'Open the support inbox.', to: '/admin/support' },
      { title: 'Find the account', detail: 'Open the student’s profile to see plans, payments, and scores.', to: '/admin/users' },
      { title: 'Check payment or score', detail: 'Review payments or attempts.', to: '/admin/reconciliation' },
      { title: 'Reply and close', detail: 'Answer the student and resolve the ticket.', to: '/admin/support' },
    ],
  },
  {
    id: 'fair-exam',
    title: 'Keep exams fair',
    summary: 'Watch for leaks and suspicious attempts.',
    icon: ShieldCheck,
    steps: [
      { title: 'Turn on watermarks', detail: 'Overlay the student ID during tests.', to: '/admin/settings/watermark' },
      { title: 'Watch proctoring', detail: 'Review fullscreen exits and events.', to: '/admin/proctoring' },
      { title: 'Decide on flags', detail: 'Record an integrity decision.', to: '/admin/integrity' },
    ],
  },
  {
    id: 'website',
    title: 'Update the website',
    summary: 'Change what visitors see.',
    icon: Globe,
    steps: [
      { title: 'Site details', detail: 'Contact, legal, and social links.', to: '/admin/settings/site', check: 'site' },
      { title: 'Homepage', detail: 'Edit landing page content.', to: '/admin/homepage' },
      { title: 'Announcement', detail: 'Post a short notice.', to: '/admin/announcement' },
      { title: 'PYQ library', detail: 'Publish previous-year papers.', to: '/admin/pyq', check: 'pyq' },
    ],
  },
  {
    id: 'platform-health',
    title: 'Check platform health',
    summary: 'Make sure the database, jobs, and email are working.',
    icon: Database,
    steps: [
      { title: 'Database updates', detail: 'Confirm every migration is applied.', to: '/admin/system?tab=migrations', check: 'schema' },
      { title: 'Background jobs', detail: 'Check that scheduled jobs succeeded.', to: '/admin/system?tab=jobs' },
      { title: 'Email delivery', detail: 'Retry failed emails.', to: '/admin/mail' },
      { title: 'Payment issues', detail: 'Resolve stuck payments.', to: '/admin/reconciliation' },
      { title: 'Audit log', detail: 'Review recent admin changes.', to: '/admin/audit' },
    ],
  },
  {
    id: 'engage-students',
    title: 'Engage students',
    summary: 'Find learning gaps and reach out to students.',
    icon: Bell,
    steps: [
      { title: 'Review practice', detail: 'Find weak chapters and popular topics.', to: '/admin/practice' },
      { title: 'Fill content gaps', detail: 'Add revision notes for weak chapters.', to: '/admin/content' },
      { title: 'Notify students', detail: 'Send a notice to the right group.', to: '/admin/notifications' },
      { title: 'Moderate rankings', detail: 'Hide unsuitable leaderboard handles.', to: '/admin/moderation' },
      { title: 'Track referrals', detail: 'See who is inviting new students.', to: '/admin/referrals' },
    ],
  },
];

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

export function workflowForPath(
  pathname: string,
  preferred?: string | null,
  preferredStep?: number | null,
  search = '',
): { workflow: AdminWorkflow; index: number } | undefined {
  const item = matchAdminNavItem(pathname);
  if (!item) return undefined;
  const ordered = preferred
    ? [...ADMIN_WORKFLOWS].sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred))
    : ADMIN_WORKFLOWS;
  for (const workflow of ordered) {
    const onPage = (step: AdminWorkflowStep | undefined) => step?.to.split('?')[0] === item.to;
    if (workflow.id === preferred && preferredStep != null && onPage(workflow.steps[preferredStep])) {
      return { workflow, index: preferredStep };
    }
    const exact = workflow.steps.findIndex((step) => step.to === `${item.to}${search}`);
    const index = exact >= 0 ? exact : workflow.steps.findIndex(onPage);
    if (index >= 0) return { workflow, index };
  }
  return undefined;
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
