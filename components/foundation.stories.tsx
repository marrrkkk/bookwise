import type { Meta, StoryObj } from '@storybook/nextjs-vite';

function FoundationBox() {
  return (
    <section
      aria-labelledby="foundation-tokens-title"
      className="border border-border-subtle bg-bg-canvas p-6 text-text-primary"
    >
      <h2 id="foundation-tokens-title">Foundation tokens</h2>
      <p>
        Canvas, primary text, and subtle border utilities resolving through the
        semantic tokens.
      </p>
      <p className="font-numeric">0123456789</p>
    </section>
  );
}

const meta = {
  title: 'Foundation/Tokens',
  component: FoundationBox,
} satisfies Meta<typeof FoundationBox>;

export default meta;

type Story = StoryObj<typeof FoundationBox>;

export const Default: Story = {};
