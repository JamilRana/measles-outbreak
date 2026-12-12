import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/mail";
import { startOfDay, endOfDay, subDays, format } from "date-fns";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import writeXlsxFile from "write-excel-file/node";
import { recordsToSheetData } from "@/lib/excel";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const authHeader = req.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.substring(7) : null;
  const secret = searchParams.get("secret") || bearerToken;
  const expectedSecret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;

  if (!expectedSecret || secret !== expectedSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const yesterday = subDays(new Date(), 1);
    const dateStr = format(yesterday, "yyyy-MM-dd");

    const rawReports = await prisma.report.findMany({
      where: {
        periodStart: {
          gte: startOfDay(yesterday),
          lte: endOfDay(yesterday),
        },
        status: "PUBLISHED"
      },
      include: {
        facility: {
          select: {
            facilityName: true,
            division: true,
            district: true,
            reportingSource: true,
            migratedAt: true,
          }
        }
      },
      orderBy: { periodStart: 'desc' },
    });

    const reports: any[] = rawReports.filter((r) => {
      if (r.facility?.reportingSource === "INDIVIDUAL_API") {
        const migDate = r.facility.migratedAt?.toISOString().split("T")[0];
        if (!migDate || dateStr >= migDate) return false;
      }
      return true;
    });

    const [extReports, migratedDistricts] = await Promise.all([
      prisma.externalDailyReport.findMany({
        where: {
          reportDate: {
            gte: startOfDay(yesterday),
            lte: endOfDay(yesterday),
          },
        },
        orderBy: [{ division: "asc" }, { district: "asc" }],
      }),
      prisma.migratedDistrict.findMany({
        where: { isActive: true },
        select: { district: true, cutoverDate: true },
      }),
    ]);

    const cutoverByDist = new Map(
      migratedDistricts.map((m) => [m.district, m.cutoverDate.toISOString().split("T")[0]])
    );

    for (const e of extReports) {
      const cutover = cutoverByDist.get(e.district);
      if (!cutover || dateStr < cutover) continue;
      reports.push({
        facility: {
          facilityName: `${e.district} Civil Surgeon Office`,
          division: e.division,
          district: e.district,
        },
        dataSnapshot: {
          suspected24h: e.suspected24h,
          confirmed24h: e.confirmed24h,
          suspectedDeath24h: e.suspectedDeath24h,
          confirmedDeath24h: e.confirmedDeath24h,
          admitted24h: e.admitted24h,
          discharged24h: e.discharged24h,
          serumSent24h: 0,
        },
      });
    }

    if (reports.length === 0) {
      return NextResponse.json({ message: "No reports to send for yesterday." });
    }

    const recipients = await prisma.emailRecipient.findMany();
    if (recipients.length === 0) {
      return NextResponse.json({ message: "No recipients configured." });
    }

    const doc = new jsPDF();
    
    doc.setFontSize(18);
    doc.setTextColor(79, 70, 229);
    doc.text("Daily Measles Outbreak Monitoring Report", 14, 20);
    
    doc.setFontSize(11);
    doc.setTextColor(100);
    doc.text(`Report Date: ${dateStr}`, 14, 28);
    doc.text(`Generated: ${format(new Date(), "yyyy-MM-dd HH:mm")}`, 14, 34);
    doc.text(`Total Facilities Reported: ${reports.length}`, 14, 40);

    const totalSuspected = reports.reduce((sum: number, r: any) => sum + (Number(r.dataSnapshot?.suspected24h) || 0), 0);
    const totalConfirmed = reports.reduce((sum: number, r: any) => sum + (Number(r.dataSnapshot?.confirmed24h) || 0), 0);
    const totalDeaths = reports.reduce((sum: number, r: any) => sum + ((Number(r.dataSnapshot?.suspectedDeath24h) || 0) + (Number(r.dataSnapshot?.confirmedDeath24h) || 0)), 0);
    const totalAdmitted = reports.reduce((sum: number, r: any) => sum + (Number(r.dataSnapshot?.admitted24h) || 0), 0);
    const totalDischarged = reports.reduce((sum: number, r: any) => sum + (Number(r.dataSnapshot?.discharged24h) || 0), 0);

    doc.setFontSize(12);
    doc.setTextColor(0);
    doc.text("Daily Summary:", 14, 50);
    doc.setFontSize(10);
    doc.text(`Total Suspected Cases: ${totalSuspected}`, 14, 58);
    doc.text(`Total Confirmed Cases: ${totalConfirmed}`, 14, 64);
    doc.text(`Total Deaths: ${totalDeaths}`, 14, 70);
    doc.text(`Total Admitted: ${totalAdmitted}`, 14, 76);
    doc.text(`Total Discharged: ${totalDischarged}`, 14, 82);

    const tableData = reports.map((r: any) => [
      r.facility?.division || "-",
      r.facility?.district || "-",
      r.facility?.facilityName || "-",
      r.dataSnapshot?.suspected24h || 0,
      r.dataSnapshot?.confirmed24h || 0,
      (Number(r.dataSnapshot?.suspectedDeath24h) || 0) + (Number(r.dataSnapshot?.confirmedDeath24h) || 0),
      r.dataSnapshot?.admitted24h || 0,
      r.dataSnapshot?.discharged24h || 0,
    ]);

    autoTable(doc, {
      startY: 90,
      head: [['Division', 'District', 'Facility', 'Susp.', 'Conf.', 'Deaths', 'Adm.', 'Disch.']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229], textColor: 255, fontStyle: 'bold' },
      styles: { fontSize: 8 },
      columnStyles: {
        0: { cellWidth: 25 },
        1: { cellWidth: 25 },
        2: { cellWidth: 40 },
      },
    });

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));

    const excelData = reports.map((r: any) => ({
      Division: r.facility?.division,
      District: r.facility?.district,
      Facility: r.facility?.facilityName,
      'Suspected (24h)': r.dataSnapshot?.suspected24h,
      'Confirmed (24h)': r.dataSnapshot?.confirmed24h,
      'Suspected Deaths (24h)': r.dataSnapshot?.suspectedDeath24h,
      'Confirmed Deaths (24h)': r.dataSnapshot?.confirmedDeath24h,
      'Admitted (24h)': r.dataSnapshot?.admitted24h,
      'Discharged (24h)': r.dataSnapshot?.discharged24h,
      'Serum Sent (24h)': r.dataSnapshot?.serumSent24h,
    }));

    const excelBuffer = await writeXlsxFile(recordsToSheetData(excelData), {
      sheet: "Reports",
    }).toBuffer();

    const emailPromises = recipients.map((recipient: any) =>
      sendEmail(
        recipient.email,
        `Daily Measles Report - ${dateStr}`,
        `<p>Dear ${recipient.designation},</p>
        <p>Please find attached the daily measles outbreak monitoring report for ${dateStr}.</p>
        <h3>Summary:</h3>
        <ul>
          <li>Total Suspected Cases: ${totalSuspected}</li>
          <li>Total Confirmed Cases: ${totalConfirmed}</li>
          <li>Total Deaths: ${totalDeaths}</li>
          <li>Total Admitted: ${totalAdmitted}</li>
          <li>Total Discharged: ${totalDischarged}</li>
          <li>Facilities Reported: ${reports.length}</li>
        </ul>
        <p>Regards,<br/>Monitoring System</p>`,
        [
          { filename: `Measles_Daily_Report_${dateStr}.pdf`, content: pdfBuffer },
          { filename: `Measles_Daily_Report_${dateStr}.xlsx`, content: excelBuffer }
        ]
      )
    );

    await Promise.all(emailPromises);

    return NextResponse.json({ message: `Daily report sent to ${recipients.length} recipients.` });
  } catch (error) {
    console.error("Cron error:", error);
    return NextResponse.json({ error: "Failed to process daily report" }, { status: 500 });
  }
}