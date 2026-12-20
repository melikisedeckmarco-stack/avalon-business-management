export type CommunityReactionType = 'LIKE' | 'DISLIKE';

export interface CommunityComment {
  id: string;
  postId: string;
  authorName: string;
  message: string;
  likesCount: number;
  dislikesCount: number;
  viewerReaction: CommunityReactionType | null;
  createdAt: string;
}

export interface CommunityPost {
  id: string;
  authorName: string;
  message: string;
  likesCount: number;
  dislikesCount: number;
  pinned: boolean;
  viewerReaction: CommunityReactionType | null;
  comments: CommunityComment[];
  createdAt: string;
}

export type SpinTokenAmountTzs = 500 | 1000 | 2000;

export const ALLOWED_SPIN_TOKENS: readonly SpinTokenAmountTzs[] = [500, 1000, 2000];
export const SPIN_GROUP_SIZE = 5;
export const SPIN_DURATION_MS = 40_000;
export const SPIN_COMMISSION_RATE = 0.1;

export type SpinApplicationStatus = 'PENDING' | 'ADDED_TO_GROUP' | 'REJECTED';

export interface SpinApplication {
  id: string;
  requestCode: string;
  customerName: string;
  customerPhone: string;
  tokenAmountTzs: SpinTokenAmountTzs;
  status: SpinApplicationStatus;
  groupId: string | null;
  groupNumber: number | null;
  groupLabel: string | null;
  processedByUserId?: string | null;
  processedByName?: string | null;
  createdAt: string;
  processedAt: string | null;
}

export type SpinGroupStatus = 'OPEN' | 'READY' | 'SPINNING' | 'COMPLETED';

export interface SpinGroupEntry {
  id: string;
  groupId: string;
  slotIndex: number; // 0..4
  applicationId: string;
  customerName: string;
  customerPhone: string;
  tokenAmountTzs: SpinTokenAmountTzs;
  addedByUserId?: string | null;
  addedByName?: string | null;
  addedAt: string;
}

export interface SpinGroup {
  id: string;
  groupNumber: number;
  groupLabel: string; // e.g. "Kundi #1"
  tokenAmountTzs: SpinTokenAmountTzs;
  maxPlayers: number; // always 5
  status: SpinGroupStatus;
  totalPoolTzs: number;
  commissionTzs: number; // 10%
  payoutTzs: number; // 90%
  winnerSlotIndex: number | null;
  winnerEntryId: string | null;
  winnerName: string | null;
  winnerPhone: string | null;
  payoutPaid: boolean;
  payoutPaidAt: string | null;
  spinDurationMs: number;
  spinStartedAt: string | null;
  spinEndsAt: string | null;
  createdAt: string;
  completedAt: string | null;
  entries: SpinGroupEntry[];
}

export interface PublicSpinStatePayload {
  serverTime: string;
  activeGroups: SpinGroup[];
  recentWinners: SpinGroup[];
  tokenTiers: SpinTokenAmountTzs[];
  groupSize: number;
  commissionRate: number;
  spinDurationMs: number;
}

export interface AdminSpinStatePayload extends PublicSpinStatePayload {
  applications: SpinApplication[];
  allGroups: SpinGroup[];
  stats: {
    pendingRequests: number;
    openGroups: number;
    readyToSpinGroups: number;
    spinningGroups: number;
    completedGames: number;
    totalPoolTzs: number;
    totalCommissionTzs: number;
    totalPayoutTzs: number;
    unpaidPayoutCount: number;
  };
}
