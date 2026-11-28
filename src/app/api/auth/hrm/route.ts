import { NextRequest } from "next/server";
import axios from "axios";
import { rateLimit, getClientIp } from "@/lib/rate-limit";

const HRM_BASE = "https://hrm.dghs.gov.bd/api/1.0";

export async function POST(req: NextRequest) {
  try {
    const apiToken = process.env.HRM_API_TOKEN;
    const clientId = process.env.HRM_CLIENT_ID ? parseInt(process.env.HRM_CLIENT_ID, 10) : NaN;
    if (!apiToken || Number.isNaN(clientId)) {
      console.error("HRM configuration missing: HRM_API_TOKEN or HRM_CLIENT_ID is not set.");
      return Response.json({ error: "HRM authentication is not configured" }, { status: 500 });
    }

    const clientIp = getClientIp(req);
    const rl = await rateLimit(`hrm-auth:${clientIp}`, { limit: 5, window: 300 });
    if (!rl.success) {
      return Response.json({ error: "Too many login attempts. Please try again in 5 minutes." }, { status: 429 });
    }

    const { username, password } = await req.json();

    // Step 1: Get access token
    const signinRes = await axios.post(
      `${HRM_BASE}/sso/signin`,
      `email=${encodeURIComponent(username)}&password=${encodeURIComponent(
        password
      )}`,
      {
        headers: {
          "X-Auth-Token": apiToken,
          "client-id": clientId,
          "Content-Type": "application/x-www-form-urlencoded",
        },
      }
    );

    const { access_token } = signinRes.data;
    if (!access_token) throw new Error("No access token");

    // Step 2: Get user info
    const userRes = await axios.get(`${HRM_BASE}/sso/token/${access_token}`, {
      headers: { "X-Auth-Token": apiToken, "client-id": clientId },
    });

    const { email, facility_id } = userRes.data;
    if (!email || !facility_id) throw new Error("Missing user data");

    // Step 3: Get facility info
    const facilityRes = await axios.get(
      `${HRM_BASE}/facilities/${facility_id}`,
      { headers: { "X-Auth-Token": apiToken, "client-id": clientId } }
    );
    const facilityData = facilityRes.data.data;

    return Response.json({
      email,
      facilityName: facilityData.name,
      facilityCode: facilityData.code,
      facilityType: facilityData.facility_type_name,
      division: facilityData.division_name,
      district: facilityData.district_name,
      upazila: facilityData.upazila_name,
    });
  } catch (error: any) {
    console.error("HRM Login Error:", error.message || "Authentication failed");
    return Response.json({ error: "Invalid credentials" }, { status: 401 });
  }
}
