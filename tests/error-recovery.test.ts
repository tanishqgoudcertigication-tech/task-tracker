import React from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin',
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => React.createElement('a', { href, ...rest }, children),
}));

describe('route error boundaries, SSR reload safety & proxy pass-through', () => {
  it('renders AppError cleanly for both Error instances and unknown values', async () => {
    const { default: AppError } = await import('@/app/error');

    const html1 = renderToStaticMarkup(
      React.createElement(AppError, {
        error: new Error('Transient chunk failure'),
        retry: () => {},
      })
    );
    expect(html1).toContain('Something went wrong');
    expect(html1).toContain('Transient chunk failure');
    expect(html1).toContain('Try again');

    const html2 = renderToStaticMarkup(
      React.createElement(AppError, {
        error: 'non-error',
        retry: () => {},
      })
    );
    expect(html2).toContain('An unexpected error occurred while loading this page.');
  });

  it('renders GlobalError with Reload recovery control', async () => {
    const { default: GlobalError } = await import('@/app/global-error');

    const html = renderToStaticMarkup(
      React.createElement(GlobalError, {
        error: new Error('Root crash'),
        retry: () => {},
      })
    );
    expect(html).toContain('Page failed to load');
    expect(html).toContain('Reload');
  });

  it('renders AuthProvider + ChatProvider + NotificationBellDropdown cleanly in SSR without browser globals', async () => {
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    vi.resetModules();

    try {
      const { AuthProvider } = await import('@/context/auth-context');
      const { ChatProvider } = await import('@/context/chat-context');
      const { NotificationBellDropdown } = await import(
        '@/components/ui/notifications-dropdown'
      );

      const html = renderToString(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            ChatProvider,
            null,
            React.createElement(NotificationBellDropdown)
          )
        )
      );

      expect(html).toContain('aria-label="Notifications"');
      expect(html).toContain('aria-label="Task Notifications"');
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
    }
  });

  it('proxy passes through lowercase /admin, /_next, and /api routes without redirecting', async () => {
    const { proxy } = await import('@/proxy');

    for (const path of ['/admin', '/login', '/_next/static/chunk.js', '/api/chat']) {
      const res = proxy(new NextRequest(`https://task-tracker-phi-self.vercel.app${path}`));
      expect(res.status).toBe(200);
    }

    const upperRes = proxy(new NextRequest('https://task-tracker-phi-self.vercel.app/Admin'));
    expect(upperRes.status).toBe(308);
    expect(upperRes.headers.get('location')).toBe('https://task-tracker-phi-self.vercel.app/admin');
  });

  it('renders SecuredLine notice cleanly for auth and workspace views', async () => {
    const { SecuredLine } = await import('@/components/ui/secured-line');

    const defaultHtml = renderToStaticMarkup(React.createElement(SecuredLine));
    expect(defaultHtml).toContain('Secured with encrypted HTTPS &amp; role-protected access');

    const customHtml = renderToStaticMarkup(
      React.createElement(SecuredLine, { label: 'Task Tracker · Secured HTTPS' })
    );
    expect(customHtml).toContain('Task Tracker · Secured HTTPS');
  });
});
