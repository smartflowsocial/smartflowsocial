import type { ContestRankReward, ContestStatus } from "./types";

/** JSON-serializable contest detail payload (loader + client UI). */
export interface ContestDetailPageData {
  nwc: {
    enabled: boolean;
    /** True when NWC is configured and decrypts to a usable connection string (batch / auto-pay). */
    usable: boolean;
    maskedString: string | null;
    lastUsed: string | null;
  };
  contest: {
    id: string;
    title: string;
    sourceNoteId: string | null;
    sourcePostId: string | null;
    status: ContestStatus;
    statusLabel: string;
    rankingMetric: string;
    contestEndAt: string;
    contestStartAt: string | null;
    createdAt: string;
    winnerCount: number;
    prizeMode: string;
    equalRewardSats: number | null;
    rankRewards: ContestRankReward[] | null;
    plannedPayoutSats: number;
    finalizationFeeSats: number;
    finalizationFeeStatus: string | null;
    finalizationFeeRateBps: number;
    planLabel: string;
    freezeSnapshotAt: string | null;
    lockConfigHash: string | null;
    payoutState: Record<
      string,
      { status: string; updatedAt?: string; note?: string }
    > | null;
    payoutWalletMode: "manual" | "nwc_creator";
    payoutAutoRunEnabled: boolean;
    payoutAutoRunSpendCapSats: number | null;
    fairnessConfig: Record<string, unknown> | null;
    tieBreakRule: string | null;
    entryType: string;
    completedAt: string | null;
    lockedAt: string | null;
  };
  quote: {
    plannedPayoutSats: number;
    feeSats: number;
    feeRateBps: number;
    lockConfigHash: string;
    waivedByPlan: boolean;
    /** True when a paid invoice already covers this preview. */
    feeSettled: boolean;
  };
  sourcePost: null | {
    id: string;
    caption: string | null;
    fileUrl: string[];
    publishedAt: string | null;
    nostrEventId: string | null;
  };
  livePreview: Array<{
    rank: number;
    entryEventId: string;
    authorPubkey: string;
    replySnippet: string | null;
    score: number;
    reactionsCount: number;
    zapCount: number;
    satsZapped: number;
    repliesCount: number;
    repostsCount: number;
    createdAtUnix: number;
  }>;
  eligibilityMessage?: string;
  liveStats: {
    totalEntries: number;
    uniqueParticipants: number;
    leadingScore: number;
    metricSum: number;
  } | null;
  winners: Array<{
    id: string;
    rank: number;
    rewardSats: number;
    isAlternate: boolean;
    score: number;
    authorPubkey: string;
    entryEventId: string;
    replySnippet: string | null;
    payoutStatus: string;
    payoutNote?: string;
  }>;
  leaderboardEligible: Array<{
    rank: number | null;
    score: number;
    authorPubkey: string;
    entryEventId: string;
    replySnippet: string | null;
    createdAtUnix: number;
    reactionsCount: number;
    zapCount: number;
    satsZapped: number;
    repliesCount: number;
    repostsCount: number;
    isExcluded: boolean;
  }>;
  leaderboardExcluded: Array<{
    rank: number | null;
    score: number;
    authorPubkey: string;
    entryEventId: string;
    replySnippet: string | null;
    exclusionReason: string | null;
    createdAtUnix: number;
  }>;
  snapshot: null | {
    snapshotAt: string;
    totalEntries: number;
    eligibleEntries: number;
    excludedEntries: number;
    rankingMetric: string;
    tieBreakRule: string;
  };
  eventLogs: Array<{
    id: string;
    eventType: string;
    message: string;
    createdAt: string;
    metadata: unknown;
  }>;
  profiles: Record<
    string,
    {
      pubkey: string;
      npub: string;
      displayName: string;
      picture: string | null;
    }
  >;
  receiptSummaryLine: string | null;
  publicSummaryText: string | null;
  winnerAnnouncementText: string | null;
  /** Structured fairness proof for copy/export when completed. */
  fairnessProofText: string | null;
  aggregates: {
    totalReactions: number;
    totalZaps: number;
    totalSatsZapped: number;
    totalReplies: number;
    totalReposts: number;
  };
  payoutSummary: {
    winnerSlots: number;
    paidOrSent: number;
    pending: number;
    failed: number;
    needsReview: number;
    skipped: number;
    paidViaWallet: number;
    paidManually: number;
    plannedSats: number;
  };
  /** Same gate as giveaway presets (paid plans). */
  canUsePresets: boolean;
  launchOrchestration: null | {
    sourceMode: string;
    launchMode: string;
    sourcePostId: string | null;
    sourcePostPublishStatus: string;
    contestActivationStatus: string;
    lastErrorMessage: string | null;
    lastErrorCode: string | null;
    scheduledFor: string | null;
  };
}
