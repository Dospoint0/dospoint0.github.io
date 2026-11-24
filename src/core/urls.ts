/** Resolve a public/ asset path against Vite's configured base URL. */
export function assetUrl(path: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base}${path.replace(/^\/+/, '')}`;
}

export function isPlaceholder(value: string | undefined): boolean {
  return !value || /REPLACE_WITH|YOUR_|example\.com/i.test(value);
}
