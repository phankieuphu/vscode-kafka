import * as vscode from "vscode";

export const EXTENSION_ID = "PatrickPhan.kafka-manager";

interface ExtensionsJson {
  recommendations?: string[];
  [key: string]: unknown;
}

/**
 * Strips simple JSONC comments (// and /* ... *\/) so existing
 * `.vscode/extensions.json` files with comments can still be parsed safely.
 */
export function parseExtensionsJson(raw: string): ExtensionsJson | undefined {
  const stripped = raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1")
    .replace(/,\s*([}\]])/g, "$1")
    .trim();
  if (!stripped) {
    return {};
  }
  try {
    const parsed = JSON.parse(stripped);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as ExtensionsJson)
      : undefined;
  } catch {
    return undefined;
  }
}

export function hasRecommendation(doc: ExtensionsJson, extensionId = EXTENSION_ID): boolean {
  if (!Array.isArray(doc.recommendations)) {
    return false;
  }
  const target = extensionId.toLowerCase();
  return doc.recommendations.some(
    (entry) => typeof entry === "string" && entry.toLowerCase() === target,
  );
}

export function addRecommendation(doc: ExtensionsJson, extensionId = EXTENSION_ID): ExtensionsJson {
  const existing = Array.isArray(doc.recommendations)
    ? doc.recommendations.filter((entry): entry is string => typeof entry === "string")
    : [];
  if (hasRecommendation({ recommendations: existing }, extensionId)) {
    return { ...doc, recommendations: existing };
  }
  return {
    ...doc,
    recommendations: [...existing, extensionId],
  };
}

/**
 * When a user saves a Kafka cluster to workspace settings (.vscode/settings.json),
 * offer a one-click prompt to add Kafka Manager to `.vscode/extensions.json` so
 * teammates cloning the repo get prompted to install it.
 */
export async function maybePromptTeamRecommend(folderUri?: vscode.Uri): Promise<boolean> {
  const root = folderUri ?? vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!root) {
    return false;
  }

  const vscodeDir = vscode.Uri.joinPath(root, ".vscode");
  const fileUri = vscode.Uri.joinPath(vscodeDir, "extensions.json");

  let existingDoc: ExtensionsJson = {};
  try {
    const bytes = await vscode.workspace.fs.readFile(fileUri);
    const parsed = parseExtensionsJson(Buffer.from(bytes).toString("utf8"));
    if (!parsed) {
      return false;
    }
    if (hasRecommendation(parsed)) {
      return false;
    }
    existingDoc = parsed;
  } catch {
    // File does not exist yet; we can create it if the user accepts.
  }

  const addAction = "Add to extensions.json";
  const choice = await vscode.window.showInformationMessage(
    "Add Kafka Manager to .vscode/extensions.json so teammates cloning this repo get prompted to install it?",
    addAction,
    "Not now",
  );
  if (choice !== addAction) {
    return false;
  }

  const updated = addRecommendation(existingDoc);
  await vscode.workspace.fs.createDirectory(vscodeDir);
  await vscode.workspace.fs.writeFile(
    fileUri,
    Buffer.from(`${JSON.stringify(updated, null, 2)}\n`, "utf8"),
  );
  return true;
}
