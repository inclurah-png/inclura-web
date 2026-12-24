import assert from "node:assert/strict";
import { SUPPORTED_LANGUAGES } from "../src/config/languages.js";

const localeCodes = ["en", "fr", "yo", "ig", "ha", "sw", "pt", "es", "ar", "zh", "pcm", "am", "zu"];
const configuredCodes = SUPPORTED_LANGUAGES.map(({ code }) => code);

assert.deepEqual(
  [...configuredCodes].sort(),
  [...localeCodes].sort(),
  "The language selector and locale bundle list must stay in sync."
);

const requiredKeys = [
  "accessibilityHub",
  "community",
  "createAccount",
  "featureAccessibility",
  "featureCommunity",
  "featureJobs",
  "featureMarketplace",
  "featureMentorship",
  "featureSOS",
  "features",
  "jobs",
  "learnMore",
  "login",
  "marketplace",
  "mentorHub",
  "public.about.accessibility",
  "public.about.community",
  "public.about.createAccount",
  "public.about.intro",
  "public.about.marketplace",
  "public.about.opportunities",
  "public.about.safety",
  "public.aboutInclura",
  "public.contact.accountPrivacyBody",
  "public.contact.accountPrivacyHeading",
  "public.contact.addressLabel",
  "public.contact.businessHeading",
  "public.contact.emailLabel",
  "public.contact.intro",
  "public.contact.phoneLabel",
  "public.contact.relatedInfoHeading",
  "public.contactInclura",
  "public.effectiveDate",
  "public.incluraHome",
  "public.pageControls",
  "public.privacy.intro",
  "public.privacy.s10Body",
  "public.privacy.s10Title",
  "public.privacy.s11Body",
  "public.privacy.s11Title",
  "public.privacy.s12Body",
  "public.privacy.s12Title",
  "public.privacy.s13Body",
  "public.privacy.s13Title",
  "public.privacy.s14Body",
  "public.privacy.s14Title",
  "public.privacy.s1Body",
  "public.privacy.s1Title",
  "public.privacy.s2Body",
  "public.privacy.s2Title",
  "public.privacy.s3Body",
  "public.privacy.s3Title",
  "public.privacy.s4Body",
  "public.privacy.s4Title",
  "public.privacy.s5Body",
  "public.privacy.s5Title",
  "public.privacy.s6Body",
  "public.privacy.s6Title",
  "public.privacy.s7Body",
  "public.privacy.s7Title",
  "public.privacy.s8Body",
  "public.privacy.s8Title",
  "public.privacy.s9Body",
  "public.privacy.s9Title",
  "public.privacyPolicy",
  "public.refund.intro",
  "public.refund.s1Body",
  "public.refund.s1Title",
  "public.refund.s2Body",
  "public.refund.s2Title",
  "public.refund.s3Body",
  "public.refund.s3Title",
  "public.refund.s4Body",
  "public.refund.s4Title",
  "public.refund.s5Body",
  "public.refund.s5Title",
  "public.refund.s6Body",
  "public.refund.s6Title",
  "public.refund.s7Body",
  "public.refund.s7Title",
  "public.refund.s8Body",
  "public.refund.s8Title",
  "public.refund.s9Body",
  "public.refund.s9Title",
  "public.refundPolicy",
  "public.skipToContent",
  "public.terms.intro",
  "public.terms.s10Body",
  "public.terms.s10Title",
  "public.terms.s11Body",
  "public.terms.s11Title",
  "public.terms.s12Body",
  "public.terms.s12Title",
  "public.terms.s13Body",
  "public.terms.s13BodyEnd",
  "public.terms.s13Title",
  "public.terms.s14Body",
  "public.terms.s14Title",
  "public.terms.s15Body",
  "public.terms.s15Title",
  "public.terms.s16Body",
  "public.terms.s16Title",
  "public.terms.s1Body",
  "public.terms.s1Title",
  "public.terms.s2Body",
  "public.terms.s2Title",
  "public.terms.s3Body",
  "public.terms.s3Title",
  "public.terms.s4Body",
  "public.terms.s4Title",
  "public.terms.s5Body",
  "public.terms.s5Title",
  "public.terms.s6Body",
  "public.terms.s6Title",
  "public.terms.s7Body",
  "public.terms.s7Title",
  "public.terms.s8Body",
  "public.terms.s8BodyEnd",
  "public.terms.s8Title",
  "public.terms.s9Body",
  "public.terms.s9Title",
  "public.termsAndConditions",
  "public.translationNotice",
  "signup",
  "slogan",
  "sos",
  "tryCameraPasskeys",
  "welcome"
];

const locales = {};
for (const code of localeCodes) {
  const locale = await import(`../src/locales/${code}.js`);
  assert.ok(locale.default, `Missing default export for ${code}.`);
  assert.ok(
    locale.default.translation && typeof locale.default.translation === "object" && Object.keys(locale.default.translation).length > 0,
    `The ${code} locale must export a non-empty translation object.`
  );
  locales[code] = locale.default.translation;
  for (const key of requiredKeys) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(locales[code], key),
      `Missing required key "${key}" in ${code} locale.`
    );
    assert.notEqual(
      String(locales[code][key]).trim(),
      "",
      `Empty value for "${key}" in ${code} locale.`
    );
  }
}

const en = locales.en;
for (const code of localeCodes) {
  if (code === "en") continue;
  const vars = (value) => [...String(value).matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1]).sort();
  for (const key of requiredKeys) {
    assert.deepEqual(
      vars(locales[code][key]),
      vars(en[key]),
      `Interpolation variables mismatch for "${key}" in ${code}.`
    );
  }
}

for (const lang of SUPPORTED_LANGUAGES) {
  const expected = lang.code === "ar" ? "rtl" : "ltr";
  assert.equal(lang.direction, expected, `${lang.code} must use ${expected.toUpperCase()}.`);
}

assert.equal(
  SUPPORTED_LANGUAGES.find(({ code }) => code === "ar")?.direction,
  "rtl",
  "Arabic must remain right-to-left."
);

console.log(`Verified ${localeCodes.length} Inclura locale bundles, ${requiredKeys.length} required keys, interpolation variables, and RTL/LTR metadata.`);
