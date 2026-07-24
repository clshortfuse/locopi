import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootPath = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const packageName = safePackageFilePart(String(manifest.name ?? "locopi"));
const packageVersion = safePackageFilePart(String(manifest.version ?? "0.0.0"));
const outputPath = path.join(rootPath, "out", `${packageName}-${packageVersion}.vsix`);

mkdirSync(new URL("../out/", import.meta.url), { recursive: true });

const vsceArgs = [
  "package",
  "--no-dependencies",
  "--no-rewrite-relative-links",
  "--skip-license",
  "--allow-missing-repository",
  "--out",
  outputPath
];
const vscePath = path.join(rootPath, "node_modules", "@vscode", "vsce", "vsce");
const result = spawnSync(process.execPath, [vscePath, ...vsceArgs], {
  cwd: rootPath,
  stdio: "inherit"
});

if (result.error) {
  throw result.error;
}

process.exitCode = result.status ?? 1;

/** @param {string} value */
function safePackageFilePart(value) {
  return value
    .replaceAll("@", "")
    .replaceAll("/", "-")
    .replaceAll(/[^A-Za-z0-9._-]+/gu, "-");
}
