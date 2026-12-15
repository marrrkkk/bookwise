// D2 keyboard core: shouldHandleKeyEvent gate matrix (06 §6.4 rule 5,
// 07 SC 2.1.4) + pure `g`-sequence reducer (§6.1). Fake event objects
// only — no DOM needed.
import { describe, expect, it } from 'vitest';
import {
  createSequenceTracker,
  nextSequenceState,
  shouldHandleKeyEvent,
  type KeyEventLike,
  type ShortcutContext,
} from '../../lib/ui/keyboard';

const CTX: ShortcutContext = { modalOpen: false, singleKeyEnabled: true };
const DIV_TARGET = { tagName: 'DIV' };

function event(partial: Partial<KeyEventLike> = {}): KeyEventLike {
  return {
    key: 'n',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    target: DIV_TARGET,
    ...partial,
  };
}

describe('shouldHandleKeyEvent: plain single-key bindings', () => {
  it('handles n, /, ? and g outside typing targets', () => {
    expect(shouldHandleKeyEvent(event({ key: 'n' }), CTX)).toBe(true);
    expect(shouldHandleKeyEvent(event({ key: '/' }), CTX)).toBe(true);
    // `?` arrives with Shift on most layouts; shift must not block it.
    expect(shouldHandleKeyEvent(event({ key: '?', shiftKey: true }), CTX)).toBe(
      true,
    );
    expect(shouldHandleKeyEvent(event({ key: 'g' }), CTX)).toBe(true);
  });

  it('ignores non-character keys', () => {
    expect(shouldHandleKeyEvent(event({ key: 'ArrowLeft' }), CTX)).toBe(false);
    expect(shouldHandleKeyEvent(event({ key: 'Tab' }), CTX)).toBe(false);
    expect(shouldHandleKeyEvent(event({ key: 'Enter' }), CTX)).toBe(false);
  });

  it('treats a focused button as a non-typing target', () => {
    expect(
      shouldHandleKeyEvent(
        event({ key: 'n', target: { tagName: 'BUTTON' } }),
        CTX,
      ),
    ).toBe(true);
  });

  it('treats a null target as non-typing', () => {
    expect(shouldHandleKeyEvent(event({ key: 'n', target: null }), CTX)).toBe(
      true,
    );
  });
});

describe('shouldHandleKeyEvent: singleKeyEnabled off (SC 2.1.4)', () => {
  const off: ShortcutContext = { modalOpen: false, singleKeyEnabled: false };

  it('blocks every plain single-key binding', () => {
    expect(shouldHandleKeyEvent(event({ key: 'n' }), off)).toBe(false);
    expect(shouldHandleKeyEvent(event({ key: '/' }), off)).toBe(false);
    expect(shouldHandleKeyEvent(event({ key: '?', shiftKey: true }), off)).toBe(
      false,
    );
    expect(shouldHandleKeyEvent(event({ key: 'g' }), off)).toBe(false);
  });

  it('still allows modified bindings and Escape', () => {
    expect(shouldHandleKeyEvent(event({ key: 'k', metaKey: true }), off)).toBe(
      true,
    );
    expect(shouldHandleKeyEvent(event({ key: 'k', ctrlKey: true }), off)).toBe(
      true,
    );
    expect(shouldHandleKeyEvent(event({ key: 'Escape' }), off)).toBe(true);
  });
});

describe('shouldHandleKeyEvent: typing targets (§6.4 rule 5)', () => {
  const typingTargets: KeyEventLike['target'][] = [
    { tagName: 'INPUT' },
    { tagName: 'TEXTAREA' },
    { tagName: 'SELECT' },
    { tagName: 'DIV', isContentEditable: true },
    // Inner element of a contenteditable: found via closest().
    { tagName: 'SPAN', closest: () => ({}) },
  ];

  it('blocks plain keys in every typing target, Escape passes', () => {
    for (const target of typingTargets) {
      expect(shouldHandleKeyEvent(event({ key: 'n', target }), CTX)).toBe(
        false,
      );
      expect(shouldHandleKeyEvent(event({ key: '/', target }), CTX)).toBe(
        false,
      );
      expect(shouldHandleKeyEvent(event({ key: 'Escape', target }), CTX)).toBe(
        true,
      );
    }
  });

  it('allows ⌘K/Ctrl+K in typing targets (documented decision)', () => {
    const input = { tagName: 'INPUT' };
    expect(
      shouldHandleKeyEvent(
        event({ key: 'k', metaKey: true, target: input }),
        CTX,
      ),
    ).toBe(true);
    expect(
      shouldHandleKeyEvent(
        event({ key: 'k', ctrlKey: true, target: input }),
        CTX,
      ),
    ).toBe(true);
    // Alt combos never pass, even modified.
    expect(
      shouldHandleKeyEvent(
        event({ key: 'k', metaKey: true, altKey: true, target: input }),
        CTX,
      ),
    ).toBe(false);
  });

  it('does not treat closest() returning null as typing', () => {
    expect(
      shouldHandleKeyEvent(
        event({ key: 'n', target: { tagName: 'SPAN', closest: () => null } }),
        CTX,
      ),
    ).toBe(true);
  });
});

describe('shouldHandleKeyEvent: modalOpen', () => {
  const modal: ShortcutContext = { modalOpen: true, singleKeyEnabled: true };

  it('blocks plain, single-key and modified bindings; Escape passes', () => {
    expect(shouldHandleKeyEvent(event({ key: 'n' }), modal)).toBe(false);
    expect(shouldHandleKeyEvent(event({ key: '?' }), modal)).toBe(false);
    expect(
      shouldHandleKeyEvent(event({ key: 'k', metaKey: true }), modal),
    ).toBe(false);
    expect(shouldHandleKeyEvent(event({ key: 'Escape' }), modal)).toBe(true);
  });

  it('modal rule wins over the ⌘K-in-inputs exception', () => {
    expect(
      shouldHandleKeyEvent(
        event({ key: 'k', metaKey: true, target: { tagName: 'INPUT' } }),
        modal,
      ),
    ).toBe(false);
    expect(
      shouldHandleKeyEvent(
        event({ key: 'Escape', target: { tagName: 'INPUT' } }),
        modal,
      ),
    ).toBe(true);
  });
});

describe('shouldHandleKeyEvent: modifiers outside typing targets', () => {
  it('passes ⌘/Ctrl combos to dispatch', () => {
    expect(shouldHandleKeyEvent(event({ key: 'k', metaKey: true }), CTX)).toBe(
      true,
    );
    expect(shouldHandleKeyEvent(event({ key: 'k', ctrlKey: true }), CTX)).toBe(
      true,
    );
  });

  it('blocks Alt combos', () => {
    expect(shouldHandleKeyEvent(event({ key: 'k', altKey: true }), CTX)).toBe(
      false,
    );
    expect(
      shouldHandleKeyEvent(
        event({ key: 'k', ctrlKey: true, altKey: true }),
        CTX,
      ),
    ).toBe(false);
  });
});

describe('g-sequence reducer (06 §6.1)', () => {
  it('defaults to a 500ms window', () => {
    expect(createSequenceTracker()).toEqual({
      pendingSince: null,
      timeoutMs: 500,
    });
    expect(createSequenceTracker(250).timeoutMs).toBe(250);
  });

  it('matches g then a mapped letter within the window', () => {
    const started = nextSequenceState(createSequenceTracker(), 'g', 1000);
    expect(started.matched).toBeUndefined();
    expect(started.state.pendingSince).toBe(1000);
    const matched = nextSequenceState(started.state, 'c', 1200);
    expect(matched.matched).toBe('calendar');
    expect(matched.state.pendingSince).toBeNull();
  });

  it('maps c/s/k/v/t/i to Calendar/Sales/Clients/Services/Team/Insights', () => {
    const expected: Record<string, string> = {
      c: 'calendar',
      s: 'sales',
      k: 'clients',
      v: 'services',
      t: 'team',
      i: 'insights',
    };
    for (const [letter, destination] of Object.entries(expected)) {
      const started = nextSequenceState(createSequenceTracker(), 'g', 0);
      const result = nextSequenceState(started.state, letter, 100);
      expect(result.matched).toBe(destination);
    }
  });

  it('matches at exactly the timeout boundary, resets after it', () => {
    const started = nextSequenceState(createSequenceTracker(), 'g', 0);
    expect(nextSequenceState(started.state, 'c', 500).matched).toBe('calendar');
    const expired = nextSequenceState(started.state, 'c', 501);
    expect(expired.matched).toBeUndefined();
    expect(expired.state.pendingSince).toBeNull();
  });

  it('resets on a wrong second key', () => {
    const started = nextSequenceState(createSequenceTracker(), 'g', 0);
    const wrong = nextSequenceState(started.state, 'x', 100);
    expect(wrong.matched).toBeUndefined();
    expect(wrong.state.pendingSince).toBeNull();
    // The following letter alone does not match.
    expect(nextSequenceState(wrong.state, 'c', 150).matched).toBeUndefined();
  });

  it('resets on modifier keys', () => {
    const started = nextSequenceState(createSequenceTracker(), 'g', 0);
    for (const modifier of ['Shift', 'Control', 'Alt', 'Meta']) {
      const reset = nextSequenceState(started.state, modifier, 100);
      expect(reset.matched).toBeUndefined();
      expect(reset.state.pendingSince).toBeNull();
    }
  });

  it('restarts the window when g is pressed again', () => {
    const first = nextSequenceState(createSequenceTracker(), 'g', 0);
    const restarted = nextSequenceState(first.state, 'g', 400);
    expect(restarted.state.pendingSince).toBe(400);
    // 800 is >500ms after the first g but 400ms after the restart.
    expect(nextSequenceState(restarted.state, 'c', 800).matched).toBe(
      'calendar',
    );
  });

  it('starts a fresh sequence after expiry', () => {
    const first = nextSequenceState(createSequenceTracker(), 'g', 0);
    const fresh = nextSequenceState(first.state, 'g', 600);
    expect(fresh.matched).toBeUndefined();
    expect(fresh.state.pendingSince).toBe(600);
    expect(nextSequenceState(fresh.state, 's', 700).matched).toBe('sales');
  });

  it('matches case-insensitively (Shift+g, Shift+c)', () => {
    const started = nextSequenceState(createSequenceTracker(), 'G', 0);
    expect(nextSequenceState(started.state, 'C', 100).matched).toBe('calendar');
  });

  it('does not mutate the previous state', () => {
    const state = createSequenceTracker();
    const started = nextSequenceState(state, 'g', 0);
    expect(state.pendingSince).toBeNull();
    nextSequenceState(started.state, 'c', 100);
    expect(started.state.pendingSince).toBe(0);
  });

  it('ignores a mapped letter with no pending g', () => {
    const result = nextSequenceState(createSequenceTracker(), 'c', 100);
    expect(result.matched).toBeUndefined();
    expect(result.state.pendingSince).toBeNull();
  });
});
