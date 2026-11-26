import { clsx } from 'clsx';

const MAP: Record<string, { label: string; cls: string }> = {
  info: { label: 'Info', cls: 'bg-info/15 text-info' },
  warning: { label: 'Atencao', cls: 'bg-warn/15 text-warn' },
  high: { label: 'Alta', cls: 'bg-orange-500/15 text-orange-400' },
  critical: { label: 'Critico', cls: 'bg-bad/15 text-bad' },
};

export function SeverityBadge({ severity }: { severity: string }) {
  const m = MAP[severity] ?? { label: severity, cls: 'bg-border text-soft' };
  return <span className={clsx('chip', m.cls)}>{m.label}</span>;
}

const STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: 'Aberto', cls: 'bg-info/15 text-info' },
  ack: { label: 'Reconhecido', cls: 'bg-warn/15 text-warn' },
  resolved: { label: 'Resolvido', cls: 'bg-good/15 text-good' },
};

export function StatusBadge({ status }: { status: string }) {
  const m = STATUS[status] ?? { label: status, cls: 'bg-border text-soft' };
  return <span className={clsx('chip', m.cls)}>{m.label}</span>;
}
