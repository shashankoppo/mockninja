import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ErrorStateProps {
  title?: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

export function ErrorState({ title = 'Something went wrong', description, action, className }: ErrorStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-xl border border-red-400/40 bg-red-500/10 px-6 py-12 text-center', className)}>
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-500/20 text-red-200">
        <AlertTriangle className="h-6 w-6" aria-hidden />
      </div>
      <h3 className="text-base font-semibold text-red-100">{title}</h3>
      {description && <p className="mt-1 max-w-lg text-sm text-red-100/80">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
