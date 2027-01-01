// The App Store Connect half of .github/workflows/testflight.yml (MOV-296).
//
//   node scripts/testflight.mjs check     pick the next build number and check
//                                         the key, the notes and the groups
//   node scripts/testflight.mjs publish   once Apple has processed the upload:
//                                         notes, groups, beta review
//   node scripts/testflight.mjs text      replace the notes on a build that is
//                                         already in TestFlight, nothing else
//   node scripts/testflight.mjs key-file <path>   write the key for Xcode
//
// `check` only reads. `publish` can be run again after a failure: it skips
// whatever is already done. The logs are public, so neither prints the key, a
// token, or the names of the testing groups.

import { createPrivateKey, sign } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const BUNDLE_ID = "com.pelvicsorcerer.moviecal";
const API = "https://api.appstoreconnect.apple.com";
const NOTES_LIMIT = 4000;
const LOCALE = "en-US";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const base64url = (value) => Buffer.from(value).toString("base64url");

/** The key as Apple's .p8 file, from that file's text or from the text in base64. */
export function toPem(secret) {
  const body = secret.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bytes = Buffer.from(body, "base64");
  if (bytes.subarray(0, 5).toString() === "-----") return toPem(bytes.toString());
  try {
    return createPrivateKey({ key: bytes, format: "der", type: "pkcs8" }).export({ format: "pem", type: "pkcs8" });
  } catch {
    // Node's own message is not useful here, and no part of the key may be shown.
    throw new Error("ASC_PRIVATE_KEY is not a private key from App Store Connect.");
  }
}

export function makeToken({ keyId, issuerId, privateKey }, nowMs = Date.now()) {
  const iat = Math.floor(nowMs / 1000);
  const header = base64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  // Apple refuses tokens that last longer than 20 minutes.
  const claims = base64url(JSON.stringify({ iss: issuerId, iat, exp: iat + 600, aud: "appstoreconnect-v1" }));
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${header}.${claims}.${signature.toString("base64url")}`;
}

export function createClient(credentials, { fetchImpl = fetch, wait = sleep } = {}) {
  async function request(method, path, body) {
    const url = new URL(path, API);
    // The token goes along with every request, so never follow a link elsewhere.
    if (url.origin !== API) throw new Error("App Store Connect sent a link to another host.");
    for (let attempt = 1; ; attempt += 1) {
      let response;
      try {
        response = await fetchImpl(url, {
          method,
          headers: {
            authorization: `Bearer ${makeToken(credentials)}`,
            ...(body ? { "content-type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (error) {
        // A write may have arrived, so only a read is safe to repeat.
        if (method !== "GET" || attempt >= 4) throw error;
        await wait(attempt * 5000);
        continue;
      }
      const retry = response.status === 429 || (method === "GET" && response.status >= 500);
      if (retry && attempt < 4) {
        await wait(attempt * 5000);
        continue;
      }
      const text = await response.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        // Apple's gateway answers some errors in HTML.
      }
      if (!response.ok) {
        const reasons = (json?.errors ?? []).map((e) => `${e.code}: ${e.detail ?? e.title}`).join("; ");
        const error = new Error(`App Store Connect answered ${response.status} to ${method} ${url.pathname}. ${reasons}`.trim());
        error.status = response.status;
        throw error;
      }
      return json;
    }
  }

  return {
    get: (path) => request("GET", path),
    post: (path, body) => request("POST", path, body),
    patch: (path, body) => request("PATCH", path, body),
    async list(path) {
      const items = [];
      for (let next = path; next; ) {
        const page = await request("GET", next);
        items.push(...page.data);
        next = page.links?.next ?? null;
      }
      return items;
    },
  };
}

/** The notes as TestFlight shows them: plain text with real line breaks. */
export function cleanNotes(raw) {
  // GitHub's "Run workflow" form has one-line fields, so a typed \n counts too.
  const notes = (raw ?? "").replace(/\\n/g, "\n").replace(/\r\n?/g, "\n").trim();
  if (!notes) throw new Error('"What to Test" is empty.');
  if (notes.length > NOTES_LIMIT) {
    throw new Error(`"What to Test" has ${notes.length} characters; TestFlight allows ${NOTES_LIMIT}.`);
  }
  return notes;
}

export function nextBuildNumber(used) {
  const numbers = used.map((value) => {
    if (!/^\d+$/.test(value ?? "")) throw new Error(`Build number "${value}" is not a whole number.`);
    return Number(value);
  });
  // MovieCal has builds already. None at all means the lookup went wrong.
  if (numbers.length === 0) throw new Error("App Store Connect listed no builds, so the next number is unknown.");
  return Math.max(...numbers) + 1;
}

async function findApp(api) {
  const apps = await api.list(`/v1/apps?filter[bundleId]=${BUNDLE_ID}`);
  // The filter also matches longer bundle IDs that start the same way.
  const app = apps.find((item) => item.attributes.bundleId === BUNDLE_ID);
  if (!app) throw new Error(`This key cannot see an app called ${BUNDLE_ID}.`);
  return app.id;
}

/** Every testing group, or only the internal ones. */
async function findGroups(api, appId, audience) {
  if (audience !== "everyone" && audience !== "internal") throw new Error(`Unknown audience "${audience}".`);
  const groups = await api.list(`/v1/apps/${appId}/betaGroups?limit=200`);
  const internal = groups.filter((group) => group.attributes.isInternalGroup);
  const outside = groups.filter((group) => !group.attributes.isInternalGroup);
  if (internal.length === 0) throw new Error("The app has no internal testing group.");
  if (audience === "everyone" && outside.length === 0) throw new Error("The app has no outside testing group.");
  return { internal, outside: audience === "everyone" ? outside : [] };
}

export async function check(api, { notes, audience }) {
  cleanNotes(notes);
  const appId = await findApp(api);
  const groups = await findGroups(api, appId, audience);
  const builds = await api.list(`/v1/builds?filter[app]=${appId}&limit=200`);
  // Uploads Apple is still processing, or refused, are not in the builds list.
  const uploads = await api.list(`/v1/apps/${appId}/buildUploads?limit=200`);
  const buildNumber = nextBuildNumber([
    ...builds.map((build) => build.attributes.version),
    ...uploads.map((upload) => upload.attributes.cfBundleVersion),
  ]);
  return { buildNumber, internal: groups.internal.length, outside: groups.outside.length };
}

/** The build's What to Test in App Store Connect, if it has one. */
async function findNotes(api, buildId) {
  const localizations = await api.list(`/v1/builds/${buildId}/betaBuildLocalizations`);
  return localizations.find((item) => item.attributes.locale === LOCALE);
}

async function saveNotes(api, buildId, whatsNew) {
  const existing = await findNotes(api, buildId);
  if (existing) {
    await api.patch(`/v1/betaBuildLocalizations/${existing.id}`, {
      data: { type: "betaBuildLocalizations", id: existing.id, attributes: { whatsNew } },
    });
  } else {
    await api.post("/v1/betaBuildLocalizations", {
      data: {
        type: "betaBuildLocalizations",
        attributes: { locale: LOCALE, whatsNew },
        relationships: { build: { data: { type: "builds", id: buildId } } },
      },
    });
  }
}

/** Replaces What to Test on a build that is already in TestFlight, and nothing else. */
export async function replaceText(api, { notes, buildNumber }, { log = console.log } = {}) {
  const whatsNew = cleanNotes(notes);
  if (!/^\d+$/.test(buildNumber ?? "")) throw new Error(`"${buildNumber}" is not a build number.`);
  const appId = await findApp(api);
  const builds = await api.list(`/v1/builds?filter[app]=${appId}&filter[version]=${buildNumber}`);
  const build = builds.find((item) => item.attributes.version === buildNumber);
  if (!build) throw new Error(`TestFlight has no build ${buildNumber}.`);
  const { processingState } = build.attributes;
  if (processingState !== "VALID") throw new Error(`Build ${buildNumber} is not ready in TestFlight (${processingState}).`);

  await saveNotes(api, build.id, whatsNew);
  const held = (await findNotes(api, build.id))?.attributes.whatsNew ?? "";
  log(`App Store Connect now holds this for build ${buildNumber}:\n\n${held}\n`);
  if (held.replace(/\r\n?/g, "\n").trim() !== whatsNew) throw new Error("That is not the text that was sent.");
}

async function waitFor(read, { wait, minutes, what }) {
  const tries = minutes * 2;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    const value = await read();
    if (value) return value;
    if (attempt < tries) await wait(30_000);
  }
  throw new Error(`${what} after ${minutes} minutes. Re-run this job to go on waiting.`);
}

export async function publish(api, { notes, audience, buildNumber }, { wait = sleep, log = console.log } = {}) {
  const whatsNew = cleanNotes(notes);
  if (!/^\d+$/.test(String(buildNumber))) throw new Error("No build number was given.");
  const appId = await findApp(api);
  const groups = await findGroups(api, appId, audience);

  log(`Waiting for Apple to process build ${buildNumber}.`);
  const build = await waitFor(
    async () => {
      const [found] = await api.list(`/v1/builds?filter[app]=${appId}&filter[version]=${buildNumber}`);
      const state = found?.attributes.processingState;
      if (state === "FAILED" || state === "INVALID") throw new Error(`Apple could not process build ${buildNumber} (${state}).`);
      return state === "VALID" ? found : null;
    },
    { wait, minutes: 60, what: `Build ${buildNumber} was not ready` },
  );
  if (audience === "everyone" && build.attributes.buildAudienceType === "INTERNAL_ONLY") {
    throw new Error(`Build ${buildNumber} was exported for internal testing only, so outside groups can't get it.`);
  }

  await saveNotes(api, build.id, whatsNew);
  log("Saved What to Test.");

  // A group with automatic access already has the build, and refuses to be given it.
  const wanted = [...groups.internal, ...groups.outside].filter((group) => !group.attributes.hasAccessToAllBuilds);
  const missing = [];
  for (const group of wanted) {
    const members = await api.list(`/v1/betaGroups/${group.id}/relationships/builds?limit=200`);
    if (!members.some((item) => item.id === build.id)) missing.push(group);
  }
  if (missing.length > 0) {
    await api.post(`/v1/builds/${build.id}/relationships/betaGroups`, {
      data: missing.map((group) => ({ type: "betaGroups", id: group.id })),
    });
  }
  log(`In ${groups.internal.length} internal and ${groups.outside.length} outside group(s).`);
  if (audience === "internal") return { submitted: false };

  const state = await waitFor(
    async () => {
      const { data } = await api.get(`/v1/builds/${build.id}/buildBetaDetail`);
      const value = data.attributes.externalBuildState;
      return value === "PROCESSING" ? null : { id: data.id, value, notify: data.attributes.autoNotifyEnabled };
    },
    { wait, minutes: 15, what: "The build was not ready for beta review" },
  );
  if (["WAITING_FOR_BETA_REVIEW", "IN_BETA_REVIEW", "BETA_APPROVED", "IN_BETA_TESTING"].includes(state.value)) {
    log(`Already submitted for beta review (${state.value}).`);
    return { submitted: true };
  }
  if (state.value !== "READY_FOR_BETA_SUBMISSION") {
    throw new Error(`The build can't be submitted for beta review: ${state.value}.`);
  }
  // Same as the website's ticked "Automatically notify testers" box.
  if (!state.notify) {
    await api.patch(`/v1/buildBetaDetails/${state.id}`, {
      data: { type: "buildBetaDetails", id: state.id, attributes: { autoNotifyEnabled: true } },
    });
  }
  await api.post("/v1/betaAppReviewSubmissions", {
    data: { type: "betaAppReviewSubmissions", relationships: { build: { data: { type: "builds", id: build.id } } } },
  });
  log("Submitted for beta review.");
  return { submitted: true };
}

function credentialsFrom(env) {
  const names = ["ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_PRIVATE_KEY"];
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`The testflight environment is missing ${missing.join(", ")}. See docs/operators/testflight.md.`);
  }
  return { keyId: env.ASC_KEY_ID.trim(), issuerId: env.ASC_ISSUER_ID.trim(), privateKey: toPem(env.ASC_PRIVATE_KEY) };
}

async function main() {
  const env = process.env;
  const command = process.argv[2];
  const input = { notes: env.NOTES, audience: env.AUDIENCE, buildNumber: env.BUILD_NUMBER };
  const credentials = credentialsFrom(env);
  if (command === "key-file" && process.argv[3]) {
    // GitHub hides the secret as it was saved, so have it hide this form too.
    for (const line of credentials.privateKey.split("\n").filter((text) => text && !text.startsWith("-"))) {
      console.log(`::add-mask::${line}`);
    }
    writeFileSync(process.argv[3], credentials.privateKey, { mode: 0o600, flag: "wx" });
    return;
  }
  const api = createClient(credentials);
  if (command === "check") {
    const result = await check(api, input);
    console.log(`Next build: ${result.buildNumber}. Groups: ${result.internal} internal, ${result.outside} outside.`);
    appendFileSync(env.GITHUB_OUTPUT, `build_number=${result.buildNumber}\n`);
  } else if (command === "publish") {
    await publish(api, input);
  } else if (command === "text") {
    await replaceText(api, input);
  } else {
    throw new Error("Usage: node scripts/testflight.mjs check|publish|text|key-file <path>");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.log(`::error title=TestFlight::${error.message.replace(/%/g, "%25").replace(/\r?\n/g, "%0A")}`);
    process.exitCode = 1;
  });
}
