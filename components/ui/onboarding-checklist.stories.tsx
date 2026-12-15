import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { OnboardingChecklist } from './onboarding-checklist';

const meta = {
  title: 'UI/OnboardingChecklist',
  component: OnboardingChecklist,
} satisfies Meta<typeof OnboardingChecklist>;

export default meta;

type Story = StoryObj<typeof OnboardingChecklist>;

export const InProgress: Story = {
  render: () => (
    <div className="w-80 max-w-full bg-bg-canvas p-4">
      <OnboardingChecklist
        onDismiss={() => undefined}
        steps={[
          {
            id: 'business',
            label: 'Business details',
            description: 'Your name, timezone and currency.',
            state: 'done',
            href: '/app/settings/business',
          },
          {
            id: 'location',
            label: 'Add a location',
            description: 'Where appointments happen, with opening hours.',
            state: 'current',
            href: '/app/settings/locations',
          },
          {
            id: 'services',
            label: 'Add a service',
            description: 'One service makes you bookable.',
            state: 'todo',
            href: '/app/services',
          },
          {
            id: 'team',
            label: 'Invite your team',
            description: 'Skippable — add people later from Team.',
            state: 'skipped',
          },
          {
            id: 'payments',
            label: 'How you get paid',
            description: 'Skippable — take card payments when ready.',
            state: 'todo',
          },
        ]}
      />
    </div>
  ),
};
