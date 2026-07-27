import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_PATH = fileURLToPath(new URL("../", import.meta.url));
const VENDORED_PREFIXES = ["data/vscode-dts/"];
const CONTENT_EXCLUDED_FILES = new Set(["package-lock.json", "scripts/check-release-leaks.js"]);
const CONTENT_PATTERNS = [
  {
    label: "machine-specific absolute path",
    pattern: /(?:\b[A-Za-z]:[\\/](?:Users|ai)[\\/]|\/(?:Users|home)\/[^/\s]+\/(?:AppData|Documents|workspaceStorage)\/)/iu
  },
  {
    label: "concrete model choice",
    pattern: /(?:Qwen3\.6|35B-A3B|llmfan46|\b(?:qwen|gemma|mistral|deepseek|llama|phi|gpt)(?:\d|[-_.:/][A-Za-z0-9_.:/+-]*\d))/iu
  },
  {
    label: "private key",
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/u
  },
  {
    label: "credential-like token",
    pattern: /(?:\bgh[pousr]_[A-Za-z0-9]{20,}\b|\bAKIA[0-9A-Z]{16}\b|\bsk-[A-Za-z0-9_-]{24,}\b|\bBearer\s+[A-Za-z0-9._~-]{24,}\b)/u
  }
];
const GIT_HISTORY_PATTERN = [
  String.raw`[A-Za-z]:[\\/](Users|ai)[\\/]`,
  String.raw`/(Users|home)/[^/[:space:]]+/(AppData|Documents|workspaceStorage)/`,
  String.raw`Qwen3[.]6|35B-A3B|llmfan46`,
  String.raw`(qwen|gemma|mistral|deepseek|llama|phi|gpt)([0-9]|[-_.:/][A-Za-z0-9_.:/+-]*[0-9])`,
  String.raw`-----BEGIN [A-Z ]*PRIVATE KEY-----`,
  String.raw`gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{24,}|Bearer[[:space:]]+[A-Za-z0-9._~-]{24,}`
].join("|");

const releaseCandidateFiles = gitLines(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
checkReleaseCandidateFileNames(releaseCandidateFiles, "release candidate");
await checkCurrentFiles(releaseCandidateFiles, "release candidate file");
await checkPackageFiles();
checkReachableHistory();

console.log("Locopi release leakage check passed.");

/**
 * @param {string[]} files
 * @param {string} source
 */
function checkReleaseCandidateFileNames(files, source) {
  const suspicious = files.find((file) => /(?:^|\/)(?:\.env|[^/]*\.(?:gguf|log|tgz|vsix))$/iu.test(file) && file !== ".env.example");
  if (suspicious) {
    throw new Error(`Potentially private or generated filename in ${source}: ${suspicious}`);
  }
  for (const file of files) {
    checkText(file, `filename in ${source}`);
  }
}

async function checkPackageFiles() {
  const result = spawnSync(npmCommand(), npmCommandArgs(["pack", "--dry-run", "--json", "--ignore-scripts"]), {
    cwd: ROOT_PATH,
    encoding: "utf8"
  });
  assertSuccessful(result, "npm package leakage inspection");
  const report = JSON.parse(result.stdout);
  const packageReport = Array.isArray(report) ? report[0] : undefined;
  if (!packageReport || typeof packageReport !== "object" || !Array.isArray(packageReport.files)) {
    throw new TypeError("npm pack --dry-run --json returned an unexpected report.");
  }
  const packageFiles = /** @type {unknown[]} */ (packageReport.files).flatMap((file) => file && typeof file === "object" && "path" in file && typeof file.path === "string" ? [normalizePath(file.path)] : []);
  await checkCurrentFiles(packageFiles, "packaged file");
}

/**
 * @param {string[]} files
 * @param {string} source
 */
async function checkCurrentFiles(files, source) {
  for (const file of files) {
    if (CONTENT_EXCLUDED_FILES.has(file) || VENDORED_PREFIXES.some((prefix) => file.startsWith(prefix))) {
      continue;
    }
    const absolutePath = path.join(ROOT_PATH, file);
    const contents = await readFile(absolutePath);
    if (contents.includes(0)) {
      continue;
    }
    checkText(contents.toString("utf8"), `${source} ${file}`);
  }
}

function checkReachableHistory() {
  const commits = gitOutput(["rev-list", "HEAD"]).trim().split(/\r?\n/u).filter(Boolean);
  for (const commit of commits) {
    checkText(gitOutput(["show", "--no-patch", "--format=%B", commit]), `commit message ${commit}`);
    const historicalFiles = gitLines(["ls-tree", "-r", "-z", "--name-only", commit]);
    checkReleaseCandidateFileNames(historicalFiles, `reachable commit ${commit}`);
    const result = spawnSync("git", [
      "grep",
      "-I",
      "-n",
      "-i",
      "-E",
      GIT_HISTORY_PATTERN,
      commit,
      "--",
      ".",
      ":(exclude)data/vscode-dts/**",
      ":(exclude)package-lock.json",
      ":(exclude)scripts/check-release-leaks.js"
    ], {
      cwd: ROOT_PATH,
      encoding: "utf8"
    });
    if (result.status === 0) {
      throw new Error(`Potential release leakage remains in reachable commit ${commit}:\n${result.stdout.trim()}`);
    }
    if (result.status !== 1) {
      assertSuccessful(result, `Git history leakage inspection for ${commit}`);
    }
  }
}

/**
 * @param {string} text
 * @param {string} source
 */
function checkText(text, source) {
  for (const { label, pattern } of CONTENT_PATTERNS) {
    const match = pattern.exec(text);
    if (match) {
      const line = text.slice(0, match.index).split(/\r?\n/u).length;
      throw new Error(`Potential ${label} in ${source}:${line}: ${JSON.stringify(match[0])}`);
    }
  }
}

/** @param {string[]} args */
function gitLines(args) {
  return gitOutput(args).split("\0").map((value) => normalizePath(value)).filter(Boolean);
}

/** @param {string[]} args */
function gitOutput(args) {
  const result = spawnSync("git", args, { cwd: ROOT_PATH, encoding: "utf8" });
  assertSuccessful(result, `git ${args[0]}`);
  return result.stdout;
}

/**
 * @param {ReturnType<typeof spawnSync>} result
 * @param {string} label
 */
function assertSuccessful(result, label) {
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? 1}.\n${String(result.stderr ?? "").trim()}`);
  }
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
