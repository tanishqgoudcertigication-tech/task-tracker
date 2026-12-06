export const DEFAULT_PRODUCTION_URL = 'https://task-tracker-phi-self.vercel.app';

export function getSiteUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  return DEFAULT_PRODUCTION_URL;
}

export const SEO_CONFIG = {
  name: 'Task Tracker',
  shortName: 'Task Tracker',
  tagline: 'Show up every day',
  title: 'Task Tracker',
  description:
    'Task Tracker is a daily team task tracker for assigning tasks with reference photos, verifying work with completion photo proof, tracking live task progress, and building 365-day accountability streaks.',
  keywords: [
    'Task Tracker',
    'task tracker',
    'TASK TRACKER',
    'task tracker app',
    'daily task tracker',
    'team task tracker',
    'task assignment with photo proof',
    'task progress tracker',
    '365-day streak calendar',
  ],
} as const;

/**
 * Generates schema.org JSON-LD structured data for Google Search rich understanding.
 */
export function buildStructuredDataJsonLd() {
  const siteUrl = getSiteUrl();
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${siteUrl}/#website`,
        url: siteUrl,
        name: 'Task Tracker',
        alternateName: ['task tracker', 'TASK TRACKER', 'Task Tracker App'],
        description: SEO_CONFIG.description,
        inLanguage: 'en-US',
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${siteUrl}/#app`,
        name: 'Task Tracker',
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        url: siteUrl,
        description: SEO_CONFIG.description,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        featureList: [
          'Assign tasks to any teammate with optional reference photos',
          'Upload completion proof photos for finished tasks',
          'Live task progress tracking with teammate breakdowns',
          '365-day verification calendar and streak analytics',
          'Manager approval workflow and team reports',
        ],
      },
    ],
  };
}
