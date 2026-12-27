const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Swift writes a UUID in capitals. Null for anything that isn't one. */
export function readId(value: unknown): string | null {
  const id = typeof value === 'string' ? value.toLowerCase() : '';

  return UUID.test(id) ? id : null;
}
