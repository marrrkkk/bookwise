import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { SkipLink } from './skip-link';

// SkipLink (07 SC 2.4.1): press Tab in the story canvas — the link is
// visually hidden until focus, then appears at the top and jumps to
// #content (the <main tabIndex={-1}> below, wired like the root layout).
function SkipLinkDemo() {
  return (
    <div className="bg-bg-canvas p-6 text-text-primary">
      <SkipLink />
      <p className="text-sm text-text-secondary">
        Press Tab: “Skip to content” is the first focusable element. It is
        hidden until focused, then activating it moves focus to the main
        landmark below.
      </p>
      <main id="content" tabIndex={-1} className="mt-6 outline-none">
        <h2 className="text-lg">Main content</h2>
        <p className="mt-2 text-sm text-text-secondary">
          A skip link lands here (#content) so keyboard and screen-reader users
          bypass repeated navigation on every page.
        </p>
      </main>
    </div>
  );
}

const meta = {
  title: 'UI/SkipLink',
  component: SkipLinkDemo,
} satisfies Meta<typeof SkipLinkDemo>;

export default meta;

type Story = StoryObj<typeof SkipLinkDemo>;

export const Default: Story = {};
