import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

const faqItems: { question: string; answer: ReactNode }[] = [
  {
    question: 'Can I switch plans later?',
    answer: 'Yes. Upgrade or renew from checkout. Returning to Free keeps paid features until the current paid period ends.',
  },
  {
    question: 'What payment methods are supported?',
    answer: 'UPI, credit/debit cards, and net banking through Razorpay. Checkout is a one-time payment for the selected period.',
  },
  {
    question: 'Does the plan renew automatically?',
    answer: 'No. Card details are not stored for automatic charges. Renew from Billing or Plans before the expiry date to keep paid privileges.',
  },
  {
    question: 'Are DPPs limited on Free?',
    answer: 'Yes. Free includes the daily practice set, 5 question-bank DPPs each month, and 2 AI DPPs each month. Pro raises those allowances, and Elite includes unlimited question-bank DPPs.',
  },
  {
    question: 'Can I request a refund?',
    answer: 'Yes. Submit a refund request from the Billing page and our team will review it.',
  },
];

export function PlanFaq() {
  return (
    <section aria-labelledby="subscription-faq" className="mx-auto max-w-3xl">
      <h2 id="subscription-faq" className="mb-4 text-lg font-semibold text-white">Frequently asked questions</h2>
      <div className="space-y-3">
        {faqItems.map((item) => (
          <details
            key={item.question}
            className="group rounded-xl border border-white/10 bg-white/5 px-5 py-4 transition-colors open:bg-white/[0.07]"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-medium text-white marker:hidden">
              {item.question}
              <ChevronDown className="h-4 w-4 shrink-0 text-navy-300 transition-transform duration-200 group-open:rotate-180" aria-hidden />
            </summary>
            <div className="mt-3 text-sm leading-relaxed text-navy-300">{item.answer}</div>
          </details>
        ))}
      </div>
    </section>
  );
}
