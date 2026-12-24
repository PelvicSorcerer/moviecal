// Decide whether `lane-ios-core` (.github/workflows/ios-core-verify.yml) needs
// a Mac, or can be skipped because the change has nothing to do with iOS.
//
// `lane-ios-core` is meant to be a required check, and GitHub counts a skipped
// job as passing. So the decision covers the whole pull request, never only its
// latest push: otherwise a docs-only push on top of a failing iOS change would
// turn the check green. (scripts/ios-lane-changes.mjs, which decides for the
// Mac's `lane-ios`, compares push by push.)
//
// Any error exits non-zero, and the workflow then runs the lane.

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const WORKFLOW = ".github/workflows/ios-core-verify.yml";
const SCRIPT = "scripts/ios-core-changes.mjs";
const SHA = /^(?!0+$)[0-9a-f]{40}$/i;

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

export function isIosCorePath(file) {
  return file.startsWith("ios/") || file === WORKFLOW || file === SCRIPT;
}

/**
 * The commit to compare HEAD with, or null when the lane should simply run.
 *
 * - `pull_request`: the checkout is GitHub's merge commit, whose first parent
 *   is the base branch, so the comparison is exactly what the PR changes.
 * - `push`: the commit the branch pointed at before the push.
 * - anything else (a manual run): null.
 */
export function comparisonRef({ eventName, before } = {}) {
  if (eventName === "pull_request") return "HEAD^1";
  if (eventName === "push" && SHA.test(before || "")) return before;
  return null;
}

export function shouldRunIosCore({ eventName, before, runGit = git } = {}) {
  const ref = comparisonRef({ eventName, before });
  if (!ref) return true;
  // --no-renames lists both sides of a move, so moving a file out of ios/ counts.
  return runGit(["diff", "--name-only", "--no-renames", "-z", ref, "HEAD"])
    .split("\0")
    .filter(Boolean)
    .some(isIosCorePath);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const shouldRun = shouldRunIosCore({ eventName: process.env.EVENT_NAME, before: process.env.BEFORE });
  console.log(`should_run=${shouldRun}`);
}
