import './globals.css';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import { Suspense } from 'react';
import { NavProgress } from './components/NavProgress';

// Typsnittet byggs in och serveras från vår egen domän – inga anrop till Google Fonts från besökarens webbläsare.
const inter = Inter({ subsets: ['latin', 'latin-ext'], weight: ['400', '500', '600', '700'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = { title: 'playdesc – Opportunity Desk', description: 'Buying signals for sales teams' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        {/* Sätt menyns läge (ihopfälld/utfälld) innan sidan ritas, så att den inte blinkar. */}
        <script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('pd-side')==='collapsed')document.documentElement.dataset.side='collapsed'}catch(e){}" }} />
      </head>
      <body><Suspense fallback={null}><NavProgress /></Suspense>{children}</body>
    </html>
  );
}
