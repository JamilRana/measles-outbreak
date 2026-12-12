# API Documentation

## 1. Quick reference

- **Base URL:** `https://surveillance.dghs.gov.bd/`
- **API prefix:** `/api/v1`
- **Authentication:** None. These endpoints are publicly accessible; do not send access tokens or credentials.

All IDs and counts in the examples are illustrative. When integrating another environment, replace the base URL as needed and use the location endpoints and live API responses for current data.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/mis/press-release/measles` | Summary totals for one selected reporting mode and date range |
| GET | `/api/v1/mis/press-release/measles/detailed-analysis` | Location-wise current-reporting-day and cumulative analysis |
| GET | `/api/v1/mis/locations/divisions` | Division options |
| GET | `/api/v1/mis/locations/districts` | District and City Corporation options |
| GET | `/api/v1/mis/locations/upazillas` | Upazila and Thana options |

All endpoints use the HTTP `GET` method and do not require request bodies.

## 2. Location IDs and filters

Location query parameters use **EPI location database IDs**, not IDs from another location service or a reporting facility's address.

| Parameter | Type | Description |
|---|---|---|
| `division_id` | Positive integer | Division EPI ID |
| `district_id` | Positive integer | District **or City Corporation** EPI ID |
| `upazila_id` | Positive integer | Upazila **or Thana** EPI ID |

Omit a parameter to leave that filter unset. All location filters use `cases.patient_address`, including `city_corporation_id` for the district filter; they do not use the reporting facility's address.

Use the location endpoints to populate cascading dropdowns:

1. Load divisions.
2. Load districts with `?division_id={division_id}`.
3. Load Upazilas with `?district_id={district_id}`.

## 3. Measles summary

### Request

```http
GET /api/v1/mis/press-release/measles
```

### Query parameters

| Parameter | Required | Type/default | Description |
|---|---|---|---|
| `mode` | No | `live_today` (default) or `cumulative` | `live_today` defaults to the current Asia/Dhaka calendar day; `cumulative` defaults to all dates |
| `date_from` | No | ISO date `YYYY-MM-DD` | Inclusive event-range start |
| `date_to` | No | ISO date `YYYY-MM-DD` | Inclusive event-range end |
| `division_id` | No | Positive integer | Division filter |
| `district_id` | No | Positive integer | District or City Corporation filter |
| `upazila_id` | No | Positive integer | Upazila or Thana filter |

Explicit `date_from` and `date_to` values apply in either mode. Each event is counted independently in the selected range. When both dates are supplied, `date_from` must be on or before `date_to`.

### Example request

```bash
curl "https://surveillance.dghs.gov.bd/api/v1/mis/press-release/measles?mode=cumulative&division_id=6"
```

### Example response

```json
{
  "mode": "cumulative",
  "date_from": null,
  "date_to": null,
  "division_id": 6,
  "district_id": null,
  "upazila_id": null,
  "suspected_cases": {
    "case_total_count": 24,
    "death_total_count": 1
  },
  "confirmed_cases": {
    "case_total_count": 10,
    "death_total_count": 0
  },
  "admission": {
    "total_count": 34
  },
  "discharged": {
    "total_count": 1
  }
}
```

## 4. Location-wise detailed analysis

### Request

```http
GET /api/v1/mis/press-release/measles/detailed-analysis
```

This endpoint returns **both reporting periods in one response**:

- `last_24_hours`: The current **Asia/Dhaka reporting calendar day**, matching the summary endpoint's default `live_today` behaviour. This is not currently a rolling 24-hour timestamp window.
- `cumulative`: All dates.

### Query parameters

Only the optional `division_id`, `district_id`, and `upazila_id` filters described above are accepted. The detailed-analysis endpoint does not accept `mode`, `date_from`, or `date_to`, because it always returns both reporting periods.

### Drill-down behaviour

| Filters supplied | `level` | Rows returned |
|---|---|---|
| None | `division` | All divisions |
| `division_id` | `district` | Districts and City Corporations in that division |
| `district_id` (with or without division) | `upazila` | Upazilas and Thanas in that district |
| `upazila_id` | `upazila` | The selected Upazila or Thana only |

Locations with zero cases are included. Counts are mapped using patient-address location IDs. Cases that cannot be mapped to a row at the active drill-down level are not included in that row.

### Example request

```bash
curl "https://surveillance.dghs.gov.bd/api/v1/mis/press-release/measles/detailed-analysis?division_id=6"
```

### Example response

```json
{
  "level": "district",
  "division_id": 6,
  "district_id": null,
  "upazila_id": null,
  "last_24_hours_date": "2026-12-07",
  "rows": [
    {
      "location_id": 55,
      "location_name": "Barguna",
      "location_type": "district",
      "last_24_hours": {
        "suspected_cases": 2,
        "suspected_deaths": 0,
        "confirmed_cases": 1,
        "confirmed_deaths": 0,
        "total_cases": 3,
        "total_deaths": 0,
        "admissions": 3,
        "discharged": 0
      },
      "cumulative": {
        "suspected_cases": 24,
        "suspected_deaths": 1,
        "confirmed_cases": 10,
        "confirmed_deaths": 0,
        "total_cases": 34,
        "total_deaths": 1,
        "admissions": 34,
        "discharged": 1
      }
    }
  ]
}
```

### Response fields

| Field | Description |
|---|---|
| `level` | Active row level: `division`, `district`, or `upazila` |
| `last_24_hours_date` | Asia/Dhaka reporting date used for the `last_24_hours` counts |
| `rows[].location_id` | EPI ID of the row's location |
| `rows[].location_name` | Display name |
| `rows[].location_type` | `division`, `district`, `city_corporation`, or `upazila` |
| `suspected_cases` / `confirmed_cases` | Case notifications in the period, split by laboratory confirmation |
| `suspected_deaths` / `confirmed_deaths` | Deaths in the period, split using the case's confirmation status |
| `total_cases` | `suspected_cases + confirmed_cases` |
| `total_deaths` | `suspected_deaths + confirmed_deaths` |
| `admissions` | Admissions in the period; not split by confirmation |
| `discharged` | Discharges in the period; not split by confirmation |

## 5. Location endpoints

### Divisions

```http
GET /api/v1/mis/locations/divisions
```

Example response:

```json
[
  {
    "id": 6,
    "name": "Barishal"
  }
]
```

### Districts and City Corporations

```http
GET /api/v1/mis/locations/districts?division_id=6
```

`division_id` is optional. Omit it to return all districts and City Corporations.

Example response:

```json
[
  {
    "id": 55,
    "name": "Barguna",
    "is_city_corporation": false,
    "division_id": 6
  },
  {
    "id": 56,
    "name": "Example City Corporation",
    "is_city_corporation": true,
    "division_id": 6
  }
]
```

### Upazilas and Thanas

```http
GET /api/v1/mis/locations/upazillas?district_id=55
```

`district_id` is optional. Omit it to return all Upazilas and Thanas.

Example response:

```json
[
  {
    "id": 101,
    "name": "Example Upazila",
    "district_id": 55
  }
]
```

## 6. Counting rules

These rules apply to both summary and detailed-analysis responses:

- Only measles cases at `investigated` or a downstream workflow status are included.
- A case is **confirmed** when it has at least one validated laboratory result. Otherwise, it is **suspected**.
- Cases use `date_notified`, falling back to the `created_at` date.
- A death is identified by `outcome = died` or a non-null `date_of_death`.
- Deaths use `date_of_death`, falling back to the notification date.
- Admissions use `date_of_visit`.
- Discharges use `date_of_discharge`.
- Each event is counted in its own applicable date range. For example, a case notification and its discharge can fall in different reporting periods.

## 7. JavaScript integration example

```javascript
const baseUrl = "https://surveillance.dghs.gov.bd/";

async function getDetailedAnalysis({ divisionId, districtId, upazilaId } = {}) {
  const url = new URL(
    "/api/v1/mis/press-release/measles/detailed-analysis",
    baseUrl
  );

  const filters = {
    division_id: divisionId,
    district_id: districtId,
    upazila_id: upazilaId,
  };

  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, value);
    }
  }

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error(`MIS request failed with HTTP ${response.status}`);
  }

  return response.json();
}

const analysis = await getDetailedAnalysis({ divisionId: 6 });
console.log(analysis.level, analysis.rows);
```

For browser integrations on a different origin, the deployment's CORS allowed-origin configuration must include that origin.

## 8. Errors and validation

Invalid parameter types, non-positive location IDs, invalid dates, or `date_from > date_to` produce HTTP `422 Unprocessable Entity` with FastAPI validation details.

Example response:

```json
{
  "detail": [
    {
      "loc": ["query", "division_id"],
      "msg": "Input should be greater than 0",
      "type": "greater_than"
    }
  ]
}
```

Clients should check `response.ok` before parsing a successful payload and display the returned `detail` when available. Database or downstream failures can produce HTTP `500 Internal Server Error`.

## 9. Technical assistance

If you need clarification or further technical assistance with this API, please contact me directly.
