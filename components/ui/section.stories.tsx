import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Button } from './button';
import { Section } from './section';

const meta = {
  title: 'UI/Section',
  component: Section,
} satisfies Meta<typeof Section>;

export default meta;

type Story = StoryObj<typeof Section>;

export const Basic: Story = {
  render: () => (
    <div className="w-full max-w-2xl bg-bg-canvas p-4">
      <Section
        heading="Opening hours"
        description="Applied to every week unless a date override replaces them."
        actions={
          <Button variant="secondary" size="sm">
            Add override
          </Button>
        }
      >
        <p className="text-sm text-text-secondary">
          Monday to Friday, 9:00–17:00.
        </p>
      </Section>
    </div>
  ),
};
