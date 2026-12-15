import { useEffect } from 'react';
import type { ReactNode } from 'react';
import '../styles/tokens.css';

// Manual light/dark switch (no addon-themes pinned): sets [data-theme] on
// <html>, which is what tokens.css remaps under dark. Density global
// mirrors it: sets [data-density] on <html> (density vars in tokens.css).

interface PreviewGlobals {
  theme?: string;
  density?: string;
}

interface DecoratorContext {
  globals: PreviewGlobals;
}

export const globalTypes = {
  theme: {
    name: 'Theme',
    description: 'Global theme for components',
    defaultValue: 'light',
    toolbar: {
      icon: 'circlehollow',
      items: [
        { value: 'light', title: 'Light' },
        { value: 'dark', title: 'Dark' },
      ],
    },
  },
  density: {
    name: 'Density',
    description: 'Global density for components',
    defaultValue: 'default',
    toolbar: {
      icon: 'paragraph',
      items: [
        { value: 'compact', title: 'Compact' },
        { value: 'default', title: 'Default' },
        { value: 'touch', title: 'Touch' },
        { value: 'comfortable', title: 'Comfortable' },
      ],
    },
  },
};

export const decorators = [
  (storyFn: () => ReactNode, context: DecoratorContext) => {
    const theme = context.globals.theme ?? 'light';
    const density = context.globals.density ?? 'default';
    useEffect(() => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.density = density;
      return () => {
        delete document.documentElement.dataset.theme;
        delete document.documentElement.dataset.density;
      };
    }, [theme, density]);
    return storyFn();
  },
];

export const parameters = {
  viewport: {
    viewports: {
      workspace380: {
        name: 'Workspace 380',
        styles: { width: '380px', height: '700px' },
      },
      workspace768: {
        name: 'Workspace 768',
        styles: { width: '768px', height: '700px' },
      },
      workspace1280: {
        name: 'Workspace 1280',
        styles: { width: '1280px', height: '800px' },
      },
    },
  },
  backgrounds: {
    default: 'light',
    values: [
      { name: 'light', value: 'oklch(99.4% 0.001 262)' },
      { name: 'dark', value: 'oklch(16.5% 0.005 262)' },
    ],
  },
};
