import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState, type ReactNode } from 'react';
import { Combobox, type ComboboxOption } from './combobox';
import { Field } from './field';

const meta = {
  title: 'UI/Combobox',
  component: Combobox,
} satisfies Meta<typeof Combobox>;

export default meta;

type Story = StoryObj<typeof Combobox>;

const staff: ComboboxOption[] = [
  { value: 'marco', label: 'Marco Rossi' },
  { value: 'lena', label: 'Lena Park' },
  { value: 'sam', label: 'Sam Okafor' },
  { value: 'mia', label: 'Mia Chen', disabled: true },
];

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex w-80 max-w-full flex-col gap-4 bg-bg-canvas p-4">
      {children}
    </div>
  );
}

export const Single: Story = {
  render: () => {
    const [value, setValue] = useState<string | null>('lena');
    return (
      <Panel>
        <Field id="staff-single" label="Staff member" optional>
          <Combobox
            aria-label="Staff member"
            options={staff}
            value={value}
            onChange={setValue}
            placeholder="Search staff"
          />
        </Field>
        <p className="text-sm text-text-secondary">Value: {value ?? 'none'}</p>
      </Panel>
    );
  },
};

export const Multi: Story = {
  render: () => {
    const [value, setValue] = useState<string[]>(['marco']);
    return (
      <Panel>
        <Combobox
          multiple
          aria-label="Services"
          options={staff}
          value={value}
          onChange={setValue}
          placeholder="Add staff (multi)"
        />
        <p className="text-sm text-text-secondary">
          Values: {value.join(', ') || 'none'}
        </p>
      </Panel>
    );
  },
};

export const Async: Story = {
  render: () => {
    const [value, setValue] = useState<string | null>(null);
    async function loadOptions(query: string) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const q = query.trim().toLowerCase();
      return staff.filter((o) => o.label.toLowerCase().includes(q));
    }
    return (
      <Panel>
        <Combobox
          aria-label="Staff member (async)"
          loadOptions={loadOptions}
          value={value}
          onChange={setValue}
          placeholder="Search (async)"
        />
        <p className="text-sm text-text-secondary">Value: {value ?? 'none'}</p>
      </Panel>
    );
  },
};

export const Creatable: Story = {
  render: () => {
    const [options, setOptions] = useState<ComboboxOption[]>(staff);
    const [value, setValue] = useState<string | null>(null);
    return (
      <Panel>
        <Combobox
          aria-label="Category"
          creatable
          options={options}
          value={value}
          onChange={setValue}
          placeholder="Type a new category"
          onCreate={(label) => {
            const created = {
              value: label.toLowerCase().replace(/\s+/g, '-'),
              label,
            };
            setOptions((current) => [...current, created]);
            return created;
          }}
        />
        <p className="text-sm text-text-secondary">Value: {value ?? 'none'}</p>
      </Panel>
    );
  },
};

export const InvalidAndDisabled: Story = {
  render: () => (
    <Panel>
      <Combobox
        aria-label="Staff member (invalid)"
        options={staff}
        value={null}
        onChange={() => undefined}
        invalid
        placeholder="Pick someone"
      />
      <Combobox
        aria-label="Staff member (disabled)"
        options={staff}
        value="marco"
        onChange={() => undefined}
        disabled
      />
    </Panel>
  ),
};
