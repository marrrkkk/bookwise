import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Button } from './button';
import { ButtonGroup } from './button-group';
import { TopBar } from './top-bar';

const meta = {
  title: 'UI/TopBar',
  component: TopBar,
} satisfies Meta<typeof TopBar>;

export default meta;

type Story = StoryObj<typeof TopBar>;

export const WithFiltersAndAction: Story = {
  render: () => (
    <TopBar
      title="Team"
      filters={
        <ButtonGroup
          aria-label="Team filter"
          options={[
            { value: 'all', label: 'Everyone' },
            { value: 'active', label: 'Active' },
          ]}
          value="all"
          onChange={() => undefined}
        />
      }
      actions={<Button>Invite member</Button>}
    />
  ),
};
