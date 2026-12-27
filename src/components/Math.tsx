import { useEffect, useRef } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

export interface MathProps {
  children: string;
  display?: boolean;
  className?: string;
}

const MATH_SPLIT = /(\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/g;

function containsMathSyntax(value: string): boolean {
  return /\\(?:[a-zA-Z]+|[,.;!{}()[\]\\])|\^|_|\$|\b(?:frac|sqrt|sum|int|lim|sin|cos|tan|log|ln)\b/.test(value);
}

function stripMathDelimiters(value: string): { tex: string; display: boolean } {
  if (value.startsWith('$$') && value.endsWith('$$')) return { tex: value.slice(2, -2), display: true };
  if (value.startsWith('\\[') && value.endsWith('\\]')) return { tex: value.slice(2, -2), display: true };
  if (value.startsWith('\\(') && value.endsWith('\\)')) return { tex: value.slice(2, -2), display: false };
  if (value.startsWith('$') && value.endsWith('$')) return { tex: value.slice(1, -1), display: false };
  return { tex: value, display: false };
}

function renderKatex(target: HTMLElement, tex: string, display: boolean) {
  try {
    katex.render(tex, target, {
      displayMode: display,
      throwOnError: true,
      output: 'html',
      strict: false,
    });
  } catch {
    target.textContent = tex;
    target.classList.add('text-error', 'text-sm');
  }
}

export function Math({ children, display = false, className }: MathProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const plainText = !containsMathSyntax(children);
  MATH_SPLIT.lastIndex = 0;
  const mixed = MATH_SPLIT.test(children);
  MATH_SPLIT.lastIndex = 0;

  useEffect(() => {
    if (!ref.current || plainText) return;
    if (!mixed) {
      renderKatex(ref.current, children, display);
      return;
    }
    const host = ref.current;
    host.replaceChildren();
    const parts = children.split(MATH_SPLIT);
    for (const part of parts) {
      if (!part) continue;
      MATH_SPLIT.lastIndex = 0;
      if (MATH_SPLIT.test(part)) {
        MATH_SPLIT.lastIndex = 0;
        const node = document.createElement(display ? 'div' : 'span');
        const parsed = stripMathDelimiters(part);
        renderKatex(node, parsed.tex, display || parsed.display);
        host.appendChild(node);
      } else {
        host.appendChild(document.createTextNode(part));
      }
    }
  }, [children, display, mixed, plainText]);

  if (plainText) {
    return (
      <span className={className} role={display ? 'math' : undefined}>
        {children}
      </span>
    );
  }

  return (
    <span
      ref={ref}
      className={className}
      aria-label={children}
      role={display ? 'math' : undefined}
    />
  );
}
