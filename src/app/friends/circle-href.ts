/** Where the page of one circle is. */
export const circleHref = (circleId: string) => `/friends/circles/${encodeURIComponent(circleId)}`;

/** The part of that page about which lists to compare. */
export const circleListsHref = (circleId: string) => `${circleHref(circleId)}#lists-that-count`;
