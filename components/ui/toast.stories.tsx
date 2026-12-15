import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Button } from './button';
import { ToastProvider, useToast } from './toast';

const meta = {
  title: 'UI/Toast',
  component: ToastProvider,
} satisfies Meta<typeof ToastProvider>;

export default meta;

type Story = StoryObj<typeof ToastProvider>;

function ToastTriggers() {
  const toast = useToast();
  return (
    <div className="flex flex-wrap items-center gap-2 bg-bg-canvas p-4">
      <Button
        variant="secondary"
        onClick={() => toast({ variant: 'success', message: 'Changes saved.' })}
      >
        Success (auto-dismiss 5s)
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast({
            variant: 'info',
            title: 'Heads up',
            message: 'A second toast replaces the first.',
          })
        }
      >
        Info
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast({
            variant: 'warning',
            message: 'Check the hours before saving.',
          })
        }
      >
        Warning
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast({ variant: 'danger', message: 'Could not save. Try again.' })
        }
      >
        Danger (persists)
      </Button>
    </div>
  );
}

export const Variants: Story = {
  render: () => (
    <ToastProvider>
      <ToastTriggers />
    </ToastProvider>
  ),
};
