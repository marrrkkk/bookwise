import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';

const meta = {
  title: 'UI/Tabs',
  component: Tabs,
} satisfies Meta<typeof Tabs>;

export default meta;

type Story = StoryObj<typeof Tabs>;

export const Underline: Story = {
  render: () => (
    <div className="w-full max-w-xl bg-bg-canvas p-4">
      <Tabs defaultValue="overview">
        <TabsList variant="underline">
          <TabsTrigger value="overview" variant="underline">
            Overview
          </TabsTrigger>
          <TabsTrigger value="history" variant="underline">
            History
          </TabsTrigger>
          <TabsTrigger value="notes" variant="underline">
            Notes
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">Overview panel.</TabsContent>
        <TabsContent value="history">History panel.</TabsContent>
        <TabsContent value="notes">Notes panel.</TabsContent>
      </Tabs>
    </div>
  ),
};

export const Segmented: Story = {
  render: () => (
    <div className="w-full max-w-xl bg-bg-canvas p-4">
      <Tabs defaultValue="business">
        <TabsList variant="segmented">
          <TabsTrigger value="business" variant="segmented">
            Business
          </TabsTrigger>
          <TabsTrigger value="account" variant="segmented">
            Account
          </TabsTrigger>
        </TabsList>
        <TabsContent value="business">Business panel.</TabsContent>
        <TabsContent value="account">Account panel.</TabsContent>
      </Tabs>
    </div>
  ),
};
