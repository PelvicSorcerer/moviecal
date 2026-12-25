import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflowsDir = new URL("../.github/workflows/", import.meta.url);
const read = (name) => readFileSync(new URL(name, workflowsDir), "utf8");

describe("Mac runner usage", () => {
  it("starts ios-verify by hand only, never from a push or pull request", () => {
    const workflow = read("ios-verify.yml");
    const triggers = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\npermissions:"));
    expect(triggers.trim()).toBe("on:\n  workflow_dispatch:");
  });

  it("uses a self-hosted runner in no other workflow", () => {
    const others = readdirSync(workflowsDir).filter((name) => name !== "ios-verify.yml");
    expect(others.filter((name) => /^\s*(-\s*|runs-on:.*)self-hosted/m.test(read(name)))).toEqual([]);
  });
});
