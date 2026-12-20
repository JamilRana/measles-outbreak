# Measles Outbreak Surveillance & Reporting System — System Documentation & SRS

**Organization:** Directorate General of Health Services (DGHS), MIS  
**Repository:** `measles-outbreak`  
**Last Updated:** 2026-12-20

---

## 1. System Overview & Purpose

The **Measles Outbreak Surveillance & Reporting System** is a web-based epidemiological surveillance platform built for DGHS MIS to collect, validate, aggregate, visualize, and export daily and cumulative measles outbreak data across Bangladesh's divisions, districts, upazilas, and health facilities.

It supports a **hybrid reporting model**:
1. **Aggregate Facility Reporting:** Facilities submit daily 24-hour surveillance counts (suspected cases/deaths, lab-confirmed cases/deaths, admissions, discharges/recoveries, serum samples) through structured submission windows.
2. **Individual Surveillance API Sync (`INDIVIDUAL_API`):** Migrated districts (Batch 1: 13 districts + 3 City Corporations effective `2026-12-18`) are automatically synced from `https://surveillance.dghs.gov.bd` into `ExternalDailyReport`, while post-cutover aggregate submissions from those facilities are excluded to prevent double counting.

---

## 2. Technology Stack

| Layer | Technology |
|---|---|
| **Framework** | Next.js `16.4.6` (App Router), React `19.3.1`, TypeScript `5` |
| **Database & ORM** | PostgreSQL `16-alpine`, Prisma `7.10.1` (`@prisma/adapter-pg`) |
| **Cache & Replication** | Redis `7-alpine` (1 master + 2 replicas, `ioredis` `6.1.0`) |
| **Authentication** | NextAuth `4.24.15` (`@next-auth/prisma-adapter`, `bcryptjs`) |
| **UI & Visualization** | Tailwind CSS `4`, Radix UI / shadcn, Recharts `3.11.2`, Leaflet `1.9.4` / `react-leaflet` |
| **Exports** | `write-excel-file` `4.1.1` (`.xlsx` & `.csv`), `jsPDF` `4.2.1` + `jspdf-autotable` (`.pdf`) |
| **Email & i18n** | Nodemailer `10.6.1`, `i18next` / `react-i18next` (English & Bengali) |

---

## 3. Data Model (`prisma/schema.prisma`)

### Core Models
* **Organization & Geography:** `FacilityType`, `Facility` (includes `reportingSource` and `migratedAt`), `User`
* **Outbreak & Dynamic Forms:** `Disease`, `Outbreak` (submission cutoff & publish time in `Asia/Dhaka`), `FormField`, `ReportFieldValue`
* **Reporting & Windows:** `Report`, `SubmissionWindow`, `BacklogSlot`, `Indicator`
* **Individual API Integration:** `MigratedDistrict` (`epiDistrictId`, `epiLocationName`, `isCityCorporation`, `division`, `district`, `cutoverDate`, `isActive`), `ExternalDailyReport` (`outbreakId`, `division`, `district`, `reportDate`, `suspected24h`, `confirmed24h`, `admitted24h`, `discharged24h`, `suspectedDeath24h`, `confirmedDeath24h`, `sourceBreakdown`, `syncedAt`)
* **Governance & System:** `AuditLog`, `EmailRecipient`, `VerificationToken`, `Settings`

### Enums
* `Role`, `OutbreakStatus`, `FieldType`, `TokenType`, `ReportingFrequency`, `ReportStatus`, `ReportingSource` (`AGGREGATE`, `INDIVIDUAL_API`)

---

## 4. Individual Surveillance API Integration

* **Location Mapping (`src/lib/epi-locations.ts`):** Maps DGHS EPI division/district IDs to canonical division/district names (`Barishal` → `Barisal`, `Maulvibazar` → `Moulvibazar`, `Jhalokathi` → `Jhalakathi`) and rolls up City Corporations into their parent districts.
* **Batch 1 Migration (`scripts/migrate-batch1-districts.ts`):** Cutover date `2026-12-18` covering 13 districts (16 EPI entries including 3 City Corporations):
  * **Mymensingh:** Jamalpur, Sherpur
  * **Chattogram:** Lakshmipur, Rangamati
  * **Rajshahi:** Chapainawabganj, Pabna, Rajshahi (+ Rajshahi City Corporation)
  * **Rangpur:** Dinajpur, Rangpur (+ Rangpur City Corporation)
  * **Khulna:** Khulna (+ Khulna City Corporation)
  * **Sylhet:** Habiganj, Moulvibazar (`Maulvibazar`), Sunamganj
* **Sync Endpoints:**
  * `GET /api/admin/cron/sync-individual` — Scheduled sync secured by `CRON_SECRET` (`?force=true` bypasses the 08:00–cutoff BST window).
  * `GET / POST / PATCH /api/admin/sync-individual` — Admin UI endpoint for status, manual today sync, date-range backfill (`dateFrom`, `dateTo`), and toggling migrated districts.

---

## 5. Report Submission & Validation (`src/lib/validation-engine.ts`)

Both the client form (`src/components/UnifiedReportForm.tsx`) and server API (`src/app/api/public/submit/route.ts`) share `validateForm` and `validateEpidemiologicalData`:

* **Required Fields (`isRequired`):** All `FormField` entries marked `isRequired: true` must be non-empty.
* **Phone Format (`submitter_phone_no`):** Enforces an 11-digit Bangladesh phone number (`phone` rule).
* **Confirmed ≤ Suspected:** Blocking check ensuring `confirmed24h <= suspected24h`.
* **Serum Tested ≤ Serum Sent:** Non-blocking advisory warning if `serumTested > serumSent`.
* **Removed Checks:** Cross-field `discharged24h + totalDeaths <= admitted24h` / inpatient census checks and statistical outlier (`3σ`) anomaly override prompts are disabled so facilities can submit daily cohorts and surge counts without blocking.
* **Submission Guards:** Enforces authenticated facility scope, active `SubmissionWindow` / `BacklogSlot` / edit deadline rules, and one report per facility per date.

---

## 6. Dashboard & Export System

### Dashboard Aggregation (`/api/reports/summary`)
* Combines published aggregate `Report` records (excluding post-cutover rows for `INDIVIDUAL_API` facilities) with `ExternalDailyReport` records (`reportDate >= cutoverDate`).
* Respects outbreak publish time (`Asia/Dhaka`) for non-admin users.

### Data Export (`GET /api/reports/export` & `src/components/ExportDossierModal.tsx`)
Supports `.xlsx` and `.csv` (UTF-8 with BOM) with RBAC scoping (`division`, `district`, `facilityId`) and timeframe presets (`today`, `yesterday`, `last7`, `last30`, `month`, `range`, `all`):
* **`groupBy=division` / `district` / `facility`:** Exports aggregated **Last 24h (Daily)** and **Cumulative** totals up to the target date with a bottom **Total** row:
  * `Last 24h Suspected Cases`, `Last 24h Suspected Deaths`, `Last 24h Confirmed Cases`, `Last 24h Confirmed Deaths`, `Last 24h Admitted`, `Last 24h Recovered`
  * `Cumulative Suspected Cases`, `Cumulative Suspected Deaths`, `Cumulative Confirmed Cases`, `Cumulative Confirmed Deaths`, `Cumulative Admitted`, `Cumulative Recovered`
* **`groupBy=raw`:** Exports individual report rows ordered by date and facility.

---

## 7. Infrastructure, Security & Deployment

### Docker Services (`docker-compose.yml`)
| Service | Image | Ports | Notes |
|---|---|---|---|
| `app` | Custom (`Dockerfile`, Node 20 Alpine) | `0.0.0.0:3000->3000` | Next.js production server (copies `prisma.config.ts`) |
| `db` | `postgres:16-alpine` | `127.0.0.1:5432->5432` | Bound to localhost only; credentials via `.env` |
| `redis-master` | `redis:7-alpine` | `127.0.0.1:6379->6379` | Bound to localhost only; `--requirepass` enabled |
| `redis-replica-1`, `redis-replica-2` | `redis:7-alpine` | Internal `6379` | `--masterauth` and `--requirepass` enabled |

### Security Controls
* **Network Isolation:** PostgreSQL (`5432`) and Redis (`6379`) are bound strictly to `127.0.0.1` and protected with strong passwords in `.env`.
* **Host Firewall (`ufw`):** Default-deny incoming; only `22/tcp` (SSH) and `3000/tcp` (app behind reverse proxy) are permitted.
* **Secrets:** `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `NEXTAUTH_SECRET`, and `CRON_SECRET` are stored in `.env` (`chmod 600`) with no hardcoded defaults in `docker-compose.yml`.

### Initial / Post-Migration Setup Commands
```bash
npx prisma migrate deploy
npx tsx scripts/migrate-batch1-districts.ts
```
