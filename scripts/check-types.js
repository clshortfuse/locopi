import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_PATH = fileURLToPath(new URL("../", import.meta.url));
const TYPES_PATH = path.join(ROOT_PATH, "types");
const temporaryTypesPath = await mkdtemp(path.join(tmpdir(), "locopi-types-"));

try {
  const tscPath = path.join(ROOT_PATH, "node_modules", "typescript", "bin", "tsc");
  const result = spawnSync(process.execPath, [tscPath, "-p", "tsconfig.types.json", "--outDir", temporaryTypesPath], {
    cwd: ROOT_PATH,
    stdio: "inherit"
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Declaration generation failed with exit code ${result.status ?? 1}.`);
  }

  const expectedFiles = await relativeFiles(temporaryTypesPath);
  const actualFiles = await relativeFiles(TYPES_PATH);
  const allFiles = [...new Set([...expectedFiles, ...actualFiles])].toSorted();
  /** @type {string[]} */
  const differences = [];
  for (const relativePath of allFiles) {
    if (!expectedFiles.includes(relativePath)) {
      differences.push(`obsolete: types/${relativePath}`);
      continue;
    }
    if (!actualFiles.includes(relativePath)) {
      differences.push(`missing: types/${relativePath}`);
      continue;
    }
    const [expected, actual] = await Promise.all([
      readFile(path.join(temporaryTypesPath, relativePath)),
      readFile(path.join(TYPES_PATH, relativePath))
    ]);
    if (!expected.equals(actual)) {
      differences.push(`stale: types/${relativePath}`);
    }
  }

  if (differences.length > 0) {
    throw new Error(`Generated declarations are not current. Run npm run types.\n${differences.map((difference) => `- ${difference}`).join("\n")}`);
  }
  console.log(`Locopi declaration freshness check passed (${actualFiles.length} files).`);
} finally {
  await rm(temporaryTypesPath, { recursive: true, force: true });
}

/**
 * @param {string} rootPath
 * @param {string} [relativePath]
 * @returns {Promise<string[]>}
 */
async function relativeFiles(rootPath, relativePath = "") {
  let entries;
  try {
    entries = await readdir(path.join(rootPath, relativePath), { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
  const files = await Promise.all(entries.map(async (entry) => {
    const childPath = path.join(relativePath, entry.name);
    return entry.isDirectory() ? relativeFiles(rootPath, childPath) : [childPath.replaceAll(path.sep, "/")];
  }));
  return files.flat().toSorted();
}