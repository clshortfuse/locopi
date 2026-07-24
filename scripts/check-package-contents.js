import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_PATH = fileURLToPath(new URL("../", import.meta.url));
const result = spawnSync(npmCommand(), npmCommandArgs(["pack", "--dry-run", "--json", "--ignore-scripts"]), {
  cwd: ROOT_PATH,
  encoding: "utf8"
});
if (result.error) {
  throw result.error;
}
if (result.status !== 0) {
  throw new Error(`npm package content inspection failed with exit code ${result.status ?? 1}.\n${result.stderr}`);
}

const report = JSON.parse(result.stdout);
const packageReport = Array.isArray(report) ? report[0] : undefined;
if (!packageReport || typeof packageReport !== "object" || !Array.isArray(packageReport.files)) {
  throw new TypeError("npm pack --dry-run --json returned an unexpected report.");
}
const packageFiles = /** @type {unknown[]} */ (packageReport.files);
const packagedFiles = new Set(packageFiles.flatMap((file) => file && typeof file === "object" && "path" in file && typeof file.path === "string" ? [normalizePath(file.path)] : []));

for (const requiredPath of [
  "package.json",
  "extension.js",
  "data/Local.js",
  "data/vscode-instruction-overrides.json",
  "lib/vscode/language-model-provider.js",
  "types/extension.d.ts",
  "media/icon.png",
  "README.md",
  "docs/cocopi-parity.md"
]) {
  assertPackaged(packagedFiles, requiredPath);
}

for (const deniedPrefix of [".github/", "data/vscode-dts/", "out/", "scripts/", "test/"]) {
  const leaked = [...packagedFiles].find((file) => file.startsWith(deniedPrefix));
  if (leaked) {
    throw new Error(`Development-only package content leaked through ${deniedPrefix}: ${leaked}`);
  }
}

for (const sourcePath of await relativeJavaScriptFiles(path.join(ROOT_PATH, "lib"), "lib")) {
  assertPackaged(packagedFiles, sourcePath);
  assertPackaged(packagedFiles, `types/${sourcePath.slice(0, -3)}.d.ts`);
}

console.log(`Locopi package content check passed (${packagedFiles.size} files).`);

/**
 * @param {Set<string>} files
 * @param {string} requiredPath
 */
function assertPackaged(files, requiredPath) {
  if (!files.has(requiredPath)) {
    throw new Error(`Required package content is missing: ${requiredPath}`);
  }
}

/**
 * @param {string} directory
 * @param {string} prefix
 * @returns {Promise<string[]>}
 */
async function relativeJavaScriptFiles(directory, prefix) {
  const entries = await readdir(directory, { withFileTypes: true });
  /** @type {string[][]} */
  const files = await Promise.all(entries.map(async (entry) => {
    const relativePath = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      return relativeJavaScriptFiles(path.join(directory, entry.name), relativePath);
    }
    return entry.isFile() && entry.name.endsWith(".js") ? [relativePath] : [];
  }));
  return files.flat();
}

/** @param {string} value */
function normalizePath(value) {
  return value.replaceAll("\\", "/").replace(/^\.\//u, "");
}

function npmCommand() {
  return process.platform === "win32" ? process.env.ComSpec ?? "cmd.exe" : "npm";
}

/** @param {string[]} args */
function npmCommandArgs(args) {
  if (process.platform !== "win32") {
    return args;
  }
  return ["/d", "/s", "/c", ["npm", ...args].map((argument) => windowsCommandArgument(argument)).join(" ")];
}

/** @param {string} value */
function windowsCommandArgument(value) {
  return /^[A-Za-z0-9._:@/\\-]+$/u.test(value) ? value : `"${value.replaceAll('"', String.raw`\"`)}"`;
}