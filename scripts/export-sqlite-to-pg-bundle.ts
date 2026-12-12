import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { resolveDbPath } from '../src/db/sqliteStore.ts';
import type { Branch, Transaction } from '../src/types.ts';
import type { Business, BusinessBranch, PosSale, Product } from '../src/businessTypes.ts';

function runPreMigrationCheck(): void {
  const dbPath = resolveDbPath();
  if (!fs.existsSync(dbPath)) {
    throw new Error(`SQLite database not found at ${dbPath}`);
  }

  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const parseTable = <T>(table: string): T[] => {
      const rows = db
        .prepare(`SELECT payload_json FROM "${table}"`)
        .all() as Array<{ payload_json: string }>;
      return rows.map((r) => JSON.parse(r.payload_json) as T);
    };

    const moneyBranches = parseTable<Branch>('money_branches');
    const moneyTxs = parseTable<Transaction>('money_transactions');
    const businesses = parseTable<Business>('biz_businesses');
    const bizBranches = parseTable<BusinessBranch>('biz_branches');
    const products = parseTable<Product>('biz_products');
    const sales = parseTable<PosSale>('biz_sales');

    const moneyBranchIds = new Set(moneyBranches.map((b) => b.id));
    const bizIds = new Set(businesses.map((b) => b.id));
    const bizBranchMap = new Map(bizBranches.map((b) => [b.id, b]));
    const productMap = new Map(products.map((p) => [p.id, p]));

    const anomalies: string[] = [];

    // 1. Money Services referential checks
    const seenMoneyIdem = new Set<string>();
    for (const tx of moneyTxs) {
      if (!moneyBranchIds.has(tx.branchId)) {
        anomalies.push(`MoneyTx ${tx.id} references missing branch ${tx.branchId}`);
      }
      if (seenMoneyIdem.has(tx.idempotencyKey)) {
        anomalies.push(`Duplicate MoneyTx idempotency_key: ${tx.idempotencyKey}`);
      }
      seenMoneyIdem.add(tx.idempotencyKey);
    }

    // 2. Business isolation & referential checks
    for (const br of bizBranches) {
      if (!bizIds.has(br.businessId)) {
        anomalies.push(`BizBranch ${br.id} references missing business ${br.businessId}`);
      }
    }
    for (const p of products) {
      if (!bizIds.has(p.businessId)) {
        anomalies.push(`Product ${p.id} references missing business ${p.businessId}`);
      }
    }
    const seenSaleIdem = new Set<string>();
    for (const s of sales) {
      if (!bizIds.has(s.businessId)) {
        anomalies.push(`Sale ${s.id} references missing business ${s.businessId}`);
      }
      const br = bizBranchMap.get(s.branchId);
      if (!br || br.businessId !== s.businessId) {
        anomalies.push(`Sale ${s.id} branch ${s.branchId} does not belong to ${s.businessId}`);
      }
      if (seenSaleIdem.has(s.idempotencyKey)) {
        anomalies.push(`Duplicate Sale idempotency_key: ${s.idempotencyKey}`);
      }
      seenSaleIdem.add(s.idempotencyKey);
      for (const li of s.items) {
        const prod = productMap.get(li.productId);
        if (prod && prod.businessId !== s.businessId) {
          anomalies.push(`Sale ${s.id} line item references cross-business product ${li.productId}`);
        }
      }
    }

    const integrity = db.prepare(`PRAGMA integrity_check;`).get() as {
      integrity_check?: string;
    };
    const fkCheck = db.prepare(`PRAGMA foreign_key_check;`).all();

    const report = {
      checkedAt: new Date().toISOString(),
      sourceSqlitePath: path.basename(dbPath),
      sqliteIntegrity: integrity?.integrity_check || 'unknown',
      foreignKeyViolations: fkCheck.length,
      counts: {
        moneyBranches: moneyBranches.length,
        moneyTransactions: moneyTxs.length,
        businesses: businesses.length,
        businessBranches: bizBranches.length,
        products: products.length,
        sales: sales.length,
      },
      anomalies,
      readyForPostgresMigration:
        integrity?.integrity_check === 'ok' &&
        fkCheck.length === 0 &&
        anomalies.length === 0,
      manifestHash: crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            moneyBranches: moneyBranches.length,
            moneyTxs: moneyTxs.length,
            businesses: businesses.length,
            sales: sales.length,
          })
        )
        .digest('hex'),
    };

    console.log(JSON.stringify(report, null, 2));
    if (!report.readyForPostgresMigration) {
      process.exitCode = 2;
    }
  } finally {
    db.close();
  }
}

runPreMigrationCheck();
