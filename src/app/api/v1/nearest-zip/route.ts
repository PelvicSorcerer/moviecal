import { postNearestZip, withZipBearer } from '../../../../lib/api/home-zip';

/** The ZIP code nearest to a location, which is not kept. Bearer-only: never reads cookies. */
export const POST = (request: Request) => withZipBearer(request, postNearestZip);
