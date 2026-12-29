import type express from 'express';
import {
  appendAvalonPayAudit,
  countAvalonPayAccounts,
  createAvalonPayAccount,
  createAvalonPaySession,
  deleteAllAvalonPaySessionsForAccount,
  deleteAvalonPayAccount,
  deleteAvalonPaySession,
  findAvalonPayAccountByPhone,
  getAvalonPaySessionAccount,
  getAvalonPaySettings,
  listAvalonPayAccounts,
  listAvalonPayAudit,
  updateAvalonPayAccountNida,
  updateAvalonPayAccountStatus,
  updateAvalonPaySettings,
  verifyAndChangeAvalonPayAccountPin,
  verifyAvalonPayCustomerLogin,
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

function readCustomerToken(req: express.Request): string {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const alt = req.headers['x-avalon-pay-token'];
  return typeof alt === 'string' ? alt.trim() : '';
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

  // 2b. Public Customer Wallet Login (Phone or Account No. AV-W-... + PIN)
  app.post('/api/public/avalon-pay/login', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`avp-login:${ip}`, 20, 15 * 60_000)) {
      res.status(429).json({
        error: 'Majaribio mengi ya kuingia kwa muda mfupi. Tafadhali subiri dakika chache.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const identifier = String(body.identifier || '').trim().slice(0, 60);
    const pin = String(body.pin || '').trim();
    if (!identifier || !/^\d{4,6}$/.test(pin)) {
      res.status(400).json({
        error: 'Weka namba ya simu au namba ya akaunti (AV-W-...) na PIN ya tarakimu 4–6.',
      });
      return;
    }

    const result = verifyAvalonPayCustomerLogin(identifier, pin);
    if (!result.ok) {
      if (result.code === 'LOCKED') {
        res.status(429).json({
          code: 'ACCOUNT_LOCKED',
          error:
            'Akaunti imefungwa kwa muda (dakika 15) baada ya majaribio 5 ya PIN isiyo sahihi.',
        });
        return;
      }
      if (result.code === 'FROZEN') {
        res.status(403).json({
          code: 'ACCOUNT_FROZEN',
          error:
            'Akaunti yako imesitishwa kwa muda na Mmiliki (Owner). Tafadhali wasiliana nasi.',
        });
        return;
      }
      res.status(401).json({
        error: 'Namba ya simu / akaunti au PIN si sahihi.',
      });
      return;
    }

    const session = createAvalonPaySession(result.account.id);
    const settings = getAvalonPaySettings();
    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      account: {
        accountNo: result.account.accountNo,
        fullName: result.account.fullName,
        phone: result.account.phone,
        nidaNumber: result.account.nidaNumber,
        balanceTzs: result.account.balanceTzs,
        status: result.account.status,
        createdAt: result.account.createdAt,
        lastLoginAt: result.lastLoginAt,
      },
      regulatory: {
        mode: settings.mode,
        isRegistered: settings.isRegistered,
        licenseRef: settings.isRegistered ? settings.licenseRef : '',
        canTransact: false,
      },
    });
  });

  // 2c. Authenticated Customer Account Lookup (Balance, Account No., Status)
  app.get('/api/public/avalon-pay/me', (req, res) => {
    const token = readCustomerToken(req);
    const session = getAvalonPaySessionAccount(token);
    if (!session) {
      res.status(401).json({ error: 'Tafadhali ingia tena kwenye akaunti yako.' });
      return;
    }
    if (session.account.status === 'FROZEN') {
      deleteAllAvalonPaySessionsForAccount(session.account.id);
      res.status(403).json({
        code: 'ACCOUNT_FROZEN',
        error: 'Akaunti yako imesitishwa kwa muda na Mmiliki (Owner).',
      });
      return;
    }
    const settings = getAvalonPaySettings();
    res.json({
      ok: true,
      expiresAt: session.expiresAt,
      account: {
        accountNo: session.account.accountNo,
        fullName: session.account.fullName,
        phone: session.account.phone,
        nidaNumber: session.account.nidaNumber,
        balanceTzs: session.account.balanceTzs,
        status: session.account.status,
        createdAt: session.account.createdAt,
        lastLoginAt: session.lastLoginAt,
      },
      regulatory: {
        mode: settings.mode,
        isRegistered: settings.isRegistered,
        licenseRef: settings.isRegistered ? settings.licenseRef : '',
        canTransact: false,
      },
    });
  });

  // 2d. Customer Update NIDA Profile (Phone, Account No, Balance, Status remain read-only)
  app.patch('/api/public/avalon-pay/me', (req, res) => {
    const token = readCustomerToken(req);
    const session = getAvalonPaySessionAccount(token);
    if (!session) {
      res.status(401).json({ error: 'Tafadhali ingia tena kwenye akaunti yako.' });
      return;
    }
    if (session.account.status === 'FROZEN') {
      res.status(403).json({ error: 'Akaunti yako imesitishwa kwa muda na Owner.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const nidaNumber = String(body.nidaNumber || '').trim().slice(0, 40);
    if (!/^[0-9A-Za-z-]{0,40}$/.test(nidaNumber)) {
      res.status(400).json({ error: 'Namba ya NIDA ina herufi zisizoruhusiwa.' });
      return;
    }
    const updated = updateAvalonPayAccountNida(session.account.id, nidaNumber);
    if (!updated) {
      res.status(404).json({ error: 'Akaunti haijapatikana.' });
      return;
    }
    appendAvalonPayAudit({
      actor: updated.accountNo,
      action: 'CUSTOMER_NIDA_UPDATED',
      summary: `Mteja ${updated.accountNo} amesasisha namba ya NIDA`,
      details: { accountNo: updated.accountNo },
    });
    res.json({
      ok: true,
      account: {
        accountNo: updated.accountNo,
        fullName: updated.fullName,
        phone: updated.phone,
        nidaNumber: updated.nidaNumber,
        balanceTzs: updated.balanceTzs,
        status: updated.status,
        createdAt: updated.createdAt,
        lastLoginAt: session.lastLoginAt,
      },
    });
  });

  // 2e. Customer Change PIN (Requires current PIN, revokes other sessions)
  app.post('/api/public/avalon-pay/change-pin', (req, res) => {
    const token = readCustomerToken(req);
    const session = getAvalonPaySessionAccount(token);
    if (!session) {
      res.status(401).json({ error: 'Tafadhali ingia tena kwenye akaunti yako.' });
      return;
    }
    if (session.account.status === 'FROZEN') {
      res.status(403).json({ error: 'Akaunti yako imesitishwa kwa muda na Owner.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const currentPin = String(body.currentPin || '').trim();
    const newPin = String(body.newPin || '').trim();
    if (!/^\d{4,6}$/.test(currentPin) || !/^\d{4,6}$/.test(newPin)) {
      res.status(400).json({ error: 'PIN ya sasa na PIN mpya lazima ziwe tarakimu 4 hadi 6.' });
      return;
    }
    if (currentPin === newPin) {
      res.status(400).json({ error: 'PIN mpya lazima iwe tofauti na PIN ya sasa.' });
      return;
    }
    const changed = verifyAndChangeAvalonPayAccountPin(
      session.account.id,
      currentPin,
      newPin
    );
    if (!changed.ok) {
      res.status(400).json({ error: 'PIN ya sasa si sahihi.' });
      return;
    }
    deleteAllAvalonPaySessionsForAccount(session.account.id, token);
    appendAvalonPayAudit({
      actor: changed.account.accountNo,
      action: 'CUSTOMER_PIN_CHANGED',
      summary: `Mteja ${changed.account.accountNo} amebadili PIN yake ya usalama`,
      details: { accountNo: changed.account.accountNo },
    });
    res.json({ ok: true, message: 'PIN yako imebadilishwa kikamilifu.' });
  });

  // 2f. Customer Logout (Immediately revokes server session token)
  app.post('/api/public/avalon-pay/logout', (req, res) => {
    const token = readCustomerToken(req);
    if (token) deleteAvalonPaySession(token);
    res.json({ ok: true });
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
    if (rawStatus === 'FROZEN') {
      deleteAllAvalonPaySessionsForAccount(id);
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
