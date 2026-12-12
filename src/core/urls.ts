/** Resolve a public/ asset path against Vite's configured base URL. */
export function assetUrl(path: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base}${path.replace(/^\/+/, '')}`;
}

export const defaultPrayerTimesUrl = 'https://naiflohani.com/wallprayer';
