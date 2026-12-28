/**
 * Whether the browser says it is on an iPhone or iPad. An iPad asking for desktop
 * pages, its default, says it is a Mac and is missed.
 */
export function isIosBrowser(userAgent: string | null | undefined): boolean {
  return /\b(?:iPhone|iPad)\b/.test(userAgent ?? '');
}

/** The path when it is an invite the app could open, and null for any other page. */
export function readInvitePath(path: string | null | undefined): string | null {
  return path && /^\/(?:watchlist\/invite|friends\/join)\/[A-Za-z0-9_-]{16,128}$/.test(path) ? path : null;
}
