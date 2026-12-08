import { NextResponse } from 'next/server';
import { getPayload } from 'payload';
import payloadConfig from '@payload-config';
import { logtail } from '@/lib/logtail';
import { verifyQstashRequest } from '@/lib/qstash';
import { markEventCancelledInNotion, syncEventToNotion } from '@/lib/notion';

/**
 * QStash task: mirror one CMS event into Notion (event row + checklist). Safe to
 * repeat: rows are matched by Payload ID and Task Key, so a retry never
 * duplicates anything.
 */
export async function POST(req: Request) {
  let body: { eventId?: number; action?: 'sync' | 'cancel' };
  try {
    body = await verifyQstashRequest(req);
  } catch (err) {
    await logtail.error(
      `API /tasks/sync-event-to-notion: signature verification failed: ${err}`
    );
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (typeof body.eventId !== 'number') {
    return NextResponse.json({ error: 'eventId required' }, { status: 400 });
  }

  try {
    const result =
      body.action === 'cancel'
        ? await markEventCancelledInNotion(body.eventId)
        : await syncEventToNotion(
            await getPayload({ config: payloadConfig }),
            body.eventId
          );
    return NextResponse.json({ received: true, result }, { status: 200 });
  } catch (err) {
    await logtail.error(`API /tasks/sync-event-to-notion: ${err}`, {
      method: 'POST',
      eventId: body.eventId,
      timestamp: new Date().toISOString(),
    });
    // 500 so QStash retries.
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
  }
}
