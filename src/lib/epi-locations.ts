/**
 * Canonical mapping between DGHS EPI Location IDs/names (Location/Divisions.csv &
 * Location/Districts.csv) and the canonical division/district names used in this
 * application (src/lib/bd-districts.ts & Facility table).
 *
 * City Corporations are rolled up under their parent district.
 */

export const EPI_DIVISION_ID_BY_CANONICAL: Record<string, number> = {
  Dhaka: 1,
  Chattogram: 2,
  Rajshahi: 3,
  Rangpur: 4,
  Khulna: 5,
  Barisal: 6,
  Sylhet: 7,
  Mymensingh: 8,
};

export const CANONICAL_DIVISION_BY_EPI_ID: Record<number, string> = {
  1: "Dhaka",
  2: "Chattogram",
  3: "Rajshahi",
  4: "Rangpur",
  5: "Khulna",
  6: "Barisal",
  7: "Sylhet",
  8: "Mymensingh",
};

export const EPI_DISTRICT_NAME_TO_CANONICAL: Record<string, string> = {
  // Spelling normalizations between EPI CSVs and bd-districts.ts
  Barishal: "Barisal",
  Jhalokathi: "Jhalakathi",
  Maulvibazar: "Moulvibazar",

  // City Corporations -> Parent District
  "Dhaka North City Corporation (DNCC)": "Dhaka",
  "Dhaka South City Corporation (DSCC)": "Dhaka",
  "Barishal City Corporation": "Barisal",
  "Chattogram City Corporation": "Chattogram",
  "Cumilla City Corporation": "Cumilla",
  "Gazipur City Corporation": "Gazipur",
  "Narayanganj City Corporation": "Narayanganj",
  "Khulna City Corporation": "Khulna",
  "Rajshahi City Corporation": "Rajshahi",
  "Rangpur City Corporation": "Rangpur",
  "Sylhet City Corporation": "Sylhet",
  "Mymensingh City Corporation": "Mymensingh",
};

export const EPI_CITY_CORP_PARENT_BY_ID: Record<
  number,
  { division: string; district: string; epiLocationName: string }
> = {
  65: { division: "Dhaka", district: "Dhaka", epiLocationName: "Dhaka North City Corporation (DNCC)" },
  66: { division: "Dhaka", district: "Dhaka", epiLocationName: "Dhaka South City Corporation (DSCC)" },
  67: { division: "Barisal", district: "Barisal", epiLocationName: "Barishal City Corporation" },
  68: { division: "Chattogram", district: "Chattogram", epiLocationName: "Chattogram City Corporation" },
  69: { division: "Chattogram", district: "Cumilla", epiLocationName: "Cumilla City Corporation" },
  70: { division: "Dhaka", district: "Gazipur", epiLocationName: "Gazipur City Corporation" },
  71: { division: "Dhaka", district: "Narayanganj", epiLocationName: "Narayanganj City Corporation" },
  72: { division: "Khulna", district: "Khulna", epiLocationName: "Khulna City Corporation" },
  73: { division: "Rajshahi", district: "Rajshahi", epiLocationName: "Rajshahi City Corporation" },
  74: { division: "Rangpur", district: "Rangpur", epiLocationName: "Rangpur City Corporation" },
  75: { division: "Sylhet", district: "Sylhet", epiLocationName: "Sylhet City Corporation" },
  76: { division: "Mymensingh", district: "Mymensingh", epiLocationName: "Mymensingh City Corporation" },
};

export function toCanonicalDistrictName(epiLocationName: string, epiDistrictId?: number): string {
  if (epiDistrictId && EPI_CITY_CORP_PARENT_BY_ID[epiDistrictId]) {
    return EPI_CITY_CORP_PARENT_BY_ID[epiDistrictId].district;
  }
  const trimmed = epiLocationName.trim();
  return EPI_DISTRICT_NAME_TO_CANONICAL[trimmed] || trimmed;
}

export function toCanonicalDivisionName(epiDivisionName: string): string {
  const trimmed = epiDivisionName.trim();
  if (trimmed === "Barishal") return "Barisal";
  return trimmed;
}

export interface BatchDistrictSeed {
  epiDistrictId: number;
  epiLocationName: string;
  isCityCorporation: boolean;
  division: string;
  district: string;
}

/**
 * Batch 1: 13 districts removed from aggregate reporting (effective 2026-12-12)
 * plus the 3 City Corporations located within those districts.
 */
export const BATCH_1_CUTOVER_DATE = "2026-12-12";

export const BATCH_1_MIGRATED_DISTRICTS: BatchDistrictSeed[] = [
  { epiDistrictId: 5, epiLocationName: "Jamalpur", isCityCorporation: false, division: "Mymensingh", district: "Jamalpur" },
  { epiDistrictId: 16, epiLocationName: "Sherpur", isCityCorporation: false, division: "Mymensingh", district: "Sherpur" },
  { epiDistrictId: 26, epiLocationName: "Lakshmipur", isCityCorporation: false, division: "Chattogram", district: "Lakshmipur" },
  { epiDistrictId: 28, epiLocationName: "Rangamati", isCityCorporation: false, division: "Chattogram", district: "Rangamati" },
  { epiDistrictId: 30, epiLocationName: "Chapainawabganj", isCityCorporation: false, division: "Rajshahi", district: "Chapainawabganj" },
  { epiDistrictId: 31, epiLocationName: "Dinajpur", isCityCorporation: false, division: "Rangpur", district: "Dinajpur" },
  { epiDistrictId: 39, epiLocationName: "Pabna", isCityCorporation: false, division: "Rajshahi", district: "Pabna" },
  { epiDistrictId: 41, epiLocationName: "Rajshahi", isCityCorporation: false, division: "Rajshahi", district: "Rajshahi" },
  { epiDistrictId: 73, epiLocationName: "Rajshahi City Corporation", isCityCorporation: true, division: "Rajshahi", district: "Rajshahi" },
  { epiDistrictId: 42, epiLocationName: "Rangpur", isCityCorporation: false, division: "Rangpur", district: "Rangpur" },
  { epiDistrictId: 74, epiLocationName: "Rangpur City Corporation", isCityCorporation: true, division: "Rangpur", district: "Rangpur" },
  { epiDistrictId: 49, epiLocationName: "Khulna", isCityCorporation: false, division: "Khulna", district: "Khulna" },
  { epiDistrictId: 72, epiLocationName: "Khulna City Corporation", isCityCorporation: true, division: "Khulna", district: "Khulna" },
  { epiDistrictId: 61, epiLocationName: "Habiganj", isCityCorporation: false, division: "Sylhet", district: "Habiganj" },
  { epiDistrictId: 62, epiLocationName: "Maulvibazar", isCityCorporation: false, division: "Sylhet", district: "Moulvibazar" },
  { epiDistrictId: 63, epiLocationName: "Sunamganj", isCityCorporation: false, division: "Sylhet", district: "Sunamganj" },
];

export const BATCH_1_CANONICAL_DISTRICTS: string[] = Array.from(
  new Set(BATCH_1_MIGRATED_DISTRICTS.map((d) => d.district))
);
