-- CreateEnum
CREATE TYPE "ReportingSource" AS ENUM ('AGGREGATE', 'INDIVIDUAL_API');

-- AlterTable
ALTER TABLE "Facility" ADD COLUMN "reportingSource" "ReportingSource" NOT NULL DEFAULT 'AGGREGATE',
ADD COLUMN "migratedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "MigratedDistrict" (
    "id" TEXT NOT NULL,
    "epiDistrictId" INTEGER NOT NULL,
    "epiLocationName" TEXT NOT NULL,
    "isCityCorporation" BOOLEAN NOT NULL DEFAULT false,
    "division" TEXT NOT NULL,
    "district" TEXT NOT NULL,
    "cutoverDate" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MigratedDistrict_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalDailyReport" (
    "id" TEXT NOT NULL,
    "outbreakId" TEXT NOT NULL,
    "division" TEXT NOT NULL,
    "district" TEXT NOT NULL,
    "reportDate" TIMESTAMP(3) NOT NULL,
    "suspected24h" INTEGER NOT NULL DEFAULT 0,
    "confirmed24h" INTEGER NOT NULL DEFAULT 0,
    "admitted24h" INTEGER NOT NULL DEFAULT 0,
    "discharged24h" INTEGER NOT NULL DEFAULT 0,
    "suspectedDeath24h" INTEGER NOT NULL DEFAULT 0,
    "confirmedDeath24h" INTEGER NOT NULL DEFAULT 0,
    "sourceBreakdown" JSONB NOT NULL DEFAULT '[]',
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalDailyReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Facility_reportingSource_idx" ON "Facility"("reportingSource");

-- CreateIndex
CREATE UNIQUE INDEX "MigratedDistrict_epiDistrictId_key" ON "MigratedDistrict"("epiDistrictId");

-- CreateIndex
CREATE INDEX "MigratedDistrict_division_idx" ON "MigratedDistrict"("division");

-- CreateIndex
CREATE INDEX "MigratedDistrict_district_idx" ON "MigratedDistrict"("district");

-- CreateIndex
CREATE INDEX "MigratedDistrict_isActive_cutoverDate_idx" ON "MigratedDistrict"("isActive", "cutoverDate");

-- CreateIndex
CREATE INDEX "ExternalDailyReport_outbreakId_reportDate_idx" ON "ExternalDailyReport"("outbreakId", "reportDate");

-- CreateIndex
CREATE INDEX "ExternalDailyReport_division_district_idx" ON "ExternalDailyReport"("division", "district");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalDailyReport_outbreakId_district_reportDate_key" ON "ExternalDailyReport"("outbreakId", "district", "reportDate");

-- AddForeignKey
ALTER TABLE "ExternalDailyReport" ADD CONSTRAINT "ExternalDailyReport_outbreakId_fkey" FOREIGN KEY ("outbreakId") REFERENCES "Outbreak"("id") ON DELETE CASCADE ON UPDATE CASCADE;
