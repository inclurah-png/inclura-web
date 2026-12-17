import assert from "node:assert/strict";
import { SUPPORTED_LANGUAGES } from "../src/config/languages.js";

const localeCodes = ["en", "fr", "yo", "ig", "ha", "sw", "pt", "es", "ar", "zh", "pcm", "am", "zu"];
const configuredCodes = SUPPORTED_LANGUAGES.map(({ code }) => code);

assert.deepEqual(
  [...configuredCodes].sort(),
  [...localeCodes].sort(),
  "The language selector and locale bundle list must stay in sync."
);

for (const code of localeCodes) {
  const locale = await import(`../src/locales/${code}.js`);
  assert.ok(locale.default, `Missing default export for ${code}.`);
  assert.ok(
    locale.default.translation &&
      typeof locale.default.translation === "object" &&
      Object.keys(locale.default.translation).length > 0,
    `The ${code} locale must export a non-empty translation object.`
  );
}

assert.equal(
  SUPPORTED_LANGUAGES.find(({ code }) => code === "ar")?.direction,
  "rtl",
  "Arabic must remain right-to-left."
);
assert.ok(configuredCodes.includes("yo"), "Yoruba must remain supported.");
assert.ok(configuredCodes.includes("ig"), "Igbo must remain supported.");
assert.ok(configuredCodes.includes("ha"), "Hausa must remain supported.");

console.log(`Verified ${localeCodes.length} Inclura locale bundles and Arabic RTL metadata.`);
