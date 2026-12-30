export function sanitizePublicClaim(text: string): string {
  let next = text;
  next = next.replace(/42[-\s]?years?( of)?/gi, 'published');
  next = next.replace(/early access to new features/gi, '');
  next = next.replace(/unlimited mock tests/gi, 'published mock tests');
  next = next.replace(/3 mock tests/gi, 'published free mock tests');
  next = next.replace(/1 mock tests?/gi, 'published free mock tests');
  next = next.replace(/unpaid full PYQ access/gi, 'viewing published papers');
  next = next.replace(/full-length proctored mocks are available on a paid plan/gi, 'premium mock papers are available on a paid plan');
  next = next.replace(/previous year papers without paying/gi, 'published previous-year papers on the site without paying');
  next = next.replace(/previous-year paper downloads/gi, 'previous-year paper downloads when papers are published');
  return next;
}

export function sanitizeFaqItems<T extends { question: string; answer: string }>(items: T[]): T[] {
  return items.map((item) => ({
    ...item,
    question: sanitizePublicClaim(item.question),
    answer: sanitizePublicClaim(item.answer),
  }));
}

export const HONEST_PYQ_COPY =
  'Published previous-year papers appear here after they are added to the library. Viewing a published paper stays open. Downloading the PDF is available on paid plans.';
