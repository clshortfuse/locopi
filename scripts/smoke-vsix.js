import { access, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import AdmZip from "adm-zip";
import { runTests } from "@vscode/test-electron";

const ROOT_DIRECTORY = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const version = String(manifest.version);
const vscodeVersion = process.env.LOCOPI_VSCODE_VERSION ?? String(manifest.engines.vscode).replace(/^[^\d]*/u, "");
const vsixPath = path.resolve(ROOT_DIRECTORY, process.env.LOCOPI_VSIX_PATH ?? `out/locopi-${version}.vsix`);
const smokeRoot = path.resolve(ROOT_DIRECTORY, "out/extension-host-smoke");
const extractedRoot = path.join(smokeRoot, "package");
const extensionDevelopmentPath = path.join(extractedRoot, "extension");
const extensionTestsPath = fileURLToPath(new URL("../test/extension-host/index.cjs", import.meta.url));
const workspacePath = path.join(smokeRoot, "workspace");

if (!/^\d+\.\d+\.\d+$/u.test(vscodeVersion)) {
  throw new Error(`Cannot derive an exact VS Code version from ${JSON.stringify(manifest.engines.vscode)}.`);
}

await access(vsixPath).catch((error) => {
  throw new Error(`Packaged VSIX not found at ${vsixPath}. Run npm run package:vsix first.`, { cause: error });
});
await rm(extractedRoot, { force: true, recursive: true });
await mkdir(workspacePath, { recursive: true });
new AdmZip(vsixPath).extractAllTo(extractedRoot, true);

await runTests({
  extensionDevelopmentPath,
  extensionTestsPath,
  launchArgs: [
    workspacePath,
    "--disable-extensions",
    "--disable-workspace-trust",
    "--enable-proposed-api",
    "shortfuse.locopi",
    "--skip-welcome"
  ],
  version: vscodeVersion
});