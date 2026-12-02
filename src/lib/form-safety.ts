/** Shared by API validation and the embedded renderer. */
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
// Deliberately conservative subset: no groups, alternatives, backreferences or
// multiple variable repeats. This also protects old saved patterns at runtime.
export function safePattern(pattern: unknown): pattern is string {
  if (typeof pattern !== 'string' || pattern.length > 200) return false;
  const syntax = pattern.replace(/\\[^1-9k]/g, '').replace(/\[[^\]]*\]/g, 'X');
  if (/[()|{}]/.test(syntax) || /\\[1-9k]/.test(syntax)) return false;
  if ((syntax.match(/[*+?]/g) ?? []).length > 1) return false;
  try { new RegExp(pattern); return true; } catch { return false; }
}
