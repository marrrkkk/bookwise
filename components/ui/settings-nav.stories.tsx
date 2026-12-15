import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { SettingsLayout, SettingsNav } from './settings-nav';

const meta = {
  title: 'UI/SettingsNav',
  component: SettingsNav,
} satisfies Meta<typeof SettingsNav>;

export default meta;

type Story = StoryObj<typeof SettingsNav>;

const items = [
  { label: 'Business', href: '/app/settings/business' },
  { label: 'Locations', href: '/app/settings/locations' },
  { label: 'Account', href: '/app/settings/account' },
  { label: 'Team roles', href: '/app/settings/team/roles' },
];

export const Basic: Story = {
  render: () => (
    <div className="w-full max-w-2xl bg-bg-canvas p-4">
      <SettingsNav items={items} activeHref="/app/settings/locations" />
    </div>
  ),
};

export const WithLayout: Story = {
  render: () => (
    <div className="w-full bg-bg-canvas p-4">
      <SettingsLayout
        nav={<SettingsNav items={items} activeHref="/app/settings/business" />}
      >
        <p className="text-sm text-text-secondary">
          Form column, max-width 720px (max-w-180) at lg+.
        </p>
      </SettingsLayout>
    </div>
  ),
};
