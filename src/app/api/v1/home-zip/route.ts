import {
  deleteHomeZip,
  getHomeZip,
  putHomeZip,
  withZipBearer,
} from '../../../../lib/api/home-zip';

/** Saving a new one starts a check of the theaters near it, after the answer. */
export const maxDuration = 300;

/** The caller's own home ZIP code. Bearer-only: never reads cookies. */
export const GET = (request: Request) => withZipBearer(request, getHomeZip);
export const PUT = (request: Request) => withZipBearer(request, putHomeZip);
export const DELETE = (request: Request) => withZipBearer(request, deleteHomeZip);
