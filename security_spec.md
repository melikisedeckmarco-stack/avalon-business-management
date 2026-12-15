# Avalon Cloud Vault — Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Owner-Scoped Workspace Isolation**: Every `/workspaces/{workspaceId}` document and all child documents (`staffAccounts`, `moneyRecords`, `businessRecords`) MUST have `workspaceId == request.auth.uid` and `ownerUid == request.auth.uid`, with `request.auth.token.email_verified == true`.
2. **PII & Credential Hash Isolation**: `staffAccounts` contain PII (`email`, `phone`) and scrypt password hashes (`salt`, `codeHash`). Neither `get` nor `list` is permitted for any signed-in user other than the verified Owner (`workspaceId == request.auth.uid && resource.data.ownerUid == request.auth.uid`).
3. **Master Gate Relational Sync**: Every subcollection write (`create`, `update`, `delete`) validates parent workspace ownership via `getAfter(/databases/$(database)/documents/workspaces/$(workspaceId)).data.ownerUid == request.auth.uid` (for atomic batch provisioning) or `get(...)` on existing parent.
4. **Immutable Ownership & Timestamps**: `ownerUid` and `createdAt` cannot be modified after creation (`createdAt == request.time` on create; `createdAt == existing().createdAt && ownerUid == existing().ownerUid` on update; `updatedAt == request.time`).
5. **Strict Key & Size Bounds**: Every document checks `keys().hasAll(...) && keys().hasOnly(...)`, path ID regex `^[a-zA-Z0-9_\-]+$`, and bounded string/map lengths to prevent shadow fields and Denial-of-Wallet payloads.

## 2. The "Dirty Dozen" Attack Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated Workspace Read**: `GET /workspaces/uid-owner-1` with `request.auth == null`.
2. **Unverified Email Write**: `CREATE /workspaces/uid-1` with `email_verified: false`.
3. **Cross-Tenant Workspace Hijack**: User `uid-attacker` attempts `GET` or `CREATE` on `/workspaces/uid-victim`.
4. **Identity Spoofing in Payload**: User `uid-attacker` writes `/workspaces/uid-attacker/staffAccounts/stf-1` with `ownerUid: "uid-victim"`.
5. **Shadow / Ghost Field Injection**: Creating a `Workspace` or `StaffAccountRecord` with extra key `isSuperAdmin: true`.
6. **Oversized Path ID Poisoning**: Creating `/workspaces/uid-1/staffAccounts/${'a'.repeat(200)}`.
7. **Invalid Role Escalation / Type Poisoning**: Creating `StaffAccountRecord` with `role: "SUPER_ADMIN"` or `active: "yes"`.
8. **Blanket List Query Scraping**: User `uid-attacker` runs `LIST /workspaces/uid-victim/staffAccounts` without owning `workspaceId`.
9. **Client Timestamp Forgery**: Creating `MoneyRecord` with `createdAt` set to a past ISO string or custom `Timestamp` instead of `request.time`.
10. **Immutable Field Tampering**: Updating `StaffAccountRecord` while altering `createdAt` or `ownerUid` or `id`.
11. **Missing Parent Workspace (Orphan Write)**: Creating `/workspaces/uid-1/moneyRecords/rec-1` when `/workspaces/uid-1` does not exist and is not in the batch.
12. **JSON-String / Blob Payload Exhaustion**: Writing an oversized string >250KB into `StaffAccountRecord.profile.avatarUrl` or >120 chars into `Workspace.companyName`.
