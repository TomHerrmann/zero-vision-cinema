import { Img, Link, Section, Text } from '@react-email/components';
import { EMAIL_EYEBALL_SLASHED_PNG_URL, ZVC_SITE_URL } from '@/app/constants/constants';
import { REWARD_PURCHASES, WINDOW_DAYS, type LoyaltyNotice } from '@/lib/loyalty';
import {
  BLACKOUT,
  BODY_FONT,
  GLOW,
  LABEL_FONT,
  PANEL,
  RETRO_BLUE,
  STATIC,
  linkStyle,
  sectionTitleStyle,
} from './brand';

const EVENTS_URL = `${ZVC_SITE_URL}/events`;

function fmtLongDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    timeZone: 'America/New_York',
    dateStyle: 'long',
  });
}

/** Headline + body copy for a notice. Exported for tests. */
export function loyaltyCopy(notice: LoyaltyNotice): {
  kicker: string;
  body: string;
} {
  switch (notice.kind) {
    case 'earned':
      return {
        kicker: 'You earned a free ticket',
        body: notice.code
          ? `That's ${REWARD_PURCHASES} purchases in ${WINDOW_DAYS} days. Here's a code for one free ticket to any upcoming screening.`
          : `That's ${REWARD_PURCHASES} purchases in ${WINDOW_DAYS} days. Your free-ticket code is on its way in a separate email.`,
      };
    case 'redeemed':
      return {
        kicker: 'Free ticket',
        body: `This ticket was paid for with your reward code${notice.code ? ` ${notice.code}` : ''}. Thanks for coming back.`,
      };
    case 'voided':
      return {
        kicker: 'Free-ticket code cancelled',
        body: `This order counted toward your free ticket, so code ${notice.code} is no longer valid.`,
      };
  }
}

/**
 * Three crossed-out eyeballs: the purchases that earned the code. Only shown
 * with an earned code now that the program no longer tracks progress.
 */
function Eyes() {
  return (
    <table cellPadding="0" cellSpacing="0" role="presentation" style={eyesTable}>
      <tr>
        {Array.from({ length: REWARD_PURCHASES }, (_, i) => (
          <td key={i} style={eyeCell}>
            <Img
              src={EMAIL_EYEBALL_SLASHED_PNG_URL}
              width="52"
              alt="Purchase counted"
              style={eye}
            />
          </td>
        ))}
      </tr>
    </table>
  );
}

/**
 * Free-ticket block for transactional emails: the copy, and on the purchase
 * that earned a reward, the eyeball tally and the code itself. Sits
 * directly under the ticket (or the refund totals).
 */
export default function LoyaltyProgress({ notice }: { notice: LoyaltyNotice }) {
  const { kicker, body } = loyaltyCopy(notice);
  return (
    <Section style={box}>
      {notice.kind === 'earned' && <Eyes />}
      <Text style={kickerStyle}>{kicker}</Text>
      <Text style={bodyStyle}>{body}</Text>
      {notice.kind === 'earned' && notice.code && (
        <Section style={codeBox}>
          <Text style={codeLabel}>Your code</Text>
          <Text style={codeText}>{notice.code}</Text>
          {notice.expiresAt && (
            <Text style={codeExpiry}>{`Valid through ${fmtLongDate(notice.expiresAt)}`}</Text>
          )}
        </Section>
      )}
      {notice.kind !== 'redeemed' && (
        <Text style={linkLine}>
          <Link href={EVENTS_URL} style={linkStyle}>
            See upcoming screenings
          </Link>
        </Text>
      )}
    </Section>
  );
}

const box: React.CSSProperties = {
  backgroundColor: PANEL,
  border: `1px solid ${RETRO_BLUE}`,
  borderRadius: '6px',
  padding: '18px',
  margin: '0 0 24px',
};
const eyesTable: React.CSSProperties = { margin: '0 0 12px' };
const eyeCell: React.CSSProperties = { paddingRight: '10px' };
const eye: React.CSSProperties = { display: 'block' };
// Headline-sized so the offer draws the eye; Bootzy Condensed like section titles.
const kickerStyle: React.CSSProperties = {
  ...sectionTitleStyle,
  margin: '0 0 8px',
};
const bodyStyle: React.CSSProperties = {
  fontFamily: BODY_FONT,
  color: GLOW,
  fontSize: '17px',
  lineHeight: '1.5',
  margin: '0 0 10px',
};
const codeBox: React.CSSProperties = {
  backgroundColor: BLACKOUT,
  border: `2px dashed ${RETRO_BLUE}`,
  borderRadius: '6px',
  padding: '16px',
  margin: '0 0 12px',
  textAlign: 'center',
};
const codeLabel: React.CSSProperties = {
  fontFamily: LABEL_FONT,
  fontWeight: 700,
  fontSize: '12px',
  letterSpacing: '2px',
  textTransform: 'uppercase',
  color: RETRO_BLUE,
  margin: '0 0 6px',
};
// Monospace so the code reads unambiguously; user-select: all makes one tap
// or click select the whole code for copying (email can't run a copy button).
const codeText: React.CSSProperties = {
  color: GLOW,
  fontFamily: "'Courier New', Courier, monospace",
  fontSize: '26px',
  fontWeight: 'bold',
  letterSpacing: '3px',
  margin: '0 0 6px',
  userSelect: 'all',
  WebkitUserSelect: 'all',
};
const codeExpiry: React.CSSProperties = {
  fontFamily: BODY_FONT,
  color: STATIC,
  fontSize: '15px',
  margin: 0,
};
const linkLine: React.CSSProperties = {
  fontFamily: BODY_FONT,
  fontSize: '16px',
  margin: 0,
};
