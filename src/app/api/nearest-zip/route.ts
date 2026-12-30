import type { NextRequest } from 'next/server';

import { postNearestZip } from '../../../lib/api/home-zip';
import { withZipCookies } from '../../../lib/api/home-zip-web';

/** The ZIP code nearest to a location, for the website. The location is not kept. */
export const POST = (request: NextRequest) => withZipCookies(request, postNearestZip);
