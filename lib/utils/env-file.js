/**
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseEnvFile(text) {
  /** @type {Record<string, string>} */
  const values = {};
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const match = /^(?<key>[A-Z_][A-Z0-9_]*)\s*=\s*(?<value>.*)$/u.exec(line);
    if (!match?.groups) {
      continue;
    }

    values[match.groups.key] = parseEnvValue(match.groups.value.trim());
  }
  return values;
}

/** @param {string} value */
function parseEnvValue(value) {
  if (value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replaceAll(String.raw`\n`, "\n").replaceAll(String.raw`\"`, '"');
  }
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1);
  }
  return value;
}
