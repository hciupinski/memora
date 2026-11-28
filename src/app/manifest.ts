import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Memora',
    short_name: 'Memora',
    description: 'A home for your interfaces.',
    start_url: '/',
    display: 'standalone',
    background_color: '#f5f3ed',
    theme_color: '#24584a',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
