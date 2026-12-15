import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { DESTINATIONS, availableDestinations } from '../../lib/ui/nav';
import { BottomTabs } from './bottom-tabs';

const meta = {
  title: 'UI/BottomTabs',
  component: BottomTabs,
  parameters: {
    layout: 'fullscreen',
  },
} satisfies Meta<typeof BottomTabs>;

export default meta;

type Story = StoryObj<typeof BottomTabs>;

export const WithOverflow380: Story = {
  parameters: { viewport: { defaultViewport: 'workspace380' } },
  render: () => (
    <div className="h-96 bg-bg-canvas">
      <p className="px-4 py-2 text-xs text-text-secondary">
        380px — 4 tabs + More (full §3.1 destination set for the overflow demo)
      </p>
      <BottomTabs
        role="owner"
        destinations={DESTINATIONS}
        activeHref="/app/team"
      />
    </div>
  ),
};

export const Phase3Set: Story = {
  parameters: { viewport: { defaultViewport: 'workspace380' } },
  render: () => (
    <div className="h-96 bg-bg-canvas">
      <p className="px-4 py-2 text-xs text-text-secondary">
        380px — Phase-3 available destinations only, no More needed
      </p>
      <BottomTabs
        role="owner"
        destinations={availableDestinations('owner')}
        activeHref="/app/settings/business"
      />
    </div>
  ),
};
