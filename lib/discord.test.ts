import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WeeklyEvent } from '@/emails/WeeklyEmail';
import {
  dayOfMessages,
  discordWebhookUrl,
  DiscordRejectedError,
  embedChars,
  eventEmbed,
  packEmbeds,
  postDiscordMessage,
  weeklyMessages,
  whenLabel,
} from './discord';

const ev = (over: Partial<WeeklyEvent> = {}): WeeklyEvent => ({
  id: 3,
  typeName: 'Zero Vision Cinema',
  title: 'The Thing',
  datetime: '2026-12-13T00:30:00.000Z', // Sat Dec 12, 7:30 PM ET
  venue: 'SingleCut',
  posterUrl: 'https://img.example/poster.jpg',
  description: null,
  fallbackDescription: 'Antarctic researchers meet a shape-shifter.',
  paid: true,
  ticketUrl: 'https://zerovisioncinema.com/events/3',
  calendarUrl: 'https://zerovisioncinema.com/api/events/3/calendar',
  ...over,
});

describe('eventEmbed', () => {
  it('lays out a paid event like the weekly email row', () => {
    const e = eventEmbed(ev(), 'thumbnail');
    expect(e.author).toEqual({ name: 'Zero Vision Cinema' });
    expect(e.title).toBe('The Thing');
    expect(e.url).toBe('https://zerovisioncinema.com/events/3');
    expect(e.thumbnail).toEqual({ url: 'https://img.example/poster.jpg' });
    expect(e.image).toBeUndefined();
    expect(e.description).toBe(
      '**SAT 12 · 7:30 PM · SingleCut**\n\n' +
        'Antarctic researchers meet a shape-shifter.\n\n' +
        '[Get Tickets](https://zerovisioncinema.com/events/3) · ' +
        '[Add to Calendar](https://zerovisioncinema.com/api/events/3/calendar)'
    );
  });

  it('tags free events and drops the ticket link', () => {
    const e = eventEmbed(ev({ paid: false, ticketUrl: undefined }), 'image');
    expect(e.author).toEqual({ name: 'Zero Vision Cinema · FREE' });
    expect(e.url).toBeUndefined();
    expect(e.description).not.toContain('Get Tickets');
    expect(e.image).toEqual({ url: 'https://img.example/poster.jpg' });
  });

  it("prefers the event's own description over the OMDb plot", () => {
    const description = {
      root: { children: [{ type: 'paragraph', children: [{ text: 'Our words.' }] }] },
    } as unknown as WeeklyEvent['description'];
    expect(eventEmbed(ev({ description }), 'image').description).toContain('Our words.');
    expect(eventEmbed(ev({ description }), 'image').description).not.toContain('Antarctic');
  });

  it('trims long descriptions at a word', () => {
    const long = 'word '.repeat(400);
    const d = eventEmbed(ev({ fallbackDescription: long }), 'image').description!;
    expect(d).toContain('…');
    expect(d.length).toBeLessThan(900);
  });
});

describe('whenLabel', () => {
  it('formats in New York time', () => {
    expect(whenLabel('2026-12-13T17:00:00.000Z')).toBe('SUN 13 · 12:00 PM');
  });
});

describe('packEmbeds', () => {
  it('keeps to 10 embeds and 6,000 characters per message', () => {
    const embeds = Array.from({ length: 23 }, () => eventEmbed(ev({ fallbackDescription: 'x'.repeat(690) }), 'thumbnail'));
    const groups = packEmbeds(embeds);
    expect(groups.flat()).toHaveLength(23);
    for (const g of groups) {
      expect(g.length).toBeLessThanOrEqual(10);
      expect(g.reduce((n, e) => n + embedChars(e), 0)).toBeLessThanOrEqual(6000);
    }
  });
});

describe('messages', () => {
  it('weekly: email heading, range, intro and More Events link first', () => {
    const msgs = weeklyMessages([ev(), ev({ id: 4 })], '2026-12-13T05:00:00.000Z', '2026-12-19T05:00:00.000Z');
    expect(msgs).toHaveLength(1);
    expect(msgs[0].content).toBe(
      "**This week at ZVC: Dec 13 – Dec 19**\nSee what's playing at your NYC film community.\n" +
        '[More Events](<https://zerovisioncinema.com/events>)'
    );
    expect(msgs[0].embeds).toHaveLength(2);
  });

  it("day-of: one message per event, opening with Tom's line", () => {
    const msgs = dayOfMessages([ev(), ev({ id: 4, title: 'Alien' })]);
    expect(msgs.map((m) => m.content)).toEqual([
      "Don't forget, The Thing tonight!",
      "Don't forget, Alien tonight!",
    ]);
    expect(msgs[0].embeds).toEqual([eventEmbed(ev(), 'thumbnail')]);
  });
});

describe('discordWebhookUrl', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('uses the test webhook by default, even when the live one is set', () => {
    process.env.DISCORD_WEBHOOK_URL_TEST = 'https://discord.com/api/webhooks/test';
    process.env.DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/live';
    delete process.env.DISCORD_POST_TO_LIVE;
    expect(discordWebhookUrl()).toBe('https://discord.com/api/webhooks/test');
  });

  it('uses the live webhook only when DISCORD_POST_TO_LIVE=true', () => {
    process.env.DISCORD_WEBHOOK_URL_TEST = 'https://discord.com/api/webhooks/test';
    process.env.DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/live';
    process.env.DISCORD_POST_TO_LIVE = 'true';
    expect(discordWebhookUrl()).toBe('https://discord.com/api/webhooks/live');
  });

  it('is undefined when nothing is configured', () => {
    delete process.env.DISCORD_WEBHOOK_URL_TEST;
    delete process.env.DISCORD_POST_TO_LIVE;
    expect(discordWebhookUrl()).toBeUndefined();
  });
});

describe('postDiscordMessage', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('posts with wait=true and mentions disabled', async () => {
    fetchMock.mockResolvedValue({ ok: true });
    await postDiscordMessage('https://discord.com/api/webhooks/1/abc', { content: 'hi' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://discord.com/api/webhooks/1/abc?wait=true');
    expect(JSON.parse(init.body)).toEqual({ content: 'hi', allowed_mentions: { parse: [] } });
  });

  it('throws DiscordRejectedError on an error response', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => 'bad' });
    await expect(
      postDiscordMessage('https://discord.com/api/webhooks/1/abc', { content: 'hi' })
    ).rejects.toBeInstanceOf(DiscordRejectedError);
  });
});
