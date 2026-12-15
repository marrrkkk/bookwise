import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from './button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu';

const meta = {
  title: 'UI/DropdownMenu',
  component: DropdownMenuContent,
} satisfies Meta<typeof DropdownMenuContent>;

export default meta;

type Story = StoryObj<typeof DropdownMenuContent>;

export const Basic: Story = {
  render: () => {
    const [showEmail, setShowEmail] = useState(true);
    const [density, setDensity] = useState('default');
    return (
      <div className="flex bg-bg-canvas p-4">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary">Open menu</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>Marco Rossi</DropdownMenuLabel>
            <DropdownMenuGroup>
              <DropdownMenuItem
                icon={
                  <Pencil
                    aria-hidden="true"
                    size={16}
                    strokeWidth={1.75}
                    className="h-4 w-4"
                  />
                }
              >
                Edit member
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={showEmail}
              onCheckedChange={setShowEmail}
            >
              Show email
            </DropdownMenuCheckboxItem>
            <DropdownMenuRadioGroup value={density} onValueChange={setDensity}>
              <DropdownMenuRadioItem value="compact">
                Compact
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="default">
                Default
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              danger
              icon={
                <Trash2
                  aria-hidden="true"
                  size={16}
                  strokeWidth={1.75}
                  className="h-4 w-4"
                />
              }
            >
              Deactivate
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  },
};
