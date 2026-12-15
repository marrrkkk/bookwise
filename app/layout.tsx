import type { ReactNode } from 'react';
import { Inter, JetBrains_Mono } from 'next/font/google';
import '../styles/tokens.css';

// Preload only the booking sans: this root layout is the booking-safe
// default, and mobile booking LCP must not pay for the mono face.
const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  preload: true,
  variable: '--font-inter',
});

const mono = JetBrains_Mono({
  subsets: ['latin'],
  display: 'swap',
  preload: false,
  variable: '--font-jetbrains-mono',
});

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable + ' ' + mono.variable}>
      <body className="bg-bg-canvas text-text-primary font-sans antialiased">
        {children}
      </body>
    </html>
  );
}
