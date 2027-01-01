import type { DivarProvider, DivarSearchQuery, DivarListingSummary, DivarListingDetail } from "./types.ts";
import { validateDivarSearchQuery } from "./types.ts";

/**
 * Stable boundary for Divar integrations.
 * Production providers must be explicitly supplied by the caller; this module
 * never performs network requests, reads credentials, or mutates Divar listings.
 */
export function createDivarIntegration(provider: DivarProvider) {
  return {
    capabilities: provider.capabilities,
    async search(query: DivarSearchQuery): Promise<DivarListingSummary[]> {
      const invalid = validateDivarSearchQuery(query);
      if (invalid) throw new TypeError(invalid);
      return provider.searchListings({ ...query, limit: query.limit ?? 20 });
    },
    async get(token: string): Promise<DivarListingDetail | null> {
      if (typeof token !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(token)) {
        throw new TypeError("شناسهٔ آگهی معتبر نیست.");
      }
      return provider.getListing(token);
    }
  };
}
