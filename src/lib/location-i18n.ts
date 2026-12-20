export const LOCATION_BN_MAP: Record<string, string> = {
  // Divisions
  "Barisal": "বরিশাল",
  "Barishal": "বরিশাল",
  "Chattogram": "চট্টগ্রাম",
  "Chittagong": "চট্টগ্রাম",
  "Dhaka": "ঢাকা",
  "Khulna": "খুলনা",
  "Mymensingh": "ময়মনসিংহ",
  "Rajshahi": "রাজশাহী",
  "Rangpur": "রংপুর",
  "Sylhet": "সিলেট",

  // Districts
  "Barguna": "বরগুনা",
  "Bhola": "ভোলা",
  "Jhalakathi": "ঝালকাঠি",
  "Jhalokathi": "ঝালকাঠি",
  "Patuakhali": "পটুয়াখালী",
  "Pirojpur": "পিরোজপুর",
  "Bandarban": "বান্দরবান",
  "Brahmanbaria": "ব্রাহ্মণবাড়িয়া",
  "Chandpur": "চাঁদপুর",
  "Cox's Bazar": "কক্সবাজার",
  "Cumilla": "কুমিল্লা",
  "Comilla": "কুমিল্লা",
  "Feni": "ফেনী",
  "Khagrachhari": "খাগড়াছড়ি",
  "Lakshmipur": "লক্ষ্মীপুর",
  "Noakhali": "নোয়াখালী",
  "Rangamati": "রাঙ্গামাটি",
  "Faridpur": "ফরিদপুর",
  "Gazipur": "গাজীপুর",
  "Gopalganj": "গোপালগঞ্জ",
  "Kishoreganj": "কিশোরগঞ্জ",
  "Madaripur": "মাদারীপুর",
  "Manikganj": "মানিকগঞ্জ",
  "Munshiganj": "মুন্সীগঞ্জ",
  "Narayanganj": "নারায়ণগঞ্জ",
  "Narsingdi": "নরসিংদী",
  "Rajbari": "রাজবাড়ী",
  "Shariatpur": "শরীয়তপুর",
  "Tangail": "টাঙ্গাইল",
  "Bagerhat": "বাগেরহাট",
  "Chuadanga": "চুয়াডাঙ্গা",
  "Jashore": "যশোর",
  "Jessore": "যশোর",
  "Jhenaidah": "ঝিনাইদহ",
  "Kushtia": "কুষ্টিয়া",
  "Magura": "মাগুরা",
  "Meherpur": "মেহেরপুর",
  "Narail": "নড়াইল",
  "Satkhira": "সাতক্ষীরা",
  "Jamalpur": "জামালপুর",
  "Netrokona": "নেত্রকোনা",
  "Sherpur": "শেরপুর",
  "Bogura": "বগুড়া",
  "Bogra": "বগুড়া",
  "Chapainawabganj": "চাঁপাইনবাবগঞ্জ",
  "Joypurhat": "জয়পুরহাট",
  "Naogaon": "নওগাঁ",
  "Natore": "নাটোর",
  "Pabna": "পাবনা",
  "Sirajganj": "সিরাজগঞ্জ",
  "Dinajpur": "দিনাজপুর",
  "Gaibandha": "গাইবান্ধা",
  "Kurigram": "কুড়িগ্রাম",
  "Lalmonirhat": "লালমনিরহাট",
  "Nilphamari": "নীলফামারী",
  "Panchagarh": "পঞ্চগড়",
  "Thakurgaon": "ঠাকুরগাঁও",
  "Habiganj": "হবিগঞ্জ",
  "Moulvibazar": "মৌলভীবাজার",
  "Maulvibazar": "মৌলভীবাজার",
  "Sunamganj": "সুনামগঞ্জ",
};

const NORMALIZED_LOCATION_BN: Record<string, string> = Object.entries(LOCATION_BN_MAP).reduce(
  (acc, [k, v]) => {
    acc[k.toLowerCase().trim()] = v;
    return acc;
  },
  {} as Record<string, string>
);

export function translateLocationName(name: string, lang = "bn"): string {
  if (!name) return "";
  if (lang.toLowerCase().startsWith("bn")) {
    return NORMALIZED_LOCATION_BN[name.toLowerCase().trim()] || name;
  }
  return name;
}
