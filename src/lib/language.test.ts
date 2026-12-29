import { expect, test } from "vitest";

import { pickLanguage } from "./language";
import { DUTCH } from "./dutch";
import { ENGLISH } from "./i18n";

test("picks the first language that there is, else English", () => {
  expect(pickLanguage(["nl-BE", "en-US"])).toBe("nl");
  expect(pickLanguage(["fr-FR", "en-GB", "nl"])).toBe("en");
  expect(pickLanguage(["fr"])).toBe("en");
  expect(pickLanguage([])).toBe("en");
});

test("fills in the same names in both languages", () => {
  const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const [key, text] of Object.entries(ENGLISH)) {
    const dutch = DUTCH[key as keyof typeof ENGLISH];
    expect(names(dutch), key).toEqual(names(text));
  }
});
