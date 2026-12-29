import type express from 'express';
import {
  appendAvalonPayAudit,
  countAvalonPayAccounts,
  createAvalonPayAccount,
  deleteAvalonPayAccount,
  findAvalonPayAccountByPhone,
  getAvalonPaySettings,
  listAvalonPayAccounts,
  listAvalonPayAudit,
  updateAvalonPayAccountStatus,
  updateAvalonPaySettings,
  type AvalonPayMode,
} from '../db/sqliteStore.ts';
import type { UserAccount } from '../types.ts';
import { resolveClientIp } from './authSecurity.ts';

interface AuthedRequest extends express.Request {
  authUser?: UserAccount;
}

type RequireAuthMiddleware = (
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
) => void;

const rateBuckets = new Map<string, number[]>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const prev = rateBuckets.get(key) || [];
  const active = prev.filter((ts) => now - ts < windowMs);
  if (active.length >= maxRequests) {
    rateBuckets.set(key, active);
    return false;
  }
  active.push(now);
  rateBuckets.set(key, active);
  return true;
}

function normalizePhone(raw: unknown): string {
  return String(raw || '').replace(/[^\d+]/g, '').trim();
}

function requireOwner(req: AuthedRequest, res: express.Response): UserAccount | null {
  const user = req.authUser;
  if (!user || user.role !== 'OWNER') {
    res.status(403).json({
      error: 'Moduli hii ya Avalon Pay inapatikana kwa Owner pekee.',
    });
    return null;
  }
  return user;
}

const NOT_REGISTERED_MESSAGE =
  'Huduma ya Avalon Pay bado haijasajiliwa rasmi na Benki Kuu ya Tanzania (BoT). Kwa sasa unaweza kufungua akaunti ya majaribio pekee — kuweka, kutuma na kutoa pesa vitafunguliwa punde Owner atakapokamilisha usajili.';

export function registerAvalonPayRoutes(
  app: express.Express,
  requireAuth: RequireAuthMiddleware
): void {
  // 1. Public non-PII status (drives real-time lock/unlock of public modal)
  app.get('/api/public/avalon-pay/status', (_req, res) => {
    const settings = getAvalonPaySettings();
    res.json({
      mode: settings.mode,
      isRegistered: settings.isRegistered,
      licenseRef: settings.isRegistered ? settings.licenseRef : '',
      activatedAt: settings.activatedAt,
      accountCount: countAvalonPayAccounts(),
      feeTiers: [
        { maxAmount: 99_999, fee: 1_000, label: 'Chini ya 100,000' },
        { maxAmount: 999_999, fee: 2_000, label: '100,000 – 999,999' },
        { maxAmount: 10_000_000, fee: 5_000, label: '1,000,000 – 10,000,000' },
      ],
    });
  });

  // 2. Public trial/pre-registration account opening (PIN hashed with scryptSync)
  app.post('/api/public/avalon-pay/accounts', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`avp-open:${ip}`, 10, 60 * 60_000)) {
      res.status(429).json({
        error: 'Umejaribu kufungua akaunti nyingi kwa muda mfupi. Tafadhali subiri kidogo.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const fullName = String(body.fullName || '').trim().slice(0, 120);
    const phone = normalizePhone(body.phone);
    const nidaNumber = String(body.nidaNumber || '').trim().slice(0, 40);
    const pin = String(body.pin || '').trim();
    const acceptedTrialTerms = Boolean(body.acceptedTrialTerms);

    if (fullName.length < 3) {
      res.status(400).json({ error: 'Tafadhali jaza jina lako kamili (angalau herufi 3).' });
      return;
    }
    const digitsOnly = phone.replace(/\D/g, '');
    if (digitsOnly.length < 9 || digitsOnly.length > 15) {
      res.status(400).json({ error: 'Tafadhali weka namba sahihi ya simu.' });
      return;
    }
    if (!/^\d{4,6}$/.test(pin)) {
      res.status(400).json({ error: 'PIN lazima iwe tarakimu 4 hadi 6.' });
      return;
    }
    if (!acceptedTrialTerms) {
      res.status(400).json({
        error: 'Tafadhali thibitisha kuwa umeelewa kuwa akaunti hii ni ya majaribio kwa sasa.',
      });
      return;
    }

    const existing = findAvalonPayAccountByPhone(phone);
    if (existing) {
      res.status(409).json({
        error: `Namba hii ya simu tayari ina akaunti ya Avalon Pay (${existing.accountNo}).`,
      });
      return;
    }

    const settings = getAvalonPaySettings();
    const account = createAvalonPayAccount({
      fullName,
      phone,
      nidaNumber,
      pin,
      status: settings.isRegistered ? 'ACTIVE' : 'TRIAL',
    });

    appendAvalonPayAudit({
      actor: 'PUBLIC_SELF_SIGNUP',
      action: 'ACCOUNT_CREATED',
      summary: `Akaunti ${account.accountNo} (${account.status}) imefunguliwa na ${account.fullName}`,
      details: { accountNo: account.accountNo, status: account.status },
    });

    res.status(201).json({
      ok: true,
      isTrial: !settings.isRegistered,
      account: {
        accountNo: account.accountNo,
        fullName: account.fullName,
        status: account.status,
        createdAt: account.createdAt,
      },
      message: settings.isRegistered
        ? `Hongera! Akaunti yako ${account.accountNo} imefunguliwa na iko hai.`
        : `Akaunti yako ya majaribio (${account.accountNo}) imefunguliwa! Kumbuka: Avalon Pay bado haijasajiliwa rasmi na BoT — kuweka, kutuma na kutoa pesa vitafunguliwa punde usajili utakapokamilika.`,
    });
  });

  // 3. Server-enforced Regulatory Gate on Deposit, Withdraw & Transfer
  const handleGatedFinancialAction =
    (actionName: string) => (_req: express.Request, res: express.Response) => {
      const settings = getAvalonPaySettings();
      if (settings.mode !== 'LICENSED_LIVE') {
        res.status(403).json({
          code: 'NOT_REGISTERED_YET',
          isRegistered: false,
          action: actionName,
          error: NOT_REGISTERED_MESSAGE,
        });
        return;
      }
      // Even after Owner toggles LICENSED_LIVE, live cash requires a connected Trust Bank/PSP rail
      res.status(503).json({
        code: 'BANK_RAIL_PENDING',
        isRegistered: true,
        action: actionName,
        error:
          'Usajili wa Avalon Pay umewashwa na Owner! Ili miamala ya pesa halisi ianze kupita mtandaoni, unganisha Trust Account / API ya Benki kwenye seva.',
      });
    };

  app.post('/api/public/avalon-pay/deposit', handleGatedFinancialAction('DEPOSIT'));
  app.post('/api/public/avalon-pay/withdraw', handleGatedFinancialAction('WITHDRAW'));
  app.post('/api/public/avalon-pay/transfer', handleGatedFinancialAction('TRANSFER'));

  // 4. Owner-only State (Settings + Real Trial Accounts + Audit Trail)
  app.get('/api/owner/avalon-pay/state', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    res.json({
      settings: getAvalonPaySettings(),
      accounts: listAvalonPayAccounts(),
      audit: listAvalonPayAudit(40),
    });
  });

  // 5. Owner-only Regulatory License Activation Switch (One-Click Go-Live / Pause)
  app.post('/api/owner/avalon-pay/activation', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const nextMode: AvalonPayMode =
      body.mode === 'LICENSED_LIVE' ? 'LICENSED_LIVE' : 'PRE_LICENSED';
    const licenseRef = String(body.licenseRef || '').trim().slice(0, 80);
    const trustBankName = String(body.trustBankName || '').trim().slice(0, 120);
    const trustAccountRef = String(body.trustAccountRef || '').trim().slice(0, 80);
    const confirmLegalApproval = Boolean(body.confirmLegalApproval);

    if (nextMode === 'LICENSED_LIVE') {
      if (licenseRef.length < 6) {
        res.status(400).json({
          error: 'Weka namba halali ya Leseni / Kibali cha BoT (angalau herufi 6) kabla ya kuwasha LIVE.',
        });
        return;
      }
      if (!confirmLegalApproval) {
        res.status(400).json({
          error: 'Lazima uthibitishe kuwa usajili na idhini ya kisheria ya BoT imekamilika.',
        });
        return;
      }
    }

    const updated = updateAvalonPaySettings({
      mode: nextMode,
      licenseRef: nextMode === 'LICENSED_LIVE' ? licenseRef : licenseRef || getAvalonPaySettings().licenseRef,
      trustBankName: trustBankName || getAvalonPaySettings().trustBankName,
      trustAccountRef: trustAccountRef || getAvalonPaySettings().trustAccountRef,
      activatedBy: nextMode === 'LICENSED_LIVE' ? owner.name || owner.username || owner.email : null,
      activatedAt: nextMode === 'LICENSED_LIVE' ? new Date().toISOString() : null,
    });

    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: nextMode === 'LICENSED_LIVE' ? 'ACTIVATED_LIVE' : 'PAUSED_TO_TRIAL',
      summary:
        nextMode === 'LICENSED_LIVE'
          ? `Owner ameruhusu Avalon Pay (LIVE) · Leseni: ${updated.licenseRef}`
          : 'Owner amerudisha Avalon Pay kwenye hali ya majaribio (PRE_LICENSED)',
      details: {
        mode: nextMode,
        licenseRef: updated.licenseRef,
        trustBankName: updated.trustBankName,
      },
    });

    res.json({
      ok: true,
      settings: updated,
      audit: listAvalonPayAudit(40),
    });
  });

  // 6. Owner-only Update Account Status (TRIAL / ACTIVE / FROZEN)
  app.patch('/api/owner/avalon-pay/accounts/:id', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'Kitambulisho cha akaunti hakipo.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const rawStatus = String(body.status || '').trim().toUpperCase();
    if (rawStatus !== 'TRIAL' && rawStatus !== 'ACTIVE' && rawStatus !== 'FROZEN') {
      res.status(400).json({ error: 'Hali ya akaunti lazima iwe TRIAL, ACTIVE au FROZEN.' });
      return;
    }
    const updated = updateAvalonPayAccountStatus(id, rawStatus);
    if (!updated) {
      res.status(404).json({ error: 'Akaunti haijapatikana.' });
      return;
    }
    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: `ACCOUNT_STATUS_${rawStatus}`,
      summary: `Owner amebadili hali ya akaunti ${updated.accountNo} (${updated.fullName}) kuwa ${rawStatus}`,
      details: { accountId: id, accountNo: updated.accountNo, status: rawStatus },
    });
    res.json({
      ok: true,
      account: updated,
      accounts: listAvalonPayAccounts(),
      audit: listAvalonPayAudit(40),
    });
  });

  // 7. Owner-only Delete Trial Account
  app.delete('/api/owner/avalon-pay/accounts/:id', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'Kitambulisho cha akaunti hakipo.' });
      return;
    }
    const deleted = deleteAvalonPayAccount(id);
    if (!deleted) {
      res.status(404).json({ error: 'Akaunti haijapatikana.' });
      return;
    }
    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: 'ACCOUNT_DELETED',
      summary: `Owner amefuta akaunti ya majaribio (${id})`,
    });
    res.json({ ok: true, accounts: listAvalonPayAccounts(), audit: listAvalonPayAudit(40) });
  });
}
