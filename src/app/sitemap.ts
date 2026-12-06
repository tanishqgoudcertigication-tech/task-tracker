import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/lib/seo';

const LAST_UPDATED = '2026-12-06T00:00:00.000Z';

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getSiteUrl();

  return [
    {
      url: siteUrl,
      lastModified: LAST_UPDATED,
      changeFrequency: 'weekly',
      priority: 1,
    },
    {
      url: `${siteUrl}/login`,
      lastModified: LAST_UPDATED,
      changeFrequency: 'monthly',
      priority: 0.7,
    },
    {
      url: `${siteUrl}/forgot-password`,
      lastModified: LAST_UPDATED,
      changeFrequency: 'monthly',
      priority: 0.4,
    },
  ];
}
