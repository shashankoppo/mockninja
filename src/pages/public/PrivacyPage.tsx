import { Link } from 'react-router-dom';
import { PublicLayout } from '@/layouts/PublicLayout';
import { DEFAULT_SUPPORT_EMAIL, useSupportEmail } from '@/lib/site-settings';

function buildSections(supportEmail: string): { title: string; body: string[] }[] {
  return [
    {
      title: '1. Who we are',
      body: [
        'Mock Ninja (“we”, “us”) is an independent JEE practice platform operated for educational use. This Privacy Policy explains what personal data we collect, why we use it, and the choices you have.',
        'Mock Ninja is secured by ELSxGlobal, technical partner of Mock Ninja and a division of Evolucentsphere Private Limited.',
      ],
    },
    {
      title: '2. Data we collect',
      body: [
        'Account data: name, email, phone (if provided), birth year, role, referral codes, and profile preferences you enter during signup or settings.',
        'Learning data: mock attempts, answers, scores, time spent, bookmarks, mastery scores, study-plan activity, and feedback you choose to submit.',
        'Billing data: plan selection, invoice records, and payment status. Card details are handled by our payment gateway; we do not store full card numbers.',
        'Technical data: device/browser type, IP address, authentication session identifiers, and basic security or integrity events needed to protect exams and accounts.',
      ],
    },
    {
      title: '3. Why we use your data',
      body: [
        'To create and secure your account, verify email when required, and provide guardian consent flows for eligible students.',
        'To deliver practice tests, grading, analytics, leaderboards (only if you opt in), AI DPP generation within plan limits, and support.',
        'To process payments, show invoices, handle refund requests, and prevent fraud or abuse.',
        'To improve the product using aggregated or de-identified usage patterns and the feedback you submit.',
      ],
    },
    {
      title: '4. AI-generated content',
      body: [
        'Some practice questions may be drafted with AI tools. Admin-published items are reviewed before they enter the public bank. Private student AI DPPs stay on your account and are not added to the public catalog by default.',
        'Prompts sent to AI providers include the chapter topics and generation settings needed to create questions. Do not paste unrelated personal information into generation titles or free-text fields.',
      ],
    },
    {
      title: '5. Sharing',
      body: [
        'We share data with processors that help us run the service (hosting, database, email, payment gateway, and AI providers) under contractual safeguards.',
        'We do not sell your personal data. We may disclose information if required by law or to protect the platform, students, or our rights.',
        'Leaderboards and share cards only show what you choose to make visible.',
      ],
    },
    {
      title: '6. Retention',
      body: [
        'We keep account and learning records while your account is active and for a reasonable period afterward for security, billing, and legal compliance.',
        'You may request account deletion. Some records (for example invoices or security logs) may be retained where the law requires.',
      ],
    },
    {
      title: '7. Your rights',
      body: [
        'You can update profile details in Settings, download or request a copy of your data where available, and ask us to correct inaccurate information.',
        'You can request deletion of your account from the product flows provided or by contacting support.',
        'You can opt out of leaderboards and optional notifications in Settings.',
      ],
    },
    {
      title: '8. Children and guardians',
      body: [
        'Students under 18 may need guardian consent for certain features. Guardians should contact us if they believe an account was created without appropriate consent.',
      ],
    },
    {
      title: '9. Security',
      body: [
        'We use access controls, encrypted transport, and server-side grading to protect exam integrity. No online service is perfectly secure; please keep your password private and tell us about suspected misuse.',
      ],
    },
    {
      title: '10. Changes',
      body: [
        'We may update this policy. The date below shows the latest revision. Continued use after a change means you accept the updated policy.',
      ],
    },
    {
      title: '11. Contact',
      body: [
        `Questions about privacy: ${supportEmail}. You can also reach us via the Contact page.`,
      ],
    },
  ];
}

export function PrivacyPage() {
  const { data: supportEmail = DEFAULT_SUPPORT_EMAIL } = useSupportEmail();
  const sections = buildSections(supportEmail);

  return (
    <PublicLayout>
      <div className="container-app py-12 sm:py-16">
        <div className="mx-auto max-w-3xl space-y-8">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[.18em] text-govt-300">Legal</p>
            <h1 className="mt-3 text-3xl font-bold text-navy-900 govt-heading sm:text-4xl">Privacy Policy</h1>
            <p className="mt-2 text-sm text-navy-500">Last updated: 22 December 2026</p>
            <p className="mt-4 text-navy-400">
              This policy works together with our{' '}
              <Link to="/terms" className="font-semibold text-govt-300 underline">Terms of Use</Link>.
            </p>
          </div>
          {sections.map((section) => (
            <section key={section.title} className="space-y-3">
              <h2 className="text-lg font-semibold text-navy-900">{section.title}</h2>
              {section.body.map((paragraph) => (
                <p key={paragraph} className="text-sm leading-relaxed text-navy-400">{paragraph}</p>
              ))}
            </section>
          ))}
        </div>
      </div>
    </PublicLayout>
  );
}
