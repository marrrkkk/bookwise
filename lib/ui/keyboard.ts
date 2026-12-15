import { useEffect, useRef } from 'react';

// Keyboard shortcuts (06 §6.1/§6.4, 07 SC 2.1.4): pure decision core +
// pure `g`-sequence reducer (unit-tested without a DOM), plus the hook
// that wires them to window keydown. The hook half is client-only by
// import site (use it from client components); the pure functions are
// import-safe anywhere — this file deliberately carries no 'use client'.
//
// Decisions:
// - Escape always passes the gate (even typing/modal): the hook reports
//   it via onEscapeLayer and the caller's layer stack owns closing.
// - While a modal is open, everything except Escape is ignored here;
//   modal-defined keys are handled by the modal itself (§6.4 rule 5).
// - While typing, plain keys never fire; ⌘/Ctrl combos DO pass (the
//   ⌘K command palette is app-level by browser convention — §6.4 rule 5
//   read with that exception, documented here and in the task report).
//   The modalOpen rule above still wins over this exception.
// - Shift is not a disqualifying modifier: `?` needs it, and the `g`
//   sequences match case-insensitively. ⌘/Ctrl/Alt combos are "modified".
// - Alt combos never pass (OS/IME territory, no bindings use them).
// shortcut: every <input> type counts as a typing target (incl.
// checkbox/radio); refine to text-like types when a shell needs
// single-key shortcuts with a checkbox focused.

export interface KeyEventLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  } | null;
}

export interface ShortcutContext {
  modalOpen: boolean;
  singleKeyEnabled: boolean;
}

const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const TYPING_SELECTOR = 'input, textarea, select, [contenteditable]';

function isTypingTarget(target: KeyEventLike['target']): boolean {
  if (!target) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  if (target.tagName && TYPING_TAGS.has(target.tagName.toUpperCase())) {
    return true;
  }
  if (typeof target.closest === 'function') {
    try {
      return target.closest(TYPING_SELECTOR) != null;
    } catch {
      return false;
    }
  }
  return false;
}

export function shouldHandleKeyEvent(
  e: KeyEventLike,
  ctx: ShortcutContext,
): boolean {
  if (typeof e.key !== 'string' || e.key.length === 0) {
    return false;
  }
  if (e.key === 'Escape' || e.key === 'Esc') {
    return true;
  }
  if (ctx.modalOpen) {
    return false;
  }
  const modified = Boolean(e.metaKey || e.ctrlKey);
  if (isTypingTarget(e.target)) {
    return modified && !e.altKey;
  }
  if (e.altKey) {
    return false;
  }
  if (modified) {
    return true;
  }
  if (!ctx.singleKeyEnabled) {
    return false;
  }
  return e.key.length === 1;
}

// `g` sequences (06 §6.1): g then c/s/k/v/t/i →
// Calendar / Sales / Clients / Services / Team / Insights.
export type GoToDestination =
  | 'calendar'
  | 'sales'
  | 'clients'
  | 'services'
  | 'team'
  | 'insights';

export const GO_TO_KEYS: Readonly<Record<string, GoToDestination>> = {
  c: 'calendar',
  s: 'sales',
  k: 'clients',
  v: 'services',
  t: 'team',
  i: 'insights',
};

export const SEQUENCE_TIMEOUT_MS = 500;

export interface SequenceState {
  pendingSince: number | null;
  timeoutMs: number;
}

export function createSequenceTracker(
  timeoutMs: number = SEQUENCE_TIMEOUT_MS,
): SequenceState {
  return { pendingSince: null, timeoutMs };
}

// Pure reducer: never mutates `state`. Pressing `g` (re)starts the
// window; a mapped letter inside it matches; timeout, a wrong second
// key, or any non-single-character key (incl. modifier keys) resets.
export function nextSequenceState(
  state: SequenceState,
  key: string,
  now: number,
): { matched?: GoToDestination; state: SequenceState } {
  const cleared: SequenceState = {
    pendingSince: null,
    timeoutMs: state.timeoutMs,
  };
  if (typeof key !== 'string' || key.length !== 1) {
    return { state: cleared };
  }
  const normalized = key.toLowerCase();
  if (normalized === 'g') {
    return { state: { pendingSince: now, timeoutMs: state.timeoutMs } };
  }
  if (state.pendingSince === null) {
    return { state: cleared };
  }
  if (now - state.pendingSince > state.timeoutMs) {
    return { state: cleared };
  }
  const matched = GO_TO_KEYS[normalized];
  return matched ? { matched, state: cleared } : { state: cleared };
}

export interface KeyboardShortcutBindings {
  commandPalette?: () => void;
  toggleShortcutSheet?: () => void;
  goTo?: (destination: GoToDestination) => void;
  newItem?: () => void;
}

export interface UseKeyboardShortcutsOptions {
  bindings: KeyboardShortcutBindings;
  enabled?: boolean;
  singleKeyEnabled?: boolean;
  modalOpen?: boolean;
  // `/` focuses the first element matching this selector (shell-owned
  // search input); omit it and `/` does nothing.
  searchSelector?: string;
  onEscapeLayer?: () => void;
}

export function useKeyboardShortcuts({
  bindings,
  enabled = true,
  singleKeyEnabled = true,
  modalOpen = false,
  searchSelector,
  onEscapeLayer,
}: UseKeyboardShortcutsOptions): void {
  const sequenceRef = useRef<SequenceState>(createSequenceTracker());

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const resetSequence = () => {
      sequenceRef.current = createSequenceTracker(
        sequenceRef.current.timeoutMs,
      );
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as unknown as KeyEventLike['target'];
      const handled = shouldHandleKeyEvent(
        {
          key: e.key,
          metaKey: e.metaKey,
          ctrlKey: e.ctrlKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
          target,
        },
        { modalOpen, singleKeyEnabled },
      );
      if (!handled) {
        resetSequence();
        return;
      }
      if (e.key === 'Escape' || e.key === 'Esc') {
        resetSequence();
        onEscapeLayer?.();
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        e.key.length === 1 &&
        e.key.toLowerCase() === 'k'
      ) {
        if (bindings.commandPalette) {
          bindings.commandPalette();
          e.preventDefault();
        }
        resetSequence();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) {
        resetSequence();
        return;
      }
      const result = nextSequenceState(
        sequenceRef.current,
        e.key,
        e.timeStamp,
      );
      sequenceRef.current = result.state;
      if (result.matched) {
        if (bindings.goTo) {
          bindings.goTo(result.matched);
          e.preventDefault();
        }
        return;
      }
      switch (e.key) {
        case '?':
          if (bindings.toggleShortcutSheet) {
            bindings.toggleShortcutSheet();
            e.preventDefault();
          }
          break;
        case 'n':
          if (bindings.newItem) {
            bindings.newItem();
            e.preventDefault();
          }
          break;
        case '/': {
          const element = searchSelector
            ? document.querySelector(searchSelector)
            : null;
          if (element instanceof HTMLElement) {
            element.focus();
            e.preventDefault();
          }
          break;
        }
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    bindings,
    enabled,
    modalOpen,
    onEscapeLayer,
    searchSelector,
    singleKeyEnabled,
  ]);
}
