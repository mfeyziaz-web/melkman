import type { DivarProvider, DivarListingDetail, DivarListingSummary, DivarSearchQuery } from "./types.ts";

const fixtures: DivarListingDetail[] = [
  {
    provider: "divar", token: "fixture-tehran-apartment-001",
    title: "نمونهٔ آپارتمان دوخوابه در تهران", city: "تهران", district: "یوسف‌آباد",
    dealType: "sale", propertyType: "apartment", areaSqm: 85,
    priceTotalIrr: 12_500_000_000, mortgageIrr: null, rentMonthlyIrr: null,
    publishedAt: "2026-12-01T10:00:00.000Z", url: null,
    description: "دادهٔ آزمایشی ساختگی؛ آگهی واقعی نیست.", imageUrls: []
  },
  {
    provider: "divar", token: "fixture-tehran-rent-002",
    title: "نمونهٔ واحد اجاره‌ای در تهران", city: "تهران", district: "تهران‌پارس",
    dealType: "rent", propertyType: "apartment", areaSqm: 72,
    priceTotalIrr: null, mortgageIrr: 300_000_000, rentMonthlyIrr: 18_000_000,
    publishedAt: "2026-12-02T10:00:00.000Z", url: null,
    description: "دادهٔ آزمایشی ساختگی؛ آگهی واقعی نیست.", imageUrls: []
  }
];

function summary(item: DivarListingDetail): DivarListingSummary {
  const { description: _description, imageUrls: _imageUrls, ...result } = item;
  return result;
}

export const fixtureDivarProvider: DivarProvider = {
  id: "divar-fixtures",
  capabilities: {
    mode: "fixture", search: true, getListing: true,
    createListing: false, editListing: false, deleteListing: false, sendMessage: false
  },
  async searchListings(query: DivarSearchQuery): Promise<DivarListingSummary[]> {
    return fixtures.filter(item =>
      (!query.city || item.city === query.city) &&
      (!query.district || item.district === query.district) &&
      (!query.dealType || item.dealType === query.dealType) &&
      (!query.propertyType || item.propertyType === query.propertyType) &&
      (query.minAreaSqm === undefined || (item.areaSqm !== null && item.areaSqm >= query.minAreaSqm)) &&
      (query.maxAreaSqm === undefined || (item.areaSqm !== null && item.areaSqm <= query.maxAreaSqm))
    ).slice(0, query.limit ?? 20).map(summary);
  },
  async getListing(token: string): Promise<DivarListingDetail | null> {
    return fixtures.find(item => item.token === token) ?? null;
  }
};
