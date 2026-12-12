# Authorized Security Assessment Report

> **Assessment Mode:** Read-Only Static Repository Review  
> **Reason:** The Authorization and Scope fields (`Owner`, `Approval`, `In scope`, `Environment`, `Test accounts`, `Testing window`) were left blank in the request. Per the Rules of Engagement, **no test traffic was sent**, **no code/config/data was modified**, and **no test records were created**.

---

## 1. Executive Summary

This read-only review assessed the Next.js 16 + Prisma/PostgreSQL + Redis Outbreak Monitoring Platform against OWASP ASVS / OWASP Top 10 controls.

**Most Urgent Actions:**
1. **Require authentication or signed facility tokens on `/api/public/submit` (Critical):** Currently, any unauthenticated user can submit or overwrite daily aggregate reports for any active facility using facility IDs/codes that are publicly listed by `/api/facilities`.
2. **Set `Secure` cookie flag conditionally for HTTPS in `src/lib/auth.ts` (High):** `cookies.sessionToken.options.secure` is hardcoded to `false`.
3. **Enforce validation, publish-status, and window checks in `PUT /api/reports/[id]` (High):** Authenticated `USER`s can bypass form validation, epidemiological checks, and submission cutoffs when updating an existing unlocked report.
4. **Restrict `/api/facilities` PII (`email`, `phone`) from unauthenticated responses (Medium):** `/api/facilities` publicly returns facility contact emails and phone numbers.
5. **Add audit logging to destructive admin actions (`/api/admin/clean-data`, `DELETE /api/reports/[id]`) (Medium).**

---

## 2. System Map (Step 1)

- **Architecture:** Next.js 16 App Router (frontend + API routes) → Prisma ORM → PostgreSQL 16; Redis 7 (rate limiting & response cache); NextAuth v4 (`CredentialsProvider`, JWT strategy).
- **Entry Points & Trust Boundaries:**
  - **Public (Unauthenticated):** `/`, `/surveillance`, `/dashboard`, `/bulletin`, `/login`, `/register`, `/forgot-password`, `/reset-password`, and `/api/public/*`, `/api/facilities/*`, `/api/export/pdf`, `/api/reports/{summary,geo,timeseries,bulletin-temporal}`.
  - **Authenticated (`USER`, `VIEWER`, `EDITOR`, `ADMIN`):** `/report`, `/my-reports`, `/admin/*` (enforced by `src/proxy.ts` + `src/app/(dashboard)/admin/layout.tsx`), and `/api/reports/*`, `/api/admin/*`.
  - **Cron / Automation:** `/api/admin/cron/{daily-report,sync-individual}` authenticated via `CRON_SECRET` / `NEXTAUTH_SECRET`.
- **Third-Party Services:** DGHS HRM SSO (`https://hrm.dghs.gov.bd/api/1.0`), DGHS Individual Surveillance API (`https://surveillance.dghs.gov.bd/api/v1`), SMTP mail (`nodemailer`), OpenStreetMap tiles.
- **Sensitive Data:** User credentials (`bcrypt` hashes), session JWTs, facility contact details (`email`, `phone`), `EmailRecipient` addresses, `AuditLog` (IPs, user actions), aggregate outbreak counts (no patient-identifying PII stored in `Report`).

---

## 3. Coverage (OWASP ASVS / Top 10 Baseline)

| Area | Status | Notes / Reason |
|---|---|---|
| Authentication | Partly checked | Static review of `src/lib/auth.ts`, `register`, `hrm`, `forgot-password`, `reset-password`; live brute-force/lockout not tested |
| Sessions | Partly checked | Static review of JWT callbacks, idle timeout, and cookie flags in `src/lib/auth.ts` |
| Access control | Partly checked | Static review of `src/proxy.ts`, `src/lib/rbac.ts`, and API route handlers; live role matrix not executed |
| Input handling | Partly checked | Static review of `Prisma.raw` queries, `validation-engine.ts`, and CSRF checks in `src/proxy.ts` |
| Files | Not checked | Bulk upload/import parsing (`admin/bulk-data`, `admin/backup`) not dynamically tested |
| APIs | Partly checked | Audited `getServerSession` presence, object-level checks, and rate-limit usage across `src/app/api/` |
| Data protection | Partly checked | Checked `next.config.ts` HSTS/CSP and facility contact exposure; live TLS/backups not tested |
| Secrets & dependencies | Partly checked | Checked `Dockerfile`, `docker-compose.yml`, `.env.example`; `npm audit` and git history scan not run |
| Deployment | Partly checked | Checked `Dockerfile` (`USER nextjs`), `docker-compose.yml`, and `next.config.ts` headers |
| Logging & recovery | Partly checked | Checked `createAuditLog` coverage on destructive endpoints; restore script not executed |
| Business rules | Partly checked | Checked `PUT /api/reports/[id]`, `POST /api/public/submit`, and `POST /api/reports/[id]/publish` |

---

## 4. Findings

### SEC-01 — Unauthenticated Report Submission Combined with Public Facility Enumeration
- **Severity:** Critical (Confirmed in code)
- **Location:** [src/app/api/public/submit/route.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/app/api/public/submit/route.ts) and [src/app/api/facilities/route.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/app/api/facilities/route.ts)
- **Evidence:** `POST /api/public/submit` does not require an authenticated session (`getServerSession` is only used optionally to check if the caller is `ADMIN`/`EDITOR`). Any caller who supplies a valid `facilityId` or `facilityCode` (both publicly returned by `GET /api/facilities`) can submit reports during an open window.
- **Impact:** Unauthorized third parties can submit fabricated outbreak counts or overwrite/corrupt facility submissions for active facilities.
- **Fix:** Require authentication (`getServerSession`) or a per-facility signed submission token / OTP verification for `POST /api/public/submit`, and remove `facilityCode` / `email` / `phone` from unauthenticated `GET /api/facilities` responses.
- **How to Retest:** Send an unauthenticated `POST /api/public/submit` request with a valid `facilityId`; verify HTTP `401 Unauthorized` is returned.

### SEC-02 — Session Cookie `secure` Flag Hardcoded to `false`
- **Severity:** High (Confirmed in code)
- **Location:** [src/lib/auth.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/lib/auth.ts#L89-L99)
- **Evidence:** `cookies.sessionToken.options.secure` is explicitly set to `false`.
- **Impact:** In HTTPS production deployments, browsers may transmit the `next-auth.session-token` cookie over plaintext HTTP if a user visits an `http://` URL before HSTS takes effect, risking session hijacking.
- **Fix:** Set `secure: process.env.NODE_ENV === "production" && process.env.NEXTAUTH_URL?.startsWith("https://")` (or use `__Secure-` prefix when HTTPS is enabled).
- **How to Retest:** Inspect `Set-Cookie` on `/api/auth/callback/credentials` in an HTTPS environment and confirm the `Secure` attribute is present.

### SEC-03 — Validation, Window, and Publish-Status Bypass in `PUT /api/reports/[id]`
- **Severity:** High (Confirmed in code)
- **Location:** [src/app/api/reports/[id]/route.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/app/api/reports/[id]/route.ts#L51-L131)
- **Evidence:** Unlike `POST /api/public/submit`, `PUT /api/reports/[id]` does not run `validateForm` / `validateEpidemiologicalData`, does not check whether the submission window is open for `USER` role, does not block `INDIVIDUAL_API` migrated facilities, and allows `USER` to modify a `PUBLISHED` report as long as `isLocked` is `false`.
- **Impact:** A `USER` can inject invalid/negative/arbitrary field values into `ReportFieldValue` and `dataSnapshot` after a report is published or after the cutoff window has closed.
- **Fix:** Enforce `validateForm`, `validateEpidemiologicalData`, `reportingSource` checks, and cutoff/edit-deadline checks for non-`ADMIN`/`EDITOR` roles in `PUT /api/reports/[id]`, and block `USER` edits when `status === 'PUBLISHED'`.
- **How to Retest:** Attempt `PUT /api/reports/{id}` as `USER` with negative counts or on a `PUBLISHED` report; verify HTTP `403`/`422`.

### SEC-04 — Account Enumeration & Unverified Active Accounts in Auth Flow
- **Severity:** Medium (Confirmed in code)
- **Location:** [src/lib/auth.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/lib/auth.ts#L113-L125), [src/app/api/auth/register/route.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/app/api/auth/register/route.ts#L21-L56)
- **Evidence:** `loginLocalUser` returns distinct errors (`"User not found"` vs `"Incorrect password"`). `POST /api/auth/register` returns `"Email already registered"`, enforces no minimum password length/complexity, and creates `User` with default `isActive: true` before email verification is completed.
- **Impact:** Attackers can enumerate registered emails and potentially log in immediately with weak passwords before verifying email ownership.
- **Fix:** Return a generic `"Invalid email or password"` on login failure, enforce password length/complexity (e.g., ≥ 10–12 chars via `zod`), and set `isActive: false` until `/api/auth/verify` succeeds.
- **How to Retest:** Attempt login with unknown vs known email (verify identical error) and attempt login immediately after registration before email verification (verify blocked).

### SEC-05 — Unauthenticated Facility Contact PII Exposure
- **Severity:** Medium (Confirmed in code)
- **Location:** [src/app/api/facilities/route.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/app/api/facilities/route.ts#L14-L42)
- **Evidence:** `GET /api/facilities` has no session check and returns `facilityCode`, `email` (falling back to the assigned `USER` account's login `email`), and `phone` for every active facility.
- **Impact:** Exposes staff/user login email addresses and phone numbers to unauthenticated scraping and targeted phishing.
- **Fix:** Require `getServerSession` to include `email`, `phone`, and `facilityCode`, or return only `id`, `facilityName`, `division`, and `district` on public requests.
- **How to Retest:** Call `GET /api/facilities` without a session cookie and verify `email`, `phone`, and `facilityCode` are omitted.

### SEC-06 — Missing Audit Logs on Destructive Admin Endpoints
- **Severity:** Medium (Confirmed in code)
- **Location:** [src/app/api/admin/clean-data/route.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/app/api/admin/clean-data/route.ts), [src/app/api/reports/[id]/route.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/app/api/reports/[id]/route.ts#L133-L146)
- **Evidence:** `POST /api/admin/clean-data` (which can delete all reports, facilities, and non-admin users) and `DELETE /api/reports/[id]` do not call `createAuditLog`.
- **Impact:** Mass data deletion or report deletion leaves no accountability trail in `AuditLog`.
- **Fix:** Record `createAuditLog` entries with `userId`, `action`, `mode`/target `entityId`, and timestamp before/after deletion.
- **How to Retest:** Delete a test report in staging and verify a corresponding `AuditLog` row is created.

### SEC-07 — CSP Weakened by `'unsafe-inline'` and `'unsafe-eval'` & Large Body Limit
- **Severity:** Low (Confirmed in code)
- **Location:** [next.config.ts](file:///home/orion/Documents/Projects/measles-outbreak/next.config.ts#L34-L42)
- **Evidence:** `Content-Security-Policy` sets `script-src 'self' 'unsafe-inline' 'unsafe-eval'` and `proxyClientMaxBodySize: "150mb"`.
- **Impact:** `'unsafe-inline'` and `'unsafe-eval'` reduce CSP's protection against XSS; a 150 MB body limit increases memory-exhaustion surface on endpoints that parse JSON.
- **Fix:** Move toward nonce-based CSP without `'unsafe-eval'` / `'unsafe-inline'` for scripts, and lower `proxyClientMaxBodySize` to match actual backup/upload requirements (or scope large limits to upload routes only).
- **How to Retest:** Inspect response headers on `/dashboard` and verify strict `script-src` policy.

### SEC-08 — `CRON_SECRET` Fallback to `NEXTAUTH_SECRET` & Hardcoded Compose DB Password
- **Severity:** Low (Confirmed in code)
- **Location:** [src/app/api/admin/cron/daily-report/route.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/app/api/admin/cron/daily-report/route.ts#L15), [src/app/api/admin/cron/sync-individual/route.ts](file:///home/orion/Documents/Projects/measles-outbreak/src/app/api/admin/cron/sync-individual/route.ts#L17), [docker-compose.yml](file:///home/orion/Documents/Projects/measles-outbreak/docker-compose.yml#L11-L40)
- **Evidence:** Cron endpoints accept `NEXTAUTH_SECRET` if `CRON_SECRET` is unset, and pass `?secret=...` in query strings ([vercel.json](file:///home/orion/Documents/Projects/measles-outbreak/vercel.json)); `docker-compose.yml` hardcodes `postgres:postgres`.
- **Impact:** Reusing `NEXTAUTH_SECRET` in URLs/cron config increases blast radius if logs leak query parameters; default DB credentials in compose are unsafe if exposed beyond localhost.
- **Fix:** Require a dedicated `CRON_SECRET` (passed via `Authorization: Bearer` header rather than query string) and inject `POSTGRES_PASSWORD` via `.env`.
- **How to Retest:** Verify cron rejects requests when `CRON_SECRET` is unset or passed only as `NEXTAUTH_SECRET`.

---

## 5. Test Records Created
- **None.** No live requests or mutations were performed.

---

## 6. Limits & Next Steps
- **Not Verified:** Live authentication/session behavior, dynamic SQL/XSS/CSRF/IDOR tests, file upload handling (`admin/bulk-data`, `admin/backup`), `npm audit` / container image CVE scan, and database backup/restore testing.
- **To proceed with dynamic testing:** Please provide the missing **Authorization and Scope** details (Owner/approver name & date, in-scope URLs/hosts, staging environment confirmation, test accounts per role, and testing window).
