import type { Metadata, Viewport } from 'next'
import { Barlow_Condensed, Inter } from 'next/font/google'
import './globals.css'
import ErrorReporter from '@/components/ErrorReporter'
import Festive from '@/components/season/Festive'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })
const barlow = Barlow_Condensed({ subsets: ['latin'], weight: ['600', '700', '800'], variable: '--font-barlow', display: 'swap' })

export const metadata: Metadata = {
  title: { default: 'Fantasy Cricket', template: '%s · Fantasy Cricket' },
  description: 'Drafts, auctions and fantasy leaderboards with your friends.',
  applicationName: 'Fantasy Cricket',
  appleWebApp: { capable: true, title: 'Fantasy Cricket', statusBarStyle: 'black-translucent' },
  icons: { icon: [{ url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }], apple: '/icons/apple-touch-icon.png' },
}

export const viewport: Viewport = {
  themeColor: '#020617',
  colorScheme: 'dark',
  viewportFit: 'cover',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={`${inter.variable} ${barlow.variable}`} suppressHydrationWarning>
      <body className="antialiased" suppressHydrationWarning>
        <ErrorReporter />
        <Festive />
        {children}
        <footer className="bg-slate-950 px-4 pb-24 pt-3 md:pb-3 text-center text-[11px] text-slate-500">
          Player photos from Wikipedia and Wikimedia Commons.{' '}
          <a href="/credits" className="underline hover:text-slate-300">
            Photo credits
          </a>
        </footer>
      </body>
    </html>
  )
}