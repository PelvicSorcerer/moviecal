// TEMPORARY, for MOV-776: reads real watch provider answers on a protected preview. Never merged.
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const LIST = '346,805,624,11293,16153,948,583,694,813,85,36819,15144,841,105,11814,13597,4978,10776,56391,88,2493,856,149,12144,9647,2640,10135,207,251,6488,274,879,15300,6878,329,14534,424,680,278,6950,54648,862,10874,10830,24662,9444,597,637,37165,11129,38135,1597,11688,9880,2750,9023,11544,423,11529,640,22,24,10588,747,20544,13417,17379,9969,1646,11631,8966,46838,44718,37735,38055,27582,116745,120467,227306,238713,257211,286217,334541,68730,274857,337170,396940,351044,458723,515001,522627,627725,516632,438631,718032,626735,869626,698948,683340,800815,632065,800787,555285,536437,829051,884605,1008392,977770,635910,670292,779816,840430,792307,823452,969492,359410,929590,1106739,940139,1102493,710258,549509,1128655,842924,1054867,1426968,1364608,1242898,1363123,798645,900407,1371185,1317288,1140498,1234731,840464,1272837,1291659,1290821,1325734,1340206,1401459,1081003,1368337,87513,1285895,1284046,1302904,977942,1433583,1375441,1288069,1195803,858035,891621,1585239,1437511,1567605,1381273,1131943,1400336,1452168,1078446,940009,1408207,1391239,1170608,1003596,1421903,621304,1425859,1290000,1752487,1397972,1458319,1417668,1634942,1003598,1388496,806704'.split(',').map(Number);

/* eslint-disable @typescript-eslint/no-explicit-any */
async function ask(path: string, params: Record<string, string> = {}): Promise<any> {
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  url.searchParams.set('api_key', process.env.TMDB_API_KEY ?? '');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url, { cache: 'no-store' });
  return response.ok ? response.json() : { failed: response.status };
}

export async function GET(request: Request): Promise<NextResponse> {
  if (process.env.VERCEL_ENV !== 'preview') return NextResponse.json({}, { status: 404 });
  const part = new URL(request.url).searchParams.get('part') ?? 'list';
  if (part === 'raw') {
    return NextResponse.json({
      alone: ((await ask('/movie/278/watch/providers')).results ?? {}).US,
      together: await ask('/movie/278', { append_to_response: 'release_dates,watch/providers' })
        .then((all) => ({ keys: Object.keys(all), us: all['watch/providers']?.results?.US })),
    });
  }
  let ids = LIST;
  if (part === 'theaters') {
    const pages = await Promise.all(['now_playing', 'upcoming'].flatMap((name) => ['1', '2', '3']
      .map((page) => ask(`/movie/${name}`, { page, region: 'US' }))));
    ids = [...new Set(pages.flatMap((page) => (page.results ?? []).map((movie: any) => movie.id)))] as number[];
  }
  const lines: string[] = [];
  const started = Date.now();
  for (let at = 0; at < ids.length; at += 15) {
    lines.push(...await Promise.all(ids.slice(at, at + 15).map(async (id) => {
      const movie = await ask(`/movie/${id}`, { append_to_response: 'release_dates,watch/providers' });
      if (movie.failed) return `${id} FAILED ${movie.failed}`;
      const types = (movie.release_dates?.results ?? []).filter((r: any) => r.iso_3166_1 === 'US')
        .flatMap((r: any) => r.release_dates).map((r: any) => `${r.type}:${r.release_date.slice(0, 10)}`);
      const { link: _link, ...us } = movie['watch/providers']?.results?.US ?? {};
      const kinds = Object.entries(us).map(([kind, found]: [string, any]) =>
        `${kind}=${found.slice(0, 4).map((p: any) => p.provider_name).join('/')}(${found.length})`);
      return `${id}|${movie.title}|${movie.release_date}|${types.join(' ')}|${kinds.join(' ')}`;
    })));
  }
  return NextResponse.json({ ms: Date.now() - started, lines });
}
