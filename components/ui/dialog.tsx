'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import {
  forwardRef,
  useRef,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react';
import { Button } from './button';
import { cn } from './cn';
import { focusRing } from './focus';

// Dialog (05-components §4.1): Radix Dialog, sizes sm/md/lg, token
// styled (radius-xl per 04 §6, shadow-lg + border-subtle per 04 §7,
// scrim bg-scrim). Esc / outside-pointer close and focus trapping +
// return-focus-to-invoker are Radix-inherent (07 SC 2.1.2/2.4.3).
// Compound parts mirror the Radix API; ConfirmDialog is the
// §4.1 confirm variant (consequence body slot, one primary).
// Initial focus: the LEAST destructive action (Cancel) — Radix calls
// onOpenAutoFocus; we preventDefault and focus the cancel button
// ref instead of an `autoFocus` attribute (jsx-a11y/no-autofocus).
// Callers composing raw Dialog parts should do the same for
// destructive confirms.

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
export const DialogPortal = DialogPrimitive.Portal;

export type DialogSize = 'sm' | 'md' | 'lg';

const sizeClasses: Record<DialogSize, string> = {
  sm: 'max-w-100',
  md: 'max-w-140',
  lg: 'max-w-180',
};

export interface DialogContentProps extends ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> {
  size?: DialogSize;
  /** Hide the corner close button (the caller owns dismissal, e.g. a form footer). */
  hideClose?: boolean;
}

export const DialogContent = forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(function DialogContent(
  { size = 'md', hideClose, className, style, children, ...props },
  ref,
) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-bg-scrim" />
      <DialogPrimitive.Content
        ref={ref}
        style={{
          width: 'calc(100vw - var(--space-8))',
          maxHeight: 'calc(100dvh - var(--space-8))',
          ...style,
        }}
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl border border-border-subtle bg-bg-surface-raised p-6 text-text-primary shadow-lg',
          sizeClasses[size],
          className,
        )}
        {...props}
      >
        {children}
        {hideClose ? null : (
          <DialogPrimitive.Close asChild>
            <button
              type="button"
              aria-label="Close dialog"
              className={cn(
                'absolute top-3 right-3 flex h-8 w-8 items-center justify-center rounded-sm text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                focusRing,
              )}
            >
              <X aria-hidden="true" size={20} strokeWidth={1.75} />
            </button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
});

export type DialogTitleProps = ComponentPropsWithoutRef<
  typeof DialogPrimitive.Title
>;

export const DialogTitle = forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Title>,
  DialogTitleProps
>(function DialogTitle({ className, children, ...props }, ref) {
  return (
    <DialogPrimitive.Title
      ref={ref}
      className={cn('pr-8 text-xl font-semibold text-text-primary', className)}
      {...props}
    >
      {children}
    </DialogPrimitive.Title>
  );
});

export type DialogDescriptionProps = ComponentPropsWithoutRef<
  typeof DialogPrimitive.Description
>;

export const DialogDescription = forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Description>,
  DialogDescriptionProps
>(function DialogDescription({ className, children, ...props }, ref) {
  return (
    <DialogPrimitive.Description
      ref={ref}
      className={cn('text-sm text-text-secondary', className)}
      {...props}
    >
      {children}
    </DialogPrimitive.Description>
  );
});

export interface DialogHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  className?: string;
}

export function DialogHeader({
  title,
  description,
  className,
}: DialogHeaderProps) {
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <DialogTitle>{title}</DialogTitle>
      {description ? (
        <DialogDescription>{description}</DialogDescription>
      ) : null}
    </div>
  );
}

export interface DialogFooterProps {
  className?: string;
  children: ReactNode;
}

export function DialogFooter({ className, children }: DialogFooterProps) {
  return (
    <div
      className={cn(
        'flex flex-col-reverse gap-2 sm:flex-row sm:justify-end',
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface ConfirmDialogProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Single focusable trigger element (rendered asChild). Omit for controlled-only use. */
  trigger?: ReactNode;
  title: ReactNode;
  /** Consequence body: what happens if the user confirms (§4.1). */
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** `danger` styles the confirm as the destructive action (dialog-only per §2). */
  variant?: 'default' | 'danger';
  confirmLoading?: boolean;
  onConfirm: () => void;
  size?: DialogSize;
}

export function ConfirmDialog({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'default',
  confirmLoading,
  onConfirm,
  size = 'sm',
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <DialogPrimitive.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
    >
      {trigger ? (
        <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>
      ) : null}
      <DialogContent
        size={size}
        hideClose
        onOpenAutoFocus={(event) => {
          // Least-destructive first: focus Cancel, never the confirm.
          event.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <DialogHeader title={title} description={description} />
        <DialogFooter>
          <DialogPrimitive.Close asChild>
            <Button ref={cancelRef} variant="secondary">
              {cancelLabel}
            </Button>
          </DialogPrimitive.Close>
          <Button
            variant={variant === 'danger' ? 'danger' : 'primary'}
            loading={confirmLoading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </DialogPrimitive.Root>
  );
}
