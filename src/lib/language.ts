export const LANGUAGES = { en: "English", nl: "Nederlands" };

export type Language = keyof typeof LANGUAGES;

/** The system knows how dates are written in this region. */
export const dateLocale = (language: Language): string =>
  navigator.languages.find((tag) => tag.startsWith(language)) ?? language;

/** The first of these that we have, whatever the region; else English. */
export function pickLanguage(tags: readonly string[]): Language {
  const bases = tags.map((tag) => tag.split("-")[0]);
  return (bases.find((base) => base in LANGUAGES) as Language) ?? "en";
}
