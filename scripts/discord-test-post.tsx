/**
 * Post a Discord message to the TEST channel right now, built from the live
 * events exactly as the scheduled task would build it.
 *
 *   npm run discord:test -- --kind weekly --dry-run          # print the JSON
 *   npm run discord:test -- --kind dayof                     # post to the test channel
 *   npm run discord:test -- --kind dayof --at 2026-12-18T17:00:00Z
 *                                                            # as if it were that moment
 *
 * Always posts to DISCORD_WEBHOOK_URL_TEST, never the live channel, whatever
 * DISCORD_POST_TO_LIVE says. Reads events from production via
 * scripts/with-prod-env.sh (which also sets NODE_ENV=production so Payload
 * doesn't push schema changes).
 */
import { getPayload } from 'payload';
import payloadConfig from '@/payload.config';
import { postDiscordMessage, type DiscordPostKind } from '@/lib/discord';
import { buildDiscordPost } from '@/lib/discordPosts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const kind = arg('kind') as DiscordPostKind | undefined;
  const at = arg('at');
  const now = at ? new Date(at) : new Date();

  if ((kind !== 'weekly' && kind !== 'dayof') || Number.isNaN(now.getTime())) {
    console.error('usage: --kind <weekly|dayof> [--at <ISO time>] [--dry-run]');
    process.exit(2);
  }
  if (process.env.NODE_ENV !== 'production') {
    console.error('Refusing to run without NODE_ENV=production. Use `npm run discord:test`.');
    process.exit(1);
  }

  const webhookUrl = process.env.DISCORD_WEBHOOK_URL_TEST;
  if (!dryRun && (!webhookUrl || webhookUrl === '[SENSITIVE]')) {
    console.error('DISCORD_WEBHOOK_URL_TEST is not set (or pulled as [SENSITIVE]: export it in your shell before running).');
    process.exit(1);
  }

  const payload = await getPayload({ config: payloadConfig });
  const messages = await buildDiscordPost(payload, kind, now);

  console.log(`mode  ${dryRun ? 'DRY RUN' : 'POST to test channel'}`);
  console.log(`kind  ${kind}   as of ${now.toISOString()}`);
  console.log(`${messages.length} message(s)\n`);
  console.log(JSON.stringify(messages, null, 2));

  if (dryRun || messages.length === 0) return;
  for (const m of messages) await postDiscordMessage(webhookUrl!, m);
  console.log('\nPosted.');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
