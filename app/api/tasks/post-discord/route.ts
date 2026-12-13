import { NextResponse } from 'next/server';
import { getPayload } from 'payload';
import payloadConfig from '@payload-config';
import { logtail } from '@/lib/logtail';
import { verifyQstashRequest } from '@/lib/qstash';
import {
  DiscordRejectedError,
  discordWebhookUrl,
  postDiscordMessage,
  type DiscordMessage,
  type DiscordPostKind,
} from '@/lib/discord';
import { buildDiscordPost } from '@/lib/discordPosts';
import { etDateKey } from '@/utils/broadcastSchedule';

type Body = { kind?: DiscordPostKind; dateKey?: string };

/**
 * QStash-delivered task: post to the Discord events channel. Queued by the
 * daily 9am ET run (`/api/tasks/send-due-broadcasts`) with a delivery time:
 *
 *  - `weekly` (Sundays, 10am ET): the "This week at ZVC" email's events.
 *  - `dayof`  (any day with events, noon ET): one "Don't forget, {title} tonight!" per event.
 *
 * Events are read when the post goes out, not when it was queued, so edits made
 * that morning are picked up and events that have already started are left out.
 *
 * No double posts, without storing anything:
 *  - the dispatcher queues each post with a per-day QStash deduplicationId;
 *  - a post that arrives on a different ET day than it was queued for is dropped;
 *  - Discord rejecting the first message (nothing posted) → 500, QStash retries;
 *  - a network failure mid-request (Discord may have posted) or a failure after
 *    the first message went up → logged and NOT retried. A missed post can be
 *    redone by hand; a duplicate can't be taken back.
 */
export async function POST(req: Request) {
  let body: Body;
  try {
    body = await verifyQstashRequest<Body>(req);
  } catch (err) {
    await logtail.error(
      `API /tasks/post-discord: signature verification failed: ${err}`
    );
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { kind, dateKey } = body;
  const now = new Date();
  const label = `${kind} ${dateKey}`;

  if (kind !== 'weekly' && kind !== 'dayof') {
    return NextResponse.json({ error: 'Unknown kind' }, { status: 400 });
  }
  if (dateKey !== etDateKey(now)) {
    return NextResponse.json(
      { received: true, skipped: true, reason: 'stale: queued for another day' },
      { status: 200 }
    );
  }

  const webhookUrl = discordWebhookUrl();
  if (!webhookUrl) {
    await logtail.error(
      `API /tasks/post-discord: DISCORD_WEBHOOK_URL_TEST not set; skipping ${label}`
    );
    return NextResponse.json({ received: true, skipped: true }, { status: 200 });
  }

  let messages: DiscordMessage[];
  try {
    const payload = await getPayload({ config: payloadConfig });
    messages = await buildDiscordPost(payload, kind, now);
  } catch (err) {
    await logtail.error(`API /tasks/post-discord: ${label} failed: ${err}`);
    return NextResponse.json({ error: 'Discord post failed' }, { status: 500 });
  }

  if (messages.length === 0) {
    return NextResponse.json(
      { received: true, skipped: true, reason: 'no events' },
      { status: 200 }
    );
  }

  for (let i = 0; i < messages.length; i++) {
    try {
      await postDiscordMessage(webhookUrl, messages[i]);
    } catch (err) {
      const nothingPosted = i === 0 && err instanceof DiscordRejectedError;
      if (nothingPosted) {
        await logtail.error(`API /tasks/post-discord: ${label} rejected: ${err}`);
        return NextResponse.json({ error: 'Discord rejected the post' }, { status: 500 });
      }
      await logtail.error(
        `API /tasks/post-discord: ${label} failed on message ${i + 1}/${messages.length}: ${err}. ` +
          'NOT retried — check the channel and post the rest by hand if needed.'
      );
      return NextResponse.json(
        { received: true, ambiguous: true, posted: i },
        { status: 200 }
      );
    }
  }

  return NextResponse.json(
    { received: true, kind, messages: messages.length },
    { status: 200 }
  );
}
