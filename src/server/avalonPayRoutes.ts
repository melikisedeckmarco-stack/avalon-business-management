import type express from 'express';
import {
  appendAvalonPayAudit,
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
  listAvalonPayAccounts,
  listAvalonPayAgents,
  listAvalonPayAudit,
  listPublicAvalonPayAgents,
  updateAvalonPayAccountNida,
  updateAvalonPayAccountStatus,
  updateAvalonPayAgent,
  updateAvalonPaySettings,
  verifyAndChangeAvalonPayAccountPin,
  verifyAndChangeAvalonPayAgentPin,
  verifyAvalonPayAgentLogin,
  verifyAvalonPayCustomerLogin,
  type AvalonPayAgentRecord,
  type AvalonPayAgentStatus,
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

  // 4. Owner-only State (Settings + Real Trial Accounts + Official Agents + Audit Trail)
  app.get('/api/owner/avalon-pay/state', requireAuth, (req: AuthedRequest, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    res.json({
      settings: getAvalonPaySettings(),
      accounts: listAvalonPayAccounts(),
      agents: listAvalonPayAgents(),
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
    const nidaNumber = String(body.nidaNumber || '').trim().slice(0, 40);
    const region = String(body.region || '').trim().slice(0, 80) || 'Dar es Salaam';
    const districtArea = String(body.districtArea || '').trim().slice(0, 120);
    const guarantorName = String(body.guarantorName || '').trim().slice(0, 120);
    const guarantorPhone = normalizePhone(body.guarantorPhone);
    const pin = String(body.pin || '').trim();
    const dailyLimitTzs = Number(body.dailyLimitTzs || 5_000_000);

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
    const nidaDigits = nidaNumber.replace(/\D/g, '');
    if (nidaDigits.length < 8) {
      res.status(400).json({ error: 'Namba ya Kitambulisho cha Taifa (NIDA) ni lazima (angalau tarakimu 8).' });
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
      nidaNumber,
      region,
      districtArea,
      guarantorName,
      guarantorPhone,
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

  // 9. Owner-only Update Agent (status / limit / NIDA / details / PIN reset)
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
      nidaNumber?: string;
      region?: string;
      districtArea?: string;
      guarantorName?: string;
      guarantorPhone?: string;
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
    if (body.nidaNumber !== undefined) {
      const v = String(body.nidaNumber).trim().slice(0, 40);
      if (v.replace(/\D/g, '').length < 8) {
        res.status(400).json({ error: 'Namba ya NIDA lazima iwe angalau tarakimu 8.' });
        return;
      }
      patch.nidaNumber = v;
    }
    if (body.region !== undefined) patch.region = String(body.region).trim().slice(0, 80);
    if (body.districtArea !== undefined) patch.districtArea = String(body.districtArea).trim().slice(0, 120);
    if (body.guarantorName !== undefined) patch.guarantorName = String(body.guarantorName).trim().slice(0, 120);
    if (body.guarantorPhone !== undefined) patch.guarantorPhone = normalizePhone(body.guarantorPhone);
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
}
