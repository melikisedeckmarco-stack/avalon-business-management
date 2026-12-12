# AVALON — Cloud & Multi-Branch PostgreSQL Migration Assessment (Phase 1)

> **Status**: Assessment & schema preparation complete. **Cloud synchronization is NOT active yet**; the live runtime remains single-node SQLite (`./data/avalon.sqlite`) until hosted PostgreSQL infrastructure is approved and deployed in Phase 2.

## 1. Why Migrate From Single-Node SQLite to Hosted PostgreSQL

| Capability | Current Phase 1 (SQLite) | Target Phase 2 (Hosted PostgreSQL) |
|---|---|---|
| **Multi-Branch Concurrent Writers** | Single host serialized via `BEGIN IMMEDIATE` | Row-level locking (`SELECT ... FOR UPDATE`) across multiple app servers & branches |
| **Multi-Device Staff Access** | Single-server HTTP API + local browser offline queues | Load-balanced Express/Node instances + regional PostgreSQL primary/replica |
| **Business & Branch Isolation** | Enforced in Express middleware (`server.ts` / `businessRoutes.ts`) | Enforced in Express **plus** composite foreign keys `(business_id, branch_id)` & PostgreSQL RLS |
| **Financial & Stock Integrity** | Incremental SQL upserts + append-only audit/stock tables | Normalized `BIGINT` TZS columns, `CHECK` constraints, and database-enforced `UNIQUE` idempotency keys |
| **Audit & Stock History** | Unbounded append-only tables + explicit `*_archive` tables | Partitioned time-series ledger tables + S3/GCS cold storage export |

## 2. Multi-Device & Offline Synchronization Guarantees

1. **Idempotent Offline Queues**:
   - Every offline Money Services transaction and POS checkout carries a client-generated `idempotency_key` (`UUID`/nonce).
   - PostgreSQL enforces `UNIQUE (idempotency_key)` on both `money_transactions` and `biz_sales` so network retries or multi-tab submissions never double-post cash/floats or stock deductions.
2. **Duplicate Financial Reference Protection**:
   - `money_transactions` enforces `UNIQUE (branch_id, provider, normalized_ref)` alongside application-level conflict logging (`DUPLICATE_PREVENTED`).
3. **Device Registry & Sync Watermarks**:
   - Each staff terminal (`device_id`) registers in `staff_devices` bound to `user_id`, `business_id`, and `branch_id`, enabling per-device sync watermarks (`last_sync_at`) and instant remote device revocation.
4. **Atomic Stock Deduction Across Devices**:
   - POS checkouts in PostgreSQL lock only the affected SKU rows (`SELECT quantity_on_hand FROM biz_inventory WHERE branch_id = $1 AND product_id = $2 FOR UPDATE`) instead of locking the entire database file.

## 3. Safe Zero-Data-Loss Migration Plan (Phase 2 Execution Steps)

1. **Pre-Migration Verification (Available Now)**:
   Run read-only validation against `./data/avalon.sqlite`:
   ```bash
   npx tsx scripts/export-sqlite-to-pg-bundle.ts
   ```
   Confirms `PRAGMA integrity_check === 'ok'`, `0` foreign key violations, `0` duplicate idempotency keys, and `0` cross-business product/branch references.
2. **Provision Hosted PostgreSQL (Requires Explicit Owner Approval)**:
   Apply `src/db/postgres/schema.sql` to the approved PostgreSQL 16+ instance.
3. **Dual-Checksum ETL Import**:
   Stream rows from SQLite inside a repeatable read snapshot into PostgreSQL tables in dependency order (`app_users` -> `money_branches` -> `money_transactions` -> `biz_businesses` -> `biz_branches` -> `biz_products` -> `biz_inventory` -> `biz_sales`), verifying exact row counts and monetary sum invariants (`SUM(amount_tzs)`, `SUM(total_tzs)`, `SUM(quantity_on_hand)`) before cutover.
4. **Adapter Cutover**:
   Replace `sqliteStore.ts` persistence calls behind the existing `withDbTransaction` / repository interface with `pg` connection pooling.

## 4. Infrastructure & Paid Services Required for Multi-Branch Production

- **Hosted Managed PostgreSQL** (e.g., Google Cloud SQL for PostgreSQL, AWS RDS, or Supabase Pro — automated backups, TLS, point-in-time recovery).
- **Application Compute / HTTPS Reverse Proxy** (e.g., Cloud Run, ECS, or managed VPS with TLS certificates, static outbound IP if banking APIs require allowlisting).
- **Encrypted Off-Site Object Storage** (Google Cloud Storage or AWS S3 bucket with server-side KMS encryption and versioning for daily DB backups).
- **Secrets Management** (Secret Manager / KMS for `AVALON_SESSION_SECRET`, `DATABASE_URL`, `AVALON_BACKUP_ENCRYPTION_KEY`, `AVALON_MFA_ENCRYPTION_KEY`).
- **Optional Operational Integrations**: Email/SMS gateway for operational alerts & recovery notifications; TRA VFD/EFD fiscal API (if mandated for retail branches); banking/MNO settlement APIs (requires commercial merchant/aggregator agreements).
