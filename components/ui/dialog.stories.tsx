import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { Button } from './button';
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTrigger,
} from './dialog';

const meta = {
  title: 'UI/Dialog',
  component: DialogContent,
} satisfies Meta<typeof DialogContent>;

export default meta;

type Story = StoryObj<typeof DialogContent>;

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 bg-bg-canvas p-4">
      {children}
    </div>
  );
}

export const Confirm: Story = {
  render: () => (
    <Panel>
      <ConfirmDialog
        title="Delete location?"
        description="This removes the location and its hours. Bookings already made there stay on the record."
        confirmLabel="Delete location"
        variant="danger"
        trigger={<Button>Open confirm</Button>}
        onConfirm={() => undefined}
      />
    </Panel>
  ),
};

export const Sizes: Story = {
  render: () => (
    <Panel>
      {(['sm', 'md', 'lg'] as const).map((size) => (
        <Dialog key={size}>
          <DialogTrigger asChild>
            <Button variant="secondary">Size {size}</Button>
          </DialogTrigger>
          <DialogContent size={size}>
            <DialogHeader
              title={`Dialog ${size}`}
              description="Esc and outside click close; focus returns to the trigger."
            />
            <DialogFooter>
              <Button variant="secondary">Done</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ))}
    </Panel>
  ),
};
