import { ZVC_SITE_URL } from '@/app/constants/constants';
import { WEEKLY_INTRO, weekRangeLabel, type WeeklyEvent } from '@/emails/WeeklyEmail';
import { richTextIsEmpty, richTextToPlain } from '@/utils/richText';

/**
 * Discord posts for the events channel, sent through a channel webhook (no bot).
 * The webhook's own name and avatar, set in Discord, are what the posts show.
 *
 *  - Weekly post: mirrors the Sunday "This week at ZVC" email — same events,
 *    posters, descriptions (the event's own, else the OMDb / Open Library one),
 *    times, venues and ticket links.
 *  - Day-of post: one message per event, "Don't forget, {title} tonight!"
 *    followed by the same event card as the weekly post.
 *
 * Every word here is Tom and Mary's: either copied from the weekly email or
 * the day-of opener they gave. Change wording here, not in the builders.
 */

/** Tom's day-of opener, one per event. */
export const dayOfOpener = (title: string) => `Don't forget, ${title} tonight!`;

// Labels reused verbatim from the weekly email (emails/WeeklyEmail.tsx).
const WEEKLY_KICKER = 'This week at ZVC';
const TICKETS_LABEL = 'Get Tickets';
const CALENDAR_LABEL = 'Add to Calendar';
const MORE_EVENTS_LABEL = 'More Events';
const FREE_TAG = 'FREE';

/** RETRO_BLUE from the email brand (emails/components/brand.tsx) as the embed's side stripe. */
const EMBED_COLOR = 0x9eb7cc;

// Discord's hard limits: 10 embeds and 6,000 embed characters per message,
// 4,096 per description, 256 per title. Descriptions are trimmed well under
// the cap so a full week still fits in one or two messages.
const MAX_EMBEDS = 10;
const MAX_EMBED_CHARS = 6000;
const MAX_DESCRIPTION = 700;
const MAX_TITLE = 256;

const TZ = 'America/New_York';

export type DiscordEmbed = {
  title?: string;
  url?: string;
  description?: string;
  color?: number;
  author?: { name: string };
  fields?: { name: string; value: string; inline?: boolean }[];
  thumbnail?: { url: string };
  image?: { url: string };
};

export type DiscordMessage = {
  content?: string;
  embeds?: DiscordEmbed[];
};

export type DiscordPostKind = 'weekly' | 'dayof';

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const atWord = cut.lastIndexOf(' ');
  return `${(atWord > max * 0.6 ? cut.slice(0, atWord) : cut).trimEnd()}…`;
}

/** "SUN 13 · 7:30 PM" — the weekly email's date line plus its time. */
export function whenLabel(iso: string): string {
  const d = new Date(iso);
  const dow = d
    .toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short' })
    .toUpperCase();
  const day = d.toLocaleDateString('en-US', { timeZone: TZ, day: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { timeZone: TZ, timeStyle: 'short' });
  return `${dow} ${day} · ${time}`;
}

function descriptionText(ev: WeeklyEvent): string {
  if (!richTextIsEmpty(ev.description ?? undefined)) {
    return richTextToPlain(ev.description);
  }
  return ev.fallbackDescription?.trim() ?? '';
}

/**
 * One event as an embed, laid out like a row of the weekly email: type (and
 * FREE tag), title, time and venue, description, then the ticket / calendar
 * links. `poster: 'thumbnail'` puts the poster beside the text (the weekly
 * layout); `'image'` shows it full width (the day-of post).
 */
export function eventEmbed(
  ev: WeeklyEvent,
  poster: 'thumbnail' | 'image'
): DiscordEmbed {
  const links = [
    ev.paid && ev.ticketUrl ? `[${TICKETS_LABEL}](${ev.ticketUrl})` : null,
    `[${CALENDAR_LABEL}](${ev.calendarUrl})`,
  ]
    .filter(Boolean)
    .join(' · ');

  const desc = truncate(descriptionText(ev), MAX_DESCRIPTION);
  const where = ev.venue ? ` · ${ev.venue}` : '';

  return {
    author: { name: ev.paid ? ev.typeName : `${ev.typeName} · ${FREE_TAG}` },
    title: truncate(ev.title, MAX_TITLE),
    ...(ev.ticketUrl ? { url: ev.ticketUrl } : {}),
    description: [`**${whenLabel(ev.datetime)}${where}**`, desc, links]
      .filter(Boolean)
      .join('\n\n'),
    color: EMBED_COLOR,
    ...(ev.posterUrl ? { [poster]: { url: ev.posterUrl } } : {}),
  };
}

/** Characters Discord counts toward the 6,000-per-message embed limit. */
export function embedChars(e: DiscordEmbed): number {
  return (
    (e.title?.length ?? 0) +
    (e.description?.length ?? 0) +
    (e.author?.name.length ?? 0) +
    (e.fields ?? []).reduce((n, f) => n + f.name.length + f.value.length, 0)
  );
}

/** Pack embeds into as few messages as Discord's limits allow, in order. */
export function packEmbeds(embeds: DiscordEmbed[]): DiscordEmbed[][] {
  const groups: DiscordEmbed[][] = [];
  let current: DiscordEmbed[] = [];
  let chars = 0;
  for (const e of embeds) {
    const n = embedChars(e);
    if (current.length > 0 && (current.length === MAX_EMBEDS || chars + n > MAX_EMBED_CHARS)) {
      groups.push(current);
      current = [];
      chars = 0;
    }
    current.push(e);
    chars += n;
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

/**
 * The Sunday post. First message carries the email's heading, date range and
 * intro line plus the "More Events" link; events follow as embeds, split over
 * extra messages only if a big week overflows Discord's limits.
 */
export function weeklyMessages(
  events: WeeklyEvent[],
  weekStart: string,
  weekEnd: string
): DiscordMessage[] {
  const header = [
    `**${WEEKLY_KICKER}: ${weekRangeLabel(weekStart, weekEnd)}**`,
    WEEKLY_INTRO,
    `[${MORE_EVENTS_LABEL}](<${ZVC_SITE_URL}/events>)`,
  ].join('\n');
  const groups = packEmbeds(events.map((ev) => eventEmbed(ev, 'thumbnail')));
  return groups.map((embeds, i) => (i === 0 ? { content: header, embeds } : { embeds }));
}

/** The day-of post: one message per event, Tom's opener then the weekly card. */
export function dayOfMessages(events: WeeklyEvent[]): DiscordMessage[] {
  return events.map((ev) => ({
    content: dayOfOpener(ev.title),
    embeds: [eventEmbed(ev, 'thumbnail')],
  }));
}

/**
 * Which webhook to post to. The test channel unless DISCORD_POST_TO_LIVE is
 * "true" (production only, set once Tom approves the switch) — so previews and
 * local runs can never reach the real channel.
 */
export function discordWebhookUrl(): string | undefined {
  if (process.env.DISCORD_POST_TO_LIVE === 'true' && process.env.DISCORD_WEBHOOK_URL) {
    return process.env.DISCORD_WEBHOOK_URL;
  }
  return process.env.DISCORD_WEBHOOK_URL_TEST || undefined;
}

export class DiscordRejectedError extends Error {
  constructor(
    public status: number,
    body: string
  ) {
    super(`Discord webhook ${status}: ${body}`);
  }
}

/**
 * Post one message. Throws DiscordRejectedError when Discord answers with an
 * error (nothing was posted, so a retry is safe); a network failure rethrows
 * as-is (outcome unknown — the caller must not retry blindly).
 *
 * `allowed_mentions: { parse: [] }` stops an "@everyone" in an event
 * description from pinging the server.
 */
export async function postDiscordMessage(
  webhookUrl: string,
  message: DiscordMessage
): Promise<void> {
  const url = new URL(webhookUrl);
  url.searchParams.set('wait', 'true');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...message, allowed_mentions: { parse: [] } }),
  });
  if (!res.ok) {
    throw new DiscordRejectedError(res.status, await res.text());
  }
}
