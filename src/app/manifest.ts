import type { MetadataRoute } from 'next';
import { SEO_CONFIG } from '@/lib/seo';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SEO_CONFIG.name,
    short_name: SEO_CONFIG.shortName,
    description: SEO_CONFIG.description,
    start_url: '/',
    display: 'standalone',
    background_color: '#0F1215',
    theme_color: '#FF3B30',
    icons: [
      {
        src: '/icon',
        sizes: '32x32',
        type: 'image/png',
      },
    ],
  };
}
