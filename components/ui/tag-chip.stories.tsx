import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState } from 'react';
import { TagChip } from './tag-chip';

const meta = {
  title: 'UI/TagChip',
  component: TagChip,
} satisfies Meta<typeof TagChip>;

export default meta;

type Story = StoryObj<typeof TagChip>;

export const Matrix: Story = {
  render: () => {
    const [selected, setSelected] = useState(false);
    const [tags, setTags] = useState(['Haircut', 'Colour']);
    return (
      <div className="flex flex-wrap items-center gap-2 bg-bg-canvas p-4">
        <TagChip>Plain tag</TagChip>
        <TagChip selected={selected} onSelect={() => setSelected((v) => !v)}>
          Selectable
        </TagChip>
        {tags.map((tag) => (
          <TagChip
            key={tag}
            removeLabel={tag}
            onRemove={() =>
              setTags((current) => current.filter((t) => t !== tag))
            }
          >
            {tag}
          </TagChip>
        ))}
        <TagChip disabled>Disabled</TagChip>
      </div>
    );
  },
};
