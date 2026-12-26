/**
 * Reads the invite token from a JSON body. The token is a bearer secret, so v1
 * takes it only in the body: a path or query string would end up in request
 * logs. A missing, non-string, or unreadable token becomes `''`, which the
 * domain refuses exactly like any other link that cannot be used.
 */
export async function readInviteToken(request: Request): Promise<string> {
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;

  return typeof body?.token === 'string' ? body.token : '';
}
