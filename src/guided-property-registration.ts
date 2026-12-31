export type GuidedDealType = "sale" | "rent" | "mortgage" | "participation" | "pre_sale";
export type GuidedPropertyType = "apartment" | "house" | "land" | "commercial" | "office" | "industrial" | "other";
export type GuidedStep = "deal_type" | "property_type" | "neighborhood" | "area_sqm" | "bedrooms" | "price" | "rent_monthly" | "description" | "review" | "creating" | "photos";
export interface GuidedPropertyDraft {
  dealType?: GuidedDealType; propertyType?: GuidedPropertyType; neighborhood?: string;
  areaSqm?: number; bedrooms?: number; priceIrr?: number; mortgageIrr?: number; rentMonthlyIrr?: number;
  description?: string;
  /** Internal snapshot used to return a one-field edit directly to review. */
  __editSnapshot?: string;
}
export interface GuidedSession { officeId: string; step: GuidedStep; draft: GuidedPropertyDraft; expiresAt: string; }
export type TransitionResult = { ok: true; session: GuidedSession; prompt: string } | { ok: false; message: string };
const DEALS: GuidedDealType[] = ["sale", "rent", "mortgage", "participation", "pre_sale"];
const TYPES: GuidedPropertyType[] = ["apartment", "house", "land", "commercial", "office", "industrial", "other"];
const labels: Record<GuidedDealType | GuidedPropertyType, string> = {
  sale: "🏷️ فروش", rent: "🏠 رهن و اجاره", mortgage: "🔑 رهن کامل", participation: "🤝 مشارکت", pre_sale: "🏗️ پیش‌فروش",
  apartment: "🏢 آپارتمان", house: "🏡 خانه و ویلا", land: "🌳 زمین", commercial: "🏬 تجاری", office: "🏣 اداری", industrial: "🏭 صنعتی", other: "🧩 سایر"
};
export function startGuidedRegistration(officeId: string, now = Date.now()): GuidedSession {
  return { officeId, step: "deal_type", draft: {}, expiresAt: new Date(now + 24 * 60 * 60 * 1000).toISOString() };
}
export function isGuidedSessionExpired(session: GuidedSession, now = Date.now()): boolean { return Date.parse(session.expiresAt) <= now; }
export function guidedOptions(step: GuidedStep): Array<{ value: string; label: string }> {
  if (step === "deal_type") return DEALS.map(value => ({ value, label: labels[value] }));
  if (step === "property_type") return TYPES.map(value => ({ value, label: labels[value] }));
  return [];
}
export function advanceGuidedRegistration(session: GuidedSession, raw: string): TransitionResult {
  const value = raw.trim();
  const normalizedNumber = (input: string) => input.replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit))).replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replaceAll(",", "").replaceAll("٬", "");
  const draft = { ...session.draft };
  let step: GuidedStep;
  if (session.step === "deal_type") {
    if (!DEALS.includes(value as GuidedDealType)) return { ok: false, message: "لطفاً یکی از گزینه‌های نوع معامله را انتخاب کنید." };
    draft.dealType = value as GuidedDealType; delete draft.propertyType; delete draft.neighborhood; delete draft.areaSqm; delete draft.bedrooms; delete draft.priceIrr; delete draft.mortgageIrr; delete draft.rentMonthlyIrr; delete draft.description; step = "property_type";
  } else if (session.step === "property_type") {
    if (!TYPES.includes(value as GuidedPropertyType)) return { ok: false, message: "لطفاً نوع ملک را از گزینه‌ها انتخاب کنید." };
    draft.propertyType = value as GuidedPropertyType; delete draft.neighborhood; delete draft.areaSqm; delete draft.bedrooms; delete draft.priceIrr; delete draft.mortgageIrr; delete draft.rentMonthlyIrr; delete draft.description; step = "neighborhood";
  } else if (session.step === "neighborhood") {
    if (!value || value.length > 100) return { ok: false, message: "نام محله را وارد کنید؛ حداکثر ۱۰۰ نویسه." };
    draft.neighborhood = value; delete draft.areaSqm; delete draft.bedrooms; delete draft.priceIrr; delete draft.mortgageIrr; delete draft.rentMonthlyIrr; delete draft.description; step = "area_sqm";
  } else if (session.step === "area_sqm") {
    const number = Number(normalizedNumber(value));
    if (!value || !Number.isFinite(number) || number <= 0 || number > 1000000) return { ok: false, message: "متراژ را به‌صورت عدد مثبت، مثل ۹۵، وارد کنید." };
    draft.areaSqm = number; delete draft.bedrooms; delete draft.priceIrr; delete draft.mortgageIrr; delete draft.rentMonthlyIrr; delete draft.description; step = "bedrooms";
  } else if (session.step === "bedrooms") {
    if (value !== "رد کردن") { const number = Number(normalizedNumber(value)); if (!Number.isInteger(number) || number < 0 || number > 30) return { ok: false, message: "تعداد اتاق باید عددی بین صفر تا ۳۰ باشد یا «رد کردن» را بزنید." }; draft.bedrooms = number; } else delete draft.bedrooms;
    delete draft.priceIrr; delete draft.mortgageIrr; delete draft.rentMonthlyIrr; delete draft.description;
    step = "price";
  } else if (session.step === "price") {
    if (value !== "رد کردن") {
      const number = Number(normalizedNumber(value));
      if (!Number.isSafeInteger(number) || number < 0) return { ok: false, message: "مبلغ را به ریال و به‌صورت عدد صحیح وارد کنید یا «رد کردن» را بزنید." };
      if (session.draft.dealType === "rent") draft.mortgageIrr = number;
      else if (session.draft.dealType === "mortgage") draft.mortgageIrr = number;
      else draft.priceIrr = number;
    } else { delete draft.priceIrr; delete draft.mortgageIrr; delete draft.rentMonthlyIrr; }
    delete draft.description;
    step = session.draft.dealType === "rent" ? "rent_monthly" : "description";
  } else if (session.step === "rent_monthly") {
    if (value !== "رد کردن") {
      const number = Number(normalizedNumber(value));
      if (!Number.isSafeInteger(number) || number < 0) return { ok: false, message: "اجاره ماهانه را به ریال و به‌صورت عدد صحیح وارد کنید یا «رد کردن» را بزنید." };
      draft.rentMonthlyIrr = number;
    } else delete draft.rentMonthlyIrr;
    delete draft.description;
    step = "description";
  } else if (session.step === "description") {
    if (value.length > 3000) return { ok: false, message: "توضیحات حداکثر ۳۰۰۰ نویسه است." };
    if (value && value !== "رد کردن") draft.description = value; else delete draft.description; step = "review";
  } else { return { ok: false, message: "این مرحله ورودی متنی نمی‌پذیرد." }; }
  const prompts: Record<GuidedStep, string> = {
    deal_type: "نوع معامله را انتخاب کنید.", property_type: "نوع ملک را انتخاب کنید.", neighborhood: "نام محله را بنویسید.",
    area_sqm: "متراژ ملک چند مترمربع است؟", bedrooms: "چند اتاق خواب دارد؟ (یا رد کردن)",
    price: session.draft.dealType === "rent" ? "مبلغ ودیعه یا رهن به ریال چقدر است؟ (یا رد کردن)" : session.draft.dealType === "mortgage" ? "مبلغ رهن به ریال چقدر است؟ (یا رد کردن)" : "قیمت کل به ریال چقدر است؟ (یا رد کردن)",
    rent_monthly: "اجاره ماهانه به ریال چقدر است؟ (یا رد کردن)",
    description: "توضیحات تکمیلی را بنویسید یا رد کردن را ارسال کنید.", review: "اطلاعات آمادهٔ بررسی است.", creating: "پیش‌نویس در حال ساخته‌شدن است.", photos: "عکس‌های ملک را ارسال کنید.",
  };
  return { ok: true, session: { ...session, step, draft }, prompt: prompts[step] };
}
export function guidedReviewText(session: GuidedSession): string {
  const d = session.draft;
  return ["🧾 لطفاً اطلاعات ملک را بررسی کنید:", `🤝 معامله: ${d.dealType ? labels[d.dealType] : "—"}`,
    `🏠 نوع ملک: ${d.propertyType ? labels[d.propertyType] : "—"}`, `📍 محله: ${d.neighborhood ?? "—"}`,
    `📐 متراژ: ${d.areaSqm ?? "—"} متر`, `🛌 اتاق خواب: ${d.bedrooms ?? "ثبت نشده"}`,
    `💰 قیمت کل (ریال): ${d.priceIrr ?? "ثبت نشده"}`, `🔑 ودیعه/رهن (ریال): ${d.mortgageIrr ?? "ثبت نشده"}`, `💵 اجاره ماهانه (ریال): ${d.rentMonthlyIrr ?? "ثبت نشده"}`,
    `🖋️ توضیحات: ${d.description ?? "ثبت نشده"}`, "🟢 با تأیید شما، پرونده به‌صورت پیش‌نویس ساخته می‌شود."].join("\n");
}
export function goBackGuidedRegistration(session: GuidedSession): GuidedSession | null {
  const previous: Partial<Record<GuidedStep, GuidedStep>> = {
    property_type: "deal_type", neighborhood: "property_type", area_sqm: "neighborhood",
    bedrooms: "area_sqm", price: "bedrooms", rent_monthly: "price", description: session.draft.dealType === "rent" ? "rent_monthly" : "price", review: "description"
  };
  const step = previous[session.step];
  return step ? { ...session, step } : null;
}
