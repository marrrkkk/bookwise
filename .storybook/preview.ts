import { useEffect } from 'react';
import type { ReactNode } from 'react';
import '../styles/tokens.css';

// Manual light/dark switch (no addon-themes pinned): sets [data-theme] on
// <html>, which is what tokens.css remaps under dark.

interface PreviewGlobals {
  theme?: string;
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
};

export const decorators = [
  (storyFn: () => ReactNode, context: DecoratorContext) => {
    const theme = context.globals.theme ?? 'light';
    useEffect(() => {
      document.documentElement.dataset.theme = theme;
      return () => {
        delete document.documentElement.dataset.theme;
      };
    }, [theme]);
    return storyFn();
  },
];

export const parameters = {
  backgrounds: {
    default: 'light',
    values: [
      { name: 'light', value: 'oklch(99.4% 0.001 262)' },
      { name: 'dark', value: 'oklch(16.5% 0.005 262)' },
    ],
  },
};
