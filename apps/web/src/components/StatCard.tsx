import { clsx } from 'clsx';
import type { ReactNode } from 'react';

export function StatCard({
  label,
  value,
  tone = 'neutral',
  icon,
  hint,
}: {
  label: string;
  value: ReactNode;
  tone?: 'neutral' | 'good' | 'bad' | 'warn';
  icon?: ReactNode;
  hint?: string;
}) {
  const toneCls = {
    neutral: 'text-ink',
    good: 'text-good',
    bad: 'text-bad',
    warn: 'text-warn',
  }[tone];
  return (
    <div className="card px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] uppercase tracking-wide text-muted font-medium">{label}</span>
        {icon && <span className="text-muted">{icon}</span>}
      </div>
      <div className={clsx('mt-1 text-xl font-bold tabular-nums', toneCls)}>{value}</div>
      {hint && <div className="text-[11px] text-muted mt-0.5">{hint}</div>}
    </div>
  );
}
