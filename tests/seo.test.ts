import { afterEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import manifest from '@/app/manifest';
import { proxy } from '@/proxy';
import {
  buildStructuredDataJsonLd,
  DEFAULT_PRODUCTION_URL,
  getSiteUrl,
} from '@/lib/seo';

describe('SEO metadata, sitemap, robots, and JSON-LD configuration', () => {
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;

  afterEach(() => {
    if (originalSiteUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SITE_URL;
    } else {
      process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
    }
  });

  it('defaults canonical site URL to the Vercel deployment URL', () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    expect(getSiteUrl()).toBe(DEFAULT_PRODUCTION_URL);
    expect(getSiteUrl()).toBe('https://task-tracker-phi-self.vercel.app');
  });

  it('generates sitemap entries, robots rules, manifest, and schema.org JSON-LD', () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;

    const robotConfig = robots();
    expect(robotConfig.sitemap).toBe('https://task-tracker-phi-self.vercel.app/sitemap.xml');

    const sitemapEntries = sitemap();
    expect(sitemapEntries.map((e) => e.url)).toContain(
      'https://task-tracker-phi-self.vercel.app'
    );

    const webManifest = manifest();
    expect(webManifest.name).toBe('Task Tracker');
    expect(webManifest.start_url).toBe('/');

    const jsonLd = buildStructuredDataJsonLd();
    expect(jsonLd['@context']).toBe('https://schema.org');
    expect(jsonLd['@graph']).toHaveLength(2);
    expect(jsonLd['@graph'][0].name).toBe('Task Tracker');
    expect(jsonLd['@graph'][0].alternateName).toEqual(
      expect.arrayContaining(['task tracker', 'TASK TRACKER'])
    );
    expect(jsonLd['@graph'][1]['@type']).toBe('SoftwareApplication');
    expect(jsonLd['@graph'][1].name).toBe('Task Tracker');
  });

  it('redirects mixed/uppercase routes to lowercase canonical URLs while preserving query token casing', () => {
    const upperRes = proxy(
      new NextRequest('https://task-tracker-phi-self.vercel.app/Reset-Password?token_hash=AbC123XyZ&type=recovery')
    );
    expect(upperRes.status).toBe(308);
    expect(upperRes.headers.get('location')).toBe(
      'https://task-tracker-phi-self.vercel.app/reset-password?token_hash=AbC123XyZ&type=recovery'
    );

    const lowerRes = proxy(
      new NextRequest('https://task-tracker-phi-self.vercel.app/login')
    );
    expect(lowerRes.status).toBe(200);
    expect(lowerRes.headers.get('location')).toBeNull();

    const apiRes = proxy(
      new NextRequest('https://task-tracker-phi-self.vercel.app/api/Tasks')
    );
    expect(apiRes.status).toBe(200);
    expect(apiRes.headers.get('location')).toBeNull();
  });
});
