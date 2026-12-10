import { ClusterOverview, GroupDetails, GroupOffsetEntry } from "../kafka/types";

const FOOTER =
  "*Generated with [Kafka Manager for VS Code](https://marketplace.visualstudio.com/items?itemName=PatrickPhan.kafka-manager)*";

function fmtBigInt(value: string | bigint): string {
  try {
    return BigInt(value).toLocaleString("en-US");
  } catch {
    return String(value);
  }
}

/**
 * Formats a concise, paste-ready Markdown incident/health report for Slack,
 * Jira, or GitHub Issues from a Cluster Dashboard overview.
 */
export function formatClusterReport(
  clusterName: string,
  overview: ClusterOverview,
  capturedAt: Date = new Date(),
): string {
  const lines: string[] = [
    `## Kafka Cluster Report — \`${clusterName}\``,
    "",
    `- **Captured:** ${capturedAt.toISOString()}`,
    `- **Brokers:** ${overview.totals.brokers} | **Topics:** ${overview.totals.topics} | **Partitions:** ${overview.totals.partitions}`,
    `- **Health:** ${overview.totals.offline} offline, ${overview.totals.underReplicated} under-replicated`,
    `- **Total Consumer Lag:** ${fmtBigInt(overview.totals.totalLag)} (${overview.totals.groups} groups)`,
  ];

  const problemTopics = overview.topics.filter((t) => t.offline > 0 || t.underReplicated > 0);
  if (problemTopics.length > 0) {
    lines.push(
      "",
      "### Unhealthy Topics",
      "",
      "| Topic | Partitions | Offline | Under-Replicated |",
      "| --- | ---: | ---: | ---: |",
    );
    for (const t of problemTopics.slice(0, 10)) {
      lines.push(`| \`${t.name}\` | ${t.partitionCount} | ${t.offline} | ${t.underReplicated} |`);
    }
  }

  const laggingGroups = overview.groups
    .filter((g) => BigInt(g.totalLag || "0") > 0n)
    .sort((a, b) =>
      BigInt(b.totalLag) > BigInt(a.totalLag)
        ? 1
        : BigInt(b.totalLag) < BigInt(a.totalLag)
          ? -1
          : 0,
    )
    .slice(0, 10);

  if (laggingGroups.length > 0) {
    lines.push(
      "",
      "### Top Lagging Consumer Groups",
      "",
      "| Group | State | Members | Total Lag |",
      "| --- | --- | ---: | ---: |",
    );
    for (const g of laggingGroups) {
      lines.push(`| \`${g.groupId}\` | ${g.state} | ${g.memberCount} | ${fmtBigInt(g.totalLag)} |`);
    }
  }

  lines.push("", "---", FOOTER);
  return lines.join("\n");
}

/**
 * Formats a concise, paste-ready Markdown incident report for a Consumer Group.
 */
export function formatGroupReport(
  clusterName: string,
  details: GroupDetails,
  offsets: GroupOffsetEntry[],
  capturedAt: Date = new Date(),
): string {
  const totalLag = offsets.reduce((sum, o) => sum + BigInt(o.lag || "0"), 0n);
  const lines: string[] = [
    `## Kafka Consumer Group Report — \`${details.groupId}\``,
    "",
    `- **Cluster:** \`${clusterName}\` | **Captured:** ${capturedAt.toISOString()}`,
    `- **State:** ${details.state} | **Members:** ${details.members.length} | **Total Lag:** ${fmtBigInt(totalLag)}`,
  ];

  const sortedOffsets = [...offsets]
    .sort((a, b) =>
      BigInt(b.lag) > BigInt(a.lag)
        ? 1
        : BigInt(b.lag) < BigInt(a.lag)
          ? -1
          : a.partition - b.partition,
    )
    .slice(0, 15);

  if (sortedOffsets.length > 0) {
    lines.push(
      "",
      "### Partition Lag",
      "",
      "| Topic | Partition | Committed | Log End | Lag |",
      "| --- | ---: | ---: | ---: | ---: |",
    );
    for (const o of sortedOffsets) {
      lines.push(
        `| \`${o.topic}\` | ${o.partition} | ${o.offset} | ${o.high} | **${fmtBigInt(o.lag)}** |`,
      );
    }
  }

  lines.push("", "---", FOOTER);
  return lines.join("\n");
}
