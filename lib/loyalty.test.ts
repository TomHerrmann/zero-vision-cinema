import { describe, it, expect, vi } from 'vitest';
import type { Payload } from 'payload';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  claimReward,
  findUsableReward,
  generateRewardCode,
  getRefundEmailNotice,
  getTicketEmailNotice,
  isRewardUsable,
  normalizeRewardCode,
  voidRewardForRefund,
  voidUsableRewardsForCustomer,
} from './loyalty';

const NOW = new Date('2026-09-18T12:00:00.000Z');
const daysAgo = (n: number) =>
  new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString();

type O = Record<string, unknown>;
const order = (id: number, over: Partial<O> = {}): O => ({
  id,
  customerId: 'cus_1',
  amountPaid: 13,
  transactionDate: daysAgo(1),
  refundedAt: null,
  item: { relationTo: 'events', value: 3 },
  earnedReward: null,
  redeemedReward: null,
  ...over,
});

/** Fake Payload: `find` returns `orders`/`rewards` docs; raw SQL goes to `exec`. */
function fakePayload() {
  const h = {
    orders: [] as O[],
    rewards: [] as Record<string, unknown>[],
    find: vi.fn(),
    findByID: vi.fn(),
    create: vi.fn(),
    delete: vi.fn(),
    exec: vi.fn(),
  };
  h.find.mockImplementation(async ({ collection }: { collection: string }) => ({
    docs: collection === 'orders' ? h.orders : h.rewards,
  }));
  h.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 99, ...data }));
  h.exec.mockResolvedValue({ rows: [] });
  const payload = {
    find: h.find,
    findByID: h.findByID,
    create: h.create,
    delete: h.delete,
    db: { drizzle: { execute: h.exec } },
  } as unknown as Payload;
  return { h, payload };
}

describe('codes', () => {
  it('generates ZVC-XXXX-XXXX with no ambiguous characters', () => {
    for (let i = 0; i < 50; i++) {
      expect(generateRewardCode()).toMatch(/^ZVC-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    }
  });

  it('normalizes case, spaces and dashes', () => {
    expect(normalizeRewardCode(' zvc 7k3q m9xa ')).toBe('ZVC-7K3Q-M9XA');
    expect(normalizeRewardCode('ZVC-7K3Q-M9XA')).toBe('ZVC-7K3Q-M9XA');
    expect(normalizeRewardCode('')).toBe('');
  });
});

describe('isRewardUsable', () => {
  const base = { redeemedAt: null, voidedAt: null, expiresAt: daysAgo(-1) };
  it('is usable when unused and unexpired', () => {
    expect(isRewardUsable(base, NOW)).toBe(true);
  });
  it.each([
    ['redeemed', { redeemedAt: daysAgo(0) }],
    ['voided', { voidedAt: daysAgo(0) }],
    ['expired', { expiresAt: daysAgo(0.001) }],
  ])('is not usable when %s', (_l, over) => {
    expect(isRewardUsable({ ...base, ...over }, NOW)).toBe(false);
  });
});

describe('findUsableReward / claimReward', () => {
  it('finds a usable code regardless of formatting', async () => {
    const f = fakePayload();
    f.h.rewards = [
      {
        id: 5,
        code: 'ZVC-7K3Q-M9XA',
        redeemedAt: null,
        voidedAt: null,
        expiresAt: daysAgo(-5),
      },
    ];
    const reward = await findUsableReward(f.payload, 'zvc7k3qm9xa', NOW);
    expect(reward?.id).toBe(5);
    expect(f.h.find.mock.calls[0][0].where).toEqual({
      code: { equals: 'ZVC-7K3Q-M9XA' },
    });
  });

  it('rejects a used code', async () => {
    const f = fakePayload();
    f.h.rewards = [
      {
        id: 5,
        code: 'ZVC-7K3Q-M9XA',
        redeemedAt: daysAgo(1),
        voidedAt: null,
        expiresAt: daysAgo(-5),
      },
    ];
    expect(await findUsableReward(f.payload, 'ZVC-7K3Q-M9XA', NOW)).toBeNull();
  });

  it('claims only when the conditional update wins', async () => {
    const f = fakePayload();
    f.h.exec.mockResolvedValueOnce({ rows: [{ id: 5 }] });
    expect(await claimReward(f.payload, 5)).toBe(true);
    f.h.exec.mockResolvedValueOnce({ rows: [] });
    expect(await claimReward(f.payload, 5)).toBe(false);
  });
});

describe('voidRewardForRefund', () => {
  it('does nothing for an order that earned no reward', async () => {
    const f = fakePayload();
    expect(await voidRewardForRefund(f.payload, { id: 1, earnedReward: null })).toBeNull();
    expect(f.h.exec).not.toHaveBeenCalled();
  });

  it('voids an unused reward and releases the other orders', async () => {
    const f = fakePayload();
    f.h.exec.mockResolvedValueOnce({ rows: [{ code: 'ZVC-7K3Q-M9XA' }] });

    const effect = await voidRewardForRefund(f.payload, {
      id: 1,
      earnedReward: 5,
    });

    expect(effect).toEqual({ kind: 'voided', code: 'ZVC-7K3Q-M9XA' });
    expect(f.h.exec).toHaveBeenCalledTimes(2);
  });

  it('leaves an already-redeemed reward alone', async () => {
    const f = fakePayload();
    f.h.exec.mockResolvedValueOnce({ rows: [] });
    f.h.findByID.mockResolvedValue({
      id: 5,
      code: 'ZVC-7K3Q-M9XA',
      redeemedAt: daysAgo(1),
    });

    const effect = await voidRewardForRefund(f.payload, {
      id: 1,
      earnedReward: { id: 5 } as never,
    });

    expect(effect).toEqual({ kind: 'alreadyRedeemed', code: 'ZVC-7K3Q-M9XA' });
    expect(f.h.exec).toHaveBeenCalledTimes(1); // no release
  });
});

describe('voidUsableRewardsForCustomer', () => {
  it("voids the customer's unused codes except the one named, without releasing orders", async () => {
    const f = fakePayload();
    f.h.exec.mockResolvedValueOnce({ rows: [{ code: 'ZVC-AAAA-BBBB' }] });

    const codes = await voidUsableRewardsForCustomer(f.payload, 'cus_1', {
      exceptRewardId: 7,
      reason: 'manual',
    });

    expect(codes).toEqual(['ZVC-AAAA-BBBB']);
    expect(f.h.exec).toHaveBeenCalledTimes(1); // no order release
    const { sql, params } = new PgDialect().sqlToQuery(f.h.exec.mock.calls[0][0]);
    expect(sql).toContain('UPDATE "rewards"');
    expect(sql).toContain('"redeemed_at" IS NULL');
    expect(sql).toContain('"voided_at" IS NULL');
    expect(params).toEqual(['manual', 'cus_1', 7]);
  });
});

describe('email notices', () => {
  it('ticket: nothing for an ordinary paid purchase (no more progress)', async () => {
    const f = fakePayload();
    f.h.orders = [order(1), order(2)];
    expect(await getTicketEmailNotice(f.payload, order(2) as never)).toBeNull();
    expect(f.h.find).not.toHaveBeenCalled();
  });

  it('ticket: earned when this purchase completed a reward', async () => {
    const f = fakePayload();
    f.h.findByID.mockResolvedValue({
      id: 9,
      code: 'ZVC-7K3Q-M9XA',
      expiresAt: daysAgo(-30),
    });
    expect(await getTicketEmailNotice(f.payload, order(3, { earnedReward: 9 }) as never)).toEqual({
      kind: 'earned',
      code: 'ZVC-7K3Q-M9XA',
      expiresAt: daysAgo(-30),
    });
  });

  it('ticket: redeemed for a free ticket', async () => {
    const f = fakePayload();
    f.h.findByID.mockResolvedValue({ id: 9, code: 'ZVC-7K3Q-M9XA' });
    const notice = await getTicketEmailNotice(
      f.payload,
      order(3, { amountPaid: 0, redeemedReward: 9 }) as never,
    );
    expect(notice).toEqual({ kind: 'redeemed', code: 'ZVC-7K3Q-M9XA' });
  });

  it('refund: voided reward', async () => {
    const f = fakePayload();
    f.h.findByID.mockResolvedValue({
      id: 9,
      code: 'ZVC-7K3Q-M9XA',
      voidedAt: daysAgo(0),
    });
    f.h.orders = [order(1), order(2)];
    const notice = await getRefundEmailNotice(
      f.payload,
      order(3, { earnedReward: 9, refundedAt: daysAgo(0) }) as never,
    );
    expect(notice).toEqual({ kind: 'voided', code: 'ZVC-7K3Q-M9XA' });
  });

  it('refund: nothing when the reward was already redeemed', async () => {
    const f = fakePayload();
    f.h.findByID.mockResolvedValue({
      id: 9,
      code: 'X',
      voidedAt: null,
      redeemedAt: daysAgo(1),
    });
    const notice = await getRefundEmailNotice(
      f.payload,
      order(3, { earnedReward: 9, refundedAt: daysAgo(0) }) as never,
    );
    expect(notice).toBeNull();
  });

  it('refund: nothing for an order that earned no code', async () => {
    const f = fakePayload();
    f.h.orders = [order(1)];
    const notice = await getRefundEmailNotice(
      f.payload,
      order(2, { refundedAt: daysAgo(0) }) as never,
    );
    expect(notice).toBeNull();
  });
});
