import * as vscode from "vscode";
import { GroupOverview } from "kafkajs";
import { describeError, ClusterManager } from "../kafka/clusterManager";
import { securityLabel } from "../kafka/connectionConfig";
import { findLagAlert } from "../lagMonitor";
import {
  BrokerSummary,
  ClusterConfig,
  ClusterSource,
  GroupOffsetEntry,
  PartitionInfo,
  TopicInfo,
} from "../kafka/types";

export class ClusterTreeItem extends vscode.TreeItem {
  readonly kind = "cluster" as const;
  constructor(
    readonly cluster: ClusterConfig,
    status: string,
    lastError?: string,
    lastHint?: string,
    source: ClusterSource = "user",
  ) {
    super(cluster.name, vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `cluster:${cluster.id}`;
    const brokerCount = `${cluster.brokers.length} broker${cluster.brokers.length === 1 ? "" : "s"}`;
    this.description =
      status === "connected"
        ? brokerCount
        : status === "connecting"
          ? "connecting…"
          : status === "error"
            ? (lastError ?? "connection failed")
            : "disconnected";
    this.tooltip = new vscode.MarkdownString(
      `**${escapeMarkdown(cluster.name)}** — ${status}\n\n` +
        cluster.brokers.map((b) => `- \`${b}\``).join("\n") +
        `\n\nSecurity: ${escapeMarkdown(securityLabel(cluster))}` +
        (cluster.schemaRegistry ? `\n\nSchema Registry: \`${cluster.schemaRegistry.url}\`` : "") +
        `\n\nSaved in: ${source === "workspace" ? "workspace settings (shared with anyone who opens this workspace)" : "user settings"}` +
        (status === "error" && lastError
          ? `\n\n${escapeMarkdown(lastError)}`
          : "") +
        (status === "error" && lastHint
          ? `\n\n**Hint:** ${escapeMarkdown(lastHint)}`
          : ""),
    );
    this.contextValue = `kafkaCluster-${status}`;
    this.iconPath = clusterIcon(status);
    if (status !== "connected") {
      this.collapsibleState = vscode.TreeItemCollapsibleState.None;
    }
    if (status === "disconnected" || status === "error") {
      this.command = {
        command: "kafka-manager.connectCluster",
        title: "Connect",
        arguments: [this],
      };
    }
  }
}

function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, "\\$&");
}

function clusterIcon(status: string): vscode.ThemeIcon {
  switch (status) {
    case "connected":
      return new vscode.ThemeIcon(
        "vm-active",
        new vscode.ThemeColor("charts.green"),
      );
    case "connecting":
      return new vscode.ThemeIcon("sync~spin");
    case "error":
      return new vscode.ThemeIcon("error", new vscode.ThemeColor("charts.red"));
    default:
      return new vscode.ThemeIcon("vm-outline");
  }
}

export class TopicsFolderTreeItem extends vscode.TreeItem {
  readonly kind = "topicsFolder" as const;
  constructor(readonly cluster: ClusterConfig, showInternal = false) {
    super("Topics", vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `topicsFolder:${cluster.id}`;
    this.contextValue = "kafkaTopicsFolder";
    this.iconPath = new vscode.ThemeIcon("folder");
    if (showInternal) {
      this.description = "incl. internal";
    }
  }
}

export class GroupsFolderTreeItem extends vscode.TreeItem {
  readonly kind = "groupsFolder" as const;
  constructor(readonly cluster: ClusterConfig) {
    super("Consumer Groups", vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `groupsFolder:${cluster.id}`;
    this.contextValue = "kafkaGroupsFolder";
    this.iconPath = new vscode.ThemeIcon("folder");
  }
}

export class BrokersFolderTreeItem extends vscode.TreeItem {
  readonly kind = "brokersFolder" as const;
  constructor(readonly cluster: ClusterConfig) {
    super("Brokers", vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `brokersFolder:${cluster.id}`;
    this.contextValue = "kafkaBrokersFolder";
    this.iconPath = new vscode.ThemeIcon("server-environment");
  }
}

export class BrokerTreeItem extends vscode.TreeItem {
  readonly kind = "broker" as const;
  constructor(
    readonly cluster: ClusterConfig,
    readonly broker: BrokerSummary & { rack?: string },
  ) {
    super(`Broker ${broker.nodeId}`, vscode.TreeItemCollapsibleState.None);
    this.id = `broker:${cluster.id}:${broker.nodeId}`;
    this.description = `${broker.host}:${broker.port}${broker.isController ? " · controller" : ""}`;
    this.tooltip = `${broker.leaderCount} leader partition(s), ${broker.replicaCount} replica(s)${broker.rack ? `, rack ${broker.rack}` : ""}`;
    this.contextValue = "kafkaBroker";
    this.iconPath = new vscode.ThemeIcon(broker.isController ? "star-full" : "server");
    this.command = {
      command: "kafka-manager.viewBroker",
      title: "Show Broker Details",
      arguments: [this],
    };
  }
}

export class AclsTreeItem extends vscode.TreeItem {
  readonly kind = "acls" as const;
  constructor(readonly cluster: ClusterConfig) {
    super("ACLs", vscode.TreeItemCollapsibleState.None);
    this.id = `acls:${cluster.id}`;
    this.contextValue = "kafkaAcls";
    this.iconPath = new vscode.ThemeIcon("shield");
    this.command = {
      command: "kafka-manager.viewAcls",
      title: "Show ACLs",
      arguments: [this],
    };
  }
}

export class SchemaRegistryTreeItem extends vscode.TreeItem {
  readonly kind = "schemaRegistry" as const;
  constructor(readonly cluster: ClusterConfig) {
    super("Schema Registry", vscode.TreeItemCollapsibleState.None);
    this.id = `schemaRegistry:${cluster.id}`;
    this.description = cluster.schemaRegistry?.url;
    this.contextValue = "kafkaSchemaRegistry";
    this.iconPath = new vscode.ThemeIcon("symbol-interface");
    this.command = {
      command: "kafka-manager.openSchemaRegistry",
      title: "Open Schema Registry",
      arguments: [this],
    };
  }
}

export class TopicTreeItem extends vscode.TreeItem {
  readonly kind = "topic" as const;
  constructor(
    readonly cluster: ClusterConfig,
    readonly topic: TopicInfo,
    readonly pinned = false,
  ) {
    super(topic.name, vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `topic:${cluster.id}:${topic.name}`;
    const count = topic.partitions.length;
    const offline = topic.partitions.filter((p) => p.leader < 0).length;
    const underReplicated = topic.partitions.filter(
      (p) => p.isr.length < p.replicas.length,
    ).length;
    const replication = Math.max(
      0,
      ...topic.partitions.map((p) => p.replicas.length),
    );
    const partitionsText = `${count} partition${count === 1 ? "" : "s"}`;
    const baseDesc =
      offline > 0
        ? `${offline} offline`
        : underReplicated > 0
          ? `${underReplicated} under-replicated`
          : partitionsText;
    this.description = pinned ? `★ ${baseDesc}` : baseDesc;
    const health =
      offline > 0
        ? `$(error) ${offline} partition${offline === 1 ? "" : "s"} offline`
        : underReplicated > 0
          ? `$(warning) ${underReplicated} partition${underReplicated === 1 ? "" : "s"} under-replicated`
          : "$(pass) All partitions in sync";
    this.tooltip = new vscode.MarkdownString(
      `**${escapeMarkdown(topic.name)}**${pinned ? " *(pinned)*" : ""}\n\n${partitionsText} · RF ${replication}\n\n${health}`,
      true,
    );
    this.contextValue = pinned ? "kafkaTopic-pinned" : "kafkaTopic";
    this.iconPath = new vscode.ThemeIcon(
      pinned ? "pinned" : "circle-filled",
      new vscode.ThemeColor(
        offline > 0
          ? "charts.red"
          : underReplicated > 0
            ? "charts.yellow"
            : "charts.green",
      ),
    );
    this.command = {
      command: "kafka-manager.viewTopic",
      title: "Browse Messages",
      arguments: [this],
    };
  }
}

export class PartitionTreeItem extends vscode.TreeItem {
  readonly kind = "partition" as const;
  constructor(
    readonly cluster: ClusterConfig,
    readonly topicName: string,
    readonly partition: PartitionInfo,
  ) {
    super(
      `Partition ${partition.partitionId}`,
      vscode.TreeItemCollapsibleState.None,
    );
    this.id = `partition:${cluster.id}:${topicName}:${partition.partitionId}`;
    this.description = `leader: ${partition.leader}, replicas: [${partition.replicas.join(", ")}], isr: [${partition.isr.join(", ")}]`;
    this.contextValue = "kafkaPartition";
    this.iconPath = new vscode.ThemeIcon("circle-small-filled");
  }
}

export class GroupTreeItem extends vscode.TreeItem {
  readonly kind = "group" as const;
  constructor(
    readonly cluster: ClusterConfig,
    readonly group: GroupOverview,
    readonly pinned = false,
  ) {
    super(group.groupId, vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `group:${cluster.id}:${group.groupId}`;
    const alert = findLagAlert(cluster, group.groupId);
    this.contextValue = `${alert ? "kafkaGroup-watched" : "kafkaGroup"}${pinned ? "-pinned" : ""}`;
    this.iconPath = new vscode.ThemeIcon(pinned ? "pinned" : alert ? "bell" : "organization");
    const descParts = [
      pinned ? "★" : "",
      alert ? `alert above ${alert.threshold.toLocaleString()}` : "",
    ].filter(Boolean);
    if (descParts.length) {
      this.description = descParts.join(" ");
    }
    this.command = {
      command: "kafka-manager.viewConsumerGroup",
      title: "View Group Details",
      arguments: [this],
    };
  }
}

export class GroupOffsetTreeItem extends vscode.TreeItem {
  readonly kind = "groupOffset" as const;
  constructor(
    readonly cluster: ClusterConfig,
    readonly groupId: string,
    readonly entry: GroupOffsetEntry,
  ) {
    super(
      `${entry.topic} - partition ${entry.partition}`,
      vscode.TreeItemCollapsibleState.None,
    );
    this.id = `groupOffset:${cluster.id}:${groupId}:${entry.topic}:${entry.partition}`;
    this.description = `offset ${entry.offset} / high ${entry.high} (lag ${entry.lag})`;
    this.contextValue = "kafkaGroupOffset";
    const hasLag = entry.lag !== "0";
    this.iconPath = new vscode.ThemeIcon(
      hasLag ? "warning" : "check",
      hasLag
        ? new vscode.ThemeColor("charts.yellow")
        : new vscode.ThemeColor("charts.green"),
    );
  }
}

export class MessageTreeItem extends vscode.TreeItem {
  readonly kind = "message" as const;
  constructor(text: string) {
    super(text, vscode.TreeItemCollapsibleState.None);
    this.contextValue = "kafkaMessage";
    this.iconPath = new vscode.ThemeIcon("info");
  }
}

export type KafkaTreeNode =
  | ClusterTreeItem
  | TopicsFolderTreeItem
  | GroupsFolderTreeItem
  | BrokersFolderTreeItem
  | BrokerTreeItem
  | AclsTreeItem
  | SchemaRegistryTreeItem
  | TopicTreeItem
  | PartitionTreeItem
  | GroupTreeItem
  | GroupOffsetTreeItem
  | MessageTreeItem;

const PINNED_TOPICS_KEY = "kafka-manager.pinnedTopics";
const PINNED_GROUPS_KEY = "kafka-manager.pinnedGroups";

export class KafkaTreeProvider implements vscode.TreeDataProvider<KafkaTreeNode>, vscode.Disposable {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<
    KafkaTreeNode | undefined | void
  >();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
  private readonly subscriptions: vscode.Disposable[];
  private storage: vscode.Memento | undefined;
  private showInternalTopics = false;

  constructor(private readonly manager: ClusterManager) {
    this.subscriptions = [
      this._onDidChangeTreeData,
      manager.onDidChangeStatus(() => this.refresh()),
      manager.onDidChangeClusters(() => this.refresh()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("kafka.lagAlerts")) {
          this.refresh();
        }
      }),
    ];
  }

  setStorage(storage: vscode.Memento): void {
    this.storage = storage;
  }

  toggleInternalTopics(): boolean {
    this.showInternalTopics = !this.showInternalTopics;
    this.refresh();
    return this.showInternalTopics;
  }

  private pinnedSet(key: string): Set<string> {
    return new Set(this.storage?.get<string[]>(key, []) ?? []);
  }

  async setPinned(kind: "topic" | "group", clusterId: string, name: string, pinned: boolean): Promise<void> {
    const key = kind === "topic" ? PINNED_TOPICS_KEY : PINNED_GROUPS_KEY;
    const set = this.pinnedSet(key);
    const id = `${clusterId}\u0000${name}`;
    if (pinned) {
      set.add(id);
    } else {
      set.delete(id);
    }
    await this.storage?.update(key, [...set]);
    this.refresh();
  }

  isPinned(kind: "topic" | "group", clusterId: string, name: string): boolean {
    const key = kind === "topic" ? PINNED_TOPICS_KEY : PINNED_GROUPS_KEY;
    return this.pinnedSet(key).has(`${clusterId}\u0000${name}`);
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  dispose(): void {
    for (const s of this.subscriptions) {
      s.dispose();
    }
  }

  getTreeItem(element: KafkaTreeNode): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: KafkaTreeNode): Promise<KafkaTreeNode[]> {
    try {
      if (!element) {
        return this.manager
          .getClusters()
          .map(
            (cluster) =>
              new ClusterTreeItem(
                cluster,
                this.manager.getStatus(cluster.id),
                this.manager.getLastError(cluster.id),
                this.manager.getLastHint(cluster.id),
                this.manager.getClusterSource(cluster.id),
              ),
          );
      }

      switch (element.kind) {
        case "cluster":
          return [
            new TopicsFolderTreeItem(element.cluster, this.showInternalTopics),
            new GroupsFolderTreeItem(element.cluster),
            new BrokersFolderTreeItem(element.cluster),
            new AclsTreeItem(element.cluster),
            ...(element.cluster.schemaRegistry ? [new SchemaRegistryTreeItem(element.cluster)] : []),
          ];

        case "brokersFolder": {
          const brokers = await this.manager.listBrokers(element.cluster);
          return brokers.map((b) => new BrokerTreeItem(element.cluster, b));
        }

        case "topicsFolder": {
          const topics = await this.manager.listTopics(element.cluster, this.showInternalTopics);
          if (topics.length === 0) {
            return [new MessageTreeItem("No topics")];
          }
          const pinned = this.pinnedSet(PINNED_TOPICS_KEY);
          return topics
            .map((topic) => ({
              topic,
              isPinned: pinned.has(`${element.cluster.id}\u0000${topic.name}`),
            }))
            .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || a.topic.name.localeCompare(b.topic.name))
            .map(({ topic, isPinned }) => new TopicTreeItem(element.cluster, topic, isPinned));
        }

        case "topic":
          return element.topic.partitions.map(
            (partition) =>
              new PartitionTreeItem(
                element.cluster,
                element.topic.name,
                partition,
              ),
          );

        case "groupsFolder": {
          const groups = await this.manager.listConsumerGroups(element.cluster);
          if (groups.length === 0) {
            return [new MessageTreeItem("No consumer groups")];
          }
          const pinned = this.pinnedSet(PINNED_GROUPS_KEY);
          return groups
            .map((group) => ({
              group,
              isPinned: pinned.has(`${element.cluster.id}\u0000${group.groupId}`),
            }))
            .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || a.group.groupId.localeCompare(b.group.groupId))
            .map(({ group, isPinned }) => new GroupTreeItem(element.cluster, group, isPinned));
        }

        case "group": {
          const entries = await this.manager.fetchGroupOffsets(
            element.cluster,
            element.group.groupId,
          );
          if (entries.length === 0) {
            return [new MessageTreeItem("No committed offsets")];
          }
          return entries.map(
            (entry) =>
              new GroupOffsetTreeItem(
                element.cluster,
                element.group.groupId,
                entry,
              ),
          );
        }

        default:
          return [];
      }
    } catch (error) {
      this.manager.log(`Failed to load tree children: ${describeError(error)}`);
      return [new MessageTreeItem(`Error: ${describeError(error)}`)];
    }
  }
}
