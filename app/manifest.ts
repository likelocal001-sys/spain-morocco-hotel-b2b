import type { MetadataRoute } from 'next'

/** Name used for desktop and home-screen shortcuts (instead of the tab title with its alert count). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Hotel Like Local',
    short_name: 'Hotel Like Local',
    description: 'Portal B2B de reservas hoteleras en España',
    start_url: '/',
    display: 'browser',
    background_color: '#F7F4EE',
    theme_color: '#F7F4EE',
    icons: [
      { src: '/favicon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  }
}
