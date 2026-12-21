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

export type SpinTokenAmountTzs = 500 | 1000 | 2000 | 5000 | 10000 | 20000;

export const ALLOWED_SPIN_TOKENS: readonly SpinTokenAmountTzs[] = [
  500, 1000, 2000, 5000, 10000, 20000,
];

export const SPIN_GROUP_TIER_CODES: Record<SpinTokenAmountTzs, string> = {
  500: '1A',
  1000: '1B',
  2000: '2A',
  5000: '2B',
  10000: '3A',
  20000: '3B',
};

export function getSpinGroupTierCode(tokenAmountTzs: number): string {
  return SPIN_GROUP_TIER_CODES[tokenAmountTzs as SpinTokenAmountTzs] || '1A';
}

export function formatSpinGroupLabel(tierCode: string, tierSequence: number): string {
  const safeCode = tierCode || '1A';
  const seq = Number.isFinite(tierSequence) && tierSequence >= 1 ? Math.floor(tierSequence) : 1;
  return seq <= 1 ? `Kundi ${safeCode}` : `Kundi ${safeCode}-${seq}`;
}

export const SPIN_GROUP_SIZE = 5;
export const SPIN_DURATION_MS = 40_000;
export const SPIN_COMMISSION_RATE = 0.15;

export type SpinApplicationStatus = 'PENDING' | 'ADDED_TO_GROUP' | 'REJECTED';

export interface SpinApplication {
  id: string;
  requestCode: string;
  customerName: string;
  customerPhone: string;
  tokenAmountTzs: SpinTokenAmountTzs;
  status: SpinApplicationStatus;
  paymentMethod?: 'COUNTER' | 'LIPA_NAMBA_SMS' | 'PAYMENT_WEBHOOK' | 'LOYALTY_FREE' | 'PROMO_PURCHASE';
  paymentRef?: string | null;
  usedFreeToken?: boolean;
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
  groupCode: string; // e.g. "1A", "1B", "2A", "2B", "3A", "3B"
  tierSequence: number; // 1 => "Kundi 1A", 2 => "Kundi 1A-2", ...
  groupLabel: string; // e.g. "Kundi 1A"
  tokenAmountTzs: SpinTokenAmountTzs;
  maxPlayers: number; // always 5
  status: SpinGroupStatus;
  totalPoolTzs: number;
  commissionPercent: number;
  commissionTzs: number;
  payoutTzs: number;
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

export interface SpinSettings {
  commissionPercent: number; // e.g. 10, 15, 20
  animalCommissionPercent: number; // e.g. 20
  cooldownRounds: number; // 0 = off, 1 = skip immediate next round on same tier
  loyaltyThresholdPlays: number; // e.g. 5 plays -> 1 free spin token
  lipaNambaNumber: string;
  lipaNambaName: string;
  autoApproveSmsPayments: boolean;
  facebookAutoPostEnabled: boolean;
  facebookPageId: string;
  hasFacebookToken: boolean;
  hasPaymentWebhookSecret: boolean;
  hasClickPesaKeys: boolean;
  promoAutoIssueEnabled: boolean;
  promoMinPurchaseTzs: number;
  promoDefaultTokenTzs: SpinTokenAmountTzs;
  facebookBusinessPromoEnabled: boolean;
  facebookBusinessPromoIntervalDays: number;
  facebookBusinessPromoMediaMode?: 'ANIMATION' | 'IMAGE' | 'TEXT';
  facebookBusinessPromoPhone: string;
  facebookBusinessPromoLocation: string;
  facebookBusinessPromoEmail: string;
  facebookBusinessPromoPublicUrl: string;
  lastBusinessPromoPostedAt: string | null;
  lastBusinessPromoTheme: string | null;
  updatedAt: string;
}

export type PromoSpinTokenSourceType = 'HOTSPOT_VOUCHER' | 'POS_SALE' | 'MANUAL_PROMO';
export type PromoSpinTokenStatus = 'AVAILABLE' | 'REDEEMED' | 'EXPIRED';

export interface PromoSpinToken {
  id: string;
  promoCode: string;
  sourceType: PromoSpinTokenSourceType;
  sourceRef: string;
  customerName: string;
  customerPhone: string;
  purchaseAmountTzs: number;
  tokenAmountTzs: SpinTokenAmountTzs;
  status: PromoSpinTokenStatus;
  redeemedApplicationId: string | null;
  redeemedGroupLabel: string | null;
  issuedByName: string | null;
  createdAt: string;
  redeemedAt: string | null;
}

export interface PlayerLoyaltyStatus {
  customerPhoneNorm: string;
  customerName: string;
  customerPhone: string;
  totalPlays: number;
  totalWins: number;
  loyaltyPoints: number;
  freeTokensAvailable: number;
  threshold: number;
  lastWonGroupNumber: number | null;
  lastWonTierTzs: number | null;
  lastPlayedAt: string | null;
}

export interface SpinPaymentEvent {
  id: string;
  source: 'SMS_BRIDGE' | 'WEBHOOK' | 'MANUAL';
  provider: string;
  txRef: string;
  senderPhone: string;
  amountTzs: number;
  rawText: string;
  matchedEntityType: 'SPIN_APPLICATION' | 'ANIMAL_BET' | null;
  matchedEntityId: string | null;
  status: 'MATCHED' | 'UNMATCHED' | 'DUPLICATE';
  createdAt: string;
}

export interface FacebookPostLog {
  id: string;
  triggerType: 'SPIN_WINNER' | 'ANIMAL_WINNER' | 'MANUAL_PROMO' | 'BUSINESS_PROMO' | 'TEST';
  message: string;
  externalPostId: string | null;
  status: 'POSTED' | 'SKIPPED_NOT_CONFIGURED' | 'FAILED';
  errorMessage: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Game #2: Spin ya Wanyama 20 (Animal Prediction Roulette)
// ---------------------------------------------------------------------------

export interface AnimalDef {
  index: number;
  code: string;
  swName: string;
  enName: string;
  emoji: string;
  color: string;
}

export const SAFARI_ANIMALS: readonly AnimalDef[] = [
  { index: 0, code: 'SIMBA', swName: 'Simba', enName: 'Lion', emoji: '🦁', color: '#B45309' },
  { index: 1, code: 'TEMBO', swName: 'Tembo', enName: 'Elephant', emoji: '🐘', color: '#1E40AF' },
  { index: 2, code: 'CHUI', swName: 'Chui', enName: 'Leopard', emoji: '🐆', color: '#047857' },
  { index: 3, code: 'TWIGA', swName: 'Twiga', enName: 'Giraffe', emoji: '🦒', color: '#9F1239' },
  { index: 4, code: 'KIFARU', swName: 'Kifaru', enName: 'Rhino', emoji: '🦏', color: '#4338CA' },
  { index: 5, code: 'NYATI', swName: 'Nyati', enName: 'Buffalo', emoji: '🐃', color: '#0F766E' },
  { index: 6, code: 'PUNDAMILIA', swName: 'Pundamilia', enName: 'Zebra', emoji: '🦓', color: '#334155' },
  { index: 7, code: 'KIBOKO', swName: 'Kiboko', enName: 'Hippo', emoji: '🦛', color: '#7C2D12' },
  { index: 8, code: 'MAMBA', swName: 'Mamba', enName: 'Crocodile', emoji: '🐊', color: '#15803D' },
  { index: 9, code: 'TAI', swName: 'Tai', enName: 'Eagle', emoji: '🦅', color: '#071942' },
  { index: 10, code: 'MBUNI', swName: 'Mbuni', enName: 'Ostrich', emoji: '🦚', color: '#0369A1' },
  { index: 11, code: 'SWALA', swName: 'Swala', enName: 'Impala', emoji: '🦌', color: '#A16207' },
  { index: 12, code: 'FISI', swName: 'Fisi', enName: 'Hyena', emoji: '🐺', color: '#581C87' },
  { index: 13, code: 'NYANI', swName: 'Nyani', enName: 'Baboon', emoji: '🐒', color: '#9A3412' },
  { index: 14, code: 'DUMA', swName: 'Duma', enName: 'Cheetah', emoji: '🐅', color: '#C2410C' },
  { index: 15, code: 'KASA', swName: 'Kasa', enName: 'Tortoise', emoji: '🐢', color: '#166534' },
  { index: 16, code: 'FARASI', swName: 'Farasi', enName: 'Horse', emoji: '🐎', color: '#1D4ED8' },
  { index: 17, code: 'NGAMIA', swName: 'Ngamia', enName: 'Camel', emoji: '🐪', color: '#B45309' },
  { index: 18, code: 'PAA', swName: 'Paa', enName: 'Gazelle', emoji: '🐐', color: '#0E7490' },
  { index: 19, code: 'KANGO', swName: 'Kanga', enName: 'Guinea Fowl', emoji: '🦜', color: '#BE185D' },
];

export type AnimalBetStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'REJECTED';

export interface AnimalSpinBet {
  id: string;
  roundId: string;
  betCode: string;
  customerName: string;
  customerPhone: string;
  animalIndex: number;
  animalCode: string;
  animalName: string;
  amountTzs: SpinTokenAmountTzs;
  status: AnimalBetStatus;
  payoutTzs: number;
  isWinner: boolean;
  payoutPaid: boolean;
  payoutPaidAt: string | null;
  paymentMethod?: string | null;
  paymentRef?: string | null;
  createdAt: string;
  confirmedAt: string | null;
}

export type AnimalRoundStatus = 'OPEN' | 'SPINNING' | 'COMPLETED';

export interface AnimalSpinRound {
  id: string;
  roundNumber: number;
  roundLabel: string; // e.g. "Wanyama #1"
  status: AnimalRoundStatus;
  totalPoolTzs: number;
  commissionPercent: number;
  commissionTzs: number;
  distributablePoolTzs: number;
  winningAnimalIndex: number | null;
  winningAnimalCode: string | null;
  winningAnimalName: string | null;
  spinDurationMs: number;
  spinStartedAt: string | null;
  spinEndsAt: string | null;
  createdAt: string;
  completedAt: string | null;
  bets: AnimalSpinBet[];
}

export interface PublicSpinStatePayload {
  serverTime: string;
  activeGroups: SpinGroup[];
  recentWinners: SpinGroup[];
  tokenTiers: SpinTokenAmountTzs[];
  groupSize: number;
  commissionPercent: number;
  animalCommissionPercent: number;
  loyaltyThresholdPlays: number;
  lipaNambaNumber: string;
  lipaNambaName: string;
  spinDurationMs: number;
  activeAnimalRound: AnimalSpinRound | null;
  recentAnimalRounds: AnimalSpinRound[];
  promoAutoIssueEnabled: boolean;
  promoMinPurchaseTzs: number;
}

export interface AdminSpinStatePayload extends PublicSpinStatePayload {
  applications: SpinApplication[];
  allGroups: SpinGroup[];
  pendingAnimalBets: AnimalSpinBet[];
  recentAnimalRoundsAdmin: AnimalSpinRound[];
  settings: SpinSettings;
  paymentEvents: SpinPaymentEvent[];
  facebookLogs: FacebookPostLog[];
  loyaltyLeaderboard: PlayerLoyaltyStatus[];
  promoSpinTokens: PromoSpinToken[];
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
    animalCompletedRounds: number;
    animalCommissionTzs: number;
    pendingAnimalBetsCount: number;
    promoTokensIssuedCount: number;
    promoTokensRedeemedCount: number;
  };
}
