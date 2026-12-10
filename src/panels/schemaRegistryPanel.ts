import * as vscode from "vscode";
import { describeError, ClusterManager } from "../kafka/clusterManager";
import { ClusterConfig } from "../kafka/types";
import { watchCluster } from "./clusterWatch";
import { baseCss, contentSecurityPolicy, createNonce, escapeHtml, icons, scriptValue, sharedScript } from "./webview";

type WebviewInMessage =
  | { command: "ready" }
  | { command: "refresh" }
  | { command: "selectSubject"; subject: string }
  | { command: "selectVersion"; subject: string; version: number }
  | { command: "diffVersions"; subject: string; leftVersion: number; rightVersion: number }
  | { command: "registerSchema"; subject: string; schema: string; schemaType: "AVRO" | "JSON" | "PROTOBUF" }
  | { command: "deleteSubject"; subject: string }
  | { command: "copy"; text: string };

const SCHEMA_DIFF_SCHEME = "kafka-schema-diff";
const schemaDiffDocs = new Map<string, string>();
let schemaDiffRegistered = false;

function ensureSchemaDiffProvider(): void {
  if (schemaDiffRegistered) {
    return;
  }
  schemaDiffRegistered = true;
  vscode.workspace.registerTextDocumentContentProvider(SCHEMA_DIFF_SCHEME, {
    provideTextDocumentContent: (uri) => schemaDiffDocs.get(uri.toString()) ?? "",
  });
}

function prettySchema(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

/**
 * Schema Registry explorer & editor: browse subjects, inspect version history,
 * diff two versions in VS Code's Diff Editor, register new schema versions, or
 * delete subjects.
 */
export class SchemaRegistryPanel {
  private static readonly panels = new Map<string, SchemaRegistryPanel>();

  private readonly subscriptions: vscode.Disposable[] = [];
  private disposed = false;

  static createOrShow(manager: ClusterManager, cluster: ClusterConfig): void {
    const existing = SchemaRegistryPanel.panels.get(cluster.id);
    if (existing) {
      existing.panel.reveal();
      void existing.loadSubjects();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      "kafkaSchemaRegistry",
      `Schema Registry: ${cluster.name}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    SchemaRegistryPanel.panels.set(cluster.id, new SchemaRegistryPanel(panel, manager, cluster));
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly manager: ClusterManager,
    private cluster: ClusterConfig,
  ) {
    panel.webview.html = this.render();
    this.subscriptions.push(
      panel.webview.onDidReceiveMessage((message: WebviewInMessage) =>
        this.handleMessage(message).catch((error) =>
          this.post({ command: "status", text: describeError(error), error: true }),
        ),
      ),
      panel.onDidDispose(() => this.dispose()),
      watchCluster(manager, cluster.id, {
        onStatus: () => undefined,
        onRemoved: () => panel.dispose(),
        onChanged: (updated) => {
          this.cluster = updated;
          panel.title = `Schema Registry: ${updated.name}`;
          if (!updated.schemaRegistry) {
            panel.dispose();
            return;
          }
          void this.loadSubjects();
        },
      }),
    );
  }

  private async handleMessage(message: WebviewInMessage): Promise<void> {
    switch (message.command) {
      case "ready":
      case "refresh":
        await this.loadSubjects();
        break;
      case "selectSubject":
        await this.loadSubject(message.subject);
        break;
      case "selectVersion":
        await this.loadVersion(message.subject, message.version);
        break;
      case "diffVersions":
        await this.diffVersions(message.subject, message.leftVersion, message.rightVersion);
        break;
      case "registerSchema":
        await this.registerSchema(message.subject, message.schema, message.schemaType);
        break;
      case "deleteSubject":
        await this.deleteSubject(message.subject);
        break;
      case "copy":
        await vscode.env.clipboard.writeText(message.text);
        this.post({ command: "status", text: "Copied schema to clipboard." });
        break;
    }
  }

  private async getClient() {
    const client = await this.manager.getSchemaRegistry(this.cluster, true);
    if (!client) {
      throw new Error(`"${this.cluster.name}" has no Schema Registry configured.`);
    }
    return client;
  }

  private async loadSubjects(): Promise<void> {
    this.post({ command: "loading", value: true });
    try {
      const client = await this.getClient();
      const subjects = await client.listSubjects();
      this.post({
        command: "subjects",
        subjects,
        url: this.cluster.schemaRegistry?.url ?? "",
        at: new Date().toLocaleTimeString(),
      });
      this.post({ command: "status", text: `Loaded ${subjects.length} subject(s).` });
    } catch (error) {
      this.post({ command: "status", text: `Failed to load subjects: ${describeError(error)}`, error: true });
    } finally {
      this.post({ command: "loading", value: false });
    }
  }

  private async loadSubject(subject: string): Promise<void> {
    this.post({ command: "loading", value: true });
    try {
      const client = await this.getClient();
      const [versions, compatibility] = await Promise.all([
        client.listVersions(subject),
        client.getCompatibility(subject),
      ]);
      const latest = versions.length > 0 ? await client.getSchemaVersion(subject, versions[0]) : null;
      this.post({ command: "subjectDetail", subject, versions, compatibility, detail: latest });
    } catch (error) {
      this.post({ command: "status", text: `Failed to load "${subject}": ${describeError(error)}`, error: true });
    } finally {
      this.post({ command: "loading", value: false });
    }
  }

  private async loadVersion(subject: string, version: number): Promise<void> {
    this.post({ command: "loading", value: true });
    try {
      const client = await this.getClient();
      const detail = await client.getSchemaVersion(subject, version);
      this.post({ command: "versionDetail", detail });
    } catch (error) {
      this.post({ command: "status", text: `Failed to load ${subject} v${version}: ${describeError(error)}`, error: true });
    } finally {
      this.post({ command: "loading", value: false });
    }
  }

  private async diffVersions(subject: string, leftVersion: number, rightVersion: number): Promise<void> {
    ensureSchemaDiffProvider();
    const client = await this.getClient();
    const [left, right] = await Promise.all([
      client.getSchemaVersion(subject, leftVersion),
      client.getSchemaVersion(subject, rightVersion),
    ]);
    const ext = left.schemaType === "PROTOBUF" ? "proto" : "json";
    const id = Date.now();
    const leftUri = vscode.Uri.parse(`${SCHEMA_DIFF_SCHEME}:/${encodeURIComponent(subject)}-v${leftVersion}-${id}.${ext}`);
    const rightUri = vscode.Uri.parse(`${SCHEMA_DIFF_SCHEME}:/${encodeURIComponent(subject)}-v${rightVersion}-${id}.${ext}`);
    schemaDiffDocs.set(leftUri.toString(), prettySchema(left.schema));
    schemaDiffDocs.set(rightUri.toString(), prettySchema(right.schema));
    while (schemaDiffDocs.size > 40) {
      const oldest = schemaDiffDocs.keys().next().value;
      if (oldest) {
        schemaDiffDocs.delete(oldest);
      }
    }
    await vscode.commands.executeCommand(
      "vscode.diff",
      leftUri,
      rightUri,
      `${subject}: v${leftVersion} ↔ v${rightVersion}`,
    );
  }

  private async registerSchema(subject: string, schema: string, schemaType: "AVRO" | "JSON" | "PROTOBUF"): Promise<void> {
    const trimmedSubject = subject.trim();
    if (!trimmedSubject || !schema.trim()) {
      this.post({ command: "status", text: "Subject name and schema are required.", error: true });
      return;
    }
    const confirm = await vscode.window.showWarningMessage(
      `Register a new ${schemaType} schema under subject "${trimmedSubject}"?`,
      { modal: true },
      "Register",
    );
    if (confirm !== "Register") {
      return;
    }
    this.post({ command: "loading", value: true });
    try {
      const client = await this.getClient();
      const { id } = await client.registerSchema(trimmedSubject, schema, schemaType);
      this.post({ command: "registered", subject: trimmedSubject, id });
      this.post({ command: "status", text: `Registered schema id ${id} under "${trimmedSubject}".` });
      await this.loadSubjects();
      await this.loadSubject(trimmedSubject);
    } catch (error) {
      this.post({ command: "status", text: `Registration failed: ${describeError(error)}`, error: true });
    } finally {
      this.post({ command: "loading", value: false });
    }
  }

  private async deleteSubject(subject: string): Promise<void> {
    const confirm = await vscode.window.showWarningMessage(
      `Delete Schema Registry subject "${subject}"?`,
      { modal: true, detail: "This soft-deletes all versions of this subject on the Schema Registry." },
      "Delete",
    );
    if (confirm !== "Delete") {
      return;
    }
    this.post({ command: "loading", value: true });
    try {
      const client = await this.getClient();
      await client.deleteSubject(subject);
      this.post({ command: "deleted", subject });
      this.post({ command: "status", text: `Deleted subject "${subject}".` });
      await this.loadSubjects();
    } catch (error) {
      this.post({ command: "status", text: `Failed to delete "${subject}": ${describeError(error)}`, error: true });
    } finally {
      this.post({ command: "loading", value: false });
    }
  }

  private post(message: unknown): void {
    if (!this.disposed) {
      void this.panel.webview.postMessage(message);
    }
  }

  private dispose(): void {
    this.disposed = true;
    SchemaRegistryPanel.panels.delete(this.cluster.id);
    for (const s of this.subscriptions) {
      s.dispose();
    }
  }

  private render(): string {
    const nonce = createNonce();
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(nonce)}" />
<style>
${baseCss}
  body { padding: 0; height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
  header.page { padding: 14px 20px 12px; margin: 0; }
  .statusline { padding: 5px 20px; border-bottom: 1px solid var(--border); flex: none; }
  .split { flex-grow: 1; min-height: 0; display: flex; overflow: hidden; }
  .subjects { width: 290px; flex-shrink: 0; border-right: 1px solid var(--border); display: flex; flex-direction: column; }
  .subjects .toolbar { padding: 8px 12px; border-bottom: 1px solid var(--border); }
  .subjects ul { list-style: none; margin: 0; padding: 4px 0; overflow: auto; flex-grow: 1; }
  .subjects li { padding: 6px 14px; cursor: pointer; font-family: var(--mono); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .subjects li:hover { background: var(--vscode-list-hoverBackground); }
  .subjects li.selected { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
  .detail { flex-grow: 1; min-width: 0; overflow: auto; padding: 14px 20px; display: flex; flex-direction: column; gap: 12px; }
  pre.schema { margin: 0; padding: 12px; background: var(--vscode-textCodeBlock-background, var(--card)); border: 1px solid var(--border); border-radius: 4px;
    font-family: var(--mono); font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; overflow: auto; flex-grow: 1; }
  .reg-form { display: flex; flex-direction: column; gap: 10px; }
  @media (max-width: 800px) { .split { flex-direction: column; overflow: auto; } .subjects { width: auto; max-height: 240px; border-right: none; border-bottom: 1px solid var(--border); } }
</style>
</head>
<body>
  <header class="page">
    <div>
      <div class="title"><h1>Schema Registry</h1><span class="sub">${escapeHtml(this.cluster.name)}</span></div>
      <div class="sub" id="meta">${escapeHtml(this.cluster.schemaRegistry?.url ?? "")}</div>
    </div>
    <div class="toolbar">
      <button class="secondary" id="newSchemaBtn">+ Register schema</button>
      <button class="secondary" id="refreshBtn">${icons.refresh}Refresh</button>
    </div>
  </header>
  <div class="progress" id="progress" aria-hidden="true"></div>
  <div class="statusline sub"><span id="status" role="status">Loading subjects…</span></div>

  <div class="split">
    <nav class="subjects" aria-label="Subjects">
      <div class="toolbar">
        <label style="display:flex;flex-grow:1"><span class="sr-only">Filter subjects</span><input type="search" id="filter" placeholder="Filter subjects" style="flex-grow:1" /></label>
      </div>
      <ul id="subjectList"></ul>
    </nav>

    <main class="detail">
      <div id="emptyDetail" class="empty">Select a subject to inspect its schemas and versions, or click <strong>+ Register schema</strong>.</div>

      <section id="viewPanel" hidden class="stack">
        <div class="section-head">
          <div>
            <h2 id="subjectTitle" class="mono"></h2>
            <div class="sub" id="subjectMeta"></div>
          </div>
          <div class="toolbar">
            <label class="inline" for="versionSelect">Version <select id="versionSelect"></select></label>
            <button class="small secondary" id="diffBtn" hidden title="Compare this version with the previous version in VS Code Diff Editor">Diff vs prev</button>
            <button class="small secondary" id="copyBtn">${icons.copy}Copy</button>
            <button class="small secondary" id="addVersionBtn">New version…</button>
            <button class="small danger" id="deleteBtn">Delete subject</button>
          </div>
        </div>
        <pre class="schema" id="schemaBody"></pre>
      </section>

      <section id="registerPanel" hidden class="card reg-form">
        <div class="section-head">
          <h2 id="regTitle">Register schema</h2>
          <button class="icon" id="regCloseBtn" aria-label="Close">${icons.close}</button>
        </div>
        <div class="toolbar">
          <label class="field" style="flex-grow:1">Subject<input type="text" class="mono" id="regSubject" placeholder="orders-value" /></label>
          <label class="field">Type
            <select id="regType">
              <option value="AVRO">AVRO</option>
              <option value="JSON">JSON</option>
              <option value="PROTOBUF">PROTOBUF</option>
            </select>
          </label>
        </div>
        <label class="field">Schema definition<textarea id="regSchema" rows="14" placeholder='{ "type": "record", "name": "Order", "fields": [] }'></textarea></label>
        <div class="toolbar" style="justify-content:flex-end">
          <button class="secondary" id="regCancelBtn">Cancel</button>
          <button id="regSubmitBtn">Register</button>
        </div>
      </section>
    </main>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
${sharedScript}
    const state = { subjects: [], selected: null, versions: [], compatibility: '', detail: null };

    function pretty(raw) {
      try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw; }
    }

    function renderSubjects() {
      const q = $('filter').value.trim().toLowerCase();
      const list = state.subjects.filter((s) => !q || s.toLowerCase().includes(q));
      $('subjectList').innerHTML = list.length
        ? list.map((s) => '<li tabindex="0" class="' + (state.selected === s ? 'selected' : '') + '" data-subject="' + esc(s) + '" title="' + esc(s) + '">' + esc(s) + '</li>').join('')
        : '<div class="empty">' + (state.subjects.length ? 'No subjects match.' : 'No subjects registered.') + '</div>';
    }

    function renderDetail() {
      const d = state.detail;
      if (!d) {
        $('viewPanel').hidden = true;
        $('emptyDetail').hidden = !$('registerPanel').hidden;
        return;
      }
      $('emptyDetail').hidden = true;
      $('registerPanel').hidden = true;
      $('viewPanel').hidden = false;
      $('subjectTitle').textContent = d.subject;
      $('subjectMeta').textContent = d.schemaType + ' · schema id ' + d.id + ' · compatibility: ' + (state.compatibility || 'unknown');
      $('versionSelect').innerHTML = state.versions.map((v) => '<option value="' + v + '">v' + v + '</option>').join('');
      $('versionSelect').value = String(d.version);
      const idx = state.versions.indexOf(d.version);
      const hasPrev = idx >= 0 && idx + 1 < state.versions.length;
      $('diffBtn').hidden = !hasPrev;
      if (hasPrev) {
        $('diffBtn').textContent = 'Diff v' + state.versions[idx + 1] + ' ↔ v' + d.version;
      }
      $('schemaBody').textContent = pretty(d.schema);
    }

    function openRegister(subject, schema, type) {
      $('emptyDetail').hidden = true;
      $('viewPanel').hidden = true;
      $('registerPanel').hidden = false;
      $('regSubject').value = subject || '';
      $('regType').value = type || 'AVRO';
      $('regSchema').value = schema ? pretty(schema) : '';
      (subject ? $('regSchema') : $('regSubject')).focus();
    }

    $('refreshBtn').addEventListener('click', () => vscode.postMessage({ command: 'refresh' }));
    $('filter').addEventListener('input', renderSubjects);
    $('newSchemaBtn').addEventListener('click', () => openRegister('', '', 'AVRO'));
    $('addVersionBtn').addEventListener('click', () => {
      if (state.detail) openRegister(state.detail.subject, state.detail.schema, state.detail.schemaType === 'JSON' ? 'JSON' : state.detail.schemaType === 'PROTOBUF' ? 'PROTOBUF' : 'AVRO');
    });
    const closeReg = () => { $('registerPanel').hidden = true; renderDetail(); };
    $('regCloseBtn').addEventListener('click', closeReg);
    $('regCancelBtn').addEventListener('click', closeReg);
    $('regSubmitBtn').addEventListener('click', () => {
      vscode.postMessage({
        command: 'registerSchema',
        subject: $('regSubject').value,
        schema: $('regSchema').value,
        schemaType: $('regType').value,
      });
    });
    $('versionSelect').addEventListener('change', (e) => {
      if (state.selected) vscode.postMessage({ command: 'selectVersion', subject: state.selected, version: Number(e.target.value) });
    });
    $('diffBtn').addEventListener('click', () => {
      if (!state.detail) return;
      const idx = state.versions.indexOf(state.detail.version);
      if (idx >= 0 && idx + 1 < state.versions.length) {
        vscode.postMessage({ command: 'diffVersions', subject: state.detail.subject, leftVersion: state.versions[idx + 1], rightVersion: state.detail.version });
      }
    });
    $('copyBtn').addEventListener('click', () => {
      if (state.detail) vscode.postMessage({ command: 'copy', text: pretty(state.detail.schema) });
    });
    $('deleteBtn').addEventListener('click', () => {
      if (state.selected) vscode.postMessage({ command: 'deleteSubject', subject: state.selected });
    });
    $('subjectList').addEventListener('click', (e) => {
      const li = e.target.closest('li[data-subject]');
      if (!li) return;
      state.selected = li.dataset.subject;
      renderSubjects();
      vscode.postMessage({ command: 'selectSubject', subject: state.selected });
    });
    $('subjectList').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const li = e.target.closest('li[data-subject]');
      if (li) { e.preventDefault(); li.click(); }
    });

    window.addEventListener('message', (event) => {
      const m = event.data;
      switch (m.command) {
        case 'subjects':
          state.subjects = m.subjects;
          $('meta').textContent = m.url + (m.at ? ' · updated ' + m.at : '');
          renderSubjects();
          break;
        case 'subjectDetail':
          state.selected = m.subject;
          state.versions = m.versions;
          state.compatibility = m.compatibility;
          state.detail = m.detail;
          renderSubjects();
          renderDetail();
          break;
        case 'versionDetail':
          state.detail = m.detail;
          renderDetail();
          break;
        case 'deleted':
          if (state.selected === m.subject) { state.selected = null; state.detail = null; renderDetail(); }
          break;
        case 'loading':
          $('progress').classList.toggle('active', m.value);
          $('progress').setAttribute('aria-hidden', String(!m.value));
          $('refreshBtn').disabled = m.value;
          break;
        case 'status':
          $('status').textContent = m.text;
          $('status').classList.toggle('error', !!m.error);
          break;
      }
    });
    vscode.postMessage({ command: 'ready' });
  </script>
</body>
</html>`;
  }
}
