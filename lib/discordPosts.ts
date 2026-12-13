import type { Payload } from 'payload';
import { toWeeklyEvent } from '@/lib/weeklyBroadcast';
import {
  dayOfMessages,
  weeklyMessages,
  type DiscordMessage,
  type DiscordPostKind,
} from '@/lib/discord';
import type { Event } from '@/payload-types';
import { etDayRangeUtc, etWeekRangeUtc } from '@/utils/broadcastSchedule';

/**
 * Build a Discord post from the events as they stand at `now`: published
 * events from `now` to the end of the week (weekly) or of today (day-of), ET.
 * Returns [] when nothing is on. Shared by the task and the test-post script.
 */
export async function buildDiscordPost(
  payload: Payload,
  kind: DiscordPostKind,
  now: Date
): Promise<DiscordMessage[]> {
  const end = kind === 'weekly' ? etWeekRangeUtc(now).end : etDayRangeUtc(now, 0).end;
  const { docs } = await payload.find({
    collection: 'events',
    where: {
      _status: { equals: 'published' },
      datetime: {
        greater_than_equal: now.toISOString(),
        less_than: end.toISOString(),
      },
    },
    sort: 'datetime',
    limit: 100,
    pagination: false,
    depth: 1,
  });
  if (docs.length === 0) return [];

  const events = await Promise.all((docs as Event[]).map(toWeeklyEvent));
  return kind === 'weekly'
    ? weeklyMessages(
        events,
        etWeekRangeUtc(now).start.toISOString(),
        etDayRangeUtc(now, 6).start.toISOString()
      )
    : dayOfMessages(events);
}
