import type { Event } from '@/payload-types';
import { zonedDateParts, zonedWallTimeToUtc } from './broadcastSchedule';

export type EventType = Event['eventType'];

/**
 * Recurring neighborhood nights (Rewind Wednesdays, Physical Media Friday,
 * Brewscares, Bingo, Horror Brunch). Each keeps its own description and poster, and none is
 * driven by a book. All are free except Brewscares (see PAID_EVENT_TYPES).
 */
export const COMMUNITY_EVENT_TYPES = [
  'rww',
  'fri',
  'brew',
  'bingo',
  'brunch',
] as const;

export type CommunityEventType = (typeof COMMUNITY_EVENT_TYPES)[number];

export const isCommunityEventType = (
  eventType?: string | null
): eventType is CommunityEventType =>
  (COMMUNITY_EVENT_TYPES as readonly string[]).includes(eventType ?? '');

/**
 * Types that sell tickets through Stripe (price, ticket count, the on-site
 * ticket page). Every other type is forced to $0 on save.
 */
export const PAID_EVENT_TYPES = ['zvc', 'brew'] as const;

export const isPaidEventType = (eventType?: string | null): boolean =>
  (PAID_EVENT_TYPES as readonly string[]).includes(eventType ?? '');

/** Event types with their own page at /events/[id]. */
export const EVENT_PAGE_TYPES = [...PAID_EVENT_TYPES, 'bookclub'] as const;

export const hasEventPage = (eventType?: string | null): boolean =>
  (EVENT_PAGE_TYPES as readonly string[]).includes(eventType ?? '');

/**
 * Event types that should appear in search engines (own page indexed, in the
 * sitemap, with Event structured data). Everything else is kept out.
 */
export const INDEXED_EVENT_TYPES = ['zvc', 'bookclub'] as const;

export const isIndexedEventType = (eventType?: string | null): boolean =>
  (INDEXED_EVENT_TYPES as readonly string[]).includes(eventType ?? '');

/** Full name of each event type, as subscribers and the admin see it. */
export const EVENT_TYPE_NAMES: Record<EventType, string> = {
  zvc: 'Zero Vision Cinema',
  ahc: 'Astoria Horror Club',
  bookclub: 'Astoria Horror Book Club',
  rww: 'Rewind Wednesdays',
  fri: 'Physical Media Friday',
  brew: 'Brewscares',
  bingo: 'Bingo',
  brunch: 'Horror Brunch',
};

/**
 * Short label that leads each calendar entry's title ("AHC: Underwater
 * (2020)"). The three main series use the names people already call them;
 * the rest keep their full name.
 */
export const CALENDAR_SERIES_LABELS: Record<EventType, string> = {
  zvc: 'ZVC',
  ahc: 'AHC',
  bookclub: 'Book Club',
  rww: EVENT_TYPE_NAMES.rww,
  fri: EVENT_TYPE_NAMES.fri,
  brew: EVENT_TYPE_NAMES.brew,
  bingo: EVENT_TYPE_NAMES.bingo,
  brunch: EVENT_TYPE_NAMES.brunch,
};

/** When each type usually happens, in New York time. weekday: 0 = Sunday. */
export const DEFAULT_SCHEDULE: Record<
  EventType,
  { weekday: number; hour: number; minute: number }
> = {
  zvc: { weekday: 3, hour: 19, minute: 30 },
  ahc: { weekday: 1, hour: 19, minute: 0 },
  bookclub: { weekday: 3, hour: 19, minute: 0 },
  rww: { weekday: 3, hour: 19, minute: 30 },
  fri: { weekday: 5, hour: 20, minute: 0 },
  brew: { weekday: 3, hour: 19, minute: 30 },
  bingo: { weekday: 3, hour: 19, minute: 30 },
  brunch: { weekday: 6, hour: 12, minute: 0 },
};

/**
 * The type's next usual slot strictly after today (New York time): a Monday
 * type picked on a Monday lands on next week's Monday.
 */
export const nextDefaultDatetime = (
  eventType: EventType,
  now: Date = new Date()
): string => {
  const { weekday, hour, minute } = DEFAULT_SCHEDULE[eventType];
  const tz = 'America/New_York';
  const { year, month, day } = zonedDateParts(now, tz);
  const today = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const ahead = (weekday - today + 7) % 7 || 7;
  return zonedWallTimeToUtc(year, month, day + ahead, hour, minute, tz).toISOString();
};

/**
 * Settings field holding each type's default venue, e.g. `defaultVenueRww`.
 * The admin event form pre-fills the venue from it when the type is picked.
 */
export const defaultVenueField = (eventType: EventType) =>
  `defaultVenue${eventType[0].toUpperCase()}${eventType.slice(1)}` as const;

export type FilmFormat = NonNullable<Event['filmFormat']>;

/** How a film is shown. Digital is the norm, so only the others are called out. */
export const FILM_FORMAT_NAMES: Record<FilmFormat, string> = {
  digital: 'Digital',
  vhs: 'VHS',
  '16mm': '16mm',
};

/** Every type but Book Club screens something, so only it has no film format. */
export const hasFilmFormat = (eventType?: string | null): boolean =>
  eventType !== 'bookclub';

/** Rewind Wednesdays is a VHS night; everything else defaults to digital. */
export const defaultFilmFormat = (eventType?: string | null): FilmFormat =>
  eventType === 'rww' ? 'vhs' : 'digital';

/**
 * The event's name as people see it: "Scanners (1981) on VHS" for a VHS or
 * 16mm showing, the stored name unchanged for digital (and for Book Club).
 * The stored `name` stays bare so the admin edits only the title; this is
 * applied wherever the name is shown — the site, emails, Stripe, calendars.
 */
export const eventTitle = (event: {
  name: string;
  eventType?: string | null;
  filmFormat?: Event['filmFormat'];
}): string => {
  const format = event.filmFormat;
  if (!hasFilmFormat(event.eventType) || !format || format === 'digital') {
    return event.name;
  }
  const suffix = ` on ${FILM_FORMAT_NAMES[format]}`;
  // Don't double up on a name that already says it.
  return event.name.toLowerCase().endsWith(suffix.toLowerCase())
    ? event.name
    : `${event.name}${suffix}`;
};
