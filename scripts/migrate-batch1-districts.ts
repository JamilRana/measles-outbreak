import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  BATCH_1_CUTOVER_DATE,
  BATCH_1_MIGRATED_DISTRICTS,
  BATCH_1_CANONICAL_DISTRICTS,
} from "../src/lib/epi-locations";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  const cutoverDate = new Date(`${BATCH_1_CUTOVER_DATE}T00:00:00.000Z`);

  console.log(`Seeding ${BATCH_1_MIGRATED_DISTRICTS.length} EPI district/city-corp entries (cutover: ${BATCH_1_CUTOVER_DATE})...`);

  for (const item of BATCH_1_MIGRATED_DISTRICTS) {
    await prisma.migratedDistrict.upsert({
      where: { epiDistrictId: item.epiDistrictId },
      update: {
        epiLocationName: item.epiLocationName,
        isCityCorporation: item.isCityCorporation,
        division: item.division,
        district: item.district,
        cutoverDate,
        isActive: true,
      },
      create: {
        epiDistrictId: item.epiDistrictId,
        epiLocationName: item.epiLocationName,
        isCityCorporation: item.isCityCorporation,
        division: item.division,
        district: item.district,
        cutoverDate,
        isActive: true,
      },
    });
  }

  const updated = await prisma.facility.updateMany({
    where: {
      district: { in: BATCH_1_CANONICAL_DISTRICTS },
    },
    data: {
      reportingSource: "INDIVIDUAL_API",
      migratedAt: cutoverDate,
    },
  });

  console.log(`Updated ${updated.count} facilities across ${BATCH_1_CANONICAL_DISTRICTS.length} districts to INDIVIDUAL_API.`);
}

main()
  .catch((err) => {
    console.error("Migration script failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
