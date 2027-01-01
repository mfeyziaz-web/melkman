export type DivarDealType = "sale" | "rent" | "mortgage" | "participation" | "pre_sale";
export type DivarPropertyType = "apartment" | "house" | "land" | "commercial" | "office" | "industrial" | "other";

export interface DivarSearchQuery {
  city?: string;
  district?: string;
  dealType?: DivarDealType;
  propertyType?: DivarPropertyType;
  minAreaSqm?: number;
  maxAreaSqm?: number;
  limit?: number;
}

export interface DivarListingSummary {
  provider: "divar";
  token: string;
  title: string;
  city: string;
  district: string | null;
  dealType: DivarDealType;
  propertyType: DivarPropertyType;
  areaSqm: number | null;
  priceTotalIrr: number | null;
  mortgageIrr: number | null;
  rentMonthlyIrr: number | null;
  publishedAt: string | null;
  url: string | null;
}

export interface DivarListingDetail extends DivarListingSummary {
  description: string | null;
  imageUrls: string[];
}

export interface DivarProviderCapabilities {
  mode: "fixture" | "read_only" | "authorized";
  search: boolean;
  getListing: boolean;
  createListing: false;
  editListing: false;
  deleteListing: false;
  sendMessage: false;
}

export interface DivarProvider {
  readonly id: string;
  readonly capabilities: DivarProviderCapabilities;
  searchListings(query: DivarSearchQuery): Promise<DivarListingSummary[]>;
  getListing(token: string): Promise<DivarListingDetail | null>;
}

export function validateDivarSearchQuery(query: DivarSearchQuery): string | null {
  if (query.city !== undefined && (!query.city.trim() || query.city.length > 100)) return "شهر جست‌وجو معتبر نیست.";
  if (query.district !== undefined && (!query.district.trim() || query.district.length > 100)) return "محلهٔ جست‌وجو معتبر نیست.";
  for (const value of [query.minAreaSqm, query.maxAreaSqm]) {
    if (value !== undefined && (!Number.isFinite(value) || value <= 0 || value > 1_000_000)) return "متراژ جست‌وجو معتبر نیست.";
  }
  if (query.minAreaSqm !== undefined && query.maxAreaSqm !== undefined && query.minAreaSqm > query.maxAreaSqm) {
    return "حداقل متراژ نمی‌تواند از حداکثر متراژ بیشتر باشد.";
  }
  if (query.limit !== undefined && (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 50)) return "تعداد نتایج باید بین ۱ تا ۵۰ باشد.";
  return null;
}
