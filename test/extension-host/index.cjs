const assert = require("node:assert/strict");
const vscode = require("vscode");

async function run() {
  const extension = vscode.extensions.getExtension("shortfuse.locopi");
  assert.ok(extension, "Packaged Locopi extension was not discovered by the extension host.");

  await extension.activate();
  assert.equal(extension.isActive, true, "Packaged Locopi extension did not activate.");

  const registeredCommands = new Set(await vscode.commands.getCommands(true));
  const commandContributions = /** @type {{ command: string }[]} */ (extension.packageJSON.contributes.commands);
  const contributedCommands = commandContributions.map((contribution) => contribution.command);
  assert.ok(contributedCommands.includes("locopi.status"), "Packaged manifest does not contribute locopi.status.");
  for (const command of contributedCommands) {
    assert.ok(registeredCommands.has(command), `Packaged extension did not register ${command}.`);
  }
}

module.exports = { run };