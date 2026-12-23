#!/usr/bin/env node

// src/import-log.ts
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "fs";
import { join as join2 } from "path";

// src/paths.ts
import { homedir } from "os";
import { dirname, isAbsolute, join, relative, resolve } from "path";
function storeDir() {
  return process.env.CKEEP_HOME || join(homedir(), ".ckeep");
}

// src/import-log.ts
var KEEP = 200;
function logErrors(messages) {
  try {
    if (messages.length === 0 || !existsSync(join2(storeDir(), "config.json"))) return;
    const file = join2(storeDir(), "import.log");
    const old = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((line) => line !== "") : [];
    const lines = [...old];
    const now = (/* @__PURE__ */ new Date()).toISOString();
    for (const message of messages) {
      const last = lines[lines.length - 1];
      if (last === void 0 || withoutTime(last) !== message) lines.push(`${now} ${message}`);
    }
    if (lines.length > old.length) replace(file, lines.slice(-KEEP).map((line) => `${line}
`).join(""));
  } catch {
  }
}
var withoutTime = (line) => line.replace(/^\S+ /, "");
function replace(file, text) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, text, { mode: 384 });
    renameSync(temporary, file);
  } catch (e) {
    if (existsSync(temporary)) unlinkSync(temporary);
    throw e;
  }
}

// src/node-version.ts
var MIN_NODE = 20;
function nodeError(version) {
  if (Number.parseInt(version, 10) >= MIN_NODE) return null;
  return `ckeep: \u043D\u0443\u0436\u0435\u043D Node ${MIN_NODE} \u0438\u043B\u0438 \u043D\u043E\u0432\u0435\u0435, \u0441\u0435\u0439\u0447\u0430\u0441 ${version} / Node ${MIN_NODE}+ required, found ${version}`;
}

// src/main.ts
var error = nodeError(process.versions.node);
if (!error) {
  import("./app.mjs");
} else if (process.argv.includes("--quiet")) {
  logErrors([error]);
} else {
  console.error(error);
  process.exitCode = 1;
}
