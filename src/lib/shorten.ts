/** Long enough for nearly every movie, short enough that a time after it still shows. */
const LENGTH = 40;

/** A title or name for a notification, cut off with "…" when it is long. */
export function shorten(text: string): string {
  const characters = [...text];

  return characters.length > LENGTH
    ? `${characters.slice(0, LENGTH - 1).join('').trimEnd()}…` : text;
}
