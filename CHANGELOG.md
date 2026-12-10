# Change Log

All notable changes to the "kafka-manager" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

## [0.6.0] - 2026-12-10

### Added

- **Dev mode** (`kafka.devMode.enabled`, **Kafka: Toggle Dev Mode**): connected clusters are scanned in the background for common issues — no controller, offline or under-replicated partitions, lag with no running consumers, offsets lost to retention or past the end of a recreated topic, offsets for deleted topics, stuck rebalances, steadily growing lag, dead-letter topic traffic and typo'd topic names. New issues are logged and notified, counted in the status bar, and listed by **Kafka: Show Detected Issues**. Settings `kafka.devMode.scanIntervalSeconds`, `kafka.devMode.notify` and `kafka.devMode.ignoredRules` (#70)

## [0.5.2] - 2026-12-10

### Added

- **Copy Incident Report (Markdown)** button on the Cluster Dashboard and Consumer Group panels to export paste-ready health and lag reports for Slack, Jira, or GitHub Issues (#83)
- **Team extension recommendation**: offer to add Kafka Manager to `.vscode/extensions.json` when saving a cluster to workspace settings (#83)
- **Marketplace & Open VSX publishing**: upgraded README with animated product demo, dark Marketplace gallery banner, SEO keywords, and Open VSX Registry publishing support for Cursor, Windsurf, and VSCodium (#83)
- **One-time feedback prompt**: respectful, non-blocking Marketplace review / GitHub star prompt after sustained local usage (#83)

### Fixed

- **Message browser**: re-apply `consumer.seek()` on `GROUP_JOIN` and advance partition range offsets per batch to prevent lost seeks on cold brokers or rebalances (#82)

## [0.5.0] - 2026-12-10

### Added

- **Schema Registry Explorer & Editor**: browse subjects and version history, inspect compatibility, diff two schema versions in VS Code's Diff Editor, register new Avro/JSON/Protobuf schemas, and delete subjects (#79)
- **Regex & JSONPath message filtering and Message Diff** in the Topic panel: filter loaded messages by substring, regular expression, or JSONPath expressions (e.g. `$.order.status == "FAILED"`, `$.amount > 100`), and compare two messages side by side in VS Code's Diff Editor (#79)
- **DLQ Replay**: replay a single message or all filtered messages from one topic to another on the same cluster while preserving keys and headers (#79)
- **Lag trend sparkline** in the Consumer Group panel, plus auto-refresh, sortable partition lag columns, and direct topic cross-navigation (#79)
- **ACL management**: create and delete ACLs directly from the ACL panel with modal confirmation (#79)
- **Pin favorite Topics & Consumer Groups** to the top of the Explorer tree, **toggle internal topics (`__*`)**, and **Edit Bootstrap Servers…** from the cluster context menu (#79)
- **Topic panel UX upgrades**: resizable detail pane splitter, Tombstone (`null` value) produce toggle, Raw/Pretty view toggle, Copy Key and Copy Headers links, and pre-filled timestamp filter (#79)
- **Kafka AI chat UX**: smart auto-scroll that respects manual scrolling during streaming, and one-click Copy buttons on rendered code blocks (#79)

### Fixed

- **Security**: prevent AI API key validation from sending a new key to another provider's custom `baseUrl`, and extend `kafka.ai.maskHosts` to mask advertised broker hostnames and consumer `clientHost` IPs (#79)
- **AI providers**: send `max_tokens` for OpenAI-compatible providers, fix `fallbackModel` IDs, merge consecutive same-role turns for Anthropic and Gemini, preserve Gemini `functionCall`/`functionResponse` IDs, add SSE idle timeouts, clean up OpenRouter OAuth loopback server/timers, and guard disposed setup pickers (#79)
- **Kafka backend**: deduplicate concurrent `connect()` calls and guard against `disconnect()`/`forget()` races, serialize config-change reloads, commit offsets reliably in `createConsumerGroup()`, tolerate deleted topics in `fetchGroupOffsets()`, await temporary consumer cleanup in `browse()`, preserve `null` tombstones on batch import, and include header names in message search (#79)
- **Webview & Explorer**: add `ready` handshake to Dashboard and Group panels, batch high-throughput Live Tail updates, keep the Topic panel status bar visible across all tabs, pause auto-refresh when panels are hidden, clear stale lag alerts on disconnect, dispose tree listeners cleanly, and close open panels when a topic or group is deleted (#79)

## [0.4.0] - 2026-10-15

### Added

- **Kafka AI** with any provider, without depending on GitHub Copilot (#52, #61): Anthropic Claude, OpenAI GPT, Google Gemini, OpenRouter, Azure OpenAI, Mistral, xAI Grok, DeepSeek, Groq, Ollama and LM Studio (local), any OpenAI-compatible endpoint, or VS Code language models (GitHub Copilot and other chat extensions). **Kafka: AI Setup…** walks through provider, key and model; models are listed live from the provider with a recommended default
- API keys are kept in VS Code's secret storage (OS keychain) and checked before saving; environment variables such as `ANTHROPIC_API_KEY` work too. **Sign in to OpenRouter** in the browser (OAuth PKCE) instead of pasting a key
- **Kafka AI chat panel** per cluster, with quick actions, streaming answers, the data used shown as tables, follow-up action buttons, Stop and Clear (#64)
- **`@kafka`** chat participant with `/diagnose`, `/lag`, `/explain-error` and `/topic`, using the Kafka AI provider or the chat's own model (#56)
- Read-only **Language Model Tools** (`#kafka_clusterOverview`, `#kafka_describeConsumerGroup`, `#kafka_describeTopic`, …) for Copilot agent mode, also used by Kafka AI's own agent loop with Claude, GPT and Gemini (#55)
- Context builders for clusters, groups, topics, brokers, ACLs, connection errors (full cause chain) and messages, shared by every prompt (#53)
- **Explain with AI** on connection failures and on clusters in the error state (#54)
- Lag alerts keep the last 30 readings per watched group, detect a stuck partition, consumers down, rebalancing, a producer burst or consumers falling behind, say so in the alert, and offer **Analyze**; optional one-line AI cause with `kafka.ai.autoAnalyzeLagAlerts` (#57)
- Topic panel: explain a message or why it couldn't be decoded, and **Infer schema** (JSON Schema, Avro and a produce template) from loaded messages (#58)
- Dashboard **AI summary** card; **Explain config** for topics and brokers, backed by rule-based checks for risky settings (#59)
- Settings `kafka.ai.provider`, `kafka.ai.model`, `kafka.ai.baseUrl`, `kafka.ai.maxOutputTokens`, `kafka.ai.chatLocation`, `kafka.ai.autoAnalyzeLagAlerts`, alongside `kafka.ai.enabled`, `kafka.ai.includeMessagePayloads` and `kafka.ai.maskHosts`
- Requests that fail because a provider is overloaded or rate-limited (429, 5xx, e.g. Gemini's 503 "high demand") are retried up to 3 times with backoff, honouring `Retry-After`; if it still fails, the message says it's on the provider's side and suggests another model
- README section on AI assistance and exactly what data leaves the machine; prompt regression tests from recorded cluster data, and `npm run ai:eval` for maintainers to try every prompt against a live model (#60)

### Security

- Passwords, SASL usernames, Schema Registry credentials, API keys, AWS keys, certificate paths and `sasl.jaas.config` values are stripped from everything sent to a model, including tool results and message contents
- The data notice is shown per provider; AI is off in untrusted workspaces; `kafka.ai.provider` and `kafka.ai.baseUrl` are user-only settings, and endpoints must use HTTPS (plain HTTP only to localhost)

## [0.3.0] - 2026-10-12

### Added

- Browse messages from the oldest offset, a specific offset or a point in time, on all partitions or one, and page with **Load older** / **Load newer** (#19)
- **Search topic**: scan up to 100k messages per partition for text in the key, value or headers, with progress and Cancel (#19)
- Schema Registry support: decode Avro, Protobuf and JSON Schema values in the Confluent wire format, show the schema id and subject, pick a key/value format (Auto, String, JSON, Avro, Protobuf, JSON Schema, Hex, Base64), and encode a JSON value with a subject's latest schema when producing (#18)
- Export the messages shown as JSON or NDJSON, produce a batch from a JSON array or NDJSON file with progress, and copy a message as a kcat command (#20)
- Edit topic settings inline with a confirmation diff, reset a setting to its default, add partitions, and set `cleanup.policy` / `retention.ms` when creating a topic (#21)
- Save clusters to workspace settings to share them with a team; the tooltip shows where each cluster is saved. Workspace clusters are ignored until the workspace is trusted (#22)
- Produce templates per topic, `{{uuid}}`, `{{now}}`, `{{nowMs}}`, `{{random.int}}` and `{{seq}}` variables, and send ×N with a delay (#23)
- Lag alerts: **Watch Lag…** on a consumer group, checked in the background while connected, with one notification per crossing and a status bar warning until it recovers (`kafka.lagAlerts`, `kafka.lagAlertIntervalSeconds`) (#24)
- Brokers node and broker details (role, leader/replica counts, settings and their source), and a read-only, filterable ACL list (#25)
- Mutual TLS with a client certificate and key (e.g. Aiven) (#17)
- Integration tests for `ClusterManager` against a real Kafka broker, run in CI on Linux (#26)

### Fixed

- The message browser and live tail left a consumer group behind on the cluster for every load, which then showed up with false "has lag but no members" warnings. They no longer commit offsets, delete their group afterwards, and `vscode-kafka-*` groups are hidden (#11)
- Hand edits to `kafka.clusters` now refresh the tree and status bar straight away, and removing a cluster by hand disconnects it (#12)
- Topic and group panels now follow their cluster: disconnecting stops a live tail and shows a disconnected banner with Connect, removing the cluster closes them, and renames update them. A topic deleted while its panel is open gives a clear error instead of a `TypeError` (#13)
- Consumer lag was overstated for partitions with no committed offset (counted from offset 0 instead of the oldest retained message) and could be negative after a topic was truncated; one shared calculation is now used by the tree, group panel, dashboard and reset preview (#14)
- Producing disconnected the shared producer after every message
- Create Topic could report "This server does not host this topic-partition" although the topic had been created, when the broker didn't yet know about it

## [0.2.0] - 2026-09-30

### Added

- Secured clusters: TLS (system CAs, a custom CA file, or unverified for dev), SASL/PLAIN, SASL/SCRAM-SHA-256/512 and Amazon MSK IAM. Add Cluster asks for the security settings and suggests one from the port/host; **Edit Connection Security…** changes them later
- SASL passwords are stored in VS Code's secret storage, and asked for on connect when missing
- Connection errors come with a hint about the likely cause: wrong auth or TLS mode, untrusted certificate, Docker `advertised.listeners`, container not running or port not published, MSK VPC reachability, missing AWS credentials
- Reconnect action on clusters in the error state, and a notification with Reconnect when a connection is lost

### Fixed

- A lost broker connection wasn't detected; the cluster stayed "connected" while every operation failed
- Refused connections showed as a bare "Connection error: " with no reason
- Editing a cluster's brokers in `settings.json` had no effect until VS Code was reloaded

## [0.1.0] - 2026-09-27

### Added

- Cluster dashboard: health summary tiles, problem banner, broker leader distribution, topic sizes and partition health, and consumer-group lag in one panel, with filtering, sorting, auto-refresh and click-through to topic/group panels
- Dashboard states for disconnected, first load, failed refresh (stale data kept, auto-refresh paused after 3 failures) and filters with no matches
- Status bar item showing connected clusters and open issues
- Explorer: welcome view, topic health dots and tooltips, cluster descriptions with the last connection error, and Copy Bootstrap Servers, Rename and Create Topic in the cluster menu
- Add Cluster validates `host:port` addresses and connects immediately
- Topic panel redesign: Messages/Partitions/Configuration tabs, live tail with pause, partition filter and search, message detail with headers and highlighted JSON, produce with partition and headers
- Consumer group panel redesign: members with assignments, per-partition lag, and a Reset Offsets panel (earliest, latest, timestamp, shift by N) with a preview

### Fixed

- Rename Cluster always failed with "Please choose correct cluster"
- Create Topic reported success when the topic already existed; failures are now logged to the output channel
- A failed connection attempt left the admin client open
- Consumer group offsets not refreshing correctly

## [0.0.4] - 2026-09-24

### Added

- CI/CD pipeline: tests on Linux, Windows and macOS, packages the .vsix, and publishes to the Marketplace on `v*` tags

### Fixed

- Test build compilation
- Cluster name not updating after rename (#2)

## [0.0.1]

- Initial release
