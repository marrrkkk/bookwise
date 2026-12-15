import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { availableDestinations, visibleDestinations } from '../../lib/ui/nav';
import { AccountMenu } from './account-menu';
import { DropdownMenuItem, DropdownMenuSeparator } from './dropdown-menu';
import { Sidebar } from './sidebar';

const meta = {
  title: 'UI/Sidebar',
  component: Sidebar,
  parameters: {
    layout: 'fullscreen',
  },
} satisfies Meta<typeof Sidebar>;

export default meta;

type Story = StoryObj<typeof Sidebar>;

function Frame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="bg-bg-canvas">
      <p className="border-b border-border-subtle px-4 py-2 text-xs text-text-secondary">
        {label}
      </p>
      <div className="flex h-96 items-stretch">{children}</div>
    </div>
  );
}

const accountMenu = (variant: 'expanded' | 'rail') => (
  <AccountMenu name="Marco Rossi" email="marco@example.com" variant={variant}>
    <DropdownMenuItem>Account settings</DropdownMenuItem>
    <DropdownMenuSeparator />
    <DropdownMenuItem danger>Sign out</DropdownMenuItem>
  </AccountMenu>
);

export const Expanded1280: Story = {
  parameters: { viewport: { defaultViewport: 'workspace1280' } },
  render: () => (
    <Frame label="1280px viewport — expanded sidebar (240px), Phase-3 destinations only">
      <Sidebar
        role="owner"
        destinations={availableDestinations('owner')}
        activeHref="/app/team"
        brand={
          <span className="text-sm font-semibold text-text-primary">
            Bookwise
          </span>
        }
        accountMenu={accountMenu('expanded')}
      />
      <div className="flex-1 p-4 text-sm text-text-secondary">
        Content beside the sidebar.
      </div>
    </Frame>
  ),
};

export const Rail768: Story = {
  parameters: { viewport: { defaultViewport: 'workspace768' } },
  render: () => (
    <Frame label="768px viewport — icon rail (64px), labels via aria-label">
      <Sidebar
        role="manager"
        destinations={availableDestinations('manager')}
        activeHref="/app/settings/business"
        accountMenu={accountMenu('rail')}
      />
      <div className="flex-1 p-4 text-sm text-text-secondary">
        Content beside the rail.
      </div>
    </Frame>
  ),
};

export const Hidden380: Story = {
  parameters: { viewport: { defaultViewport: 'workspace380' } },
  render: () => (
    <Frame label="380px viewport — sidebar hidden; bottom tabs take over (see BottomTabs)">
      <Sidebar
        role="owner"
        destinations={availableDestinations('owner')}
        accountMenu={accountMenu('expanded')}
      />
      <div className="flex-1 p-4 text-sm text-text-secondary">
        The sidebar is not rendered at this width.
      </div>
    </Frame>
  ),
};

export const RoleFiltered: Story = {
  render: () => (
    <Frame label="Full table truth (visibleDestinations) — staff sees settings (own account) only of the available set">
      <div className="flex">
        <Sidebar
          role="staff"
          destinations={availableDestinations('staff')}
          accountMenu={accountMenu('expanded')}
        />
        <Sidebar
          role="readonly"
          destinations={availableDestinations('readonly')}
          accountMenu={accountMenu('expanded')}
        />
      </div>
      <p className="p-4 text-xs text-text-secondary">
        Full-spec visible set for owner:{' '}
        {visibleDestinations('owner')
          .map((d) => d.label)
          .join(', ')}
        .
      </p>
    </Frame>
  ),
};
