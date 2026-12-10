import * as assert from "assert";
import {
  GITHUB_REPO_URL,
  MARKETPLACE_REVIEW_URL,
  MIN_CONNECTIONS,
  MIN_DAYS_INSTALLED,
  PromptStorage,
  recordSuccessfulConnection,
} from "../growth/reviewPrompt";
import {
  addRecommendation,
  EXTENSION_ID,
  hasRecommendation,
  parseExtensionsJson,
} from "../growth/teamRecommend";
import { formatClusterReport, formatGroupReport } from "../growth/incidentReport";
import { ClusterOverview, GroupDetails, GroupOffsetEntry } from "../kafka/types";

function memoryStorage(): PromptStorage & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get<T>(key: string): T | undefined {
      return data.get(key) as T | undefined;
    },
    async update(key: string, value: unknown): Promise<void> {
      data.set(key, value);
    },
  };
}

suite("Growth loops", () => {
  suite("reviewPrompt", () => {
    const dayMs = 24 * 60 * 60 * 1000;
    const t0 = Date.UTC(2026, 11, 1);

    test("waits until both minimum connections and minimum days are met", async () => {
      const store = memoryStorage();
      let shown = 0;
      const present = async () => {
        shown++;
        return "dismiss" as const;
      };

      // 5 connections on day 0 -> should not prompt yet
      for (let i = 0; i < MIN_CONNECTIONS; i++) {
        const didShow = await recordSuccessfulConnection(store, t0 + i * 1000, present, async () => true);
        assert.strictEqual(didShow, false);
      }
      assert.strictEqual(shown, 0);

      // Next connection after 7 days -> prompts once
      const triggered = await recordSuccessfulConnection(
        store,
        t0 + MIN_DAYS_INSTALLED * dayMs,
        present,
        async () => true,
      );
      assert.strictEqual(triggered, true);
      assert.strictEqual(shown, 1);

      // Subsequent connections never prompt again
      const again = await recordSuccessfulConnection(
        store,
        t0 + (MIN_DAYS_INSTALLED + 30) * dayMs,
        present,
        async () => true,
      );
      assert.strictEqual(again, false);
      assert.strictEqual(shown, 1);
    });

    test("opens Marketplace review URL when user chooses rate", async () => {
      const store = memoryStorage();
      const opened: string[] = [];
      for (let i = 0; i < MIN_CONNECTIONS - 1; i++) {
        await recordSuccessfulConnection(store, t0, async () => "rate", async (u) => {
          opened.push(u);
          return true;
        });
      }
      const triggered = await recordSuccessfulConnection(
        store,
        t0 + MIN_DAYS_INSTALLED * dayMs,
        async () => "rate",
        async (u) => {
          opened.push(u);
          return true;
        },
      );
      assert.strictEqual(triggered, true);
      assert.deepStrictEqual(opened, [MARKETPLACE_REVIEW_URL]);
    });

    test("opens GitHub URL when user chooses star", async () => {
      const store = memoryStorage();
      const opened: string[] = [];
      for (let i = 0; i < MIN_CONNECTIONS - 1; i++) {
        await recordSuccessfulConnection(store, t0, async () => "star", async (u) => {
          opened.push(u);
          return true;
        });
      }
      await recordSuccessfulConnection(
        store,
        t0 + MIN_DAYS_INSTALLED * dayMs,
        async () => "star",
        async (u) => {
          opened.push(u);
          return true;
        },
      );
      assert.deepStrictEqual(opened, [GITHUB_REPO_URL]);
    });
  });

  suite("teamRecommend", () => {
    test("parses JSONC extensions.json with comments and trailing commas", () => {
      const raw = `{
        // Team extensions
        "recommendations": [
          "dbaeumer.vscode-eslint",
        ]
      }`;
      const parsed = parseExtensionsJson(raw);
      assert.deepStrictEqual(parsed, { recommendations: ["dbaeumer.vscode-eslint"] });
    });

    test("detects and adds Kafka Manager recommendation idempotently", () => {
      const doc = { recommendations: ["dbaeumer.vscode-eslint"] };
      assert.strictEqual(hasRecommendation(doc), false);

      const updated = addRecommendation(doc);
      assert.strictEqual(hasRecommendation(updated), true);
      assert.deepStrictEqual(updated.recommendations, ["dbaeumer.vscode-eslint", EXTENSION_ID]);

      // Case-insensitive idempotency
      const upper = { recommendations: [EXTENSION_ID.toUpperCase()] };
      assert.strictEqual(hasRecommendation(upper), true);
      assert.strictEqual(addRecommendation(upper).recommendations?.length, 1);
    });
  });

  suite("incidentReport", () => {
    test("formats cluster Markdown report with unhealthy topics, lagging groups, and footer", () => {
      const overview: ClusterOverview = {
        clusterId: "c1",
        controllerId: 1,
        brokers: [{ nodeId: 1, host: "b1", port: 9092, isController: true, leaderCount: 12, replicaCount: 12 }],
        topics: [
          { name: "orders", partitionCount: 6, replicationFactor: 3, underReplicated: 0, offline: 0, messageCount: "1000" },
          { name: "orders-dlq", partitionCount: 3, replicationFactor: 3, underReplicated: 2, offline: 1, messageCount: "50" },
        ],
        groups: [
          { groupId: "checkout", state: "Stable", memberCount: 3, topics: ["orders"], totalLag: "14280" },
          { groupId: "idle-ok", state: "Stable", memberCount: 1, topics: ["orders"], totalLag: "0" },
        ],
        totals: {
          brokers: 1,
          topics: 2,
          partitions: 9,
          underReplicated: 2,
          offline: 1,
          groups: 2,
          totalLag: "14280",
        },
      };

      const md = formatClusterReport("prod-us-east", overview, new Date("2026-12-10T00:00:00.000Z"));
      assert.ok(md.includes("## Kafka Cluster Report — `prod-us-east`"));
      assert.ok(md.includes("1 offline, 2 under-replicated"));
      assert.ok(md.includes("| `orders-dlq` | 3 | 1 | 2 |"));
      assert.ok(md.includes("| `checkout` | Stable | 3 | 14,280 |"));
      assert.ok(!md.includes("idle-ok"));
      assert.ok(md.includes("Kafka Manager for VS Code"));
    });

    test("formats consumer group Markdown report sorted by lag desc", () => {
      const details: GroupDetails = {
        groupId: "checkout",
        state: "Stable",
        protocol: "range",
        protocolType: "consumer",
        members: [{ memberId: "m1", clientId: "c1", clientHost: "/10.0.0.1", assignment: [] }],
      };
      const offsets: GroupOffsetEntry[] = [
        { topic: "orders", partition: 0, offset: "100", low: "0", high: "110", lag: "10" },
        { topic: "orders", partition: 2, offset: "50", low: "0", high: "1050", lag: "1000" },
      ];

      const md = formatGroupReport("prod-us-east", details, offsets, new Date("2026-12-10T00:00:00.000Z"));
      assert.ok(md.includes("## Kafka Consumer Group Report — `checkout`"));
      assert.ok(md.includes("**Total Lag:** 1,010"));
      assert.ok(md.indexOf("| `orders` | 2 |") < md.indexOf("| `orders` | 0 |"));
      assert.ok(md.includes("Kafka Manager for VS Code"));
    });
  });
});
