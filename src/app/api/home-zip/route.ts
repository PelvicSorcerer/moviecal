import type { NextRequest } from 'next/server';

import { deleteHomeZip, getHomeZip, putHomeZip } from '../../../lib/api/home-zip';
import { withZipCookies } from '../../../lib/api/home-zip-web';

/** The signed-in person's own home ZIP code, for the website. */
export const GET = (request: NextRequest) => withZipCookies(request, getHomeZip);
export const PUT = (request: NextRequest) => withZipCookies(request, putHomeZip);
export const DELETE = (request: NextRequest) => withZipCookies(request, deleteHomeZip);
