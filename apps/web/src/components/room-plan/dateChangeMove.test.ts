import { describe, expect, it, vi } from 'vitest';
import { quoteCommitDateChange } from './dateChangeMove';

const okCommit = () => Promise.resolve({ committed: true });

describe('quoteCommitDateChange', () => {
  it('quotes then commits with the returned quoteId/version', async () => {
    const quoteFn = vi.fn().mockResolvedValue({ quoteId: 'q1', version: 3, expiresAt: 'x' });
    const commitFn = vi.fn().mockImplementation(okCommit);
    await quoteCommitDateChange(
      'r1',
      { arrivalDate: '2026-01-05', departureDate: '2026-01-08' },
      quoteFn,
      commitFn
    );
    expect(quoteFn).toHaveBeenCalledWith('r1', {
      arrivalDate: '2026-01-05',
      departureDate: '2026-01-08',
    });
    expect(commitFn).toHaveBeenCalledWith('r1', { quoteId: 'q1', version: 3 });
  });

  it('retries the commit exactly once with freshQuote on QUOTE_STALE', async () => {
    const quoteFn = vi.fn().mockResolvedValue({ quoteId: 'q1', version: 3 });
    const stale = {
      code: 'QUOTE_STALE',
      details: { freshQuote: { quoteId: 'q2', version: 4 } },
    };
    const commitFn = vi.fn().mockRejectedValueOnce(stale).mockImplementation(okCommit);
    await quoteCommitDateChange(
      'r1',
      { arrivalDate: '2026-01-05', departureDate: '2026-01-08' },
      quoteFn,
      commitFn
    );
    expect(commitFn).toHaveBeenCalledTimes(2);
    expect(commitFn).toHaveBeenLastCalledWith('r1', { quoteId: 'q2', version: 4 });
  });

  it('rethrows non-stale commit errors without retrying', async () => {
    const quoteFn = vi.fn().mockResolvedValue({ quoteId: 'q1', version: 3 });
    const conflict = { code: 'CONFLICT', details: { conflicts: ['x'] } };
    const commitFn = vi.fn().mockRejectedValue(conflict);
    await expect(
      quoteCommitDateChange(
        'r1',
        { arrivalDate: '2026-01-05', departureDate: '2026-01-08' },
        quoteFn,
        commitFn
      )
    ).rejects.toEqual(conflict);
    expect(commitFn).toHaveBeenCalledTimes(1);
  });
});
