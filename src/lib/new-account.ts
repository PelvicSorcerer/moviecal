const NEW_ACCOUNT_DAYS = 30;

/** Whether someone signed up in the last 30 days. Not for a date that can't be read. */
export function isNewAccount(createdAt: string, now = Date.now()): boolean {
  return now - Date.parse(createdAt) < NEW_ACCOUNT_DAYS * 24 * 60 * 60 * 1000;
}
