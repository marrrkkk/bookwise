'use client';

import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Toast (05-components §4.9 + §10): ONE visible at a time — a second
// show() REPLACES the first (no queue). success/info/warning
// auto-dismiss at 5s; danger persists until dismissed (a danger the
// user must act on keeps the failure visible, §10 banner rule).
// Position: bottom-centre on mobile (above the safe area),
// bottom-left at md+ — the geometry lives on the viewport below.
// Never the only confirmation of a booking, payment, or
// cancellation (§4.9): callers pair it with durable UI state.
// Mount <ToastProvider> once in the shell layout; call useToast().

export type ToastVariant = 'info' | 'success' | 'warning' | 'danger';

export interface ToastOptions {
  variant?: ToastVariant;
  title?: ReactNode;
  message: ReactNode;
}

interface ToastState extends ToastOptions {
  id: number;
}

type ShowToast = (options: ToastOptions) => void;

const ToastContext = createContext<ShowToast | null>(null);

const AUTO_DISMISS_MS = 5000;

const variantIcons: Record<ToastVariant, ReactNode> = {
  info: (
    <Info aria-hidden="true" size={16} strokeWidth={1.75} className="h-4 w-4" />
  ),
  success: (
    <CircleCheck
      aria-hidden="true"
      size={16}
      strokeWidth={1.75}
      className="h-4 w-4"
    />
  ),
  warning: (
    <TriangleAlert
      aria-hidden="true"
      size={16}
      strokeWidth={1.75}
      className="h-4 w-4"
    />
  ),
  danger: (
    <CircleAlert
      aria-hidden="true"
      size={16}
      strokeWidth={1.75}
      className="h-4 w-4"
    />
  ),
};

const variantClasses: Record<ToastVariant, string> = {
  info: 'border-info-border bg-info-subtle text-info-text',
  success: 'border-success-border bg-success-subtle text-success-text',
  warning: 'border-warning-border bg-warning-subtle text-warning-text',
  danger: 'border-danger-border bg-danger-subtle text-danger-text',
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const counter = useRef(0);

  const show = useCallback<ShowToast>((options) => {
    counter.current += 1;
    setToast({
      ...options,
      variant: options.variant ?? 'info',
      id: counter.current,
    });
  }, []);

  const dismiss = useCallback(() => setToast(null), []);

  useEffect(() => {
    if (!toast || toast.variant === 'danger') {
      return;
    }
    const timer = setTimeout(() => setToast(null), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast ? (
        <div
          key={toast.id}
          role={toast.variant === 'danger' ? 'alert' : 'status'}
          style={{
            width: 'calc(100vw - var(--space-8))',
            bottom: 'calc(var(--space-4) + env(safe-area-inset-bottom))',
          }}
          className={cn(
            'fixed left-1/2 z-50 flex max-w-100 -translate-x-1/2 items-start gap-2 rounded-md border px-3 py-2 shadow-md md:left-4 md:translate-x-0',
            variantClasses[toast.variant ?? 'info'],
          )}
        >
          <span aria-hidden="true" className="mt-0.5 shrink-0">
            {variantIcons[toast.variant ?? 'info']}
          </span>
          <div className="min-w-0 flex-1 text-sm">
            {toast.title ? <p className="font-medium">{toast.title}</p> : null}
            {toast.message}
          </div>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={dismiss}
            className={cn(
              '-mr-2 -mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm',
              focusRing,
            )}
          >
            <X
              aria-hidden="true"
              size={16}
              strokeWidth={1.75}
              className="h-4 w-4"
            />
          </button>
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ShowToast {
  const show = useContext(ToastContext);
  if (!show) {
    throw new Error('useToast must be used inside <ToastProvider>.');
  }
  return show;
}
