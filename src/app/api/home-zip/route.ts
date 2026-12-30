import type { NextRequest } from 'next/server';

import { deleteHomeZip, getHomeZip, putHomeZip, type ZipOperation } from '../../../lib/api/home-zip';
import { withZipCookies } from '../../../lib/api/home-zip-web';
import { hasE2EAuthenticatedSession } from '../../../lib/e2e/fixtures';
import { answerE2EHomeZip } from '../../../lib/e2e/home-zip';

const answer = (request: NextRequest, operation: ZipOperation) => (
  hasE2EAuthenticatedSession(request.cookies)
    ? answerE2EHomeZip(request)
    : withZipCookies(request, operation)
);

/** The signed-in person's own home ZIP code, for the website. */
export const GET = (request: NextRequest) => answer(request, getHomeZip);
export const PUT = (request: NextRequest) => answer(request, putHomeZip);
export const DELETE = (request: NextRequest) => answer(request, deleteHomeZip);
