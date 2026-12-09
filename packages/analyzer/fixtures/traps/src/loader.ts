export async function load() {
  const mod = await import("./lazy");
  return mod.run();
}

export async function loadLocale(lang: string) {
  return import(`./locales/${lang}`);
}
