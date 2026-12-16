import type { MetadataRoute } from 'next'

// Web App Manifest — lets the CRM be installed on a phone's home screen
// as a standalone app (required on iOS 16.4+ for Web Push).
// Name/short name can be overridden per deployment.
export default function manifest(): MetadataRoute.Manifest {
  const name = process.env.NEXT_PUBLIC_APP_NAME?.trim() || 'CRM EpilExpress'
  return {
    name,
    short_name: process.env.NEXT_PUBLIC_APP_SHORT_NAME?.trim() || 'CRM',
    description: 'CRM WhatsApp di EpilExpress',
    id: '/inbox',
    start_url: '/inbox',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#020617',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
