import type { EventType } from '@/utils/eventTypes';
import { zonedDateParts } from '@/utils/broadcastSchedule';

export type EventTaskTemplate = {
  /** Stable key, stored on the Notion row so a re-sync never duplicates it. */
  key: string;
  /** Task name, in Tom and Mary's own words. */
  title: string;
  /** Due this many days before the event (New York date). PROPOSED, adjust freely. */
  daysBefore: number;
  optional?: boolean;
  /** Event types this task does not apply to. */
  skipFor?: readonly EventType[];
};

/**
 * The checklist every published event gets in Notion. Edit this list to change
 * what new events receive; existing Notion rows are left alone except for
 * re-dating when the event date moves.
 */
export const EVENT_TASKS: readonly EventTaskTemplate[] = [
  {
    key: 'promo-images',
    title:
      'Create promo images (event banner (16:9), next week banner (16:9), partiful / ig (1:1), tiktok (9:16))',
    daysBefore: 10,
  },
  {
    key: 'upcoming-trailer',
    title: 'Create upcoming trailer (next week, mm.dd date)',
    daysBefore: 9,
  },
  {
    key: 'trailer-reel',
    title: 'Create trailer reel',
    daysBefore: 8,
    skipFor: ['bookclub'],
  },
  {
    key: 'secure-feature',
    title:
      'Secure feature - rip or download main feature, spot check to make sure it plays through',
    daysBefore: 8,
    skipFor: ['bookclub'],
  },
  { key: 'post-copy', title: 'Write post copy', daysBefore: 8 },
  {
    key: 'schedule-buffer',
    title:
      'Schedule post on Buffer - one week out - invite @astoriahorrorclub and the venue to collaborate',
    daysBefore: 7,
  },
  { key: 'discord', title: 'Post on Discord', daysBefore: 7 },
  {
    key: 'confirm-partiful-reddit',
    title: 'Confirm Partiful and Reddit posts auto generated (automated by Muse)',
    daysBefore: 6,
  },
  { key: 'intro-notes', title: 'Write intro notes', daysBefore: 2 },
  {
    key: 'substack',
    title: 'OPTIONAL - write substack piece',
    daysBefore: 3,
    optional: true,
  },
  {
    key: 'video',
    title: 'OPTIONAL - record video',
    daysBefore: 3,
    optional: true,
  },
];

export const tasksForEventType = (eventType: EventType) =>
  EVENT_TASKS.filter((t) => !t.skipFor?.includes(eventType));

/** YYYY-MM-DD, `daysBefore` days ahead of the event's New York calendar date. */
export function taskDueDate(eventDatetime: string | Date, daysBefore: number): string {
  const { year, month, day } = zonedDateParts(
    new Date(eventDatetime),
    'America/New_York'
  );
  const d = new Date(Date.UTC(year, month - 1, day - daysBefore));
  return d.toISOString().slice(0, 10);
}
