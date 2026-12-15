import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState } from 'react';
import { ButtonGroup } from './button-group';

const meta = {
  title: 'UI/ButtonGroup',
  component: ButtonGroup,
} satisfies Meta<typeof ButtonGroup>;

export default meta;

type Story = StoryObj<typeof ButtonGroup>;

const viewOptions = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'agenda', label: 'Agenda', disabled: true },
];

export const SingleSelect: Story = {
  render: () => {
    const [value, setValue] = useState<string | null>('week');
    return (
      <div className="flex flex-col gap-2 bg-bg-canvas p-4">
        <ButtonGroup
          aria-label="Calendar view"
          options={viewOptions}
          value={value}
          onChange={setValue}
        />
        <p className="text-sm text-text-secondary">
          Selected: {value ?? 'none'}
        </p>
      </div>
    );
  },
};

export const MultiSelect: Story = {
  render: () => {
    const [value, setValue] = useState<string[]>(['day']);
    return (
      <div className="flex flex-col gap-2 bg-bg-canvas p-4">
        <ButtonGroup
          aria-label="Visible columns"
          multiple
          options={viewOptions}
          value={value}
          onChange={setValue}
        />
        <p className="text-sm text-text-secondary">
          Selected: {value.length ? value.join(', ') : 'none'}
        </p>
      </div>
    );
  },
};
