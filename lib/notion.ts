import type { Payload } from 'payload';
import type { Event, Location } from '@/payload-types';
import { ZVC_SITE_URL } from '@/app/constants/constants';
import {
  EVENT_TYPE_NAMES,
  eventTitle,
  hasEventPage,
} from '@/utils/eventTypes';
import { tasksForEventType, taskDueDate } from '@/utils/eventTasks';

/**
 * One-way sync of CMS events into Notion: an Events row per event plus its
 * checklist rows in the Tasks database. Only event facts go to Notion (title,
 * date, venue, type, link) — never customer data.
 *
 * Env: NOTION_TOKEN (internal integration, shared with both databases),
 * NOTION_EVENTS_DATABASE_ID, NOTION_TASKS_DATABASE_ID.
 */
const NOTION_VERSION = '2022-06-28';

async function notion<T = any>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  const res = await fetch(`https://api.notion.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.NOTION_TOKEN}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    throw new Error(`Notion ${method} ${path} failed: ${res.status} ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}

export const notionConfigured = () =>
  Boolean(
    process.env.NOTION_TOKEN &&
      process.env.NOTION_EVENTS_DATABASE_ID &&
      process.env.NOTION_TASKS_DATABASE_ID
  );

const text = (content: string) => [{ type: 'text', text: { content } }];

function eventProperties(event: Event, venue: string | undefined) {
  const props: Record<string, unknown> = {
    Event: { title: text(eventTitle(event)) },
    'Payload ID': { rich_text: text(String(event.id)) },
    'Event Type': { select: { name: EVENT_TYPE_NAMES[event.eventType] } },
    Date: { date: { start: event.datetime } },
    Venue: { rich_text: text(venue ?? '') },
    Status: { select: { name: 'Scheduled' } },
  };
  const link = event.paymentLink
    ? event.paymentLink
    : hasEventPage(event.eventType)
      ? `${ZVC_SITE_URL}/events/${event.id}`
      : null;
  props['Ticket Link'] = { url: link };
  return props;
}

async function findEventPage(payloadId: number | string) {
  const res = await notion(`databases/${process.env.NOTION_EVENTS_DATABASE_ID}/query`, {
    filter: { property: 'Payload ID', rich_text: { equals: String(payloadId) } },
    page_size: 1,
  });
  return res.results[0] as { id: string } | undefined;
}

/** Create or update the event's Notion row, and its checklist the first time. */
export async function syncEventToNotion(payload: Payload, eventId: number) {
  const event = (await payload.findByID({
    collection: 'events',
    id: eventId,
    depth: 1,
  })) as Event;
  if (event._status !== 'published') return { skipped: 'not published' };

  const venue =
    typeof event.location === 'object' ? (event.location as Location).name : undefined;
  const properties = eventProperties(event, venue ?? undefined);

  let page = await findEventPage(event.id);
  const isNew = !page;
  if (page) {
    await notion(`pages/${page.id}`, { properties }, 'PATCH');
  } else {
    page = await notion('pages', {
      parent: { database_id: process.env.NOTION_EVENTS_DATABASE_ID },
      properties,
    });
  }

  // Existing checklist rows for this event, keyed by Task Key.
  const existing = await notion(`databases/${process.env.NOTION_TASKS_DATABASE_ID}/query`, {
    filter: { property: 'Event', relation: { contains: page!.id } },
    page_size: 100,
  });
  const byKey = new Map<string, any>();
  for (const row of existing.results) {
    const key = row.properties?.['Task Key']?.rich_text?.[0]?.plain_text;
    if (key) byKey.set(key, row);
  }

  let created = 0;
  let redated = 0;
  for (const task of tasksForEventType(event.eventType)) {
    const due = taskDueDate(event.datetime, task.daysBefore);
    const row = byKey.get(task.key);
    if (!row) {
      await notion('pages', {
        parent: { database_id: process.env.NOTION_TASKS_DATABASE_ID },
        properties: {
          Task: { title: text(task.title) },
          Event: { relation: [{ id: page!.id }] },
          'Task Key': { rich_text: text(task.key) },
          'Days Before Event': { number: task.daysBefore },
          Optional: { checkbox: Boolean(task.optional) },
          'Due Date': { date: { start: due } },
        },
      });
      created++;
    } else if (
      row.properties?.['Due Date']?.date?.start !== due &&
      row.properties?.Status?.status?.name !== 'Completed'
    ) {
      await notion(`pages/${row.id}`, { properties: { 'Due Date': { date: { start: due } } } }, 'PATCH');
      redated++;
    }
  }
  return { isNew, created, redated };
}

/** Mark the event's Notion row Cancelled (event deleted in the CMS). */
export async function markEventCancelledInNotion(eventId: number | string) {
  const page = await findEventPage(eventId);
  if (!page) return { skipped: 'no notion row' };
  await notion(`pages/${page.id}`, { properties: { Status: { select: { name: 'Cancelled' } } } }, 'PATCH');
  return { cancelled: true };
}
