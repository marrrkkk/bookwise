import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { ProgressBar } from './progress-bar';

const meta = {
  title: 'UI/ProgressBar',
  component: ProgressBar,
} satisfies Meta<typeof ProgressBar>;

export default meta;

type Story = StoryObj<typeof ProgressBar>;

export const Matrix: Story = {
  render: () => (
    <div className="flex w-96 max-w-full flex-col gap-4 bg-bg-canvas p-4">
      <ProgressBar label="Upload progress" value={65} />
      <ProgressBar label="Upload progress complete" value={100} />
      <ProgressBar label="Loading" />
    </div>
  ),
};
