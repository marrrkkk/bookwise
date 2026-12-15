'use client';

import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { focusRing } from './focus';
import {
  LiveRegion,
  useLiveRegion,
  type LiveRegionPriority,
} from './live-region';
import { cn } from './cn';

// LiveRegion (07 SC 4.1.3): each button announces through the hook; the
// visible log mirrors the announcement so sighted verification can see
// what a screen reader would speak. Polite is for routine status;
// assertive is reserved for errors that block.
function LiveRegionDemo() {
  const announce = useLiveRegion();
  const [log, setLog] = useState<string[]>([]);
  const say = (message: string, priority?: LiveRegionPriority) => {
    announce(message, priority);
    setLog((previous) =>
      [`${priority ?? 'polite'}: ${message}`, ...previous].slice(0, 6),
    );
  };
  const buttonClass = cn(
    'rounded-md border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary hover:bg-bg-hover',
    focusRing,
  );
  return (
    <section
      aria-labelledby="live-region-demo-title"
      className="flex flex-col gap-4 border border-border-subtle bg-bg-canvas p-6 text-text-primary"
    >
      <LiveRegion />
      <LiveRegion assertive />
      <h2 id="live-region-demo-title">Live regions</h2>
      <p className="text-sm text-text-secondary">
        Announce the same message twice: the clear-then-set swap re-speaks
        it. Assertive interrupts immediately and is only for blocking
        errors.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonClass}
          onClick={() =>
            say('Appointment booked for Tue 16 Dec, 3:15 pm', 'polite')
          }
        >
          Announce polite message
        </button>
        <button
          type="button"
          className={buttonClass}
          onClick={() =>
            say('Appointment booked for Tue 16 Dec, 3:15 pm', 'polite')
          }
        >
          Announce same message again
        </button>
        <button
          type="button"
          className={buttonClass}
          onClick={() =>
            say(
              'Payment failed: your bank declined the card. Try another card.',
              'assertive',
            )
          }
        >
          Announce assertive message
        </button>
      </div>
      <div>
        <h3 className="text-sm font-medium">Announcements</h3>
        {log.length > 0 ? (
          <ul className="mt-2 list-disc pl-5 text-sm text-text-secondary">
            {log.map((entry, index) => (
              <li key={`${entry}-${index}`}>{entry}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-text-tertiary">
            Nothing announced yet.
          </p>
        )}
      </div>
    </section>
  );
}

const meta = {
  title: 'UI/LiveRegion',
  component: LiveRegionDemo,
} satisfies Meta<typeof LiveRegionDemo>;

export default meta;

type Story = StoryObj<typeof LiveRegionDemo>;

export const Default: Story = {};
