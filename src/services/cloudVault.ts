import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import type { BusinessAppState } from '../businessTypes.ts';
import type { AvalonAppState, UserAccount } from '../types.ts';
import { db, handleFirestoreError, OperationType } from '../firebase.ts';

export interface CloudStaffRecord {
  profile: UserAccount;
  salt: string;
  codeHash: string;
  isDemoAccount: boolean;
  tokensValidAfterMs: number;
  createdBy?: string | null;
  createdAt?: string | null;
  mfa?: {
    mfaEnabled: boolean;
    totpSecretEnc: string | null;
    recoveryCodesHashJson: string | null;
    verifiedAt: string | null;
    updatedAt: string;
  } | null;
}

export interface CloudVaultExportPayload {
  users: CloudStaffRecord[];
  moneyState: AvalonAppState;
  businessState: BusinessAppState;
}

export interface CloudVaultSnapshot extends CloudVaultExportPayload {
  ownerUid: string;
  ownerEmail: string;
  ownerName: string;
  companyName: string;
  syncRevision: number;
}

function toSafeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (cleaned.length >= 2 && cleaned.length <= 110) return cleaned;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36);
  const head = cleaned.slice(0, 88) || 'rec';
  return `${head}_${suffix}`;
}

function stripUndefinedDeep<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return val;
}

function sanitizeStaffProfileForFirestore(profile: UserAccount): UserAccount {
  const safeAvatar =
    profile.avatarUrl && profile.avatarUrl.length <= 210_000
      ? profile.avatarUrl
      : undefined;
  return stripUndefinedDeep({
    id: profile.id,
    name: profile.name.slice(0, 120),
    email: profile.email.slice(0, 160),
    ...(profile.username ? { username: profile.username.slice(0, 80) } : {}),
    ...(profile.phone ? { phone: profile.phone.slice(0, 40) } : {}),
    ...(safeAvatar ? { avatarUrl: safeAvatar } : {}),
    role: profile.role,
    branchId: profile.branchId ?? null,
    branchName: (profile.branchName || 'All Branches').slice(0, 120),
    deviceId: (profile.deviceId || 'DEV-WEB').slice(0, 64),
    title: (profile.title || profile.role.replace('_', ' ')).slice(0, 120),
    ...(profile.moduleAccess ? { moduleAccess: profile.moduleAccess } : {}),
    ...(profile.businessId ? { businessId: profile.businessId.slice(0, 128) } : {}),
    ...(profile.businessName ? { businessName: profile.businessName.slice(0, 120) } : {}),
    ...(Array.isArray(profile.assignedBranchIds)
      ? { assignedBranchIds: profile.assignedBranchIds.slice(0, 50) }
      : {}),
    ...(Array.isArray(profile.assignedTerminalIds)
      ? { assignedTerminalIds: profile.assignedTerminalIds.slice(0, 50) }
      : {}),
    ...(Array.isArray(profile.assignedCategoryIds)
      ? { assignedCategoryIds: profile.assignedCategoryIds.slice(0, 50) }
      : {}),
    ...(profile.permissions ? { permissions: profile.permissions } : {}),
    active: profile.active !== false,
  });
}

function stableHash(obj: unknown): string {
  return JSON.stringify(obj);
}

interface BatchOpQueue {
  batches: WriteBatch[];
  current: WriteBatch;
  opsInCurrent: number;
}

function createBatchQueue(): BatchOpQueue {
  const first = writeBatch(db);
  return { batches: [first], current: first, opsInCurrent: 0 };
}

function ensureBatchCapacity(queue: BatchOpQueue): WriteBatch {
  if (queue.opsInCurrent >= 380) {
    const next = writeBatch(db);
    queue.batches.push(next);
    queue.current = next;
    queue.opsInCurrent = 0;
  }
  queue.opsInCurrent += 1;
  return queue.current;
}

export interface RemoteWorkspaceIndex {
  workspaceExists: boolean;
  syncRevision: number;
  staffDocs: Map<string, string>;
  moneyDocs: Map<string, string>;
  businessDocs: Map<string, string>;
}

export async function loadCloudVaultFromFirestore(
  firebaseUser: FirebaseUser
): Promise<{ snapshot: CloudVaultSnapshot | null; index: RemoteWorkspaceIndex }> {
  const uid = firebaseUser.uid;
  const wsPath = `workspaces/${uid}`;

  let wsSnap;
  try {
    wsSnap = await getDoc(doc(db, 'workspaces', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, wsPath);
  }

  if (!wsSnap.exists()) {
    return {
      snapshot: null,
      index: {
        workspaceExists: false,
        syncRevision: 0,
        staffDocs: new Map(),
        moneyDocs: new Map(),
        businessDocs: new Map(),
      },
    };
  }

  const wsData = wsSnap.data() as Record<string, unknown>;
  const staffPath = `workspaces/${uid}/staffAccounts`;
  const moneyPath = `workspaces/${uid}/moneyRecords`;
  const bizPath = `workspaces/${uid}/businessRecords`;

  let staffSnap;
  let moneySnap;
  let bizSnap;
  try {
    [staffSnap, moneySnap, bizSnap] = await Promise.all([
      getDocs(
        query(collection(db, staffPath), where('ownerUid', '==', uid), limit(300))
      ),
      getDocs(
        query(collection(db, moneyPath), where('ownerUid', '==', uid), limit(1500))
      ),
      getDocs(
        query(collection(db, bizPath), where('ownerUid', '==', uid), limit(2500))
      ),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, wsPath);
  }

  const staffDocs = new Map<string, string>();
  const moneyDocs = new Map<string, string>();
  const businessDocs = new Map<string, string>();

  const users: CloudStaffRecord[] = [];
  for (const d of staffSnap.docs) {
    const raw = d.data() as Record<string, unknown>;
    const profile = raw.profile as UserAccount;
    const record: CloudStaffRecord = {
      profile,
      salt: String(raw.salt || ''),
      codeHash: String(raw.codeHash || ''),
      isDemoAccount: Boolean(raw.isDemoAccount),
      tokensValidAfterMs: Number(raw.tokensValidAfterMs || 0),
      createdBy: (raw.createdBy as string | null) ?? null,
      createdAt: (raw.accountCreatedAt as string | null) ?? null,
      mfa: (raw.mfa as CloudStaffRecord['mfa']) ?? null,
    };
    users.push(record);
    staffDocs.set(
      d.id,
      stableHash({
        email: record.profile.email,
        name: record.profile.name,
        role: record.profile.role,
        moduleAccess: record.profile.moduleAccess || 'MONEY_SERVICES',
        active: record.profile.active !== false,
        salt: record.salt,
        codeHash: record.codeHash,
        isDemoAccount: record.isDemoAccount,
        tokensValidAfterMs: record.tokensValidAfterMs,
        profile: sanitizeStaffProfileForFirestore(record.profile),
        mfa: record.mfa ?? null,
      })
    );
  }

  const moneyState: AvalonAppState = {
    branches: [],
    transactions: [],
    floatAdjustments: [],
    reconciliations: [],
    auditLogs: [],
    lastSimulatedSyncAt: new Date().toISOString(),
    dataSourceMode: 'DEMO_BACKEND',
  };

  for (const d of moneySnap.docs) {
    const raw = d.data() as { recordType?: string; payload?: unknown };
    moneyDocs.set(d.id, stableHash(raw.payload));
    if (raw.recordType === 'BRANCH') moneyState.branches.push(raw.payload as never);
    else if (raw.recordType === 'TRANSACTION')
      moneyState.transactions.push(raw.payload as never);
    else if (raw.recordType === 'FLOAT_ADJUSTMENT')
      moneyState.floatAdjustments.push(raw.payload as never);
    else if (raw.recordType === 'RECONCILIATION')
      moneyState.reconciliations.push(raw.payload as never);
  }

  const businessState: BusinessAppState = {
    businesses: [],
    branches: [],
    terminals: [],
    categories: [],
    products: [],
    inventory: [],
    stockMovements: [],
    stockTransfers: [],
    stockCounts: [],
    suppliers: [],
    purchaseOrders: [],
    supplierPayments: [],
    customers: [],
    creditRepayments: [],
    shifts: [],
    attendance: [],
    expenses: [],
    sales: [],
    employees: users
      .map((u) => u.profile)
      .filter((u) => u.moduleAccess === 'BUSINESS' || u.moduleAccess === 'BOTH'),
    auditLogs: [],
    lastPosSyncAt: new Date().toISOString(),
  };

  for (const d of bizSnap.docs) {
    const raw = d.data() as { recordType?: string; payload?: unknown };
    businessDocs.set(d.id, stableHash(raw.payload));
    switch (raw.recordType) {
      case 'BUSINESS':
        businessState.businesses.push(raw.payload as never);
        break;
      case 'BRANCH':
        businessState.branches.push(raw.payload as never);
        break;
      case 'TERMINAL':
        businessState.terminals.push(raw.payload as never);
        break;
      case 'CATEGORY':
        businessState.categories.push(raw.payload as never);
        break;
      case 'PRODUCT':
        businessState.products.push(raw.payload as never);
        break;
      case 'INVENTORY':
        businessState.inventory.push(raw.payload as never);
        break;
      case 'STOCK_MOVEMENT':
        businessState.stockMovements.push(raw.payload as never);
        break;
      case 'STOCK_TRANSFER':
        businessState.stockTransfers.push(raw.payload as never);
        break;
      case 'STOCK_COUNT':
        businessState.stockCounts.push(raw.payload as never);
        break;
      case 'SUPPLIER':
        businessState.suppliers.push(raw.payload as never);
        break;
      case 'PURCHASE_ORDER':
        businessState.purchaseOrders.push(raw.payload as never);
        break;
      case 'SUPPLIER_PAYMENT':
        businessState.supplierPayments.push(raw.payload as never);
        break;
      case 'CUSTOMER':
        businessState.customers.push(raw.payload as never);
        break;
      case 'CREDIT_REPAYMENT':
        if (!businessState.creditRepayments) businessState.creditRepayments = [];
        businessState.creditRepayments.push(raw.payload as never);
        break;
      case 'SHIFT':
        businessState.shifts.push(raw.payload as never);
        break;
      case 'ATTENDANCE':
        businessState.attendance.push(raw.payload as never);
        break;
      case 'EXPENSE':
        businessState.expenses.push(raw.payload as never);
        break;
      case 'SALE':
        businessState.sales.push(raw.payload as never);
        break;
      default:
        break;
    }
  }

  const syncRevision = Number(wsData.syncRevision || 1);
  return {
    snapshot: {
      ownerUid: uid,
      ownerEmail: String(wsData.ownerEmail || firebaseUser.email || ''),
      ownerName: String(wsData.ownerName || firebaseUser.displayName || 'Owner'),
      companyName: String(wsData.companyName || 'AVALON INVESTMENT'),
      syncRevision,
      users,
      moneyState,
      businessState,
    },
    index: {
      workspaceExists: true,
      syncRevision,
      staffDocs,
      moneyDocs,
      businessDocs,
    },
  };
}

export async function syncCloudVaultToFirestore(params: {
  firebaseUser: FirebaseUser;
  exportPayload: CloudVaultExportPayload;
  companyName?: string;
  remoteIndex: RemoteWorkspaceIndex | null;
}): Promise<{ index: RemoteWorkspaceIndex; writtenCount: number }> {
  const { firebaseUser, exportPayload } = params;
  const uid = firebaseUser.uid;
  const currentIndex: RemoteWorkspaceIndex = params.remoteIndex ?? {
    workspaceExists: false,
    syncRevision: 0,
    staffDocs: new Map(),
    moneyDocs: new Map(),
    businessDocs: new Map(),
  };

  const ownerUser =
    exportPayload.users.find((u) => u.profile.role === 'OWNER' && !u.isDemoAccount) ||
    exportPayload.users.find((u) => u.profile.role === 'OWNER');

  const ownerEmail = (ownerUser?.profile.email || firebaseUser.email || '').slice(0, 160);
  const rawOwnerName = (ownerUser?.profile.name || firebaseUser.displayName || 'Avalon Owner').trim();
  const ownerName = (rawOwnerName.length >= 2 ? rawOwnerName : 'Avalon Owner').slice(0, 120);
  const ownerPhone = ownerUser?.profile.phone?.slice(0, 40);
  const rawCompanyName = (
    params.companyName ||
    exportPayload.businessState.businesses[0]?.name ||
    'AVALON INVESTMENT'
  ).trim();
  const companyName = (rawCompanyName.length >= 2 ? rawCompanyName : 'AVALON INVESTMENT').slice(0, 120);

  const nextRevision = (currentIndex.syncRevision || 0) + 1;
  const queue = createBatchQueue();
  let writtenCount = 0;

  const wsRef = doc(db, 'workspaces', uid);
  const wsBatch = ensureBatchCapacity(queue);
  if (!currentIndex.workspaceExists) {
    wsBatch.set(wsRef, {
      ownerUid: uid,
      ownerEmail,
      ownerName,
      ...(ownerPhone ? { ownerPhone } : {}),
      companyName,
      syncRevision: nextRevision,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    wsBatch.update(wsRef, {
      ownerEmail,
      ownerName,
      ownerPhone: ownerPhone || null,
      companyName,
      syncRevision: nextRevision,
      updatedAt: serverTimestamp(),
    });
  }
  writtenCount += 1;

  const nextStaffDocs = new Map<string, string>();
  const activeStaffIds = new Set<string>();

  for (const rec of exportPayload.users) {
    const staffId = toSafeDocId(rec.profile.id);
    activeStaffIds.add(staffId);
    const cleanProfile = sanitizeStaffProfileForFirestore(rec.profile);
    const moduleAccess = cleanProfile.moduleAccess || 'MONEY_SERVICES';
    const active = cleanProfile.active !== false;
    const comparable = stableHash({
      email: cleanProfile.email,
      name: cleanProfile.name,
      role: cleanProfile.role,
      moduleAccess,
      active,
      salt: rec.salt,
      codeHash: rec.codeHash,
      isDemoAccount: Boolean(rec.isDemoAccount),
      tokensValidAfterMs: Number(rec.tokensValidAfterMs || 0),
      profile: cleanProfile,
      mfa: rec.mfa ?? null,
    });
    nextStaffDocs.set(staffId, comparable);

    if (currentIndex.staffDocs.get(staffId) === comparable) {
      continue;
    }

    const ref = doc(db, `workspaces/${uid}/staffAccounts`, staffId);
    const batch = ensureBatchCapacity(queue);
    if (!currentIndex.staffDocs.has(staffId)) {
      batch.set(ref, {
        id: staffId,
        ownerUid: uid,
        email: cleanProfile.email,
        name: cleanProfile.name,
        role: cleanProfile.role,
        moduleAccess,
        active,
        salt: rec.salt,
        codeHash: rec.codeHash,
        isDemoAccount: Boolean(rec.isDemoAccount),
        tokensValidAfterMs: Number(rec.tokensValidAfterMs || 0),
        createdBy: rec.createdBy ?? null,
        accountCreatedAt: rec.createdAt ?? null,
        profile: cleanProfile,
        mfa: rec.mfa ?? null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(ref, {
        email: cleanProfile.email,
        name: cleanProfile.name,
        role: cleanProfile.role,
        moduleAccess,
        active,
        salt: rec.salt,
        codeHash: rec.codeHash,
        isDemoAccount: Boolean(rec.isDemoAccount),
        tokensValidAfterMs: Number(rec.tokensValidAfterMs || 0),
        profile: cleanProfile,
        mfa: rec.mfa ?? null,
        updatedAt: serverTimestamp(),
      });
    }
    writtenCount += 1;
  }

  for (const prevStaffId of currentIndex.staffDocs.keys()) {
    if (!activeStaffIds.has(prevStaffId)) {
      const ref = doc(db, `workspaces/${uid}/staffAccounts`, prevStaffId);
      const batch = ensureBatchCapacity(queue);
      batch.delete(ref);
      writtenCount += 1;
    }
  }

  const nextMoneyDocs = new Map<string, string>();
  const activeMoneyIds = new Set<string>();
  const moneyCollections: Array<{ recordType: string; items: Array<{ id: string }> }> = [
    { recordType: 'BRANCH', items: exportPayload.moneyState.branches || [] },
    { recordType: 'TRANSACTION', items: (exportPayload.moneyState.transactions || []).slice(0, 600) },
    { recordType: 'FLOAT_ADJUSTMENT', items: (exportPayload.moneyState.floatAdjustments || []).slice(0, 300) },
    { recordType: 'RECONCILIATION', items: (exportPayload.moneyState.reconciliations || []).slice(0, 200) },
  ];

  for (const group of moneyCollections) {
    for (const item of group.items) {
      const recId = toSafeDocId(`${group.recordType}_${item.id}`);
      activeMoneyIds.add(recId);
      const cleanPayload = stripUndefinedDeep(item);
      const comparable = stableHash(cleanPayload);
      nextMoneyDocs.set(recId, comparable);
      if (currentIndex.moneyDocs.get(recId) === comparable) continue;

      const ref = doc(db, `workspaces/${uid}/moneyRecords`, recId);
      const batch = ensureBatchCapacity(queue);
      if (!currentIndex.moneyDocs.has(recId)) {
        batch.set(ref, {
          id: recId,
          ownerUid: uid,
          recordType: group.recordType,
          payload: cleanPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(ref, {
          payload: cleanPayload,
          updatedAt: serverTimestamp(),
        });
      }
      writtenCount += 1;
    }
  }

  for (const prevMoneyId of currentIndex.moneyDocs.keys()) {
    if (!activeMoneyIds.has(prevMoneyId)) {
      const ref = doc(db, `workspaces/${uid}/moneyRecords`, prevMoneyId);
      const batch = ensureBatchCapacity(queue);
      batch.delete(ref);
      writtenCount += 1;
    }
  }

  const nextBizDocs = new Map<string, string>();
  const activeBizIds = new Set<string>();
  const bizCollections: Array<{ recordType: string; items: Array<{ id: string }> }> = [
    { recordType: 'BUSINESS', items: exportPayload.businessState.businesses || [] },
    { recordType: 'BRANCH', items: exportPayload.businessState.branches || [] },
    { recordType: 'TERMINAL', items: exportPayload.businessState.terminals || [] },
    { recordType: 'CATEGORY', items: exportPayload.businessState.categories || [] },
    { recordType: 'PRODUCT', items: exportPayload.businessState.products || [] },
    { recordType: 'INVENTORY', items: exportPayload.businessState.inventory || [] },
    { recordType: 'STOCK_MOVEMENT', items: (exportPayload.businessState.stockMovements || []).slice(0, 400) },
    { recordType: 'STOCK_TRANSFER', items: (exportPayload.businessState.stockTransfers || []).slice(0, 200) },
    { recordType: 'STOCK_COUNT', items: (exportPayload.businessState.stockCounts || []).slice(0, 200) },
    { recordType: 'SUPPLIER', items: exportPayload.businessState.suppliers || [] },
    { recordType: 'PURCHASE_ORDER', items: (exportPayload.businessState.purchaseOrders || []).slice(0, 200) },
    { recordType: 'SUPPLIER_PAYMENT', items: (exportPayload.businessState.supplierPayments || []).slice(0, 200) },
    { recordType: 'CUSTOMER', items: exportPayload.businessState.customers || [] },
    { recordType: 'CREDIT_REPAYMENT', items: (exportPayload.businessState.creditRepayments || []).slice(0, 300) },
    { recordType: 'SHIFT', items: (exportPayload.businessState.shifts || []).slice(0, 200) },
    { recordType: 'ATTENDANCE', items: (exportPayload.businessState.attendance || []).slice(0, 200) },
    { recordType: 'EXPENSE', items: (exportPayload.businessState.expenses || []).slice(0, 250) },
    { recordType: 'SALE', items: (exportPayload.businessState.sales || []).slice(0, 500) },
  ];

  for (const group of bizCollections) {
    for (const item of group.items) {
      const recId = toSafeDocId(`${group.recordType}_${item.id}`);
      activeBizIds.add(recId);
      const cleanPayload = stripUndefinedDeep(item);
      const comparable = stableHash(cleanPayload);
      nextBizDocs.set(recId, comparable);
      if (currentIndex.businessDocs.get(recId) === comparable) continue;

      const ref = doc(db, `workspaces/${uid}/businessRecords`, recId);
      const batch = ensureBatchCapacity(queue);
      if (!currentIndex.businessDocs.has(recId)) {
        batch.set(ref, {
          id: recId,
          ownerUid: uid,
          recordType: group.recordType,
          payload: cleanPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(ref, {
          payload: cleanPayload,
          updatedAt: serverTimestamp(),
        });
      }
      writtenCount += 1;
    }
  }

  for (const prevBizId of currentIndex.businessDocs.keys()) {
    if (!activeBizIds.has(prevBizId)) {
      const ref = doc(db, `workspaces/${uid}/businessRecords`, prevBizId);
      const batch = ensureBatchCapacity(queue);
      batch.delete(ref);
      writtenCount += 1;
    }
  }

  // Skip committing if nothing actually changed except wsRef bump (don't even bump wsRef if nothing changed!)
  if (writtenCount <= 1 && currentIndex.workspaceExists) {
    return {
      index: currentIndex,
      writtenCount: 0,
    };
  }

  try {
    for (const batch of queue.batches) {
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${uid}`);
  }

  return {
    index: {
      workspaceExists: true,
      syncRevision: nextRevision,
      staffDocs: nextStaffDocs,
      moneyDocs: nextMoneyDocs,
      businessDocs: nextBizDocs,
    },
    writtenCount,
  };
}
