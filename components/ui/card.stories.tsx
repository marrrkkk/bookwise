import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { Button } from './button';
import { Card, CardBody, CardFooter, CardHeader } from './card';

const meta = {
  title: 'UI/Card',
  component: Card,
  args: { children: 'Card content' },
} satisfies Meta<typeof Card>;

export default meta;

type Story = StoryObj<typeof Card>;

function Shell({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-80 bg-bg-canvas p-4">{children}</div>;
}

export const Default: Story = {
  render: () => (
    <Shell>
      <Card>
        <CardHeader>
          <h2 className="text-base font-semibold text-text-primary">
            Booking policy
          </h2>
          <p className="text-sm text-text-secondary">
            Shown before a guest confirms.
          </p>
        </CardHeader>
        <CardBody>
          <p className="text-sm text-text-secondary">
            Free cancellation until 24 hours before the appointment.
          </p>
        </CardBody>
        <CardFooter>
          <Button variant="ghost" size="sm">
            Cancel
          </Button>
          <Button size="sm">Save</Button>
        </CardFooter>
      </Card>
    </Shell>
  ),
};

export const Interactive: Story = {
  render: () => (
    <Shell>
      <Card variant="interactive" tabIndex={0}>
        <CardBody>
          <p className="text-base font-medium text-text-primary">
            Haircut with Marco
          </p>
          <p className="text-sm text-text-secondary">45 min · Tue 3:15 pm</p>
        </CardBody>
      </Card>
    </Shell>
  ),
};

export const Selected: Story = {
  render: () => (
    <Shell>
      <Card variant="selected">
        <CardBody>
          <p className="text-base font-medium text-text-primary">
            Haircut with Marco
          </p>
          <p className="text-sm text-text-secondary">Selected service</p>
        </CardBody>
      </Card>
    </Shell>
  ),
};
