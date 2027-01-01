import { generateKeyPairSync, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { check, cleanNotes, createClient, makeToken, nextBuildNumber, publish, replaceText, toPem } from "../scripts/testflight.mjs";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ format: "pem", type: "pkcs8" });
const credentials = { keyId: "KEY", issuerId: "ISSUER", privateKey: pem };
const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });

const group = (id, isInternalGroup, hasAccessToAllBuilds = false) => ({ id, attributes: { isInternalGroup, hasAccessToAllBuilds } });
const internal = group("in", true, true);
const outside = [group("out-1", false), group("out-2", false)];

/** App Store Connect with one processed build, 28, that nothing has been done to. */
function fakeApple({ groups = [internal, ...outside], builds, uploads = [], localizations = [], inGroup = [], state = "READY_FOR_BETA_SUBMISSION", audienceType = "APP_STORE_ELIGIBLE" } = {}) {
  const pending = builds ?? [{ id: "b28", attributes: { version: "28", processingState: "VALID", buildAudienceType: audienceType } }];
  const api = {
    list: vi.fn(async (path) => {
      if (path.startsWith("/v1/apps?")) {
        return [
          { id: "other", attributes: { bundleId: "com.pelvicsorcerer.moviecal.other" } },
          { id: "app", attributes: { bundleId: "com.pelvicsorcerer.moviecal" } },
        ];
      }
      if (path.startsWith("/v1/apps/app/betaGroups")) return groups;
      if (path.startsWith("/v1/apps/app/buildUploads")) return uploads;
      if (path.startsWith("/v1/builds?")) return pending;
      if (path.endsWith("/betaBuildLocalizations")) return localizations;
      const member = path.match(/^\/v1\/betaGroups\/([^/]+)\/relationships\/builds/);
      if (member) return inGroup.includes(member[1]) ? [{ id: "b28" }] : [];
      throw new Error(`unexpected ${path}`);
    }),
    get: vi.fn(async () => ({ data: { id: "detail", attributes: { externalBuildState: state, autoNotifyEnabled: false } } })),
    post: vi.fn(async () => null),
    patch: vi.fn(async () => null),
  };
  return api;
}
const quiet = { wait: async () => {}, log: () => {} };
const everyone = { notes: "Try the new list.", audience: "everyone", buildNumber: "28" };

describe("the App Store Connect key", () => {
  it("is accepted as the file's text or as that text in base64", () => {
    expect(toPem(pem)).toBe(pem);
    expect(toPem(pem.replace(/\n/g, " "))).toBe(pem);
    expect(toPem(Buffer.from(pem).toString("base64"))).toBe(pem);
  });

  it("is refused without repeating any of it", () => {
    expect(() => toPem("not-a-key")).toThrow("ASC_PRIVATE_KEY is not a private key from App Store Connect.");
  });

  it("signs a token Apple can verify, shorter than its 20-minute limit", () => {
    const [header, claims, signature] = makeToken(credentials, 1_000_000).split(".");
    const read = (part) => JSON.parse(Buffer.from(part, "base64url"));
    expect(read(header)).toEqual({ alg: "ES256", kid: "KEY", typ: "JWT" });
    expect(read(claims)).toEqual({ iss: "ISSUER", iat: 1000, exp: 1600, aud: "appstoreconnect-v1" });
    const key = { key: publicKey, dsaEncoding: "ieee-p1363" };
    expect(verify("sha256", Buffer.from(`${header}.${claims}`), key, Buffer.from(signature, "base64url"))).toBe(true);
  });
});

describe("the App Store Connect client", () => {
  it("follows Apple's pages, and never a link to another host", async () => {
    const next = "https://api.appstoreconnect.apple.com/v1/builds?cursor=2";
    const pages = [reply(200, { data: [1], links: { next } }), reply(200, { data: [2], links: {} })];
    await expect(createClient(credentials, { fetchImpl: async () => pages.shift() }).list("/v1/builds")).resolves.toEqual([1, 2]);

    const fetchImpl = vi.fn(async () => reply(200, { data: [], links: { next: "https://example.com/" } }));
    await expect(createClient(credentials, { fetchImpl }).list("/v1/builds")).rejects.toThrow("another host");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("repeats a failed read but not a failed write", async () => {
    const wait = async () => {};
    const reads = [reply(500), reply(200, { data: "ok" })];
    await expect(createClient(credentials, { wait, fetchImpl: async () => reads.shift() }).get("/v1/x")).resolves.toEqual({ data: "ok" });

    const fetchImpl = vi.fn(async () => reply(500));
    await expect(createClient(credentials, { wait, fetchImpl }).post("/v1/x", {})).rejects.toThrow("answered 500");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("passes on Apple's reason, without the token", async () => {
    const fetchImpl = async () => reply(403, { errors: [{ code: "FORBIDDEN", detail: "This key can't do that." }] });
    const error = await createClient(credentials, { fetchImpl }).get("/v1/x").catch((e) => e);
    expect(error.message).toContain("FORBIDDEN: This key can't do that.");
    expect(error.message).not.toContain("Bearer");
  });
});

describe("checking before a build", () => {
  it("picks the number after the highest one used, including uploads still in progress", async () => {
    const builds = ["9", "27"].map((version) => ({ attributes: { version } }));
    const api = fakeApple({ builds, uploads: [{ attributes: { cfBundleVersion: "28" } }] });
    await expect(check(api, everyone)).resolves.toEqual({ buildNumber: 29, internal: 1, outside: 2 });
    expect(api.post).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("stops when the number is unknown", () => {
    expect(() => nextBuildNumber([])).toThrow("listed no builds");
    expect(() => nextBuildNumber(["27", "1.2"])).toThrow("not a whole number");
  });

  it("keeps the notes' line breaks, typed or real, and refuses empty or long ones", () => {
    expect(cleanNotes("New\\n\\n• One\r\n• Two\n")).toBe("New\n\n• One\n• Two");
    expect(() => cleanNotes(" ")).toThrow("empty");
    expect(() => cleanNotes("a".repeat(4001))).toThrow("4000");
  });

  it("stops when there is nobody outside to give it to", async () => {
    await expect(check(fakeApple({ groups: [internal] }), everyone)).rejects.toThrow("no outside testing group");
  });
});

describe("handing the build out", () => {
  it("saves the notes, adds the groups that need it, then submits it", async () => {
    const api = fakeApple();
    await expect(publish(api, everyone, quiet)).resolves.toEqual({ submitted: true });
    expect(api.post.mock.calls.map(([path]) => path)).toEqual([
      "/v1/betaBuildLocalizations",
      "/v1/builds/b28/relationships/betaGroups",
      "/v1/betaAppReviewSubmissions",
    ]);
    // The internal group gets every build by itself.
    expect(api.post.mock.calls[1][1].data.map((item) => item.id)).toEqual(["out-1", "out-2"]);
  });

  it("does only what is left when it runs again", async () => {
    const api = fakeApple({
      localizations: [{ id: "loc", attributes: { locale: "en-US" } }],
      inGroup: ["out-1", "out-2"],
      state: "WAITING_FOR_BETA_REVIEW",
    });
    await expect(publish(api, everyone, quiet)).resolves.toEqual({ submitted: true });
    expect(api.post).not.toHaveBeenCalled();
    expect(api.patch.mock.calls.map(([path]) => path)).toEqual(["/v1/betaBuildLocalizations/loc"]);
  });

  it("leaves outside groups and beta review alone for an internal build", async () => {
    const api = fakeApple({ groups: [group("in", true), ...outside] });
    await expect(publish(api, { ...everyone, audience: "internal" }, quiet)).resolves.toEqual({ submitted: false });
    expect(api.post.mock.calls[1][1].data.map((item) => item.id)).toEqual(["in"]);
    expect(api.post).toHaveBeenCalledTimes(2);
  });

  it("waits for Apple to process the build", async () => {
    const processing = { id: "b28", attributes: { processingState: "PROCESSING" } };
    const api = fakeApple();
    const answers = [[], [processing]];
    const usual = api.list.getMockImplementation();
    api.list.mockImplementation(async (path) => (path.startsWith("/v1/builds?") && answers.length ? answers.shift() : usual(path)));
    const wait = vi.fn(async () => {});
    await publish(api, everyone, { ...quiet, wait });
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a build Apple refused", { builds: [{ id: "b28", attributes: { processingState: "INVALID" } }] }, "could not process"],
    ["an internal-only export", { audienceType: "INTERNAL_ONLY" }, "internal testing only"],
    ["a build that can't be reviewed", { state: "MISSING_EXPORT_COMPLIANCE" }, "MISSING_EXPORT_COMPLIANCE"],
  ])("fails on %s", async (_name, options, message) => {
    const api = fakeApple(options);
    await expect(publish(api, everyone, quiet)).rejects.toThrow(message);
    expect(api.post.mock.calls.map(([path]) => path)).not.toContain("/v1/betaAppReviewSubmissions");
  });
});

describe("replacing the text on a live build", () => {
  const request = { notes: "NEW\\n\\n• One", buildNumber: "28" };
  /** App Store Connect that keeps the text it is given, changed by `keep`. */
  function withText(options, keep = (text) => text) {
    const saved = [{ id: "fr", attributes: { locale: "fr-FR", whatsNew: "Vieux" } }, { id: "loc", attributes: { locale: "en-US", whatsNew: "Old" } }];
    const api = fakeApple({ localizations: saved, ...options });
    api.patch.mockImplementation(async (_path, { data }) => {
      saved.find((item) => item.id === data.id).attributes.whatsNew = keep(data.attributes.whatsNew);
    });
    return api;
  }

  it("changes the English text and nothing else, then shows what Apple holds", async () => {
    const api = withText();
    const log = vi.fn();
    await replaceText(api, request, { log });
    expect(api.patch.mock.calls).toEqual([
      ["/v1/betaBuildLocalizations/loc", { data: { type: "betaBuildLocalizations", id: "loc", attributes: { whatsNew: "NEW\n\n• One" } } }],
    ]);
    expect(api.post).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join()).toContain("NEW\n\n• One");
  });

  it("fails when Apple holds something else afterwards", async () => {
    const api = withText({}, (text) => text.replace(/\n+/g, " "));
    await expect(replaceText(api, request, quiet)).rejects.toThrow("not the text that was sent");
  });

  it.each([
    ["an unknown build", { builds: [] }, {}, "no build 28"],
    ["a build Apple is still processing", { builds: [{ id: "b28", attributes: { version: "28", processingState: "PROCESSING" } }] }, {}, "not ready"],
    ["something that is not a build number", {}, { buildNumber: "1.0 (28)" }, "not a build number"],
    ["an empty text", {}, { notes: " " }, "empty"],
  ])("changes nothing for %s", async (_name, options, change, message) => {
    const api = withText(options);
    await expect(replaceText(api, { ...request, ...change }, quiet)).rejects.toThrow(message);
    expect(api.patch).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe("the TestFlight workflow", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const workflow = read(".github/workflows/testflight.yml");
  const jobs = Object.fromEntries(
    workflow.slice(workflow.indexOf("\njobs:")).split(/\n {2}(?=[a-z]+:\n)/).slice(1).map((text) => [text.split(":")[0], text]),
  );

  it("starts by hand only, and uploads only when asked", () => {
    const triggers = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\npermissions:"));
    expect(triggers.match(/^ {2}\w+:/gm)).toEqual(["  workflow_dispatch:"]);
    expect(triggers).toMatch(/ {6}upload:\n(?: {8}.*\n)*? {8}default: false\n/);
    expect(jobs.publish).toContain("if: ${{ inputs.upload }}");
    expect(jobs.sign).toMatch(/- name: Upload to TestFlight\n {8}if: \$\{\{ inputs\.upload \}\}/);
  });

  it("runs only the text job when it is given an existing build", () => {
    expect(jobs.text).toContain("if: ${{ inputs.text_only_build != '' }}");
    expect(jobs.check).toContain("if: ${{ inputs.text_only_build == '' }}");
    // A job is skipped along with one it needs, unless its condition says always().
    expect(jobs.build).toMatch(/^ {4}needs: check$/m);
    expect(jobs.sign).toMatch(/^ {4}needs: \[check, build\]$/m);
    expect(jobs.publish).toMatch(/^ {4}needs: \[check, sign\]$/m);
    for (const name of ["build", "sign", "publish"]) expect(jobs[name]).not.toMatch(/^ {4}if: .*(always|failure|cancelled)\(/m);

    expect(jobs.text).toMatch(/if: \$\{\{ inputs\.upload \}\}\n {8}run: \|\n.*::error[^\n]*\n {10}exit 1\n/);
    expect(jobs.text.match(/testflight\.mjs .*/g)).toEqual(["testflight.mjs text"]);
    expect(jobs.text).not.toMatch(/xcodebuild|altool/);
  });

  it("gives the key only to jobs locked to master, never to the one that runs the app's build", () => {
    expect(Object.keys(jobs)).toEqual(["text", "check", "build", "sign", "publish"]);
    for (const name of ["text", "check", "sign", "publish"]) expect(jobs[name]).toContain("environment: testflight");
    expect(jobs.build).not.toMatch(/secrets\.|environment:/);
  });

  it("exports a build that outside groups can get, with the number the workflow picked", () => {
    const options = read("scripts/testflight-export-options.plist");
    expect(options).toMatch(/<key>testFlightInternalTestingOnly<\/key>\s*<false\/>/);
    expect(options).toMatch(/<key>manageAppVersionAndBuildNumber<\/key>\s*<false\/>/);
  });
});
