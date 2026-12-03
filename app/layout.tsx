import type { Metadata, Viewport } from 'next'
import './globals.css'
import ErrorReporter from '@/components/ErrorReporter'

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
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased" suppressHydrationWarning>
        <ErrorReporter />
        {children}
        <footer className="bg-slate-900 px-4 py-3 text-center text-[11px] text-slate-500">
          Player photos from Wikipedia and Wikimedia Commons.{' '}
          <a href="/credits" className="underline hover:text-slate-300">
            Photo credits
          </a>
        </footer>
      </body>
    </html>
  )
}