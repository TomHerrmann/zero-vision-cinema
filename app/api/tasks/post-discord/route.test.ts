import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  verify: vi.fn(),
  find: vi.fn(),
  fetch: vi.fn(),
  fetchMovie: vi.fn(),
  fetchBook: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('@/lib/qstash', () => ({ verifyQstashRequest: h.verify }));
vi.mock('@/lib/logtail', () => ({ logtail: { error: h.logError } }));
vi.mock('payload', () => ({
  getPayload: vi.fn().mockResolvedValue({ find: h.find }),
}));
vi.mock('@payload-config', () => ({ default: {} }));
vi.mock('@/lib/omdb', () => ({ fetchMovieDataByImdbId: h.fetchMovie }));
vi.mock('@/lib/openlibrary', () => ({ fetchBookDataByOpenLibraryId: h.fetchBook }));

import { POST } from './route';

// Sunday 2026-12-13, 10am ET (15:00Z).
const SUNDAY_10AM = new Date('2026-12-13T15:00:00.000Z');
const req = () => new Request('http://localhost/api/tasks/post-discord');

const event = (over: Record<string, unknown> = {}) => ({
  id: 3,
  name: 'The Thing',
  eventType: 'zvc',
  price: 10,
  datetime: '2026-12-13T23:30:00.000Z',
  _status: 'published',
  image: null,
  imdbId: 'tt0084787',
  description: null,
  location: { name: 'SingleCut' },
  ...over,
});

const posted = () => h.fetch.mock.calls.map((c) => JSON.parse(c[1].body));

beforeEach(() => {
  vi.useFakeTimers({ now: SUNDAY_10AM, toFake: ['Date'] });
  process.env.DISCORD_WEBHOOK_URL_TEST = 'https://discord.com/api/webhooks/1/test';
  process.env.DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/2/live';
  delete process.env.DISCORD_POST_TO_LIVE;
  h.verify.mockReset().mockResolvedValue({ kind: 'weekly', dateKey: '2026-12-13' });
  h.find.mockReset().mockResolvedValue({ docs: [event()] });
  h.fetch.mockReset().mockResolvedValue({ ok: true });
  h.fetchMovie.mockReset().mockResolvedValue({ plot: 'Antarctic shape-shifter.', poster: 'https://img/p.jpg' });
  h.fetchBook.mockReset().mockResolvedValue(null);
  h.logError.mockReset();
  vi.stubGlobal('fetch', h.fetch);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('POST /api/tasks/post-discord', () => {
  it('401s on a bad signature and posts nothing', async () => {
    h.verify.mockRejectedValue(new Error('bad'));
    expect((await POST(req())).status).toBe(401);
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('posts the weekly message to the test webhook, with the OMDb plot and poster', async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(String(h.fetch.mock.calls[0][0])).toContain('/webhooks/1/test');
    const [msg] = posted();
    expect(msg.content).toContain('This week at ZVC: Dec 13 – Dec 19');
    expect(msg.embeds[0].description).toContain('Antarctic shape-shifter.');
    expect(msg.embeds[0].thumbnail).toEqual({ url: 'https://img/p.jpg' });
    // Week window: from now to the end of Saturday ET.
    expect(h.find.mock.calls[0][0].where.datetime).toEqual({
      greater_than_equal: '2026-12-13T15:00:00.000Z',
      less_than: '2026-12-20T05:00:00.000Z',
    });
  });

  it("posts the day-of message with today's events only", async () => {
    h.verify.mockResolvedValue({ kind: 'dayof', dateKey: '2026-12-13' });
    await POST(req());
    expect(h.find.mock.calls[0][0].where.datetime.less_than).toBe('2026-12-14T05:00:00.000Z');
    const [msg] = posted();
    expect(msg.content).toBe("Don't forget, The Thing tonight!");
    expect(msg.embeds[0].thumbnail).toEqual({ url: 'https://img/p.jpg' });
  });

  it('drops a post queued for another day', async () => {
    h.verify.mockResolvedValue({ kind: 'dayof', dateKey: '2026-12-12' });
    const body = await (await POST(req())).json();
    expect(body.skipped).toBe(true);
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('posts nothing when there are no events', async () => {
    h.find.mockResolvedValue({ docs: [] });
    const body = await (await POST(req())).json();
    expect(body.reason).toBe('no events');
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('skips loudly when no webhook is configured', async () => {
    delete process.env.DISCORD_WEBHOOK_URL_TEST;
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(h.logError).toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('500s so QStash retries when Discord rejects the post', async () => {
    h.fetch.mockResolvedValue({ ok: false, status: 429, text: async () => 'slow down' });
    expect((await POST(req())).status).toBe(500);
  });

  it('does not retry when the request dies in flight (Discord may have posted)', async () => {
    h.fetch.mockRejectedValue(new TypeError('fetch failed'));
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect((await res.json()).ambiguous).toBe(true);
  });
});
