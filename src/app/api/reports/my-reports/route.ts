import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session || !session.user.facilityId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const [facility, reports] = await Promise.all([
      prisma.facility.findUnique({
        where: { id: session.user.facilityId },
        select: {
          id: true,
          facilityName: true,
          division: true,
          district: true,
          reportingSource: true,
        },
      }),
      prisma.report.findMany({
        where: {
          facilityId: session.user.facilityId,
        },
        orderBy: { periodStart: "desc" },
        include: {
          facility: {
            select: {
              id: true,
              facilityName: true,
              division: true,
              district: true,
            },
          },
          fieldValues: {
            include: { formField: true },
          },
        },
      }),
    ]);

    let externalReports: Array<{
      id: string;
      isExternal: boolean;
      outbreakId: string;
      facilityId: string;
      periodStart: Date;
      periodEnd: Date;
      status: string;
      dataSnapshot: {
        suspected24h: number;
        confirmed24h: number;
        suspectedDeath24h: number;
        confirmedDeath24h: number;
        admitted24h: number;
        discharged24h: number;
        serumSent24h: number;
      };
      facility: {
        id: string;
        facilityName: string;
        division: string;
        district: string;
      };
      fieldValues: never[];
    }> = [];
    if (facility && facility.reportingSource === "INDIVIDUAL_API") {
      const migrated = await prisma.migratedDistrict.findFirst({
        where: { district: facility.district, isActive: true },
        orderBy: { cutoverDate: "asc" },
      });

      if (migrated) {
        const extRows = await prisma.externalDailyReport.findMany({
          where: {
            district: facility.district,
            reportDate: { gte: migrated.cutoverDate },
          },
          orderBy: { reportDate: "desc" },
        });

        externalReports = extRows.map((e) => ({
          id: `ext-${e.id}`,
          isExternal: true,
          outbreakId: e.outbreakId,
          facilityId: facility.id,
          periodStart: e.reportDate,
          periodEnd: e.reportDate,
          status: "PUBLISHED",
          dataSnapshot: {
            suspected24h: e.suspected24h,
            confirmed24h: e.confirmed24h,
            suspectedDeath24h: e.suspectedDeath24h,
            confirmedDeath24h: e.confirmedDeath24h,
            admitted24h: e.admitted24h,
            discharged24h: e.discharged24h,
            serumSent24h: 0,
          },
          facility: {
            id: facility.id,
            facilityName: facility.facilityName,
            division: facility.division,
            district: facility.district,
          },
          fieldValues: [],
        }));
      }
    }

    const merged = [...reports, ...externalReports].sort(
      (a, b) => new Date(b.periodStart).getTime() - new Date(a.periodStart).getTime()
    );

    return NextResponse.json(merged);
  } catch (error) {
    console.error("Error fetching facility reports:", error);
    return NextResponse.json({ error: "Failed to fetch reports" }, { status: 500 });
  }
}
