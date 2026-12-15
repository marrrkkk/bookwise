import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Badge, type BadgeTone, type BadgeVariant } from './badge';

const meta = {
  title: 'UI/Badge',
  component: Badge,
  args: { children: 'Confirmed' },
} satisfies Meta<typeof Badge>;

export default meta;

type Story = StoryObj<typeof Badge>;

const tones: BadgeTone[] = [
  'neutral',
  'brand',
  'success',
  'warning',
  'danger',
  'info',
];

const variants: BadgeVariant[] = ['dot', 'outline', 'solid'];

export const Matrix: Story = {
  render: () => (
    <div className="flex flex-col gap-3 bg-bg-canvas p-4">
      {tones.map((tone) => (
        <div key={tone} className="flex flex-wrap items-center gap-2">
          <span className="w-20 text-sm text-text-secondary">{tone}</span>
          {variants.map((variant) => (
            <Badge key={variant} tone={tone} variant={variant}>
              {variant}
            </Badge>
          ))}
        </div>
      ))}
    </div>
  ),
};
