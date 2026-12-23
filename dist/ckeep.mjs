#!/usr/bin/env node

// src/main.ts
import { appendFileSync, existsSync } from "fs";
import { join as join2 } from "path";

// src/node-version.ts
var MIN_NODE = 20;
function nodeError(version) {
  if (Number.parseInt(version, 10) >= MIN_NODE) return null;
  return `ckeep: \u043D\u0443\u0436\u0435\u043D Node ${MIN_NODE} \u0438\u043B\u0438 \u043D\u043E\u0432\u0435\u0435, \u0441\u0435\u0439\u0447\u0430\u0441 ${version} / Node ${MIN_NODE}+ required, found ${version}`;
}

// src/paths.ts
import { homedir } from "os";
import { dirname, isAbsolute, join, relative, resolve } from "path";
function storeDir() {
  return process.env.CKEEP_HOME || join(homedir(), ".ckeep");
}

// src/main.ts
var error = nodeError(process.versions.node);
if (!error) {
  import("./app.mjs");
} else if (process.argv.includes("--quiet")) {
  logQuietly(error);
} else {
  console.error(error);
  process.exitCode = 1;
}
function logQuietly(line) {
  try {
    if (!existsSync(join2(storeDir(), "config.json"))) return;
    appendFileSync(join2(storeDir(), "import.log"), `${(/* @__PURE__ */ new Date()).toISOString()} ${line}
`, { mode: 384 });
  } catch {
  }
}
