'use client';

import { Check, Copy, Eye, EyeOff } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './button';
import { Input } from './input';
import { useLiveRegion } from './live-region';

// Copy Field (05-components §12.3): read-only value + copy button
// (+ optional reveal toggle for secret-looking values). Copy
// feedback: the button label swaps to "Copied" for 2s AND announces
// via the shell's single polite live region (useLiveRegion) — the
// layout must mount <LiveRegion/> once. Clipboard failure announces
// instead of throwing.

export interface CopyFieldProps {
  id?: string;
  label?: ReactNode;
  value: string;
  /** Show an eye toggle masking the value until revealed. */
  revealable?: boolean;
  className?: string;
}

const COPIED_MS = 2000;

export function CopyField({
  id,
  label,
  value,
  revealable,
  className,
}: CopyFieldProps) {
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announce = useLiveRegion();

  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    },
    [],
  );

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      announce('Copy failed. Select the text and copy it manually.');
      return;
    }
    setCopied(true);
    announce('Copied to clipboard.');
    if (timer.current) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }

  const displayValue = revealable && !revealed ? '•'.repeat(12) : value;

  return (
    <div className={className}>
      {label ? (
        <label
          htmlFor={id}
          className="mb-1.5 block text-sm font-medium text-text-primary"
        >
          {label}
        </label>
      ) : null}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Input
            id={id}
            readOnly
            value={displayValue}
            aria-label={label ? undefined : 'Value'}
            suffix={
              revealable ? (
                <button
                  type="button"
                  aria-label={revealed ? 'Hide value' : 'Reveal value'}
                  aria-pressed={revealed}
                  onClick={() => setRevealed((v) => !v)}
                  className="flex h-6 w-6 items-center justify-center rounded-sm text-text-secondary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                >
                  {revealed ? (
                    <EyeOff
                      aria-hidden="true"
                      size={16}
                      strokeWidth={1.75}
                      className="h-4 w-4"
                    />
                  ) : (
                    <Eye
                      aria-hidden="true"
                      size={16}
                      strokeWidth={1.75}
                      className="h-4 w-4"
                    />
                  )}
                </button>
              ) : undefined
            }
          />
        </div>
        <Button
          variant="secondary"
          size="md"
          onClick={() => void handleCopy()}
          icon={
            copied ? (
              <Check
                aria-hidden="true"
                size={20}
                strokeWidth={1.75}
                className="h-5 w-5"
              />
            ) : (
              <Copy
                aria-hidden="true"
                size={20}
                strokeWidth={1.75}
                className="h-5 w-5"
              />
            )
          }
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}
