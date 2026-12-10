import * as vscode from "vscode";

export const MARKETPLACE_REVIEW_URL =
  "https://marketplace.visualstudio.com/items?itemName=PatrickPhan.kafka-manager&ssr=false#review-details";
export const GITHUB_REPO_URL = "https://github.com/phankieuphu/vscode-kafka";

const KEY_FIRST_SEEN = "kafka.growth.firstSeenAt";
const KEY_CONNECT_COUNT = "kafka.growth.connectCount";
const KEY_PROMPTED = "kafka.growth.prompted";

export const MIN_CONNECTIONS = 5;
export const MIN_DAYS_INSTALLED = 7;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface PromptStorage {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void> | Promise<void>;
}

export type ReviewChoice = "rate" | "star" | "dismiss";

export type PromptPresenter = () => Thenable<ReviewChoice | undefined> | Promise<ReviewChoice | undefined>;

const defaultPresenter: PromptPresenter = async () => {
  const rate = "Rate on Marketplace";
  const star = "Star on GitHub";
  const dismiss = "Don't ask again";
  const choice = await vscode.window.showInformationMessage(
    "Enjoying Kafka Manager? A quick rating or GitHub star helps other Kafka engineers discover it.",
    rate,
    star,
    dismiss,
  );
  if (choice === rate) {
    return "rate";
  }
  if (choice === star) {
    return "star";
  }
  return "dismiss";
};

/**
 * Records a successful cluster connection and, at most once after the user has
 * used the extension meaningfully (>= 5 connections and >= 7 days), shows a
 * non-blocking prompt to rate on the Marketplace or star on GitHub.
 */
export async function recordSuccessfulConnection(
  storage: PromptStorage,
  now: number = Date.now(),
  present: PromptPresenter = defaultPresenter,
  openUrl: (url: string) => Thenable<boolean> | Promise<boolean> = (url) =>
    vscode.env.openExternal(vscode.Uri.parse(url)),
): Promise<boolean> {
  if (storage.get<boolean>(KEY_PROMPTED)) {
    return false;
  }

  let firstSeen = storage.get<number>(KEY_FIRST_SEEN);
  if (typeof firstSeen !== "number" || !Number.isFinite(firstSeen)) {
    firstSeen = now;
    await storage.update(KEY_FIRST_SEEN, firstSeen);
  }

  const nextCount = (storage.get<number>(KEY_CONNECT_COUNT) ?? 0) + 1;
  await storage.update(KEY_CONNECT_COUNT, nextCount);

  if (nextCount < MIN_CONNECTIONS || now - firstSeen < MIN_DAYS_INSTALLED * MS_PER_DAY) {
    return false;
  }

  // Mark prompted immediately so concurrent connections never show duplicates.
  await storage.update(KEY_PROMPTED, true);

  const choice = await present();
  if (choice === "rate") {
    await openUrl(MARKETPLACE_REVIEW_URL);
  } else if (choice === "star") {
    await openUrl(GITHUB_REPO_URL);
  }
  return true;
}
