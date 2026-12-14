import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { tempDir } from "../../lib/testing/index.ts";
import { shellOnPath } from "./launcher.ts";

test("commands run in the first bash on the agent's PATH, and in sh where there is none", (t) => {
  const none = tempDir(t, "no-bash");
  assert.deepEqual(shellOnPath(none), { path: "/bin/sh", name: "sh" });

  const found = tempDir(t, "bash");
  const bash = join(found, "bash");
  writeFileSync(bash, "#!/bin/sh\n");
  chmodSync(bash, 0o755);
  assert.deepEqual(shellOnPath([none, found].join(delimiter)), { path: bash, name: "bash" });
});
