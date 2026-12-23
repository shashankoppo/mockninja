import { slugifyPaper, type PyqExamCode, type PyqLanguage, type PyqSubjectScope } from '@/lib/pyq';

export interface ParsedPyqFile {
  exam_code: PyqExamCode;
  year: number;
  session_label: string | null;
  shift_label: string | null;
  paper_code: string | null;
  language: PyqLanguage;
  subject_scope: PyqSubjectScope;
  title: string;
  slug: string;
}

function currentYear() {
  return new Date().getFullYear();
}

export function parsePyqFileName(fileName: string): ParsedPyqFile {
  const raw = fileName.replace(/\.[^.]+$/, '');
  const text = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();

  const yearMatch = lower.match(/\b(19[7-9]\d|20\d{2})\b/);
  const year = yearMatch ? Number(yearMatch[1]) : currentYear();

  let exam_code: PyqExamCode = 'JEE_MAIN';
  if (/\b(jee\s*advanced|jee\s*adv|advanced)\b/.test(lower)) exam_code = 'JEE_ADVANCED';
  else if (/\baieee\b/.test(lower)) exam_code = 'AIEEE';
  else if (/\b(iit\s*jee|iitjee|iit)\b/.test(lower) && year <= 2012) exam_code = 'IIT_JEE';
  else if (/\b(jee\s*main|main)\b/.test(lower)) exam_code = 'JEE_MAIN';
  else if (year <= 2012 && year >= 2002) exam_code = 'AIEEE';
  else if (year < 2002) exam_code = 'IIT_JEE';

  const sessionMatch = lower.match(/\b(?:session|s)\s*([12])\b/);
  const session_label = sessionMatch ? `Session ${sessionMatch[1]}` : null;

  let shift_label: string | null = null;
  const shiftMatch = lower.match(/\bshift\s*([12])\b/);
  if (shiftMatch) shift_label = `Shift ${shiftMatch[1]}`;
  else if (/\bmorning\b/.test(lower)) shift_label = 'Morning';
  else if (/\bevening\b/.test(lower)) shift_label = 'Evening';

  const paperMatch = lower.match(/\bpaper\s*([12])\b/);
  const paper_code = paperMatch ? `Paper ${paperMatch[1]}` : null;

  let language: PyqLanguage = 'EN';
  if (/\b(hindi|hi)\b/.test(lower) && /\b(english|en|bilingual)\b/.test(lower)) language = 'EN_HI';
  else if (/\b(hindi|hi)\b/.test(lower)) language = 'HI';

  let subject_scope: PyqSubjectScope = 'FULL';
  if (/\bphysics\b/.test(lower) && !/\bchemistry\b/.test(lower) && !/\bmath/.test(lower)) subject_scope = 'PHYSICS';
  else if (/\bchemistry\b/.test(lower) && !/\bphysics\b/.test(lower) && !/\bmath/.test(lower)) subject_scope = 'CHEMISTRY';
  else if (/\bmath/.test(lower) && !/\bphysics\b/.test(lower) && !/\bchemistry\b/.test(lower)) subject_scope = 'MATHEMATICS';

  const examLabel = exam_code === 'JEE_MAIN' ? 'JEE Main'
    : exam_code === 'JEE_ADVANCED' ? 'JEE Advanced'
    : exam_code === 'AIEEE' ? 'AIEEE'
    : 'IIT-JEE';

  const title = [examLabel, year, session_label, shift_label, paper_code, language === 'HI' ? 'Hindi' : null]
    .filter(Boolean)
    .join(' · ');

  return {
    exam_code,
    year,
    session_label,
    shift_label,
    paper_code,
    language,
    subject_scope,
    title,
    slug: slugifyPaper({ exam_code, year, session_label, shift_label, paper_code, language, subject_scope }),
  };
}
