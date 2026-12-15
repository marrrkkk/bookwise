'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Button } from './button';
import { Dialog, DialogContent, DialogHeader } from './dialog';
import { Input } from './input';
import { cn } from './cn';

// Danger Zone (05-components §12.4): destructive actions with typed
// confirmation. Each action without `confirmationText` confirms via
// the standard consequence dialog (danger button, least-destructive
// initial focus); with `confirmationText` the confirm button stays
// disabled until the typed input matches exactly (case-sensitive).
// The zone border/title use danger tokens — colour is paired with
// the "Danger zone" heading text, never colour alone (§7 SC 1.4.1).

export interface DangerAction {
  id: string;
  label: string;
  description?: ReactNode;
  /** Exact text the user must type to enable confirm. Omit for plain consequence confirm. */
  confirmationText?: string;
  confirmLabel?: string;
}

export interface DangerZoneProps {
  title?: ReactNode;
  description?: ReactNode;
  actions: readonly DangerAction[];
  onConfirm: (actionId: string) => void;
  className?: string;
}

function DangerActionRow({
  action,
  onConfirm,
}: {
  action: DangerAction;
  onConfirm: (actionId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const cancelRef = useRef<HTMLButtonElement>(null);

  const needsTyping = action.confirmationText !== undefined;
  const matches = !needsTyping || typed === action.confirmationText;

  function handleClose(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      setTyped('');
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-sm font-medium text-text-primary">{action.label}</p>
        {action.description ? (
          <p className="text-sm text-text-secondary">{action.description}</p>
        ) : null}
      </div>
      <Button variant="danger-ghost" onClick={() => setOpen(true)}>
        {action.label}
      </Button>

      <Dialog open={open} onOpenChange={handleClose}>
        <DialogContent
          size="sm"
          hideClose
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancelRef.current?.focus();
          }}
        >
          <DialogHeader
            title={action.label}
            description={
              needsTyping
                ? `Type “${action.confirmationText}” exactly to confirm. This cannot be undone.`
                : 'This cannot be undone.'
            }
          />
          {needsTyping ? (
            <Input
              aria-label={`Type ${action.confirmationText} to confirm`}
              placeholder={action.confirmationText}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
            />
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              ref={cancelRef}
              variant="secondary"
              onClick={() => handleClose(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={!matches}
              onClick={() => {
                onConfirm(action.id);
                handleClose(false);
              }}
            >
              {action.confirmLabel ?? action.label}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function DangerZone({
  title = 'Danger zone',
  description,
  actions,
  onConfirm,
  className,
}: DangerZoneProps) {
  return (
    <section
      aria-label={typeof title === 'string' ? title : 'Danger zone'}
      className={cn(
        'overflow-hidden rounded-lg border border-danger-border bg-danger-subtle',
        className,
      )}
    >
      <div className="flex flex-col gap-1 px-4 pt-4">
        <h2 className="text-base font-semibold text-text-danger">{title}</h2>
        {description ? (
          <p className="text-sm text-text-danger">{description}</p>
        ) : null}
      </div>
      <div className="mt-2 flex flex-col divide-y divide-danger-border">
        {actions.map((action) => (
          <DangerActionRow
            key={action.id}
            action={action}
            onConfirm={onConfirm}
          />
        ))}
      </div>
    </section>
  );
}
