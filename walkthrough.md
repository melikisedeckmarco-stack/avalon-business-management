# Security Summary

Following a comprehensive full-stack audit of AVALON Business Management System (Agency Money Services & Multi-Business POS), all identified security, authorization, data-integrity, and mobile performance issues were remediated and verified:

1. **Strict Account & Permission Boundary Enforcement**: Closed a self-update privilege boundary so non-Owner staff can only update their personal display name, phone number, and photo while rejecting attempts to alter roles, branches, terminals, emails, module access, or permissions with HTTP `403`, audit logging, and real-time Owner alerting. Hardened staff creation and permission updates to block unauthorized cross-business edits, self-deactivation, weak access codes, and duplicate-email collisions across modules.
2. **Financial & Cost Redaction Consistency**: Updated POS sales history queries to route through the same branch scoping and cost/profit redaction layer as the workspace state feed, preventing Cashiers from viewing wholesale costs, profit margins, or unassigned branches via direct query parameters. Also enforced terminal-to-branch ownership checks on POS checkouts and store-to-business checks on direct product stock adjustments.
3. **Database Integrity & Safe Numeric Handling**: Tuned SQLite WAL autocheckpoint (`200` pages) and cache cap (`~8MB`) for reliable operation on 512MB servers, fixed Full Reset field names (`balanceOwedTzs` and `visitCount`) so resets zero all customer and supplier counters cleanly, added finite-number and non-negative price guards across variants/modifiers/bulk edits/AI catalog outputs, and escaped special characters in XML sitemap generation and SKU prefix matching.
4. **Cloud Sync Payload & Android Startup Optimization**: Added HTTP gzip compression for large JSON API responses and static assets, scoped larger JSON body limits specifically to Cloud Vault restore requests, sanitized restored profile avatar URLs, eliminated redundant startup network checks, and introduced optimistic snapshot booting alongside fast-path Cloud Vault verification.
5. **Anti-Hacking Shield, Insider Collusion Defense & Instant Owner SMS Alerts**: Added centralized firewall middleware blocking vulnerability scanners, path traversal, prototype pollution (`__proto__`/`constructor`/`prototype`), SQLi/XSS probes, and API flooding with tiered sliding-window rate limits. Added tamper-proof SQLite `security_incidents` tracking, unrecognized device/IP detection on staff sign-ins, automatic account suspension & session revocation upon repeated insider escalation/403 probes, Owner-only outbox visibility/protection for `SECURITY_ALERT` records, and immediate dual-channel ordinary cellular SMS + WhatsApp dispatch to all registered Owner alert phones alongside live WebSocket alarms.

---

## PoC Verification

- **1. Non-Owner Self-Privilege Escalation Blocked & Alerted (`PATCH /api/admin/staff/:id`)**
  - **Test**: Authenticated as Money Services Cashier and sent `PATCH /api/admin/staff/<self-id>` with `{ role: 'OWNER', moduleAccess: 'BOTH', branchId: 'br-arusha', permissions: { canViewCostAndProfit: true } }`.
  - **Verified Result**: Server rejected the request with HTTP `403`, recorded a `CRITICAL` `PRIVILEGE_ESCALATION_ATTEMPT` incident in SQLite `security_incidents` and `money_audit_logs`, broadcast `security:intrusion` over WebSocket, and dispatched ordinary SMS (`channel: 'SMS'`) + WhatsApp (`channel: 'WHATSAPP'`) alerts to Owner phones. Repeated escalation attempts auto-disabled `active: false` and revoked all staff sessions immediately.

- **2. Firewall Scanner, Prototype Pollution, and Injection Blocking (`createSecurityHardeningMiddleware`)**
  - **Test**: Dispatched probes to `/.env`, `/?q=<script>alert(1)</script>`, `/api/state?filter=' OR '1'='1`, and JSON bodies carrying `__proto__` pollution keys.
  - **Verified Result**: All scanner/traversal paths rejected with HTTP `403`, active SQLi/XSS/prototype-pollution payloads stripped and blocked with HTTP `400`, rate-limit bursts throttled with HTTP `429` + `Retry-After`, and incidents recorded for Owner review.

- **3. Insider Outbox Tamper Prevention (`GET /api/messages/state`, `/mark-sent`, `/retry`)**
  - **Test**: Queried `/api/messages/state` and attempted `/mark-sent` and `/retry` on `messageKind === 'SECURITY_ALERT'` items using non-Owner staff sessions.
  - **Verified Result**: `SECURITY_ALERT` messages are stripped from non-Owner message feeds, attempts to alter or retry them fail with HTTP `403`, and non-Owner `403` probes on `/api/admin/*`, `/api/messages/settings`, and `/api/hotspot/security*` trigger `UNAUTHORIZED_ENDPOINT_PROBE` Owner SMS alerts.

- **4. Unrecognized Staff Device/IP & Brute-Force Lockout SMS Alerts (`/api/auth/login`, `/api/auth/webauthn/login/verify`)**
  - **Test**: Simulated 3+ failed password attempts causing lockout and subsequent login from a fresh unseen `deviceId` + IP address for a staff account with prior sessions.
  - **Verified Result**: Server triggered `BRUTE_FORCE_LOCKOUT` on repeated failures/lockout and `NEW_DEVICE_OR_IP_LOGIN` on unrecognized device/IP sign-ins, queuing and dispatching ordinary SMS + WhatsApp alerts and allowing Owner review/unlock via `/api/admin/staff/:id/security-unlock`.

- **5. POS Sales Scoping, Product Stock Adjustment Guard & Full Reset Integrity**
  - **Verified Result**: Cross-business `/api/business/sales` returns `0` entries and masks cost/profit (`0`) for Cashiers; `PATCH /api/business/products/:id` rejects mismatched `stockBranchId` (`400`); `POST /api/admin/fresh-start` (`FULL_RESET`) resets `balanceOwedTzs` and `visitCount` to `0`.

