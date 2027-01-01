import test from "node:test";
import assert from "node:assert/strict";
import { startGuidedRegistration, advanceGuidedRegistration, guidedReviewText, isGuidedSessionExpired, goBackGuidedRegistration } from "../src/guided-property-registration.ts";
test("guided registration advances through validated steps without exposing IDs", () => {
  let s = startGuidedRegistration("office-internal-id", 1000);
  const inputs = ["sale", "apartment", "سعادت‌آباد", "۹۵", "2", "50000000000", "نورگیر و پارکینگ"];
  for (const input of inputs) { const result = advanceGuidedRegistration(s, input); assert.equal(result.ok, true); if (result.ok) s = result.session; }
  assert.equal(s.step, "review"); assert.equal(s.draft.areaSqm, 95); assert.equal(s.draft.priceIrr, 50000000000);
  assert.match(guidedReviewText(s), /سعادت‌آباد/); assert.doesNotMatch(guidedReviewText(s), /office-internal-id/);
});
test("invalid values do not advance or mutate session", () => {
  const s = { ...startGuidedRegistration("office-1"), step: "area_sqm", draft: { dealType: "sale", propertyType: "apartment", neighborhood: "ونک" } };
  const result = advanceGuidedRegistration(s, "صفر"); assert.equal(result.ok, false); assert.equal(s.step, "area_sqm"); assert.equal(s.draft.areaSqm, undefined);
});
test("optional bedrooms and price can be skipped", () => {
  let s = { ...startGuidedRegistration("office-1"), step: "bedrooms", draft: { dealType: "rent" } };
  const a = advanceGuidedRegistration(s, "رد کردن"); assert.equal(a.ok, true); if (a.ok) s = a.session;
  const b = advanceGuidedRegistration(s, "رد کردن"); assert.equal(b.ok, true); if (b.ok) s = b.session;
  assert.equal(s.step, "rent_monthly");
  const c = advanceGuidedRegistration(s, "رد کردن"); assert.equal(c.ok, true); if (c.ok) s = c.session;
  assert.equal(s.step, "description"); assert.equal(s.draft.mortgageIrr, undefined); assert.equal(s.draft.rentMonthlyIrr, undefined);
});
test("sessions expire after 24 hours", () => { const s = startGuidedRegistration("office-1", 1000); assert.equal(isGuidedSessionExpired(s, 1000 + 24 * 60 * 60 * 1000), true); });
test("Persian and Arabic digits are normalized for bedrooms and price", () => {
  let s = { ...startGuidedRegistration("office-1"), step: "bedrooms", draft: { dealType: "sale" } };
  const bedrooms = advanceGuidedRegistration(s, "۲");
  assert.equal(bedrooms.ok, true);
  if (!bedrooms.ok) return;
  assert.equal(bedrooms.session.draft.bedrooms, 2);
  const price = advanceGuidedRegistration({ ...bedrooms.session, step: "price" }, "۵۰٬۰۰۰٬۰۰۰");
  assert.equal(price.ok, true);
  if (price.ok) assert.equal(price.session.draft.priceIrr, 50000000);
});

test("guided registration can return one step without losing entered values", () => {
  let s = startGuidedRegistration("office-1");
  for (const value of ["sale", "apartment", "ونک", "۱۲۰"]) {
    const result = advanceGuidedRegistration(s, value);
    assert.equal(result.ok, true);
    if (result.ok) s = result.session;
  }
  assert.equal(s.step, "bedrooms");
  const previous = goBackGuidedRegistration(s);
  assert.ok(previous);
  assert.equal(previous.step, "area_sqm");
  assert.equal(previous.draft.areaSqm, 120);
  assert.equal(goBackGuidedRegistration(startGuidedRegistration("office-1")), null);
});

test("skipping an edited optional field clears its previous value", () => {
  const session = { ...startGuidedRegistration("office-1"), step: "price", draft: { dealType: "sale", priceIrr: 9000 } };
  const result = advanceGuidedRegistration(session, "رد کردن");
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.session.draft.priceIrr, undefined);
});

test("editing an upstream field clears stale downstream values", () => {
  const session = {
    ...startGuidedRegistration("office-1"),
    step: "neighborhood",
    draft: {
      dealType: "sale", propertyType: "apartment", neighborhood: "ونک",
      areaSqm: 120, bedrooms: 2, priceIrr: 9000000000, description: "پارکینگ"
    }
  };
  const changed = advanceGuidedRegistration(session, "جردن");
  assert.equal(changed.ok, true);
  if (!changed.ok) return;
  assert.equal(changed.session.draft.neighborhood, "جردن");
  assert.equal(changed.session.draft.areaSqm, undefined);
  assert.equal(changed.session.draft.bedrooms, undefined);
  assert.equal(changed.session.draft.priceIrr, undefined);
  assert.equal(changed.session.draft.description, undefined);
});

test("description can be skipped by text without storing the skip label", () => {
  const session = {
    ...startGuidedRegistration("office-1"),
    step: "description",
    draft: { dealType: "sale", propertyType: "apartment", neighborhood: "ونک", areaSqm: 80 }
  };
  const result = advanceGuidedRegistration(session, "رد کردن");
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.session.step, "review");
  assert.equal(result.session.draft.description, undefined);
});

test("rent registration captures deposit and monthly rent separately", () => {
  let s = startGuidedRegistration("office-1");
  for (const value of ["rent", "apartment", "ونک", "۸۰", "۲", "۳۰۰۰۰۰۰۰۰۰"]) {
    const result = advanceGuidedRegistration(s, value);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    s = result.session;
  }
  assert.equal(s.step, "rent_monthly");
  assert.equal(s.draft.mortgageIrr, 3000000000);
  assert.equal(s.draft.rentMonthlyIrr, undefined);
  const monthly = advanceGuidedRegistration(s, "۲۵۰۰۰۰۰۰");
  assert.equal(monthly.ok, true);
  if (!monthly.ok) return;
  assert.equal(monthly.session.step, "description");
  assert.equal(monthly.session.draft.mortgageIrr, 3000000000);
  assert.equal(monthly.session.draft.rentMonthlyIrr, 25000000);
  const review = guidedReviewText({...monthly.session, step:"review"});
  assert.match(review, /ودیعه\/رهن \(ریال\): 3000000000/);
  assert.match(review, /اجاره ماهانه \(ریال\): 25000000/);
});

test("rent registration can return from monthly rent to deposit without losing values", () => {
  const session = {...startGuidedRegistration("office-1"), step:"rent_monthly", draft:{dealType:"rent", mortgageIrr:4000000000}};
  const previous = goBackGuidedRegistration(session);
  assert.ok(previous);
  assert.equal(previous.step, "price");
  assert.equal(previous.draft.mortgageIrr, 4000000000);
});
