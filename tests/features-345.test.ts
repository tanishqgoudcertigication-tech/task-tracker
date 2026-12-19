import { describe, expect, it, afterEach } from 'vitest';
import {
  isValidChatAttachmentPath,
  messageMentionsUser,
  parseChatSegments,
} from '@/lib/chat';
import { POST as cronRemindersPost } from '@/app/api/cron/deadline-reminders/route';

describe('chat collaboration & security features (sections 3, 4, 5)', () => {
  const origCronSecret = process.env.CRON_SECRET;

  afterEach(() => {
    if (origCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = origCronSecret;
  });

  it('validates chat attachment paths strictly and enforces owner prefix', () => {
    expect(isValidChatAttachmentPath('assigned/user-1/1234-abc.png', 'user-1')).toBe(true);
    expect(isValidChatAttachmentPath('completed/user-1/doc.pdf', 'user-1')).toBe(true);
    expect(isValidChatAttachmentPath('assigned/user-2/1234-abc.png', 'user-1')).toBe(false);
    expect(isValidChatAttachmentPath('assigned/user-1/../user-2/a.png', 'user-1')).toBe(false);
    expect(isValidChatAttachmentPath('other/user-1/a.png', 'user-1')).toBe(false);
    expect(isValidChatAttachmentPath('assigned\\user-1\\a.png', 'user-1')).toBe(false);
  });

  it('detects @mentions and parses safe tokens for @mentions and #task links', () => {
    expect(messageMentionsUser('Hey @Alice please check', 'Alice Smith', 'a@co.com')).toBe(true);
    expect(messageMentionsUser('Ping @alice.dev', 'Other', 'alice.dev@co.com')).toBe(true);
    expect(messageMentionsUser('Email alice@co.com', 'Alice', 'alice@co.com')).toBe(false);
    expect(messageMentionsUser('No mentions here', 'Alice', 'alice@co.com')).toBe(false);

    const segments = parseChatSegments('Check @Alice on #task-42 today');
    expect(segments).toEqual([
      { type: 'text', value: 'Check ' },
      { type: 'mention', value: '@Alice' },
      { type: 'text', value: ' on ' },
      { type: 'task', value: '#task-42', taskRef: 'task-42' },
      { type: 'text', value: ' today' },
    ]);
  });

  it('protects deadline-reminders cron endpoint with CRON_SECRET', async () => {
    delete process.env.CRON_SECRET;
    const unconfigured = await cronRemindersPost(
      new Request('http://localhost/api/cron/deadline-reminders', { method: 'POST' })
    );
    expect(unconfigured.status).toBe(503);

    process.env.CRON_SECRET = 'super-secret-cron-token';
    const unauthorized = await cronRemindersPost(
      new Request('http://localhost/api/cron/deadline-reminders', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong-token' },
      })
    );
    expect(unauthorized.status).toBe(401);
  });
});
