import {
  deleteHomeZip,
  getHomeZip,
  putHomeZip,
  withZipBearer,
} from '../../../../lib/api/home-zip';

/** The caller's own home ZIP code. Bearer-only: never reads cookies. */
export const GET = (request: Request) => withZipBearer(request, getHomeZip);
export const PUT = (request: Request) => withZipBearer(request, putHomeZip);
export const DELETE = (request: Request) => withZipBearer(request, deleteHomeZip);
