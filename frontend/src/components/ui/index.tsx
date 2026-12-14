import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

/* -------------------------------------------------------------------------- */
/* Button                                                                     */
/* -------------------------------------------------------------------------- */

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}: ButtonProps) {
  const sizeClass = size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm';
  const variantClass =
    variant === 'primary'
      ? 'bg-[var(--c-accent)] hover:bg-[var(--c-accent-hover)] text-white border border-transparent shadow-[var(--shadow-xs)]'
      : variant === 'danger'
        ? 'bg-[var(--c-danger)] hover:bg-[var(--c-danger-hover)] text-white border border-transparent shadow-[var(--shadow-xs)]'
        : variant === 'secondary'
          ? 'bg-[var(--c-surface)] hover:bg-[var(--c-surface-alt)] text-[var(--c-ink)] border border-[var(--c-line-control)]'
          : 'bg-transparent hover:bg-[var(--c-surface-alt)] text-[var(--c-ink-2)] border border-transparent';

  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1.5 rounded-[var(--r-md)] font-semibold transition focus:outline-none focus:ring-2 focus:ring-[var(--c-accent)] focus:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap ${sizeClass} ${variantClass} ${className}`}
      {...props}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Form Controls (Input / Textarea / Select) — bordes >= 3.0:1                */
/* -------------------------------------------------------------------------- */

const CONTROL_BASE =
  'w-full rounded-[var(--r-md)] border border-[var(--c-line-control)] bg-[var(--c-surface)] px-3 py-2 text-sm text-[var(--c-ink)] placeholder:text-[var(--c-ink-3)] transition focus:outline-none focus:border-[var(--c-accent)] focus:ring-2 focus:ring-[var(--c-accent-soft)] disabled:bg-[var(--c-surface-alt)] disabled:opacity-70';

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${CONTROL_BASE} ${className}`} {...props} />;
}

export function Textarea({
  className = '',
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${CONTROL_BASE} ${className}`} {...props} />;
}

export function Select({ className = '', ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`${CONTROL_BASE} cursor-pointer ${className}`} {...props} />;
}

/* -------------------------------------------------------------------------- */
/* Pill / Badge                                                               */
/* -------------------------------------------------------------------------- */

export type PillTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

export function Pill({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: PillTone;
  children: ReactNode;
  className?: string;
}) {
  const toneClass: Record<PillTone, string> = {
    neutral: 'bg-[var(--c-surface-alt)] text-[var(--c-ink-2)] border-[var(--c-line)]',
    info: 'bg-[var(--c-info-soft)] text-[var(--c-info)] border-transparent',
    success: 'bg-[var(--c-success-soft)] text-[var(--c-success)] border-transparent',
    warning: 'bg-[var(--c-warning-soft)] text-[var(--c-warning)] border-transparent',
    danger: 'bg-[var(--c-danger-soft)] text-[var(--c-danger)] border-transparent',
    accent: 'bg-[var(--c-accent-soft)] text-[var(--c-accent-ink)] border-transparent',
  };

  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-[var(--r-pill)] border text-xs font-semibold whitespace-nowrap ${toneClass[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* KpiCard                                                                    */
/* -------------------------------------------------------------------------- */

export function KpiCard({
  label,
  value,
  hint,
  active = false,
  highlight = false,
  onClick,
}: {
  label: string;
  value: number | string;
  hint?: string;
  active?: boolean;
  highlight?: boolean;
  onClick?: () => void;
}) {
  const baseBorder = highlight
    ? 'border-[var(--c-warning)] bg-[var(--c-warning-soft)]/50'
    : active
      ? 'border-[var(--c-accent)] bg-[var(--c-accent-soft)]/40'
      : 'border-[var(--c-line)] bg-[var(--c-surface)]';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left rounded-[var(--r-lg)] border p-4 shadow-[var(--shadow-xs)] transition hover:border-[var(--c-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--c-accent)] ${baseBorder}`}
    >
      <p
        className={`text-sm font-semibold ${
          highlight ? 'text-[var(--c-warning)]' : 'text-[var(--c-ink-2)]'
        }`}
      >
        {label}
      </p>
      <p
        className={`mt-1 text-2xl font-bold tabular-nums ${
          highlight ? 'text-[var(--c-warning)]' : 'text-[var(--c-ink)]'
        }`}
      >
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-[var(--c-ink-3)]">{hint}</p>}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* ActionMenu (Menú ••• con etiquetas claras y acciones destructivas)         */
/* -------------------------------------------------------------------------- */

export interface ActionMenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
}

export function ActionMenu({
  items,
  ariaLabel = 'Más acciones',
}: {
  items: ActionMenuItem[];
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="inline-flex items-center justify-center h-8 w-8 rounded-[var(--r-md)] border border-[var(--c-line-control)] bg-[var(--c-surface)] text-[var(--c-ink-2)] hover:bg-[var(--c-surface-alt)] font-bold tracking-widest text-xs focus:outline-none focus:ring-2 focus:ring-[var(--c-accent)]"
      >
        •••
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-1.5 min-w-[210px] rounded-[var(--r-md)] border border-[var(--c-line)] bg-[var(--c-surface)] py-1 shadow-[var(--shadow-md)] z-30"
        >
          {items.map((item) => (
            <div key={item.label}>
              {item.dividerBefore && <div className="my-1 border-t border-[var(--c-line)]" />}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  item.onClick();
                }}
                className={`w-full text-left px-3.5 py-2 text-xs font-medium transition disabled:opacity-50 ${
                  item.danger
                    ? 'text-[var(--c-danger)] hover:bg-[var(--c-danger-soft)]'
                    : 'text-[var(--c-ink)] hover:bg-[var(--c-surface-alt)]'
                }`}
              >
                {item.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Estados obligatorios: EmptyState / ErrorBanner / SkeletonBlock / Toast     */
/* -------------------------------------------------------------------------- */

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-6">
      <p className="text-sm font-semibold text-[var(--c-ink)]">{title}</p>
      <p className="mt-1 text-xs text-[var(--c-ink-3)] max-w-sm">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-md)] border border-[var(--c-danger)]/40 bg-[var(--c-danger-soft)] px-4 py-3 text-xs text-[var(--c-danger)]"
    >
      <span className="font-medium">{message}</span>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Reintentar
        </Button>
      )}
    </div>
  );
}

export function SkeletonBlock({ className = 'h-4 w-full' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-[var(--r-sm)] bg-[var(--c-surface-alt)] ${className}`}
    />
  );
}

export function Toast({
  message,
  tone = 'success',
  onClose,
}: {
  message: string;
  tone?: 'success' | 'danger';
  onClose: () => void;
}) {
  useEffect(() => {
    const id = setTimeout(onClose, 3500);
    return () => clearTimeout(id);
  }, [message, onClose]);

  const cls =
    tone === 'danger'
      ? 'bg-[var(--c-danger)] text-white'
      : 'bg-[var(--c-accent)] text-white';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-[var(--r-md)] px-4 py-2.5 text-xs font-semibold shadow-[var(--shadow-md)] ${cls}`}
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar aviso"
        className="opacity-80 hover:opacity-100 font-bold"
      >
        ✕
      </button>
    </div>
  );
}
