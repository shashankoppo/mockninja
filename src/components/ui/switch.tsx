import { cn } from '@/lib/utils';

interface SwitchProps {
  checked: boolean;
  onClick: () => void;
  disabled?: boolean;
  label: string;
  tone?: 'emerald' | 'amber';
}

export function Switch({ checked, onClick, disabled, label, tone = 'emerald' }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-govt-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0e15]',
        'disabled:cursor-not-allowed disabled:opacity-60',
        checked
          ? tone === 'amber' ? 'bg-amber-500' : 'bg-emerald-500'
          : 'bg-white/20',
      )}
    >
      <span
        className={cn(
          'pointer-events-none block h-6 w-6 rounded-full bg-white shadow-sm transition-transform duration-200',
          checked ? 'translate-x-5' : 'translate-x-0',
        )}
      />
    </button>
  );
}
