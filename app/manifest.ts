import type { MetadataRoute } from 'next'

/** Makes the site installable: an icon on the home screen that opens it full-screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Fantasy Cricket',
    short_name: 'Fantasy Cricket',
    description: 'Drafts, auctions and fantasy leaderboards with your friends.',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#020617',
    theme_color: '#020617',
    orientation: 'portrait',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
