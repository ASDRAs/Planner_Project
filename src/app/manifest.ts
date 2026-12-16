import { MetadataRoute } from 'next'

export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: '플래너',
    short_name: '플래너',
    description: '할 일, 일정, 노트를 관리하는 개인 플래너',
    start_url: '/',
    display: 'standalone',
    background_color: '#f5f3f0',
    theme_color: '#f5f3f0',
    icons: [
      {
        src: '/archive-app-icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/archive-app-icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      }
    ],
  }
}
