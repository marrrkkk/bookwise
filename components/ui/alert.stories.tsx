import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Alert, type AlertVariant } from './alert';

const meta = {
  title: 'UI/Alert',
  component: Alert,
  args: { title: 'Heads up', children: 'Something changed.' },
} satisfies Meta<typeof Alert>;

export default meta;

type Story = StoryObj<typeof Alert>;

const variants: AlertVariant[] = ['info', 'warning', 'danger', 'success'];

export const Matrix: Story = {
  render: () => (
    <div className="flex w-96 max-w-full flex-col gap-3 bg-bg-canvas p-4">
      {variants.map((variant) => (
        <Alert key={variant} variant={variant} title={`${variant} title`}>
          {variant} message body.
        </Alert>
      ))}
      <Alert variant="warning" title="Dismissible" dismissible>
        Dismiss this notice.
      </Alert>
    </div>
  ),
};

export const Sticky: Story = {
  render: () => (
    <div className="h-64 w-96 max-w-full overflow-y-auto bg-bg-canvas p-4">
      <div className="flex flex-col gap-3">
        <Alert variant="info" title="Unsaved changes" sticky>
          This bar stays pinned while the page scrolls.
        </Alert>
        <p className="text-sm text-text-secondary">
          Scroll the panel — the sticky alert pins 16px below the top
          of this scroll container.
        </p>
        <p className="text-sm text-text-secondary">More content…</p>
        <p className="text-sm text-text-secondary">More content…</p>
        <p className="text-sm text-text-secondary">More content…</p>
        <p className="text-sm text-text-secondary">More content…</p>
      </div>
    </div>
  ),
};
