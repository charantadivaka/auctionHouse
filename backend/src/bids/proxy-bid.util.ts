export interface PlannedBidStep {
  bidderId: string;
  amountCents: number;
}

export interface ProxyResolutionInput {
  startingPriceCents: number;
  currentPriceCents: number;
  incrementCents: number;
  reservePriceCents: number | null;
  hasExistingBids: boolean;
  existingLeaderId: string | null;
  existingLeaderMaxCents: number | null;
  challengerId: string;
  challengerMaxCents: number;
}

export interface ProxyResolutionOutput {
  steps: PlannedBidStep[];
  finalPriceCents: number;
  winnerId: string;
  outbidUserId: string | null;
  deactivateCompetingProxy: boolean;
}

function applyReserveFloor(
  computedCents: number,
  maxAllowedCents: number,
  reservePriceCents: number | null,
): number {
  if (
    reservePriceCents !== null &&
    maxAllowedCents >= reservePriceCents &&
    computedCents < reservePriceCents
  ) {
    return reservePriceCents;
  }
  return computedCents;
}

/**
 * Resolves a new proxy/auto-bid against the current leader (and optional competing proxy)
 * in integer cents. Earlier-reached max bids win exact ties (eBay-style proxy rules).
 */
export function resolveProxyBid(input: ProxyResolutionInput): ProxyResolutionOutput {
  const {
    startingPriceCents,
    currentPriceCents,
    incrementCents,
    reservePriceCents,
    hasExistingBids,
    existingLeaderId,
    existingLeaderMaxCents,
    challengerId,
    challengerMaxCents,
  } = input;

  // Case 1: Opening bid on an auction with no bids yet
  if (!hasExistingBids || !existingLeaderId) {
    const openingPrice = applyReserveFloor(
      startingPriceCents,
      challengerMaxCents,
      reservePriceCents,
    );
    return {
      steps: [{ bidderId: challengerId, amountCents: openingPrice }],
      finalPriceCents: openingPrice,
      winnerId: challengerId,
      outbidUserId: null,
      deactivateCompetingProxy: false,
    };
  }

  // Case 2: Challenger is already the leader — raise max silently without self-bidding
  if (existingLeaderId === challengerId) {
    return {
      steps: [],
      finalPriceCents: currentPriceCents,
      winnerId: challengerId,
      outbidUserId: null,
      deactivateCompetingProxy: false,
    };
  }

  const minNextCents = currentPriceCents + incrementCents;
  const effectiveCompetingMax =
    existingLeaderMaxCents !== null && existingLeaderMaxCents > currentPriceCents
      ? existingLeaderMaxCents
      : null;

  // Case 3: No active competing proxy above current price
  if (effectiveCompetingMax === null) {
    const targetCents = applyReserveFloor(
      Math.min(challengerMaxCents, minNextCents),
      challengerMaxCents,
      reservePriceCents,
    );
    return {
      steps: [{ bidderId: challengerId, amountCents: targetCents }],
      finalPriceCents: targetCents,
      winnerId: challengerId,
      outbidUserId: existingLeaderId,
      deactivateCompetingProxy: existingLeaderMaxCents !== null,
    };
  }

  // Case 4a: Challenger strictly beats competing proxy
  if (challengerMaxCents > effectiveCompetingMax) {
    const baseWinPrice = Math.min(challengerMaxCents, effectiveCompetingMax + incrementCents);
    const winPrice = applyReserveFloor(baseWinPrice, challengerMaxCents, reservePriceCents);
    return {
      steps: [
        { bidderId: existingLeaderId, amountCents: effectiveCompetingMax },
        { bidderId: challengerId, amountCents: winPrice },
      ],
      finalPriceCents: winPrice,
      winnerId: challengerId,
      outbidUserId: existingLeaderId,
      deactivateCompetingProxy: true,
    };
  }

  // Case 4b: Competing proxy wins (strictly higher OR exact tie — earlier bidder wins ties)
  const defendPrice = Math.min(effectiveCompetingMax, challengerMaxCents + incrementCents);
  const finalDefendPrice =
    challengerMaxCents === effectiveCompetingMax ? effectiveCompetingMax : defendPrice;
  return {
    steps: [
      { bidderId: challengerId, amountCents: challengerMaxCents },
      { bidderId: existingLeaderId, amountCents: finalDefendPrice },
    ],
    finalPriceCents: finalDefendPrice,
    winnerId: existingLeaderId,
    outbidUserId: challengerId,
    deactivateCompetingProxy: false,
  };
}
