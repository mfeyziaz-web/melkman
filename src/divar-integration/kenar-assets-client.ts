import type { DivarSubmitSchema } from "./submit-schema.ts";

export interface KenarAssetOption {
  slug: string;
  display: string;
}

export interface KenarAssetsClientOptions {
  /** Inject the runtime fetch implementation; tests use a deterministic fake. */
  fetcher?: typeof fetch;
  /** Supply approved authentication headers at call time; this client never stores credentials. */
  headers?: () => HeadersInit | Promise<HeadersInit>;
  baseUrl?: string;
  timeoutMs?: number;
}

export class KenarAssetsApiError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "KenarAssetsApiError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOptions(payload: unknown, key: "categories" | "cities"): KenarAssetOption[] {
  if (!isRecord(payload) || !Array.isArray(payload[key])) {
    throw new KenarAssetsApiError(`پاسخ فهرست ${key} ساختار معتبر ندارد.`);
  }
  return payload[key].map((item, index) => {
    if (!isRecord(item) || typeof item.slug !== "string" || !item.slug.trim() ||
        typeof item.display !== "string" || !item.display.trim()) {
      throw new KenarAssetsApiError(`گزینهٔ شمارهٔ ${index + 1} در پاسخ ${key} معتبر نیست.`);
    }
    return { slug: item.slug, display: item.display };
  });
}

function isSubmitSchema(value: unknown): value is DivarSubmitSchema {
  return isRecord(value) && isRecord(value.properties);
}

export function createKenarAssetsClient(options: KenarAssetsClientOptions = {}) {
  const fetcher = options.fetcher ?? fetch;
  const baseUrl = (options.baseUrl ?? "https://open-api.divar.ir").replace(/\/$/, "");
  if (baseUrl !== "https://open-api.divar.ir") {
    throw new TypeError("آدرس سرویس کنار باید دامنهٔ رسمی open-api.divar.ir باشد.");
  }
  const timeoutMs = options.timeoutMs ?? 8_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new TypeError("مهلت درخواست معتبر نیست.");
  }

  async function getJson(path: string): Promise<unknown> {
    const suppliedHeaders = await options.headers?.();
    const headers = new Headers(suppliedHeaders);
    headers.set("accept", "application/json");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetcher(`${baseUrl}${path}`, {
        method: "GET",
        headers,
        signal: controller.signal,
        redirect: "error"
      });
      if (!response.ok) {
        throw new KenarAssetsApiError(`درخواست کنار ناموفق بود (HTTP ${response.status}).`, response.status);
      }
      try {
        return await response.json() as unknown;
      } catch {
        throw new KenarAssetsApiError("پاسخ کنار JSON معتبر نیست.", response.status);
      }
    } catch (error) {
      if (error instanceof KenarAssetsApiError) throw error;
      if (controller.signal.aborted) throw new KenarAssetsApiError("مهلت دریافت پاسخ کنار تمام شد.");
      throw new KenarAssetsApiError("ارتباط با API کنار برقرار نشد.");
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    async listCategories(): Promise<KenarAssetOption[]> {
      return parseOptions(await getJson("/v1/open-platform/assets/category"), "categories");
    },
    async listCities(): Promise<KenarAssetOption[]> {
      return parseOptions(await getJson("/v1/open-platform/assets/city"), "cities");
    },
    async getSubmitSchema(categorySlug: string): Promise<DivarSubmitSchema> {
      if (typeof categorySlug !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(categorySlug)) {
        throw new TypeError("شناسهٔ دسته‌بندی دیوار معتبر نیست.");
      }
      const payload = await getJson(`/v1/open-platform/assets/submit-schema/${encodeURIComponent(categorySlug)}`);
      if (!isRecord(payload) || !isSubmitSchema(payload.var_schema)) {
        throw new KenarAssetsApiError("Schema ثبت آگهی در پاسخ کنار معتبر نیست.");
      }
      return payload.var_schema;
    }
  };
}
