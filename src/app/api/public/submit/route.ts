import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBdTime, getBdDateString } from "@/lib/timezone";
import { getActiveWindow } from "@/lib/submission-window";
import { rebuildSnapshot } from "@/lib/snapshot";
import { ReportStatus } from "@prisma/client";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { validateForm, validateEpidemiologicalData, AnomalyFlag } from "@/lib/validation-engine";
import { rateLimit, LIMIT_PROFILES, getClientIp } from "@/lib/rate-limit";
import { invalidateOutbreakCaches } from "@/lib/redis";

async function getSettings() {
  const settings = await prisma.settings.findFirst();
  return {
    defaultOutbreakId: settings?.defaultOutbreakId,
  };
}

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const rl = await rateLimit(`submit:${clientIp}`, LIMIT_PROFILES.SUBMIT);
    if (!rl.success) {
      return NextResponse.json({ error: "Too many submission attempts. Please slow down." }, { status: 429 });
    }

    const { searchParams } = new URL(request.url);
    const existingId = searchParams.get("existingId");

    const body = await request.json();
    const { 
      facilityId,
      facilityCode,
      outbreakId,
      dynamicFields,
      reportingDate,
      anomalyOverride,
      remarks,
      isNilReport
    } = body;

    const settings = await getSettings();
    const targetOutbreakId = outbreakId || settings.defaultOutbreakId;

    if (!targetOutbreakId) {
      return NextResponse.json({ error: "No active outbreak selected" }, { status: 400 });
    }

    const reportDate = reportingDate ? new Date(reportingDate) : getBdTime();

    // 1. Resolve Facility
    let facility;
    if (facilityId) {
      facility = await prisma.facility.findUnique({ where: { id: facilityId } });
    } else if (facilityCode) {
      facility = await prisma.facility.findUnique({ where: { facilityCode } });
    }

    if (!facility || !facility.isActive) {
      return NextResponse.json({ error: "Invalid or inactive facility" }, { status: 400 });
    }

    if (
      facility.reportingSource === "INDIVIDUAL_API" &&
      (!facility.migratedAt || reportDate >= facility.migratedAt)
    ) {
      return NextResponse.json(
        {
          error:
            "This facility has been migrated to the Individual Surveillance System and is no longer required to submit daily aggregate reports.",
        },
        { status: 403 }
      );
    }

    // 2. Validation: Submission Window Check - simplified check
    const outbreak = await prisma.outbreak.findUnique({
      where: { id: targetOutbreakId },
      select: {
        allowBacklogReporting: true,
        backlogStartDate: true,
        backlogEndDate: true,
        cutoffHour: true,
        cutoffMinute: true,
      }
    });

    const today = getBdDateString();
    const reportDateStr = reportDate.toISOString().split('T')[0];
    let windowOpen = false;
    let windowType = 'FALLBACK';

    const session = await getServerSession(authOptions);
    const isAdmin = session?.user?.role === "ADMIN" || session?.user?.role === "EDITOR";
    const now = getBdTime();
    if (isAdmin) {
      windowOpen = true;
      windowType = 'ADMIN_OVERRIDE';
    } else if (reportDateStr === today) {
      if (outbreak) {
        const cutoff = new Date(now);
        cutoff.setHours(outbreak.cutoffHour, outbreak.cutoffMinute, 0, 0);
        if (now <= cutoff) {
          windowOpen = true;
          windowType = 'FALLBACK';
        }
      }
    } else if (outbreak?.allowBacklogReporting) {
      const start = outbreak.backlogStartDate;
      const end = outbreak.backlogEndDate;
      if ((!start || reportDate >= start) && (!end || reportDate <= end)) {
        windowOpen = true;
        windowType = 'BACKLOG';
      }
    }

    if (!windowOpen) {
      return NextResponse.json({ 
        error: "Submission window is closed for this period",
        mode: "VIEW"
      }, { status: 403 });
    }

    // 3. Server-side field validation and Epidemiological Cross-Validation
    let valuesByKey: Record<string, string> = {};
    let epiValidation: ReturnType<typeof validateEpidemiologicalData> | null = null;

    if (dynamicFields && typeof dynamicFields === 'object') {
      const formFields = await prisma.formField.findMany({
        where: { outbreakId: targetOutbreakId },
        orderBy: { sortOrder: 'asc' },
      });

      for (const field of formFields) {
        const raw = (dynamicFields as Record<string, string>)[field.id];
        if (raw !== undefined) valuesByKey[field.fieldKey] = String(raw);
      }

      const validationResults = validateForm(
        formFields.map(f => ({
          fieldKey: f.fieldKey,
          label: f.label,
          isRequired: f.isRequired,
          validationRules: Array.isArray(f.validationRules) ? (f.validationRules as any[]) : [],
        })),
        valuesByKey
      );

      // Epidemiological checks (active census, confirmed <= suspected, hybrid outlier threshold)
      epiValidation = validateEpidemiologicalData(valuesByKey);

      const blockingErrors = [
        ...validationResults.filter(r => r.severity === 'error'),
        ...epiValidation.errors
      ];

      if (blockingErrors.length > 0) {
        return NextResponse.json({
          error: 'Validation failed',
          validationErrors: blockingErrors,
        }, { status: 422 });
      }

      // Check hybrid anomaly threshold: If outliers detected and not overridden, prompt client
      if (epiValidation.anomalies.length > 0 && !anomalyOverride) {
        return NextResponse.json({
          error: 'Epidemiological outlier detected. Outlier confirmation & remarks required.',
          anomalies: epiValidation.anomalies,
          requiresOverride: true,
        }, { status: 422 });
      }

      // Enforce mandatory remarks when anomaly is overridden
      if (anomalyOverride) {
        if (!remarks || typeof remarks !== 'string' || remarks.trim().length < 5) {
          return NextResponse.json({
            error: 'Anomaly override requires mandatory clinical remarks / justification (minimum 5 characters).',
            requiresRemarks: true,
          }, { status: 422 });
        }
      }
    }

    // 4. Handle Updates if existingId or Duplicate Found
    if (existingId) {
       // ... existingId logic moved to modern Report logic below if needed
    }

    const existingModern = await prisma.report.findFirst({
      where: {
        facilityId: facility.id,
        outbreakId: targetOutbreakId,
        periodStart: reportDate
      }
    });

    if (existingModern) {
      if (existingModern.isLocked || existingModern.status === "PUBLISHED") {
        return NextResponse.json({ error: "Published report is frozen and cannot be modified", mode: "VIEW" }, { status: 403 });
      }
      return NextResponse.json({ 
        error: "Report already exists",
        existingId: existingModern.id,
        mode: "EDIT"
      });
    }

    const effectiveNil = Boolean(isNilReport || (epiValidation && epiValidation.isNilReport));

    // 4. Create Modern Report
    const report = await prisma.$transaction(async (tx) => {
      const newReport = await tx.report.create({
        data: {
          periodStart: reportDate,
          periodEnd: reportDate,
          facilityId: facility.id,
          userId: session?.user?.id || "public-submission",
          outbreakId: targetOutbreakId,
          status: ReportStatus.SUBMITTED,
        }
      });

      if (dynamicFields && typeof dynamicFields === 'object') {
        const fieldValuesData = Object.entries(dynamicFields).map(([formFieldId, value]) => ({
          reportId: newReport.id,
          formFieldId: formFieldId,
          value: String(value),
        }));

        if (fieldValuesData.length > 0) {
          await tx.reportFieldValue.createMany({ data: fieldValuesData });
        }
      }

      // Populate snapshot
      const snapshot = await rebuildSnapshot(newReport.id, tx);
      snapshot.is_nil_report = effectiveNil;
      snapshot.anomaly_override = Boolean(anomalyOverride);
      if (remarks) snapshot.remarks = remarks.trim();

      const updated = await tx.report.update({
        where: { id: newReport.id },
        data: { dataSnapshot: snapshot as any }
      });

      // Audit trail for anomaly override
      if (anomalyOverride) {
        await tx.auditLog.create({
          data: {
            userId: session?.user?.id || "public-submission",
            action: "ANOMALY_OVERRIDE",
            entityType: "Report",
            entityId: newReport.id,
            details: {
              facilityCode: facility.facilityCode,
              facilityName: facility.facilityName,
              reportingDate: reportDateStr,
              anomalies: epiValidation?.anomalies || [],
              remarks: remarks ? remarks.trim() : "",
              userEmail: session?.user?.email || "anonymous",
            } as any,
            ipAddress: clientIp,
          }
        });
      }

      return updated;
    }, {
      timeout: 15000 // Increase timeout to 15s to handle rebuildSnapshot complexity
    });

    // Realtime cache invalidation on report creation
    await invalidateOutbreakCaches(targetOutbreakId);

    return NextResponse.json({ success: true, id: report.id, message: "Report submitted", mode: "CREATE" });
  } catch (error) {
    console.error("Public submit error:", error);
    return NextResponse.json({ error: "Failed to submit report" }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const body = await request.json();
    const { reportId, dynamicFields, anomalyOverride, remarks, isNilReport } = body;

    if (!reportId) {
      return NextResponse.json({ error: "Missing report ID" }, { status: 400 });
    }

    const existing = await prisma.report.findUnique({
      where: { id: reportId },
      include: { facility: true }
    });
    if (!existing) {
       return NextResponse.json({ error: "Report not found" }, { status: 404 });
    }

    const session = await getServerSession(authOptions);
    const isAdmin = session?.user?.role === "ADMIN" || session?.user?.role === "EDITOR";

    if ((existing.isLocked || existing.status === "PUBLISHED") && !isAdmin) {
      return NextResponse.json({ error: "Published report is frozen and cannot be edited", mode: "VIEW" }, { status: 403 });
    }

    const now = getBdTime();
    const today = getBdDateString();
    const reportDateStr = existing.periodStart.toISOString().split('T')[0];
    
    let windowOpen = false;

    if (isAdmin) {
      windowOpen = true;
    } else if (reportDateStr === today) {
      const outbreak = await prisma.outbreak.findUnique({
        where: { id: existing.outbreakId },
        select: { cutoffHour: true, cutoffMinute: true }
      });
      if (outbreak) {
        const cutoff = new Date(now);
        cutoff.setHours(outbreak.cutoffHour, outbreak.cutoffMinute, 0, 0);
        if (now <= cutoff) windowOpen = true;
      }
    } else {
      // Check backlog for past dates
      const outbreak = await prisma.outbreak.findUnique({
        where: { id: existing.outbreakId },
        select: { allowBacklogReporting: true, backlogStartDate: true, backlogEndDate: true }
      });
      if (outbreak?.allowBacklogReporting) {
        const start = outbreak.backlogStartDate;
        const end = outbreak.backlogEndDate;
        if ((!start || existing.periodStart >= start) && (!end || existing.periodStart <= end)) {
          windowOpen = true;
        }
      }
    }

    if (!windowOpen) {
      return NextResponse.json({ error: "Reporting window is closed for this record", mode: "VIEW" }, { status: 403 });
    }

    // Server-side field validation and Epidemiological Cross-Validation
    let valuesByKey: Record<string, string> = {};
    let epiValidation: ReturnType<typeof validateEpidemiologicalData> | null = null;

    if (dynamicFields && typeof dynamicFields === 'object') {
      const formFields = await prisma.formField.findMany({
        where: { outbreakId: existing.outbreakId },
        orderBy: { sortOrder: 'asc' },
      });

      for (const field of formFields) {
        const raw = (dynamicFields as Record<string, string>)[field.id];
        if (raw !== undefined) valuesByKey[field.fieldKey] = String(raw);
      }

      const validationResults = validateForm(
        formFields.map(f => ({
          fieldKey: f.fieldKey,
          label: f.label,
          isRequired: f.isRequired,
          validationRules: Array.isArray(f.validationRules) ? (f.validationRules as any[]) : [],
        })),
        valuesByKey
      );

      epiValidation = validateEpidemiologicalData(valuesByKey);

      const blockingErrors = [
        ...validationResults.filter(r => r.severity === 'error'),
        ...epiValidation.errors
      ];

      if (blockingErrors.length > 0) {
        return NextResponse.json({
          error: 'Validation failed',
          validationErrors: blockingErrors,
        }, { status: 422 });
      }

      if (epiValidation.anomalies.length > 0 && !anomalyOverride) {
        return NextResponse.json({
          error: 'Epidemiological outlier detected. Outlier confirmation & remarks required.',
          anomalies: epiValidation.anomalies,
          requiresOverride: true,
        }, { status: 422 });
      }

      if (anomalyOverride) {
        if (!remarks || typeof remarks !== 'string' || remarks.trim().length < 5) {
          return NextResponse.json({
            error: 'Anomaly override requires mandatory clinical remarks / justification (minimum 5 characters).',
            requiresRemarks: true,
          }, { status: 422 });
        }
      }
    }

    const effectiveNil = Boolean(isNilReport || (epiValidation && epiValidation.isNilReport));

    const report = await prisma.$transaction(async (tx) => {
      // Optimized: Batch update values using delete/create instead of serial upserts
      if (dynamicFields && typeof dynamicFields === 'object') {
        // 1. Remove existing values for this report
        await tx.reportFieldValue.deleteMany({
          where: { reportId }
        });

        // 2. Insert new values
        const fieldValuesData = Object.entries(dynamicFields).map(([formFieldId, value]) => ({
          reportId,
          formFieldId: formFieldId,
          value: String(value),
        }));

        if (fieldValuesData.length > 0) {
          await tx.reportFieldValue.createMany({ data: fieldValuesData });
        }
      }

      // Rebuild snapshot
      const snapshot = await rebuildSnapshot(reportId, tx);
      snapshot.is_nil_report = effectiveNil;
      snapshot.anomaly_override = Boolean(anomalyOverride);
      if (remarks) snapshot.remarks = remarks.trim();

      const updatedReport = await tx.report.update({
        where: { id: reportId },
        data: { dataSnapshot: snapshot as any }
      });

      if (anomalyOverride) {
        await tx.auditLog.create({
          data: {
            userId: session?.user?.id || existing.userId || "public-submission",
            action: "ANOMALY_OVERRIDE",
            entityType: "Report",
            entityId: reportId,
            details: {
              facilityCode: existing.facility?.facilityCode,
              facilityName: existing.facility?.facilityName,
              reportingDate: reportDateStr,
              anomalies: epiValidation?.anomalies || [],
              remarks: remarks ? remarks.trim() : "",
              userEmail: session?.user?.email || "anonymous",
            } as any,
            ipAddress: clientIp,
          }
        });
      }

      return updatedReport;
    }, {
      timeout: 15000 // Increase timeout to 15s
    });

    // Realtime cache invalidation on report update
    await invalidateOutbreakCaches(existing.outbreakId);

    return NextResponse.json({ success: true, id: report.id, message: "Report updated", mode: "EDIT" });
  } catch (error) {
    console.error("Public update error:", error);
    return NextResponse.json({ error: "Failed to update report" }, { status: 500 });
  }
}


