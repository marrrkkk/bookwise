import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { AccountMenu } from './account-menu';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from './dropdown-menu';

const meta = {
  title: 'UI/AccountMenu',
  component: AccountMenu,
} satisfies Meta<typeof AccountMenu>;

export default meta;

type Story = StoryObj<typeof AccountMenu>;

export const Expanded: Story = {
  render: () => (
    <div className="w-72 bg-bg-canvas p-4">
      <AccountMenu name="Marco Rossi" email="marco@example.com">
        <DropdownMenuItem>Account settings</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem danger>Sign out</DropdownMenuItem>
      </AccountMenu>
    </div>
  ),
};

export const Rail: Story = {
  render: () => (
    <div className="w-24 bg-bg-canvas p-4">
      <AccountMenu name="Marco Rossi" email="marco@example.com" variant="rail">
        <DropdownMenuItem>Account settings</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem danger>Sign out</DropdownMenuItem>
      </AccountMenu>
    </div>
  ),
};
