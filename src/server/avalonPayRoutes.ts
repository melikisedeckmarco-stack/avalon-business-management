import type express from 'express';
import {
  adjustAvalonPayAgentFloat,
  appendAvalonPayAudit,
  cancelAvalonPayOtcTransfer,
  countAvalonPayAccounts,
  createAvalonPayAccount,
  createAvalonPayAgent,
  createAvalonPayAgentSession,
  createAvalonPaySession,
  deleteAllAvalonPayAgentSessions,
  deleteAllAvalonPaySessionsForAccount,
  deleteAvalonPayAccount,
  deleteAvalonPayAgent,
  deleteAvalonPayAgentSession,
  deleteAvalonPaySession,
  findAvalonPayAccountByPhone,
  findAvalonPayAgentByPhone,
  getAvalonPaySessionAccount,
  getAvalonPaySessionAgent,
  getAvalonPaySettings,
  issueAvalonPayOtcTransfer,
  listAllAvalonPayOtcTransfers,
  listAvalonPayAccounts,
  listAvalonPayAgents,
  listAvalonPayAudit,
  listAvalonPayFloatLedger,
  listAvalonPayOtcTransfersForAgent,
  listPublicAvalonPayAgents,
  lookupAvalonPayOtcTransferByRef,
  redeemAvalonPayOtcTransfer,
  unlockAvalonPayOtcTransfer,
  updateAvalonPayAccountNida,
  updateAvalonPayAccountStatus,
  updateAvalonPayAgent,
  updateAvalonPaySettings,
  verifyAndChangeAvalonPayAccountPin,
  verifyAndChangeAvalonPayAgentPin,
  verifyAvalonPayAgentLogin,
  verifyAvalonPayCustomerLogin,
  verifyCustomerSafeInfoForAgent,
  verifyAgentSafeInfoForCustomer,
  executeAgentDepositToCustomerAccount,
  executeCustomerWithdrawalAtAgent,
  executeAgentAssistedWithdrawal,
  listAvalonPayAccountTxs,
  listAvalonPayAgentServedCustomerTxs,
  type AvalonPayAgentRecord,
  type AvalonPayAgentStatus,
  type AvalonPayMode,
  type CustomerSafeInfoForAgent,
  type AgentSafeInfoForCustomer,
  type AvalonPayAccountTxRecord,
  upgradeCustomerToAvalonAgent,
  listBranchAssets,
  createBranchAsset,
  updateBranchAsset,
  deleteBranchAsset,
  listBranchAuthorizedDevices,
  createBranchAuthorizedDevice,
  updateBranchAuthorizedDevice,
  deleteBranchAuthorizedDevice,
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

function sanitizeAgentIdType(raw: unknown): string {
  const s = String(raw || '').trim().toUpperCase();
  if (
    s === 'NIDA' ||
    s === 'VOTER_ID' ||
    s === 'DRIVING_LICENSE' ||
    s === 'PASSPORT' ||
    s === 'ZANZIBAR_ID'
  ) {
    return s;
  }
  return 'NIDA';
}

function sanitizeOptionalAgentPhoto(raw: unknown, label: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https:\/\/[^\s"'<>]+$/i.test(s) && s.length <= 512) return s;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(s) && s.length <= 400_000) {
    return s;
  }
  throw new Error(`Muundo wa ${label} si sahihi (tumia JPG, PNG au WebP chini ya 300KB).`);
}

function readCustomerToken(req: express.Request): string {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const alt = req.headers['x-avalon-pay-token'];
  return typeof alt === 'string' ? alt.trim() : '';
}

function readAgentToken(req: express.Request): string {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const alt = req.headers['x-avalon-pay-agent-token'];
  return typeof alt === 'string' ? alt.trim() : '';
}

function maskNida(raw: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (clean.length <= 6) return '***';
  return `${clean.slice(0, 4)}****${clean.slice(-3)}`;
}

function toSafeAgentSelfProfile(agent: AvalonPayAgentRecord) {
  return {
    agentCode: agent.agentCode,
    tillNumber: agent.tillNumber,
    businessName: agent.businessName,
    ownerName: agent.ownerName,
    phone: agent.phone,
    nidaMasked: maskNida(agent.nidaNumber),
    nidaVerified: agent.nidaNumber.trim().length >= 8,
    region: agent.region,
    districtArea: agent.districtArea,
    floatBalanceTzs: agent.floatBalanceTzs,
    commissionEarnedTzs: agent.commissionEarnedTzs,
    dailyLimitTzs: agent.dailyLimitTzs,
    status: agent.status,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
  };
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

    let passportPhotoUrl = '';
    let nidaPhotoUrl = '';
    try {
      passportPhotoUrl = sanitizeOptionalAgentPhoto(body.passportPhotoUrl, 'picha ya Passport Size');
      nidaPhotoUrl = sanitizeOptionalAgentPhoto(body.nidaPhotoUrl, 'picha ya Kitambulisho cha NIDA');
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Picha hazikukubalika.' });
      return;
    }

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
      passportPhotoUrl,
      nidaPhotoUrl,
      pin,
      status: settings.isRegistered ? 'ACTIVE' : 'TRIAL',
    });

    appendAvalonPayAudit({
      actor: 'PUBLIC_SELF_SIGNUP',
      action: 'ACCOUNT_CREATED',
      summary: `Akaunti ${account.accountNo} (${account.status}) imefunguliwa na ${account.fullName}`,
      details: {
        accountNo: account.accountNo,
        status: account.status,
        hasPassportPhoto: Boolean(passportPhotoUrl),
        hasNidaPhoto: Boolean(nidaPhotoUrl),
      },
    });

    res.status(201).json({
      ok: true,
      isTrial: !settings.isRegistered,
      account: {
        accountNo: account.accountNo,
        fullName: account.fullName,
        status: account.status,
        hasPassportPhoto: Boolean(account.passportPhotoUrl),
        hasNidaPhoto: Boolean(account.nidaPhotoUrl),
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
        passportPhotoUrl: result.account.passportPhotoUrl,
        nidaPhotoUrl: result.account.nidaPhotoUrl,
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
        passportPhotoUrl: session.account.passportPhotoUrl,
        nidaPhotoUrl: session.account.nidaPhotoUrl,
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

  // 2d. Customer Update NIDA & KYC Photos Profile (Phone, Account No, Balance, Status remain read-only)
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
    const nidaNumber = String(
      body.nidaNumber !== undefined ? body.nidaNumber : session.account.nidaNumber
    )
      .trim()
      .slice(0, 40);
    if (!/^[0-9A-Za-z-]{0,40}$/.test(nidaNumber)) {
      res.status(400).json({ error: 'Namba ya NIDA ina herufi zisizoruhusiwa.' });
      return;
    }

    let passportPhotoUrl: string | undefined;
    let nidaPhotoUrl: string | undefined;
    try {
      if (body.passportPhotoUrl !== undefined) {
        passportPhotoUrl = sanitizeOptionalAgentPhoto(body.passportPhotoUrl, 'picha ya Passport Size');
      }
      if (body.nidaPhotoUrl !== undefined) {
        nidaPhotoUrl = sanitizeOptionalAgentPhoto(body.nidaPhotoUrl, 'picha ya Kitambulisho cha NIDA');
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Picha hazikukubalika.' });
      return;
    }

    const updated = updateAvalonPayAccountNida(session.account.id, nidaNumber, {
      passportPhotoUrl,
      nidaPhotoUrl,
    });
    if (!updated) {
      res.status(404).json({ error: 'Akaunti haijapatikana.' });
      return;
    }
    appendAvalonPayAudit({
      actor: updated.accountNo,
      action: 'CUSTOMER_NIDA_UPDATED',
      summary: `Mteja ${updated.accountNo} amesasisha taarifa za NIDA / KYC`,
      details: {
        accountNo: updated.accountNo,
        hasPassportPhoto: Boolean(updated.passportPhotoUrl),
        hasNidaPhoto: Boolean(updated.nidaPhotoUrl),
      },
    });
    res.json({
      ok: true,
      account: {
        accountNo: updated.accountNo,
        fullName: updated.fullName,
        phone: updated.phone,
        nidaNumber: updated.nidaNumber,
        passportPhotoUrl: updated.passportPhotoUrl,
        nidaPhotoUrl: updated.nidaPhotoUrl,
        balanceTzs: updated.balanceTzs,
        status: updated.status,
        createdAt: updated.createdAt,
        lastLoginAt: session.lastLoginAt,
      },
    });
  });

  // 2d2. Customer Upgrade to Official Agent (Requires full KYC NIDA, Business Name, Region, Guarantor)
  app.post('/api/public/avalon-pay/me/upgrade-agent', (req, res) => {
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
    const businessName = String(body.businessName || '').trim().slice(0, 100);
    const ownerName = String(body.ownerName || '').trim().slice(0, 100);
    const dob = String(body.dob || '').trim().slice(0, 30);
    const idType = sanitizeAgentIdType(body.idType);
    const idNumber = String(body.idNumber || body.nidaNumber || '').trim().slice(0, 40);
    const nidaNumber = String(body.nidaNumber || idNumber || '').trim().slice(0, 40);
    const address = String(body.address || '').trim().slice(0, 160);
    const region = String(body.region || '').trim().slice(0, 60);
    const districtArea = String(body.districtArea || '').trim().slice(0, 60);
    const guarantorName = String(body.guarantorName || '').trim().slice(0, 100);
    const guarantorPhone = String(body.guarantorPhone || '').trim().slice(0, 30);
    const initialFloatTzs = Number(body.initialFloatTzs || 0);

    let photoUrl = '';
    let idPhotoUrl = '';
    try {
      photoUrl = sanitizeOptionalAgentPhoto(body.photoUrl, 'picha yako (Passport Size)');
      idPhotoUrl = sanitizeOptionalAgentPhoto(body.idPhotoUrl, 'picha ya kitambulisho');
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Picha hazikukubalika.' });
      return;
    }

    if (!businessName || !idNumber || idNumber.length < 5 || !guarantorName || !guarantorPhone) {
      res.status(400).json({
        error: 'Jaza taarifa zote muhimu: Jina la Biashara, Aina na Namba ya Kitambulisho (halali), na Taarifa za Mdhamini.',
      });
      return;
    }

    const upgradeResult = upgradeCustomerToAvalonAgent({
      accountId: session.account.id,
      businessName,
      ownerName: ownerName || session.account.fullName,
      dob,
      idType,
      idNumber,
      nidaNumber,
      address,
      region,
      districtArea,
      guarantorName,
      guarantorPhone,
      photoUrl,
      idPhotoUrl,
      initialFloatTzs,
    });

    if (!upgradeResult.ok) {
      if (upgradeResult.code === 'ALREADY_AGENT') {
        res.status(400).json({ error: 'Namba hii ya simu tayari imesajiliwa kama Wakala rasmi wa Avalon Pay.' });
        return;
      }
      if (upgradeResult.code === 'CUSTOMER_NOT_FOUND') {
        res.status(404).json({ error: 'Akaunti haijapatikana.' });
        return;
      }
      res.status(400).json({ error: 'Imeshindikana kusajili wakala. Hakiki taarifa zako za kitambulisho.' });
      return;
    }

    res.json({
      ok: true,
      message: `Hongera ${session.account.fullName}! Umeboresha akaunti yako kuwa Wakala Rasmi wa Avalon Pay. Namba yako ya Till ni ${upgradeResult.agent.tillNumber}.`,
      agent: upgradeResult.agent,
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

  // 2g. Verify Agent / Till Info (Privacy-safe: reveals business name & till, NEVER float or PIN)
  app.get('/api/public/avalon-pay/verify-agent', (req, res) => {
    const raw = typeof req.query.tillOrCode === 'string' ? req.query.tillOrCode.trim() : '';
    if (!raw) {
      res.status(400).json({ error: 'Weka Namba ya Till au Agent Code ya wakala.' });
      return;
    }
    const agent = verifyAgentSafeInfoForCustomer(raw);
    if (!agent) {
      res.status(404).json({ error: 'Wakala mwenye Till au Code hii haujapatikana.' });
      return;
    }
    res.json({ ok: true, agent });
  });

  // 2h. Customer Cash-Out / Withdrawal at Agent Till (Requires Customer Token + PIN)
  app.post('/api/public/avalon-pay/customer-withdraw', (req, res) => {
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
    const agentTillOrCode = String(body.agentTillOrCode || '').trim();
    const pin = String(body.pin || '').trim();
    const rawAmount = Number(body.amountTzs);

    if (!agentTillOrCode) {
      res.status(400).json({ error: 'Weka Namba ya Till au Agent Code ya wakala unayetoa kwake.' });
      return;
    }
    if (!/^\d{4,6}$/.test(pin)) {
      res.status(400).json({ error: 'Weka PIN yako ya tarakimu 4 hadi 6 kuthibitisha kutoa.' });
      return;
    }
    if (!Number.isFinite(rawAmount) || rawAmount < 1000 || rawAmount > 10_000_000) {
      res.status(400).json({ error: 'Kiasi cha kutoa lazima kiwe kati ya TZS 1,000 na TZS 10,000,000.' });
      return;
    }

    const settings = getAvalonPaySettings();
    const result = executeCustomerWithdrawalAtAgent({
      accountId: session.account.id,
      customerPin: pin,
      agentTillOrCode,
      amountTzs: rawAmount,
      isTrial: !settings.isRegistered,
    });

    if (!result.ok) {
      if (result.code === 'WRONG_PIN') {
        res.status(401).json({ code: 'WRONG_PIN', error: 'PIN uliyoweka si sahihi.' });
        return;
      }
      if (result.code === 'INSUFFICIENT_BALANCE') {
        res.status(400).json({
          code: 'INSUFFICIENT_BALANCE',
          error: 'Salio la akaunti yako halitoshi (pamoja na tozo ya kutoa).',
        });
        return;
      }
      if (result.code === 'AGENT_NOT_FOUND') {
        res.status(404).json({ error: 'Wakala mwenye Till hii hajapatikana au hajasajiliwa rasmi.' });
        return;
      }
      if (result.code === 'AGENT_FROZEN') {
        res.status(403).json({ error: 'Wakala huyu amesitishwa (FROZEN) na hawezi kutoa pesa sasa.' });
        return;
      }
      res.status(400).json({ error: 'Imeshindikana kukamilisha kutoa pesa. Hakiki taarifa zako.' });
      return;
    }

    res.json({
      ok: true,
      tx: result.tx,
      newBalanceTzs: result.newCustomerBalanceTzs,
      agent: result.agentSafe,
    });
  });

  // 2i. Customer Account Transaction History
  app.get('/api/public/avalon-pay/customer-txs', (req, res) => {
    const token = readCustomerToken(req);
    const session = getAvalonPaySessionAccount(token);
    if (!session) {
      res.status(401).json({ error: 'Tafadhali ingia tena kwenye akaunti yako.' });
      return;
    }
    const limit = Number(req.query.limit) || 30;
    const txs = listAvalonPayAccountTxs(session.account.id, limit);
    res.json({ ok: true, txs });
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
  app.post('/api/public/avalon-pay/agent/cash-in', handleGatedFinancialAction('AGENT_CASH_IN'));
  app.post('/api/public/avalon-pay/agent/cash-out', handleGatedFinancialAction('AGENT_CASH_OUT'));

  // 3b. Public non-PII Directory of Official Registered Agents (excludes FROZEN, NIDA, guarantor, float)
  app.get('/api/public/avalon-pay/agents', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
    const settings = getAvalonPaySettings();
    res.json({
      agents: listPublicAvalonPayAgents(q),
      regulatory: {
        mode: settings.mode,
        isRegistered: settings.isRegistered,
        canTransact: false,
      },
    });
  });

  // 3c. Agent Portal Login (Agent Code AV-AG-..., 6-digit Till, or Phone + PIN)
  app.post('/api/public/avalon-pay/agent/login', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`avp-agent-login:${ip}`, 20, 15 * 60_000)) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        error: 'Umejaribu kuingia mara nyingi mno. Tafadhali subiri dakika chache.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const identifier = String(body.identifier || '').trim().slice(0, 64);
    const pin = String(body.pin || '').trim();
    if (!identifier || !/^\d{4,6}$/.test(pin)) {
      res.status(400).json({
        error: 'Weka Namba ya Till, Kodi ya Wakala (AV-AG-...) au Simu pamoja na PIN (tarakimu 4–6).',
      });
      return;
    }

    const result = verifyAvalonPayAgentLogin(identifier, pin);
    if (!result.ok) {
      if (result.code === 'LOCKED') {
        res.status(429).json({
          code: 'ACCOUNT_LOCKED',
          lockedUntil: result.lockedUntil,
          error:
            'Akaunti ya wakala imefungwa kwa muda (dakika 15) baada ya majaribio 5 ya PIN isiyo sahihi.',
        });
        return;
      }
      if (result.code === 'FROZEN') {
        res.status(403).json({
          code: 'ACCOUNT_FROZEN',
          error: 'Akaunti hii ya wakala imesitishwa (FROZEN) na Owner. Tafadhali wasiliana na makao makuu.',
        });
        return;
      }
      res.status(401).json({
        code: 'INVALID_CREDENTIALS',
        error: 'Namba ya wakala/till/simu au PIN si sahihi.',
      });
      return;
    }

    const session = createAvalonPayAgentSession(result.agent.id);
    const settings = getAvalonPaySettings();
    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      lastLoginAt: result.lastLoginAt,
      agent: toSafeAgentSelfProfile(result.agent),
      regulatory: {
        mode: settings.mode,
        isRegistered: settings.isRegistered,
        canTransact: false,
      },
    });
  });

  // 3d. Authenticated Agent Profile & Till Dashboard
  app.get('/api/public/avalon-pay/agent/me', (req, res) => {
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    if (session.agent.status === 'FROZEN') {
      deleteAllAvalonPayAgentSessions(session.agent.id);
      res.status(403).json({
        code: 'ACCOUNT_FROZEN',
        error: 'Akaunti hii ya wakala imesitishwa (FROZEN) na Owner.',
      });
      return;
    }
    const settings = getAvalonPaySettings();
    res.json({
      ok: true,
      expiresAt: session.expiresAt,
      lastLoginAt: session.lastLoginAt,
      agent: toSafeAgentSelfProfile(session.agent),
      regulatory: {
        mode: settings.mode,
        isRegistered: settings.isRegistered,
        canTransact: false,
      },
    });
  });

  // 3e. Authenticated Agent Change PIN
  app.post('/api/public/avalon-pay/agent/change-pin', (req, res) => {
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    if (session.agent.status === 'FROZEN') {
      deleteAllAvalonPayAgentSessions(session.agent.id);
      res.status(403).json({
        code: 'ACCOUNT_FROZEN',
        error: 'Akaunti hii ya wakala imesitishwa (FROZEN) na Owner.',
      });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const currentPin = String(body.currentPin || '').trim();
    const newPin = String(body.newPin || '').trim();
    if (!/^\d{4,6}$/.test(currentPin) || !/^\d{4,6}$/.test(newPin)) {
      res.status(400).json({ error: 'PIN ya sasa na mpya lazima ziwe tarakimu 4 hadi 6.' });
      return;
    }
    if (currentPin === newPin) {
      res.status(400).json({ error: 'PIN mpya lazima iwe tofauti na PIN ya sasa.' });
      return;
    }
    const changed = verifyAndChangeAvalonPayAgentPin(session.agent.id, currentPin, newPin);
    if (!changed.ok) {
      res.status(401).json({ error: 'PIN ya sasa si sahihi.' });
      return;
    }
    deleteAllAvalonPayAgentSessions(session.agent.id, token);
    appendAvalonPayAudit({
      actor: `AGENT:${session.agent.agentCode}`,
      action: 'AGENT_PIN_CHANGED',
      summary: `Wakala ${session.agent.agentCode} (${session.agent.businessName}) amebadili PIN yake.`,
      details: { agentCode: session.agent.agentCode, tillNumber: session.agent.tillNumber },
    });
    res.json({ ok: true, message: 'PIN ya wakala imebadilishwa kwa usalama.' });
  });

  // 3f. Agent Logout
  app.post('/api/public/avalon-pay/agent/logout', (req, res) => {
    const token = readAgentToken(req);
    if (token) deleteAvalonPayAgentSession(token);
    res.json({ ok: true });
  });

  // 3g. Agent OTC Secret PIN Transfers List + Float Ledger
  app.get('/api/public/avalon-pay/agent/otc-transfers', (req, res) => {
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    if (session.agent.status === 'FROZEN') {
      deleteAllAvalonPayAgentSessions(session.agent.id);
      res.status(403).json({
        code: 'ACCOUNT_FROZEN',
        error: 'Akaunti hii ya wakala imesitishwa (FROZEN) na Owner.',
      });
      return;
    }
    res.json({
      ok: true,
      agent: toSafeAgentSelfProfile(session.agent),
      transfers: listAvalonPayOtcTransfersForAgent(session.agent.id, 40),
      floatLedger: listAvalonPayFloatLedger(session.agent.id, 30),
    });
  });

  // 3h. Issuing Agent Creates Secret PIN Transfer (Atomically debits sender float into Escrow)
  app.post('/api/public/avalon-pay/agent/otc-transfers/issue', (req, res) => {
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    if (session.agent.status === 'FROZEN') {
      deleteAllAvalonPayAgentSessions(session.agent.id);
      res.status(403).json({
        code: 'ACCOUNT_FROZEN',
        error: 'Akaunti hii ya wakala imesitishwa (FROZEN) na Owner.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const senderName = String(body.senderName || '').trim().slice(0, 120);
    const senderPhone = normalizePhone(body.senderPhone);
    const receiverName = String(body.receiverName || '').trim().slice(0, 120);
    const receiverPhone = normalizePhone(body.receiverPhone);
    const receiverIdNumber = String(body.receiverIdNumber || '').trim().slice(0, 40);
    const amountTzs = Number(body.amountTzs);

    if (senderName.length < 2 || receiverName.length < 2) {
      res.status(400).json({ error: 'Weka jina kamili la mtumaji na mpokeaji.' });
      return;
    }
    if (receiverPhone.replace(/\D/g, '').length < 9) {
      res.status(400).json({ error: 'Weka namba sahihi ya simu ya mpokeaji.' });
      return;
    }
    if (!Number.isFinite(amountTzs) || amountTzs < 1_000 || amountTzs > 10_000_000) {
      res.status(400).json({ error: 'Kiasi lazima kiwe kati ya TZS 1,000 na TZS 10,000,000.' });
      return;
    }

    const settings = getAvalonPaySettings();
    const result = issueAvalonPayOtcTransfer({
      senderAgentId: session.agent.id,
      senderName,
      senderPhone,
      receiverName,
      receiverPhone,
      receiverIdNumber,
      amountTzs,
      isTrial: !settings.isRegistered,
    });
    if (!result.ok) {
      if (result.code === 'INSUFFICIENT_FLOAT') {
        res.status(400).json({
          code: 'INSUFFICIENT_FLOAT',
          error: 'Salio lako la float halitoshi kwa kiasi + ada ya muamala. Mwombe Owner akuongezee float.',
        });
        return;
      }
      if (result.code === 'DAILY_LIMIT_EXCEEDED') {
        res.status(400).json({
          code: 'DAILY_LIMIT_EXCEEDED',
          error: 'Kiasi hiki kinazidi ukomo wako wa miamala kwa siku.',
        });
        return;
      }
      res.status(403).json({
        code: result.code,
        error: 'Akaunti yako hairuhusiwi kutoa Secret PIN kwa sasa.',
      });
      return;
    }

    appendAvalonPayAudit({
      actor: `AGENT:${result.senderAgent.agentCode}`,
      action: 'OTC_SECRET_PIN_ISSUED',
      summary: `Wakala ${result.senderAgent.agentCode} ametoa Secret PIN ${result.transfer.refCode} (TZS ${result.transfer.amountTzs.toLocaleString()} + ada ${result.transfer.feeTzs.toLocaleString()}) kwa ${result.transfer.receiverName}`,
      details: {
        refCode: result.transfer.refCode,
        amountTzs: result.transfer.amountTzs,
        feeTzs: result.transfer.feeTzs,
        isTrial: result.transfer.isTrial,
      },
    });

    res.status(201).json({
      ok: true,
      secretPin: result.secretPin,
      transfer: {
        ...result.transfer,
        receiverIdNumber: result.transfer.receiverIdNumber
          ? maskNida(result.transfer.receiverIdNumber)
          : '',
      },
      agent: toSafeAgentSelfProfile(result.senderAgent),
    });
  });

  // 3i. Receiving Agent Lookup by Ref Code (masked phone, no Secret PIN, no raw ID)
  app.get('/api/public/avalon-pay/agent/otc-transfers/lookup', (req, res) => {
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    if (session.agent.status === 'FROZEN') {
      deleteAllAvalonPayAgentSessions(session.agent.id);
      res.status(403).json({
        code: 'ACCOUNT_FROZEN',
        error: 'Akaunti hii ya wakala imesitishwa (FROZEN) na Owner.',
      });
      return;
    }
    const refCode = typeof req.query.refCode === 'string' ? req.query.refCode.trim().slice(0, 40) : '';
    if (!refCode) {
      res.status(400).json({ error: 'Weka Namba ya Muamala (Ref Code) kwanza.' });
      return;
    }
    const found = lookupAvalonPayOtcTransferByRef(refCode);
    if (!found) {
      res.status(404).json({ error: 'Muamala huu haujapatikana. Hakiki Ref Code.' });
      return;
    }
    res.json({ ok: true, transfer: found });
  });

  // 3j. Receiving Agent Redeems Secret PIN + ID + Face Match (Atomically credits receiver float & splits commission)
  app.post('/api/public/avalon-pay/agent/otc-transfers/redeem', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`avp-otc-redeem:${ip}`, 30, 15 * 60_000)) {
      res.status(429).json({
        error: 'Majaribio mengi mno ya kuthibitisha PIN. Tafadhali subiri kidogo.',
      });
      return;
    }
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    if (session.agent.status === 'FROZEN') {
      deleteAllAvalonPayAgentSessions(session.agent.id);
      res.status(403).json({
        code: 'ACCOUNT_FROZEN',
        error: 'Akaunti hii ya wakala imesitishwa (FROZEN) na Owner.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const refCode = String(body.refCode || '').trim().slice(0, 40);
    const secretPin = String(body.secretPin || '').trim();
    const receiverIdNumber = String(body.receiverIdNumber || '').trim().slice(0, 40);
    const faceVerified = Boolean(body.faceVerified);

    if (!refCode || !/^\d{6}$/.test(secretPin)) {
      res.status(400).json({ error: 'Weka Ref Code na Secret PIN ya tarakimu 6.' });
      return;
    }

    const result = redeemAvalonPayOtcTransfer({
      receivingAgentId: session.agent.id,
      refCode,
      secretPin,
      receiverIdNumber,
      faceVerified,
    });
    if (!result.ok) {
      if (result.code === 'FACE_NOT_VERIFIED') {
        res.status(400).json({ error: 'Thibitisha kwanza kuwa uso wa mpokeaji unalingana na kitambulisho.' });
        return;
      }
      if (result.code === 'ID_MISMATCH') {
        res.status(400).json({
          code: 'ID_MISMATCH',
          error: 'Namba ya kitambulisho (ID/NIDA) hailingani na iliyosajiliwa kwa mpokeaji.',
        });
        return;
      }
      if (result.code === 'LOCKED') {
        res.status(423).json({
          code: 'TRANSFER_LOCKED',
          error: 'Muamala huu UMEFUNGWA (LOCKED) baada ya PIN kukosewa mara 3. Wasiliana na Owner.',
        });
        return;
      }
      if (result.code === 'INVALID_PIN') {
        res.status(401).json({
          code: 'INVALID_PIN',
          remainingAttempts: result.remainingAttempts,
          error: `Secret PIN si sahihi. Majaribio yaliyobaki: ${result.remainingAttempts}/3.`,
        });
        return;
      }
      if (result.code === 'NOT_FOUND') {
        res.status(404).json({ error: 'Muamala huu haujapatikana.' });
        return;
      }
      res.status(409).json({
        code: result.code,
        error: 'Muamala huu tayari umeshalipwa au umeghairiwa.',
      });
      return;
    }

    appendAvalonPayAudit({
      actor: `AGENT:${result.receivingAgent.agentCode}`,
      action: 'OTC_SECRET_PIN_PAID_OUT',
      summary: `Wakala ${result.receivingAgent.agentCode} amelipa ${result.transfer.refCode} (TZS ${result.transfer.amountTzs.toLocaleString()}) kwa ${result.transfer.receiverName} · Float imeongezwa`,
      details: {
        refCode: result.transfer.refCode,
        senderAgentCode: result.transfer.senderAgentCode,
        receivingAgentCode: result.receivingAgent.agentCode,
        amountTzs: result.transfer.amountTzs,
        receiverCommissionTzs: result.transfer.receiverCommissionTzs,
      },
    });

    res.json({
      ok: true,
      transfer: {
        ...result.transfer,
        receiverIdNumber: result.transfer.receiverIdNumber
          ? maskNida(result.transfer.receiverIdNumber)
          : '',
      },
      agent: toSafeAgentSelfProfile(result.receivingAgent),
    });
  });

  // 3k. Issuing Agent Cancels Own PENDING Transfer (refunds sender float atomically)
  app.post('/api/public/avalon-pay/agent/otc-transfers/:id/cancel', (req, res) => {
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    const result = cancelAvalonPayOtcTransfer({
      id,
      actor: `AGENT:${session.agent.agentCode}`,
      restrictToSenderAgentId: session.agent.id,
    });
    if (!result.ok) {
      res.status(result.code === 'FORBIDDEN' ? 403 : result.code === 'NOT_FOUND' ? 404 : 409).json({
        error:
          result.code === 'FORBIDDEN'
            ? 'Unaweza kughairi miamala uliyoanzisha wewe tu.'
            : result.code === 'CANNOT_CANCEL'
              ? 'Muamala huu hauwezi kughairiwa sasa (tayari umelipwa au umefungwa).'
              : 'Muamala haujapatikana.',
      });
      return;
    }
    appendAvalonPayAudit({
      actor: `AGENT:${session.agent.agentCode}`,
      action: 'OTC_SECRET_PIN_CANCELLED',
      summary: `Wakala ${session.agent.agentCode} ameghairi ${result.transfer.refCode} · Float imerejeshwa (TZS ${result.transfer.senderDebitTzs.toLocaleString()})`,
    });
    res.json({
      ok: true,
      transfer: result.transfer,
      agent: toSafeAgentSelfProfile(getAvalonPaySessionAgent(token)!.agent),
    });
  });

  // 3l. Agent Privacy-Safe Customer Lookup (Returns fullName, accountNo, masked phone, status, KYC badge - NEVER customer balance or PIN)
  app.get('/api/public/avalon-pay/agent/verify-customer', (req, res) => {
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    if (session.agent.status === 'FROZEN') {
      deleteAllAvalonPayAgentSessions(session.agent.id);
      res.status(403).json({
        code: 'ACCOUNT_FROZEN',
        error: 'Akaunti hii ya wakala imesitishwa (FROZEN) na Owner.',
      });
      return;
    }
    const identifier = typeof req.query.identifier === 'string' ? req.query.identifier.trim() : '';
    if (!identifier) {
      res.status(400).json({ error: 'Weka namba ya akaunti, namba ya simu au scan QR ya mteja.' });
      return;
    }
    const customer = verifyCustomerSafeInfoForAgent(identifier);
    if (!customer) {
      res.status(404).json({ error: 'Mteja hajapatikana kwa namba hii au akaunti.' });
      return;
    }
    res.json({ ok: true, customer });
  });

  // 3m. Agent Cash-In (Deposit cash into Customer Wallet - Float debits, Customer credits, Agent earns commission)
  app.post('/api/public/avalon-pay/agent/customer-deposit', (req, res) => {
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    if (session.agent.status === 'FROZEN') {
      deleteAllAvalonPayAgentSessions(session.agent.id);
      res.status(403).json({
        code: 'ACCOUNT_FROZEN',
        error: 'Akaunti hii ya wakala imesitishwa (FROZEN) na Owner.',
      });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const customerIdentifier = String(body.customerIdentifier || '').trim();
    const rawAmount = Number(body.amountTzs);

    if (!customerIdentifier) {
      res.status(400).json({ error: 'Weka namba ya akaunti au simu ya mteja.' });
      return;
    }
    if (!Number.isFinite(rawAmount) || rawAmount < 1000 || rawAmount > 10_000_000) {
      res.status(400).json({ error: 'Kiasi cha kuweka lazima kiwe kati ya TZS 1,000 na TZS 10,000,000.' });
      return;
    }

    const settings = getAvalonPaySettings();
    const result = executeAgentDepositToCustomerAccount({
      agentId: session.agent.id,
      customerIdentifier,
      amountTzs: rawAmount,
      isTrial: !settings.isRegistered,
    });

    if (!result.ok) {
      if (result.code === 'INSUFFICIENT_FLOAT') {
        res.status(400).json({
          code: 'INSUFFICIENT_FLOAT',
          error: 'Salio lako la float halitoshi kuweka kiasi hiki kwa mteja. Omba kuongezewa float na Owner.',
        });
        return;
      }
      if (result.code === 'CUSTOMER_NOT_FOUND') {
        res.status(404).json({ error: 'Mteja hajapatikana kwa namba hii au akaunti.' });
        return;
      }
      if (result.code === 'CUSTOMER_FROZEN') {
        res.status(403).json({ error: 'Akaunti ya mteja imesitishwa (FROZEN) na haiwezi kupokea fedha.' });
        return;
      }
      res.status(400).json({ error: 'Imeshindikana kuweka pesa. Hakiki taarifa zako.' });
      return;
    }

    res.json({
      ok: true,
      tx: result.tx,
      customer: result.customer,
      agent: toSafeAgentSelfProfile(result.agent),
    });
  });

  // 3n. Agent Assisted Cash-Out (Customer withdraws at till with PIN - Customer debited, Agent float credited)
  app.post('/api/public/avalon-pay/agent/customer-withdraw', (req, res) => {
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    if (session.agent.status === 'FROZEN') {
      deleteAllAvalonPayAgentSessions(session.agent.id);
      res.status(403).json({
        code: 'ACCOUNT_FROZEN',
        error: 'Akaunti hii ya wakala imesitishwa (FROZEN) na Owner.',
      });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const customerIdentifier = String(body.customerIdentifier || '').trim();
    const customerPin = String(body.customerPin || '').trim();
    const rawAmount = Number(body.amountTzs);

    if (!customerIdentifier) {
      res.status(400).json({ error: 'Weka namba ya akaunti au simu ya mteja anayetoa pesa.' });
      return;
    }
    if (!/^\d{4,6}$/.test(customerPin)) {
      res.status(400).json({ error: 'Mteja lazima aweke PIN yake ya siri (tarakimu 4-6).' });
      return;
    }
    if (!Number.isFinite(rawAmount) || rawAmount < 1000 || rawAmount > 10_000_000) {
      res.status(400).json({ error: 'Kiasi cha kutoa lazima kiwe kati ya TZS 1,000 na TZS 10,000,000.' });
      return;
    }

    const settings = getAvalonPaySettings();
    const result = executeAgentAssistedWithdrawal({
      agentId: session.agent.id,
      customerIdentifier,
      customerPin,
      amountTzs: rawAmount,
      isTrial: !settings.isRegistered,
    });

    if (!result.ok) {
      if (result.code === 'WRONG_PIN') {
        res.status(401).json({ code: 'WRONG_PIN', error: 'PIN ya mteja si sahihi.' });
        return;
      }
      if (result.code === 'INSUFFICIENT_BALANCE') {
        res.status(400).json({
          code: 'INSUFFICIENT_BALANCE',
          error: 'Salio la akaunti ya mteja halitoshi kutoa kiasi hiki (pamoja na tozo ya kutoa).',
        });
        return;
      }
      if (result.code === 'CUSTOMER_NOT_FOUND') {
        res.status(404).json({ error: 'Mteja hajapatikana kwa namba hii au akaunti.' });
        return;
      }
      if (result.code === 'CUSTOMER_FROZEN') {
        res.status(403).json({ error: 'Akaunti ya mteja imesitishwa (FROZEN).' });
        return;
      }
      res.status(400).json({ error: 'Imeshindikana kutoa pesa. Hakiki taarifa za mteja.' });
      return;
    }

    res.json({
      ok: true,
      tx: result.tx,
      customer: result.customer,
      agent: toSafeAgentSelfProfile(result.agent),
    });
  });

  // 3o. Agent Served Customer Transactions Ledger
  app.get('/api/public/avalon-pay/agent/customer-txs', (req, res) => {
    const token = readAgentToken(req);
    const session = getAvalonPaySessionAgent(token);
    if (!session) {
      res.status(401).json({ error: 'Kipindi cha wakala kimeisha. Tafadhali ingia tena.' });
      return;
    }
    const limit = Number(req.query.limit) || 40;
    const txs = listAvalonPayAgentServedCustomerTxs(session.agent.id, limit);
    res.json({ ok: true, txs });
  });

  // 4. Owner-only State (Settings + Real Trial Accounts + Official Agents + OTC Transfers + Float Ledger + Audit Trail)
  app.get('/api/owner/avalon-pay/state', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    res.json({
      settings: getAvalonPaySettings(),
      accounts: listAvalonPayAccounts(),
      agents: listAvalonPayAgents(),
      otcTransfers: listAllAvalonPayOtcTransfers(60),
      floatLedger: listAvalonPayFloatLedger(undefined, 50),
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

  // 8. Owner-only Register Official Agent (NIDA required + official Agent Code & 6-digit Till + PIN)
  app.post('/api/owner/avalon-pay/agents', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const businessName = String(body.businessName || '').trim().slice(0, 120);
    const ownerName = String(body.ownerName || '').trim().slice(0, 120);
    const phone = normalizePhone(body.phone);
    const dob = String(body.dob || '').trim().slice(0, 30);
    const idType = sanitizeAgentIdType(body.idType);
    const idNumber = String(body.idNumber || body.nidaNumber || '').trim().slice(0, 40);
    const nidaNumber = String(body.nidaNumber || idNumber || '').trim().slice(0, 40);
    const address = String(body.address || '').trim().slice(0, 160);
    const region = String(body.region || '').trim().slice(0, 80) || 'Dar es Salaam';
    const districtArea = String(body.districtArea || '').trim().slice(0, 120);
    const guarantorName = String(body.guarantorName || '').trim().slice(0, 120);
    const guarantorPhone = normalizePhone(body.guarantorPhone);
    const pin = String(body.pin || '').trim();
    const dailyLimitTzs = Number(body.dailyLimitTzs || 5_000_000);

    let photoUrl = '';
    let idPhotoUrl = '';
    try {
      photoUrl = sanitizeOptionalAgentPhoto(body.photoUrl, 'picha ya wakala (Passport Size)');
      idPhotoUrl = sanitizeOptionalAgentPhoto(body.idPhotoUrl, 'picha ya kitambulisho');
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Picha si sahihi.' });
      return;
    }

    if (businessName.length < 2) {
      res.status(400).json({ error: 'Weka jina la duka / kituo cha wakala.' });
      return;
    }
    if (ownerName.length < 3) {
      res.status(400).json({ error: 'Weka jina kamili la wakala / msimamizi.' });
      return;
    }
    const phoneDigits = phone.replace(/\D/g, '');
    if (phoneDigits.length < 9 || phoneDigits.length > 15) {
      res.status(400).json({ error: 'Weka namba sahihi ya simu ya wakala.' });
      return;
    }
    if (idNumber.length < 5) {
      res.status(400).json({ error: 'Namba ya Kitambulisho (NIDA/Mpiga Kura/Leseni/Pasipoti) ni lazima (angalau herufi 5).' });
      return;
    }
    if (!/^\d{4,6}$/.test(pin)) {
      res.status(400).json({ error: 'PIN ya awali ya wakala lazima iwe tarakimu 4 hadi 6.' });
      return;
    }
    if (!Number.isFinite(dailyLimitTzs) || dailyLimitTzs < 100_000) {
      res.status(400).json({ error: 'Ukomo wa miamala kwa siku lazima uwe angalau TZS 100,000.' });
      return;
    }

    if (findAvalonPayAgentByPhone(phone)) {
      res.status(409).json({
        error: 'Namba hii ya simu tayari imesajiliwa kama wakala wa Avalon Pay.',
      });
      return;
    }

    const settings = getAvalonPaySettings();
    const actor = owner.name || owner.username || owner.email;
    const agent = createAvalonPayAgent({
      businessName,
      ownerName,
      phone,
      dob,
      idType,
      idNumber,
      nidaNumber,
      address,
      region,
      districtArea,
      guarantorName,
      guarantorPhone,
      photoUrl,
      idPhotoUrl,
      dailyLimitTzs,
      pin,
      status: settings.isRegistered ? 'ACTIVE' : 'TRIAL',
      createdBy: actor,
    });

    appendAvalonPayAudit({
      actor,
      action: 'AGENT_REGISTERED',
      summary: `Owner amesajili wakala ${agent.agentCode} · Till ${agent.tillNumber} (${agent.businessName}, ${agent.region})`,
      details: {
        agentId: agent.id,
        agentCode: agent.agentCode,
        tillNumber: agent.tillNumber,
        region: agent.region,
        status: agent.status,
      },
    });

    res.status(201).json({
      ok: true,
      agent,
      agents: listAvalonPayAgents(),
      audit: listAvalonPayAudit(40),
    });
  });

  // 9. Owner-only Update Agent (status / limit / KYC / details / PIN reset)
  app.patch('/api/owner/avalon-pay/agents/:id', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'Kitambulisho cha wakala hakipo.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const patch: {
      status?: AvalonPayAgentStatus;
      businessName?: string;
      ownerName?: string;
      dob?: string;
      idType?: string;
      idNumber?: string;
      nidaNumber?: string;
      address?: string;
      region?: string;
      districtArea?: string;
      guarantorName?: string;
      guarantorPhone?: string;
      photoUrl?: string;
      idPhotoUrl?: string;
      dailyLimitTzs?: number;
      newPin?: string;
    } = {};

    if (body.status !== undefined) {
      const rawStatus = String(body.status || '').trim().toUpperCase();
      if (rawStatus !== 'TRIAL' && rawStatus !== 'ACTIVE' && rawStatus !== 'FROZEN') {
        res.status(400).json({ error: 'Hali ya wakala lazima iwe TRIAL, ACTIVE au FROZEN.' });
        return;
      }
      patch.status = rawStatus;
    }
    if (body.businessName !== undefined) {
      const v = String(body.businessName).trim().slice(0, 120);
      if (v.length >= 2) patch.businessName = v;
    }
    if (body.ownerName !== undefined) {
      const v = String(body.ownerName).trim().slice(0, 120);
      if (v.length >= 3) patch.ownerName = v;
    }
    if (body.dob !== undefined) patch.dob = String(body.dob).trim().slice(0, 30);
    if (body.idType !== undefined) patch.idType = sanitizeAgentIdType(body.idType);
    if (body.idNumber !== undefined) {
      const v = String(body.idNumber).trim().slice(0, 40);
      if (v.length < 5) {
        res.status(400).json({ error: 'Namba ya kitambulisho lazima iwe angalau herufi 5.' });
        return;
      }
      patch.idNumber = v;
    }
    if (body.nidaNumber !== undefined) {
      const v = String(body.nidaNumber).trim().slice(0, 40);
      if (v.length < 5) {
        res.status(400).json({ error: 'Namba ya kitambulisho lazima iwe angalau herufi 5.' });
        return;
      }
      patch.nidaNumber = v;
    }
    if (body.address !== undefined) patch.address = String(body.address).trim().slice(0, 160);
    if (body.region !== undefined) patch.region = String(body.region).trim().slice(0, 80);
    if (body.districtArea !== undefined) patch.districtArea = String(body.districtArea).trim().slice(0, 120);
    if (body.guarantorName !== undefined) patch.guarantorName = String(body.guarantorName).trim().slice(0, 120);
    if (body.guarantorPhone !== undefined) patch.guarantorPhone = normalizePhone(body.guarantorPhone);
    try {
      if (body.photoUrl !== undefined) {
        patch.photoUrl = sanitizeOptionalAgentPhoto(body.photoUrl, 'picha ya wakala');
      }
      if (body.idPhotoUrl !== undefined) {
        patch.idPhotoUrl = sanitizeOptionalAgentPhoto(body.idPhotoUrl, 'picha ya kitambulisho');
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Picha si sahihi.' });
      return;
    }
    if (body.dailyLimitTzs !== undefined) {
      const limit = Number(body.dailyLimitTzs);
      if (!Number.isFinite(limit) || limit < 100_000) {
        res.status(400).json({ error: 'Ukomo wa siku lazima uwe angalau TZS 100,000.' });
        return;
      }
      patch.dailyLimitTzs = limit;
    }
    if (body.newPin !== undefined && String(body.newPin).trim() !== '') {
      const pin = String(body.newPin).trim();
      if (!/^\d{4,6}$/.test(pin)) {
        res.status(400).json({ error: 'PIN mpya lazima iwe tarakimu 4 hadi 6.' });
        return;
      }
      patch.newPin = pin;
    }

    const updated = updateAvalonPayAgent(id, patch);
    if (!updated) {
      res.status(404).json({ error: 'Wakala hajapatikana.' });
      return;
    }

    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: patch.newPin
        ? 'AGENT_PIN_RESET'
        : patch.status
          ? `AGENT_STATUS_${patch.status}`
          : 'AGENT_UPDATED',
      summary: patch.newPin
        ? `Owner ameweka upya PIN ya wakala ${updated.agentCode} (${updated.businessName})`
        : patch.status
          ? `Owner amebadili hali ya wakala ${updated.agentCode} (${updated.businessName}) kuwa ${updated.status}`
          : `Owner amesasisha taarifa za wakala ${updated.agentCode} (${updated.businessName})`,
      details: { agentId: id, agentCode: updated.agentCode, tillNumber: updated.tillNumber, status: updated.status },
    });

    res.json({
      ok: true,
      agent: updated,
      agents: listAvalonPayAgents(),
      audit: listAvalonPayAudit(40),
    });
  });

  // 10. Owner-only Delete Agent
  app.delete('/api/owner/avalon-pay/agents/:id', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'Kitambulisho cha wakala hakipo.' });
      return;
    }
    const deleted = deleteAvalonPayAgent(id);
    if (!deleted) {
      res.status(404).json({ error: 'Wakala hajapatikana.' });
      return;
    }
    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: 'AGENT_DELETED',
      summary: `Owner amefuta akaunti ya wakala (${id})`,
    });
    res.json({ ok: true, agents: listAvalonPayAgents(), audit: listAvalonPayAudit(40) });
  });

  // 11. Owner-only Top-Up or Deduct Agent Float (Atomically logged in Float Ledger)
  app.post('/api/owner/avalon-pay/agents/:id/float', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const id = String(req.params.id || '').trim();
    const body = (req.body || {}) as Record<string, unknown>;
    const rawAmount = Number(body.amountTzs);
    const direction = body.direction === 'DEDUCT' ? -1 : 1;
    const note = String(body.note || '').trim().slice(0, 140);
    if (!id || !Number.isFinite(rawAmount) || rawAmount < 1_000 || rawAmount > 500_000_000) {
      res.status(400).json({ error: 'Weka kiasi halali kati ya TZS 1,000 na TZS 500,000,000.' });
      return;
    }
    const deltaTzs = Math.round(rawAmount) * direction;
    const actor = owner.name || owner.username || owner.email;
    const summary =
      note ||
      (direction > 0
        ? `Owner ameongeza float TZS ${Math.round(rawAmount).toLocaleString()}`
        : `Owner amepunguza float TZS ${Math.round(rawAmount).toLocaleString()}`);
    const result = adjustAvalonPayAgentFloat({ agentId: id, deltaTzs, summary, actor });
    if (!result.ok) {
      res.status(result.code === 'NOT_FOUND' ? 404 : 400).json({
        error:
          result.code === 'INSUFFICIENT_FLOAT'
            ? 'Float ya wakala haitoshi kupunguza kiasi hicho.'
            : result.code === 'NOT_FOUND'
              ? 'Wakala hajapatikana.'
              : 'Kiasi si sahihi.',
      });
      return;
    }
    appendAvalonPayAudit({
      actor,
      action: direction > 0 ? 'AGENT_FLOAT_TOPUP' : 'AGENT_FLOAT_DEDUCT',
      summary: `${summary} · ${result.agent.agentCode} (Mpya: TZS ${result.agent.floatBalanceTzs.toLocaleString()})`,
      details: { agentCode: result.agent.agentCode, deltaTzs, afterTzs: result.agent.floatBalanceTzs },
    });
    res.json({
      ok: true,
      agent: result.agent,
      agents: listAvalonPayAgents(),
      floatLedger: listAvalonPayFloatLedger(undefined, 50),
      audit: listAvalonPayAudit(40),
    });
  });

  // 12. Owner-only Unlock a LOCKED Secret PIN Transfer
  app.post('/api/owner/avalon-pay/otc-transfers/:id/unlock', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const id = String(req.params.id || '').trim();
    const unlocked = unlockAvalonPayOtcTransfer(id);
    if (!unlocked) {
      res.status(404).json({ error: 'Muamala uliofungwa (LOCKED) haujapatikana.' });
      return;
    }
    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: 'OTC_TRANSFER_UNLOCKED',
      summary: `Owner amefungua muamala ${unlocked.refCode} kutoka LOCKED kwenda PENDING`,
    });
    res.json({
      ok: true,
      transfer: unlocked,
      otcTransfers: listAllAvalonPayOtcTransfers(60),
      audit: listAvalonPayAudit(40),
    });
  });

  // 13. Owner-only Cancel PENDING/LOCKED Secret PIN Transfer (Refunds sender float)
  app.post('/api/owner/avalon-pay/otc-transfers/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const id = String(req.params.id || '').trim();
    const actor = owner.name || owner.username || owner.email;
    const result = cancelAvalonPayOtcTransfer({ id, actor });
    if (!result.ok) {
      res.status(result.code === 'NOT_FOUND' ? 404 : 409).json({
        error:
          result.code === 'CANNOT_CANCEL'
            ? 'Muamala huu hauwezi kughairiwa.'
            : 'Muamala haujapatikana.',
      });
      return;
    }
    appendAvalonPayAudit({
      actor,
      action: 'OTC_TRANSFER_CANCELLED_BY_OWNER',
      summary: `Owner ameghairi ${result.transfer.refCode} · Float imerejeshwa kwa ${result.transfer.senderAgentCode}`,
    });
    res.json({
      ok: true,
      transfer: result.transfer,
      agents: listAvalonPayAgents(),
      otcTransfers: listAllAvalonPayOtcTransfers(60),
      floatLedger: listAvalonPayFloatLedger(undefined, 50),
      audit: listAvalonPayAudit(40),
    });
  });

  // 14. Branch Inventory Assets & Handover Signatures (List & Create)
  app.get('/api/owner/avalon-pay/branch-assets', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : 'ALL';
    res.json({
      ok: true,
      assets: listBranchAssets(branchId, 150),
    });
  });

  app.post('/api/owner/avalon-pay/branch-assets', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const branchId = String(body.branchId || 'MAIN').trim().slice(0, 50);
    const branchName = String(body.branchName || 'Duka Kuu').trim().slice(0, 100);
    const itemName = String(body.itemName || '').trim().slice(0, 120);
    const category = String(body.category || 'VITENDEA KAZI').trim().slice(0, 60);
    const serialNumber = String(body.serialNumber || '').trim().slice(0, 100);
    const qty = Number(body.qty || 1);
    const condition = String(body.condition || 'NEW').trim().slice(0, 40);
    const assignedStaffName = String(body.assignedStaffName || '').trim().slice(0, 100);
    const assignedStaffPhone = String(body.assignedStaffPhone || '').trim().slice(0, 30);
    const sanitizeSignature = (raw: unknown, fallback = ''): string => {
      const val = String(raw || '').trim();
      if (!val) return fallback;
      if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val)) {
        return val.slice(0, 150_000);
      }
      return val.slice(0, 120);
    };
    const ownerSignature = sanitizeSignature(body.ownerSignature, owner.name || 'Owner');
    const staffSignature = sanitizeSignature(body.staffSignature);
    const notes = String(body.notes || '').trim().slice(0, 250);
    const filterBranchId = String(body.filterBranchId || 'ALL').trim().slice(0, 50) || 'ALL';

    if (!itemName || !assignedStaffName || !staffSignature) {
      res.status(400).json({ error: 'Jaza jina la mali, jina la muhudumu, na sahihi ya makabidhiano.' });
      return;
    }

    const asset = createBranchAsset({
      branchId,
      branchName,
      itemName,
      category,
      serialNumber,
      qty,
      condition,
      assignedStaffName,
      assignedStaffPhone,
      ownerSignature,
      staffSignature,
      notes,
    });

    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: 'BRANCH_ASSET_ASSIGNED',
      summary: `Mali mpya "${asset.itemName}" (Barcode: ${asset.barcode}) imekabidhiwa kwa ${asset.assignedStaffName} (${asset.branchName})`,
      details: { barcode: asset.barcode, branchId, staff: asset.assignedStaffName },
    });

    res.json({
      ok: true,
      asset,
      assets: listBranchAssets(filterBranchId, 150),
      audit: listAvalonPayAudit(40),
    });
  });

  const ALLOWED_ASSET_STATUSES = new Set(['ASSIGNED', 'RETURNED', 'MAINTENANCE', 'LOST']);
  const ALLOWED_DEVICE_TYPES = new Set(['PC', 'POS', 'PHONE_MACRODROID', 'PHONE_STAFF', 'PRINTER', 'OTHER']);

  app.patch('/api/owner/avalon-pay/branch-assets/:id', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'Asset ID inahitajika.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const rawStatus = typeof body.status === 'string' ? body.status.trim().toUpperCase() : undefined;
    if (rawStatus !== undefined && !ALLOWED_ASSET_STATUSES.has(rawStatus)) {
      res.status(400).json({ error: 'Hali (status) ya kifaa si sahihi.' });
      return;
    }
    const filterBranchId = String(body.filterBranchId || 'ALL').trim().slice(0, 50) || 'ALL';
    const updated = updateBranchAsset(id, {
      branchId: typeof body.branchId === 'string' ? body.branchId.slice(0, 50) : undefined,
      branchName: typeof body.branchName === 'string' ? body.branchName.slice(0, 100) : undefined,
      itemName: typeof body.itemName === 'string' ? body.itemName.slice(0, 120) : undefined,
      category: typeof body.category === 'string' ? body.category.slice(0, 60) : undefined,
      serialNumber: typeof body.serialNumber === 'string' ? body.serialNumber.slice(0, 100) : undefined,
      qty: typeof body.qty === 'number' || typeof body.qty === 'string' ? Number(body.qty) : undefined,
      condition: typeof body.condition === 'string' ? body.condition.slice(0, 40) : undefined,
      status: rawStatus,
      assignedStaffName:
        typeof body.assignedStaffName === 'string' ? body.assignedStaffName.slice(0, 100) : undefined,
      assignedStaffPhone:
        typeof body.assignedStaffPhone === 'string' ? body.assignedStaffPhone.slice(0, 30) : undefined,
      notes: typeof body.notes === 'string' ? body.notes.slice(0, 250) : undefined,
    });

    if (!updated) {
      res.status(404).json({ error: 'Kifaa hakikupatikana.' });
      return;
    }

    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: 'BRANCH_ASSET_UPDATED',
      summary: `Mali "${updated.itemName}" (${updated.barcode}) imesasishwa — hali: ${updated.status}`,
      details: { id: updated.id, barcode: updated.barcode, status: updated.status },
    });

    res.json({
      ok: true,
      asset: updated,
      assets: listBranchAssets(filterBranchId, 150),
    });
  });

  app.delete('/api/owner/avalon-pay/branch-assets/:id', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const id = String(req.params.id || '').trim();
    const filterBranchId =
      typeof req.query.branchId === 'string' ? req.query.branchId.trim().slice(0, 50) : 'ALL';
    if (!id) {
      res.status(400).json({ error: 'Asset ID inahitajika.' });
      return;
    }
    const deleted = deleteBranchAsset(id);
    if (!deleted) {
      res.status(404).json({ error: 'Kifaa hakikupatikana.' });
      return;
    }

    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: 'BRANCH_ASSET_DELETED',
      summary: `Rekodi ya kifaa (${id}) imefutwa na mmiliki.`,
      details: { id },
    });

    res.json({
      ok: true,
      assets: listBranchAssets(filterBranchId, 150),
    });
  });

  // 15. Branch Authorized Devices Allowlist (PCs, POS, MacroDroid SMS Phones)
  app.get('/api/owner/avalon-pay/authorized-devices', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : 'ALL';
    res.json({
      ok: true,
      devices: listBranchAuthorizedDevices(branchId, 200),
    });
  });

  app.post('/api/owner/avalon-pay/authorized-devices', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const branchId = String(body.branchId || 'MAIN').trim().slice(0, 50);
    const branchName = String(body.branchName || 'Duka Kuu').trim().slice(0, 100);
    const deviceName = String(body.deviceName || '').trim().slice(0, 120);
    const rawType = String(body.deviceType || 'PC').trim().toUpperCase();
    const deviceType = ALLOWED_DEVICE_TYPES.has(rawType) ? rawType : 'OTHER';
    const isApproved = body.isApproved === false ? false : true;
    const filterBranchId = String(body.filterBranchId || 'ALL').trim().slice(0, 50) || 'ALL';

    if (!deviceName) {
      res.status(400).json({ error: 'Tafadhali jaza jina la kifaa (mf. PC ya Stationery 1).' });
      return;
    }

    const device = createBranchAuthorizedDevice({
      branchId,
      branchName,
      deviceName,
      deviceType,
      isApproved,
    });

    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: 'AUTHORIZED_DEVICE_ADDED',
      summary: `Kifaa "${device.deviceName}" (${device.deviceType}) kimeidhinishwa kwa ${device.branchName}`,
      details: { deviceToken: device.deviceToken, branchId: device.branchId, deviceType: device.deviceType },
    });

    res.json({
      ok: true,
      device,
      devices: listBranchAuthorizedDevices(filterBranchId, 200),
    });
  });

  app.patch('/api/owner/avalon-pay/authorized-devices/:token', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const token = String(req.params.token || '').trim();
    if (!token) {
      res.status(400).json({ error: 'Token ya kifaa inahitajika.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const rawType = typeof body.deviceType === 'string' ? body.deviceType.trim().toUpperCase() : undefined;
    const filterBranchId = String(body.filterBranchId || 'ALL').trim().slice(0, 50) || 'ALL';
    const updated = updateBranchAuthorizedDevice(token, {
      branchId: typeof body.branchId === 'string' ? body.branchId.slice(0, 50) : undefined,
      branchName: typeof body.branchName === 'string' ? body.branchName.slice(0, 100) : undefined,
      deviceName: typeof body.deviceName === 'string' ? body.deviceName.slice(0, 120) : undefined,
      deviceType: rawType !== undefined ? (ALLOWED_DEVICE_TYPES.has(rawType) ? rawType : 'OTHER') : undefined,
      isApproved: typeof body.isApproved === 'boolean' ? body.isApproved : undefined,
    });

    if (!updated) {
      res.status(404).json({ error: 'Kifaa hakikupatikana.' });
      return;
    }

    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: 'AUTHORIZED_DEVICE_UPDATED',
      summary: `Kifaa "${updated.deviceName}" — ${updated.isApproved ? 'KIMERUHUSIWA' : 'KIMESITISHWA'}`,
      details: { deviceToken: updated.deviceToken, isApproved: updated.isApproved },
    });

    res.json({
      ok: true,
      device: updated,
      devices: listBranchAuthorizedDevices(filterBranchId, 200),
    });
  });

  app.delete('/api/owner/avalon-pay/authorized-devices/:token', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const token = String(req.params.token || '').trim();
    const filterBranchId =
      typeof req.query.branchId === 'string' ? req.query.branchId.trim().slice(0, 50) : 'ALL';
    if (!token) {
      res.status(400).json({ error: 'Token ya kifaa inahitajika.' });
      return;
    }
    const deleted = deleteBranchAuthorizedDevice(token);
    if (!deleted) {
      res.status(404).json({ error: 'Kifaa hakikupatikana.' });
      return;
    }

    appendAvalonPayAudit({
      actor: owner.name || owner.username || owner.email,
      action: 'AUTHORIZED_DEVICE_DELETED',
      summary: `Kifaa (${token}) kimeondolewa kwenye orodha ya vifaa vinavyoruhusiwa.`,
      details: { deviceToken: token },
    });

    res.json({
      ok: true,
      devices: listBranchAuthorizedDevices(filterBranchId, 200),
    });
  });
}
