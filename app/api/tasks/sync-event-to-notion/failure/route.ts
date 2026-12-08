import { NextResponse } from 'next/server';
import { logtail } from '@/lib/logtail';
import { verifyQstashRequest } from '@/lib/qstash';
import { summarizeQstashFailure } from '@/lib/qstashFailure';

/** QStash `failureCallback` for the Notion sync: logs once retries are exhausted. */
export async function POST(req: Request) {
  let failure: unknown;
  try {
    failure = await verifyQstashRequest(req);
  } catch (err) {
    await logtail.error(
      `API /tasks/sync-event-to-notion/failure: signature verification failed: ${err}`
    );
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await logtail.error(
    `API /tasks/sync-event-to-notion: Notion sync FAILED after all retries (dead-lettered)`,
    { failure: summarizeQstashFailure(failure), timestamp: new Date().toISOString() }
  );
  return NextResponse.json({ received: true }, { status: 200 });
}
