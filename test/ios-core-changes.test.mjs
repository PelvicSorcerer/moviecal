import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { comparisonRef, shouldRunIosCore } from "../scripts/ios-core-changes.mjs";

const BEFORE = "a".repeat(40);
const gitWith = (...paths) => vi.fn(() => paths.map((path) => `${path}\0`).join(""));

describe("lane-ios-core change detection", () => {
  it.each([
    ["an app file", ["ios/Moviecal/App/MoviecalApp.swift"], true],
    ["its own workflow", [".github/workflows/ios-core-verify.yml"], true],
    ["its own detection script", ["scripts/ios-core-changes.mjs"], true],
    ["a mixed change", ["src/app/page.tsx", "ios/Moviecal/Info.plist"], true],
    ["a web change", ["src/app/page.tsx"], false],
    ["docs about iOS", ["docs/operators/ios-manual-testing.md", "AGENTS.md"], false],
    ["the Mac lane's workflow", [".github/workflows/ios-verify.yml"], false],
    ["an empty change", [], false],
  ])("for %s", (_name, paths, expected) => {
    expect(shouldRunIosCore({ eventName: "pull_request", runGit: gitWith(...paths) })).toBe(expected);
  });

  it("compares a pull request with its base, not with the previous push", () => {
    const runGit = gitWith("ios/Moviecal/Info.plist");
    expect(shouldRunIosCore({ eventName: "pull_request", before: BEFORE, runGit })).toBe(true);
    expect(runGit).toHaveBeenCalledWith(["diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD"]);
  });

  it("compares a push with the commit before it", () => {
    expect(comparisonRef({ eventName: "push", before: BEFORE })).toBe(BEFORE);
  });

  it.each([
    ["a manual run", { eventName: "workflow_dispatch" }],
    ["a push with no usable previous commit", { eventName: "push", before: "0".repeat(40) }],
    ["an unknown event", {}],
  ])("runs the lane for %s", (_name, input) => {
    const runGit = gitWith();
    expect(shouldRunIosCore({ ...input, runGit })).toBe(true);
    expect(runGit).not.toHaveBeenCalled();
  });

  it("does not hide a git failure, so the workflow falls back to running the lane", () => {
    const runGit = () => { throw new Error("bad revision"); };
    expect(() => shouldRunIosCore({ eventName: "pull_request", runGit })).toThrow("bad revision");
  });
});

describe("ios-core-verify workflow", () => {
  const workflow = readFileSync(new URL("../.github/workflows/ios-core-verify.yml", import.meta.url), "utf8");

  it("reports on every pull request, so a required check can never be left waiting", () => {
    const triggers = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\npermissions:"));
    expect(triggers).toMatch(/^ {2}pull_request:$/m);
    expect(triggers).not.toMatch(/^\s*paths(-ignore)?:/m);
  });

  it("skips the lane only on an explicit false, never because detection failed", () => {
    expect(workflow).toContain("needs.changes.result != 'success' || needs.changes.outputs.should_run != 'false'");
  });
});
