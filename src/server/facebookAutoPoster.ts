import type { AnimalSpinRound, FacebookPostLog, SpinGroup } from '../communityAndSpinTypes.ts';
import {
  getSpinFacebookSecretCredentials,
  recordFacebookPostLog,
} from '../db/sqliteStore.ts';
import { formatTzs } from '../utils/formatters.ts';

function isValidFacebookPageId(pageId: string): boolean {
  return /^[a-zA-Z0-9._-]{3,64}$/.test(pageId);
}

export async function publishFacebookPagePost(params: {
  triggerType: FacebookPostLog['triggerType'];
  message: string;
  forceEvenIfAutoDisabled?: boolean;
}): Promise<FacebookPostLog> {
  const { autoPostEnabled, pageId, pageToken } = getSpinFacebookSecretCredentials();
  const message = params.message.trim();

  if (!params.forceEvenIfAutoDisabled && !autoPostEnabled) {
    return recordFacebookPostLog({
      triggerType: params.triggerType,
      message,
      status: 'SKIPPED_NOT_CONFIGURED',
      errorMessage: 'Auto-post ya Facebook imezimwa kwenye mipangilio.',
    });
  }

  if (!pageId || !pageToken) {
    return recordFacebookPostLog({
      triggerType: params.triggerType,
      message,
      status: 'SKIPPED_NOT_CONFIGURED',
      errorMessage:
        'Facebook Page ID au Page Access Token haijawekwa bado (ongeza kwenye Mipangilio au .env).',
    });
  }

  if (!isValidFacebookPageId(pageId)) {
    return recordFacebookPostLog({
      triggerType: params.triggerType,
      message,
      status: 'FAILED',
      errorMessage: 'Muundo wa Facebook Page ID si sahihi.',
    });
  }

  try {
    const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`;
    const body = new URLSearchParams({
      message,
      access_token: pageToken,
    });

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000),
    });

    const rawText = await response.text();
    let parsed: { id?: string; error?: { message?: string } } = {};
    try {
      parsed = JSON.parse(rawText) as { id?: string; error?: { message?: string } };
    } catch {
      parsed = {};
    }

    if (!response.ok || !parsed.id) {
      return recordFacebookPostLog({
        triggerType: params.triggerType,
        message,
        status: 'FAILED',
        errorMessage:
          parsed.error?.message || `Meta Graph API HTTP ${response.status}`,
      });
    }

    return recordFacebookPostLog({
      triggerType: params.triggerType,
      message,
      externalPostId: parsed.id,
      status: 'POSTED',
    });
  } catch (err) {
    return recordFacebookPostLog({
      triggerType: params.triggerType,
      message,
      status: 'FAILED',
      errorMessage: err instanceof Error ? err.message : 'Network error calling Facebook Graph API',
    });
  }
}

export async function announceSpinWinnerToFacebook(
  group: SpinGroup
): Promise<FacebookPostLog | null> {
  const { autoPostEnabled } = getSpinFacebookSecretCredentials();
  if (!autoPostEnabled) return null;
  if (!group.winnerName) return null;

  const message =
    `🎉 HONGERA MSHINDI WA AVALON SPIN (${group.groupLabel})!\n\n` +
    `🏆 Mshindi: ${group.winnerName}\n` +
    `🪙 Token: ${formatTzs(group.tokenAmountTzs)} (Wachezaji 5)\n` +
    `💰 Zawadi Iliyotoka: ${formatTzs(group.payoutTzs)}\n\n` +
    `Karibu AVALON Tech Tanzania ujaribu bahati yako sasa!`;

  return publishFacebookPagePost({
    triggerType: 'SPIN_WINNER',
    message,
  });
}

export async function announceAnimalWinnerToFacebook(
  round: AnimalSpinRound
): Promise<FacebookPostLog | null> {
  const { autoPostEnabled } = getSpinFacebookSecretCredentials();
  if (!autoPostEnabled) return null;
  if (!round.winningAnimalName) return null;

  const winners = round.bets.filter((b) => b.isWinner);
  const winnersLine =
    winners.length > 0
      ? `🏅 Washindi (${winners.length}): ${winners.map((w) => w.customerName).join(', ')} wamegawana ${formatTzs(round.distributablePoolTzs)}`
      : `🦁 Mzunguko huu umeisha! Awamu mpya iko wazi sasa.`;

  const message =
    `🐾 MATOKEO YA AVALON SPIN YA WANYAMA (${round.roundLabel})!\n\n` +
    `🎯 Mshale umesimama kwa: ${round.winningAnimalName.toUpperCase()}\n` +
    `💼 Jumla ya Dimbwi: ${formatTzs(round.totalPoolTzs)}\n` +
    `${winnersLine}\n\n` +
    `Chagua mnyama wako wa bahati kwenye ukurasa wetu wa AVALON!`;

  return publishFacebookPagePost({
    triggerType: 'ANIMAL_WINNER',
    message,
  });
}
