import { resolveProxyBid } from './proxy-bid.util';

describe('resolveProxyBid', () => {
  it('opens at startingPrice when there are no prior bids', () => {
    const res = resolveProxyBid({
      startingPriceCents: 10000,
      currentPriceCents: 10000,
      incrementCents: 1000,
      reservePriceCents: null,
      hasExistingBids: false,
      existingLeaderId: null,
      existingLeaderMaxCents: null,
      challengerId: 'u1',
      challengerMaxCents: 25000,
    });

    expect(res).toEqual({
      steps: [{ bidderId: 'u1', amountCents: 10000 }],
      finalPriceCents: 10000,
      winnerId: 'u1',
      outbidUserId: null,
      deactivateCompetingProxy: false,
    });
  });

  it('jumps opening bid to reservePrice when maxAmount meets reserve', () => {
    const res = resolveProxyBid({
      startingPriceCents: 10000,
      currentPriceCents: 10000,
      incrementCents: 1000,
      reservePriceCents: 18000,
      hasExistingBids: false,
      existingLeaderId: null,
      existingLeaderMaxCents: null,
      challengerId: 'u1',
      challengerMaxCents: 25000,
    });

    expect(res.finalPriceCents).toBe(18000);
    expect(res.steps).toEqual([{ bidderId: 'u1', amountCents: 18000 }]);
  });

  it('does not place a self-bid when the current leader raises their max bid', () => {
    const res = resolveProxyBid({
      startingPriceCents: 10000,
      currentPriceCents: 12000,
      incrementCents: 1000,
      reservePriceCents: null,
      hasExistingBids: true,
      existingLeaderId: 'u1',
      existingLeaderMaxCents: 20000,
      challengerId: 'u1',
      challengerMaxCents: 30000,
    });

    expect(res.steps).toEqual([]);
    expect(res.finalPriceCents).toBe(12000);
    expect(res.winnerId).toBe('u1');
    expect(res.outbidUserId).toBeNull();
  });

  it('beats a non-proxy leader at currentPrice + increment', () => {
    const res = resolveProxyBid({
      startingPriceCents: 10000,
      currentPriceCents: 12000,
      incrementCents: 1000,
      reservePriceCents: null,
      hasExistingBids: true,
      existingLeaderId: 'u1',
      existingLeaderMaxCents: null,
      challengerId: 'u2',
      challengerMaxCents: 25000,
    });

    expect(res).toEqual({
      steps: [{ bidderId: 'u2', amountCents: 13000 }],
      finalPriceCents: 13000,
      winnerId: 'u2',
      outbidUserId: 'u1',
      deactivateCompetingProxy: false,
    });
  });

  it('lets a higher challenger beat a competing proxy at competingMax + increment', () => {
    const res = resolveProxyBid({
      startingPriceCents: 10000,
      currentPriceCents: 10000,
      incrementCents: 1000,
      reservePriceCents: null,
      hasExistingBids: true,
      existingLeaderId: 'u1',
      existingLeaderMaxCents: 20000,
      challengerId: 'u2',
      challengerMaxCents: 25000,
    });

    expect(res).toEqual({
      steps: [
        { bidderId: 'u1', amountCents: 20000 },
        { bidderId: 'u2', amountCents: 21000 },
      ],
      finalPriceCents: 21000,
      winnerId: 'u2',
      outbidUserId: 'u1',
      deactivateCompetingProxy: true,
    });
  });

  it('defends an existing higher proxy at challengerMax + increment', () => {
    const res = resolveProxyBid({
      startingPriceCents: 10000,
      currentPriceCents: 10000,
      incrementCents: 1000,
      reservePriceCents: null,
      hasExistingBids: true,
      existingLeaderId: 'u1',
      existingLeaderMaxCents: 25000,
      challengerId: 'u2',
      challengerMaxCents: 18000,
    });

    expect(res).toEqual({
      steps: [
        { bidderId: 'u2', amountCents: 18000 },
        { bidderId: 'u1', amountCents: 19000 },
      ],
      finalPriceCents: 19000,
      winnerId: 'u1',
      outbidUserId: 'u2',
      deactivateCompetingProxy: false,
    });
  });

  it('awards exact ties to the earlier competing proxy bidder', () => {
    const res = resolveProxyBid({
      startingPriceCents: 10000,
      currentPriceCents: 10000,
      incrementCents: 1000,
      reservePriceCents: null,
      hasExistingBids: true,
      existingLeaderId: 'u1',
      existingLeaderMaxCents: 20000,
      challengerId: 'u2',
      challengerMaxCents: 20000,
    });

    expect(res).toEqual({
      steps: [
        { bidderId: 'u2', amountCents: 20000 },
        { bidderId: 'u1', amountCents: 20000 },
      ],
      finalPriceCents: 20000,
      winnerId: 'u1',
      outbidUserId: 'u2',
      deactivateCompetingProxy: false,
    });
  });
});
