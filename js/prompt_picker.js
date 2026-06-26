import { app } from "../../scripts/app.js";

const EXTENSION_NAME = "comfy.prompt_picker";
const API_PATH = "/prompt_picker/data";
const PROMPT_TYPES = ["positive", "negative", "style", "character", "setting", "note"];

let state = {
  data: { version: 1, folders: [] },
  selectedFolderId: null,
  query: "",
  tagFilter: "",
  typeFilter: "",
  status: "",
};

let ui = {
  overlay: null,
  drawer: null,
  folderList: null,
  promptList: null,
  searchInput: null,
  tagFilter: null,
  typeFilter: null,
  status: null,
  saveTimer: null,
  panelBuilt: false,
};

const escapeHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;

const currentTimestamp = () => new Date().toISOString();

const currentFolder = () =>
  state.data.folders.find((folder) => folder.id === state.selectedFolderId) ?? state.data.folders[0] ?? null;

function setStatus(message, tone = "neutral") {
  state.status = message;
  if (!ui.status) return;
  ui.status.textContent = message;
  ui.status.dataset.tone = tone;
  if (message) {
    window.clearTimeout(ui.statusTimer);
    ui.statusTimer = window.setTimeout(() => setStatus(""), 2500);
  }
}

async function fetchData() {
  const response = await fetch(API_PATH, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`Prompt Picker load failed: ${response.status}`);
  return response.json();
}

async function saveDataNow() {
  const response = await fetch(API_PATH, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(state.data),
  });
  if (!response.ok) throw new Error(`Prompt Picker save failed: ${response.status}`);
  state.data = await response.json();
  ensureSelection();
  render();
}

function scheduleSave(message = "Saved") {
  window.clearTimeout(ui.saveTimer);
  ui.saveTimer = window.setTimeout(async () => {
    try {
      await saveDataNow();
      setStatus(message, "success");
    } catch (error) {
      console.error(error);
      setStatus("Save failed", "danger");
    }
  }, 250);
}

function ensureSelection() {
  if (!Array.isArray(state.data.folders)) state.data.folders = [];
  if (!state.data.folders.length) {
    state.data.folders.push({ id: uid("folder"), name: "Favorites", prompts: [] });
  }
  if (!state.data.folders.some((folder) => folder.id === state.selectedFolderId)) {
    state.selectedFolderId = state.data.folders[0].id;
  }
}

function filteredPrompts() {
  const folder = currentFolder();
  if (!folder) return [];

  const query = state.query.trim().toLowerCase();
  const tag = state.tagFilter.trim().toLowerCase();
  const type = state.typeFilter.trim();

  return folder.prompts.filter((prompt) => {
    const haystack = [prompt.title, prompt.body, prompt.notes, ...(prompt.tags ?? [])].join(" ").toLowerCase();
    const matchesQuery = !query || haystack.includes(query);
    const matchesTag = !tag || (prompt.tags ?? []).some((item) => item.toLowerCase() === tag);
    const matchesType = !type || prompt.type === type;
    return matchesQuery && matchesTag && matchesType;
  });
}

function allTags() {
  const tags = new Set();
  for (const folder of state.data.folders) {
    for (const prompt of folder.prompts ?? []) {
      for (const tag of prompt.tags ?? []) tags.add(tag);
    }
  }
  return [...tags].sort((a, b) => a.localeCompare(b));
}

function injectStyles() {
  if (document.getElementById("comfy-prompt-picker-styles")) return;

  const style = document.createElement("style");
  style.id = "comfy-prompt-picker-styles";
  style.textContent = `
    .cpp-toolbar-button {
      align-items: center;
      background: #2f7db8;
      border: 1px solid rgba(255,255,255,.16);
      border-radius: 6px;
      color: #fff;
      cursor: pointer;
      display: inline-flex;
      font: 600 13px/1.2 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      gap: 6px;
      height: 34px;
      margin: 0 4px;
      padding: 0 12px;
      white-space: nowrap;
    }
    .cpp-toolbar-button:hover { background: #378dcd; }
    .cpp-floating-trigger {
      box-shadow: 0 8px 24px rgba(0,0,0,.28);
      position: fixed;
      right: 20px;
      top: 118px;
      z-index: 10020;
    }
    .cpp-overlay {
      background: rgba(7, 9, 12, .55);
      bottom: 0;
      display: none;
      left: 0;
      position: fixed;
      right: 0;
      top: 0;
      z-index: 10010;
    }
    .cpp-overlay[data-open="true"] { display: block; }
    .cpp-drawer {
      background: #17191d;
      border-left: 1px solid rgba(255,255,255,.12);
      box-shadow: -20px 0 40px rgba(0,0,0,.35);
      color: #f4f7fb;
      display: grid;
      grid-template-rows: auto 1fr;
      height: 100%;
      margin-left: auto;
      max-width: min(980px, 96vw);
      width: 920px;
    }
    .cpp-header {
      align-items: center;
      border-bottom: 1px solid rgba(255,255,255,.1);
      display: flex;
      gap: 10px;
      min-height: 58px;
      padding: 10px 14px;
    }
    .cpp-title {
      font: 700 17px/1.2 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      margin-right: auto;
    }
    .cpp-button {
      background: #2b3037;
      border: 1px solid rgba(255,255,255,.12);
      border-radius: 6px;
      color: #f6f8fb;
      cursor: pointer;
      font: 600 12px/1 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      min-height: 32px;
      padding: 8px 10px;
    }
    .cpp-button:hover { background: #363d46; }
    .cpp-button[data-kind="primary"] { background: #2f7db8; }
    .cpp-button[data-kind="primary"]:hover { background: #378dcd; }
    .cpp-button[data-kind="danger"] { background: #7d2f35; }
    .cpp-button[data-kind="ghost"] { background: transparent; }
    .cpp-body {
      display: grid;
      grid-template-columns: 244px minmax(0, 1fr);
      min-height: 0;
    }
    .cpp-sidebar {
      border-right: 1px solid rgba(255,255,255,.1);
      min-height: 0;
      overflow: auto;
      padding: 12px;
    }
    .cpp-main {
      display: grid;
      grid-template-rows: auto 1fr;
      min-height: 0;
    }
    .cpp-tools {
      align-items: center;
      border-bottom: 1px solid rgba(255,255,255,.1);
      display: grid;
      gap: 8px;
      grid-template-columns: minmax(180px, 1fr) 150px 150px auto;
      padding: 12px;
    }
    .cpp-input, .cpp-textarea, .cpp-select {
      background: #111317;
      border: 1px solid rgba(255,255,255,.14);
      border-radius: 6px;
      color: #f6f8fb;
      font: 13px/1.35 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      min-height: 34px;
      padding: 8px 10px;
      width: 100%;
    }
    .cpp-textarea {
      min-height: 160px;
      resize: vertical;
    }
    .cpp-folder-list, .cpp-prompt-list {
      display: grid;
      gap: 8px;
    }
    .cpp-prompt-list {
      align-content: start;
      min-height: 0;
      overflow: auto;
      padding: 12px;
    }
    .cpp-folder {
      align-items: center;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 6px;
      color: #e8edf5;
      display: grid;
      gap: 8px;
      grid-template-columns: minmax(0, 1fr) auto auto;
      padding: 9px 10px;
    }
    .cpp-folder-select {
      background: transparent;
      border: 0;
      color: inherit;
      cursor: pointer;
      min-width: 0;
      padding: 0;
      text-align: left;
    }
    .cpp-folder-edit {
      background: transparent;
      border: 0;
      border-radius: 4px;
      color: #c5d4e6;
      cursor: pointer;
      font-size: 12px;
      min-height: 24px;
      padding: 3px 6px;
    }
    .cpp-folder-edit:hover { background: rgba(255,255,255,.08); color: #fff; }
    .cpp-folder[data-active="true"] {
      background: #243241;
      border-color: rgba(100, 170, 230, .42);
    }
    .cpp-folder-name, .cpp-prompt-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .cpp-count, .cpp-meta {
      color: #aeb7c5;
      font-size: 12px;
    }
    .cpp-card {
      background: #20242a;
      border: 1px solid rgba(255,255,255,.1);
      border-radius: 8px;
      display: grid;
      gap: 10px;
      padding: 12px;
    }
    .cpp-card-head {
      align-items: center;
      display: grid;
      gap: 10px;
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .cpp-prompt-title {
      font: 700 14px/1.25 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .cpp-body-text {
      color: #d6dde8;
      font: 13px/1.45 ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace;
      max-height: 98px;
      overflow: auto;
      white-space: pre-wrap;
    }
    .cpp-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .cpp-tag {
      background: #303846;
      border: 1px solid rgba(255,255,255,.08);
      border-radius: 999px;
      color: #dce5f0;
      font-size: 12px;
      padding: 4px 8px;
    }
    .cpp-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .cpp-empty {
      border: 1px dashed rgba(255,255,255,.18);
      border-radius: 8px;
      color: #b9c2cf;
      padding: 28px;
      text-align: center;
    }
    .cpp-status {
      color: #aeb7c5;
      font-size: 12px;
      min-width: 82px;
      text-align: right;
    }
    .cpp-status[data-tone="success"] { color: #73d69c; }
    .cpp-status[data-tone="danger"] { color: #ff9aa4; }
    .cpp-dialog-backdrop {
      align-items: center;
      background: rgba(0,0,0,.58);
      bottom: 0;
      display: flex;
      justify-content: center;
      left: 0;
      padding: 18px;
      position: fixed;
      right: 0;
      top: 0;
      z-index: 10030;
    }
    .cpp-dialog {
      background: #191c21;
      border: 1px solid rgba(255,255,255,.14);
      border-radius: 8px;
      box-shadow: 0 18px 50px rgba(0,0,0,.5);
      color: #f6f8fb;
      display: grid;
      gap: 12px;
      max-height: 92vh;
      max-width: 680px;
      overflow: auto;
      padding: 16px;
      width: min(680px, 96vw);
    }
    .cpp-dialog h2 {
      font-size: 17px;
      margin: 0;
    }
    .cpp-field {
      display: grid;
      gap: 6px;
    }
    .cpp-field label {
      color: #c9d2df;
      font-size: 12px;
      font-weight: 700;
    }
    .cpp-dialog-actions {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
    }
    @media (max-width: 760px) {
      .cpp-drawer { width: 100vw; max-width: 100vw; }
      .cpp-body { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
      .cpp-sidebar { border-bottom: 1px solid rgba(255,255,255,.1); border-right: 0; max-height: 176px; }
      .cpp-tools { grid-template-columns: 1fr; }
      .cpp-header { flex-wrap: wrap; }
    }
  `;
  document.head.appendChild(style);
}

function buildPanel() {
  if (ui.panelBuilt) return;
  injectStyles();

  ui.overlay = document.createElement("div");
  ui.overlay.className = "cpp-overlay";
  ui.overlay.addEventListener("mousedown", (event) => {
    if (event.target === ui.overlay) closePanel();
  });

  ui.drawer = document.createElement("section");
  ui.drawer.className = "cpp-drawer";
  ui.drawer.setAttribute("aria-label", "Prompt Picker");
  ui.drawer.innerHTML = `
    <header class="cpp-header">
      <div class="cpp-title">Prompt Picker</div>
      <button class="cpp-button" data-action="new-folder" type="button">New Folder</button>
      <button class="cpp-button" data-action="new-prompt" data-kind="primary" type="button">New Prompt</button>
      <button class="cpp-button" data-action="export" type="button">Export</button>
      <button class="cpp-button" data-action="import" type="button">Import</button>
      <button class="cpp-button" data-action="close" data-kind="ghost" type="button">Close</button>
    </header>
    <div class="cpp-body">
      <aside class="cpp-sidebar">
        <div class="cpp-folder-list"></div>
      </aside>
      <main class="cpp-main">
        <div class="cpp-tools">
          <input class="cpp-input" data-ref="search" placeholder="Search prompts" type="search" />
          <select class="cpp-select" data-ref="tag-filter"><option value="">All tags</option></select>
          <select class="cpp-select" data-ref="type-filter">
            <option value="">All types</option>
            ${PROMPT_TYPES.map((type) => `<option value="${type}">${escapeHtml(type)}</option>`).join("")}
          </select>
          <div class="cpp-status" aria-live="polite"></div>
        </div>
        <div class="cpp-prompt-list"></div>
      </main>
    </div>
  `;

  ui.overlay.appendChild(ui.drawer);
  document.body.appendChild(ui.overlay);

  ui.folderList = ui.drawer.querySelector(".cpp-folder-list");
  ui.promptList = ui.drawer.querySelector(".cpp-prompt-list");
  ui.searchInput = ui.drawer.querySelector('[data-ref="search"]');
  ui.tagFilter = ui.drawer.querySelector('[data-ref="tag-filter"]');
  ui.typeFilter = ui.drawer.querySelector('[data-ref="type-filter"]');
  ui.status = ui.drawer.querySelector(".cpp-status");

  ui.drawer.addEventListener("click", handlePanelClick);
  ui.searchInput.addEventListener("input", () => {
    state.query = ui.searchInput.value;
    renderPrompts();
  });
  ui.tagFilter.addEventListener("change", () => {
    state.tagFilter = ui.tagFilter.value;
    renderPrompts();
  });
  ui.typeFilter.addEventListener("change", () => {
    state.typeFilter = ui.typeFilter.value;
    renderPrompts();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && ui.overlay?.dataset.open === "true") closePanel();
  });

  ui.panelBuilt = true;
}

async function openPanel() {
  buildPanel();
  ui.overlay.dataset.open = "true";
  try {
    state.data = await fetchData();
    ensureSelection();
    render();
  } catch (error) {
    console.error(error);
    setStatus("Load failed", "danger");
  }
}

function closePanel() {
  if (ui.overlay) ui.overlay.dataset.open = "false";
}

function render() {
  if (!ui.panelBuilt) return;
  renderFolders();
  renderFilters();
  renderPrompts();
}

function renderFolders() {
  ensureSelection();
  ui.folderList.innerHTML = state.data.folders
    .map(
      (folder) => `
        <div class="cpp-folder" data-folder-id="${escapeHtml(folder.id)}" data-active="${folder.id === state.selectedFolderId}">
          <button class="cpp-folder-select" data-action="select-folder" type="button">
            <span class="cpp-folder-name">${escapeHtml(folder.name)}</span>
          </button>
          <span class="cpp-count">${(folder.prompts ?? []).length}</span>
          <button class="cpp-folder-edit" data-action="edit-folder" title="Rename folder" type="button">Edit</button>
        </div>
      `,
    )
    .join("");
}

function renderFilters() {
  const selectedTag = state.tagFilter;
  ui.tagFilter.innerHTML = `<option value="">All tags</option>${allTags()
    .map((tag) => `<option value="${escapeHtml(tag)}">${escapeHtml(tag)}</option>`)
    .join("")}`;
  ui.tagFilter.value = selectedTag;
  ui.typeFilter.value = state.typeFilter;
}

function renderPrompts() {
  const prompts = filteredPrompts();
  const folder = currentFolder();
  ui.searchInput.value = state.query;

  if (!folder) {
    ui.promptList.innerHTML = `<div class="cpp-empty">Create a folder to start collecting prompts.</div>`;
    return;
  }

  if (!prompts.length) {
    ui.promptList.innerHTML = `<div class="cpp-empty">No prompts match this view.</div>`;
    return;
  }

  ui.promptList.innerHTML = prompts
    .map(
      (prompt) => `
        <article class="cpp-card" data-prompt-id="${escapeHtml(prompt.id)}">
          <div class="cpp-card-head">
            <div>
              <div class="cpp-prompt-title">${escapeHtml(prompt.title)}</div>
              <div class="cpp-meta">${escapeHtml(prompt.type ?? "positive")}</div>
            </div>
            <div class="cpp-actions">
              <button class="cpp-button" data-action="copy" type="button">Copy</button>
              <button class="cpp-button" data-action="insert" type="button">Insert</button>
              <button class="cpp-button" data-action="edit-prompt" type="button">Edit</button>
            </div>
          </div>
          <div class="cpp-body-text">${escapeHtml(prompt.body)}</div>
          ${(prompt.tags ?? []).length ? `<div class="cpp-tags">${prompt.tags.map((tag) => `<span class="cpp-tag">${escapeHtml(tag)}</span>`).join("")}</div>` : ""}
        </article>
      `,
    )
    .join("");
}

function handlePanelClick(event) {
  const button = event.target.closest("button");
  if (!button) return;

  const action = button.dataset.action;
  const folderButton = button.closest("[data-folder-id]");
  if (action === "select-folder" && folderButton) {
    state.selectedFolderId = folderButton.dataset.folderId;
    render();
    return;
  }
  if (action === "edit-folder" && folderButton) {
    const folder = state.data.folders.find((item) => item.id === folderButton.dataset.folderId);
    if (folder) showFolderDialog(folder);
    return;
  }

  const card = button.closest("[data-prompt-id]");
  const prompt = card ? findPrompt(card.dataset.promptId) : null;

  if (action === "close") closePanel();
  if (action === "new-folder") showFolderDialog();
  if (action === "new-prompt") showPromptDialog();
  if (action === "edit-prompt" && prompt) showPromptDialog(prompt);
  if (action === "copy" && prompt) copyPrompt(prompt);
  if (action === "insert" && prompt) insertPrompt(prompt);
  if (action === "export") exportPrompts();
  if (action === "import") importPrompts();
}

function findPrompt(promptId) {
  const folder = currentFolder();
  return folder?.prompts.find((prompt) => prompt.id === promptId) ?? null;
}

async function copyPrompt(prompt) {
  try {
    await navigator.clipboard.writeText(prompt.body);
    setStatus("Copied", "success");
  } catch (error) {
    console.error(error);
    setStatus("Clipboard blocked", "danger");
  }
}

function selectedNodes() {
  const canvas = app.canvas;
  if (!canvas?.selected_nodes) return [];
  return Object.values(canvas.selected_nodes);
}

function insertPrompt(prompt) {
  const nodes = selectedNodes();
  for (const node of nodes) {
    const widget = (node.widgets ?? []).find((item) => {
      const type = String(item.type ?? "").toLowerCase();
      const name = String(item.name ?? "").toLowerCase();
      return type.includes("text") || type.includes("string") || name.includes("prompt") || name.includes("text");
    });

    if (!widget) continue;
    widget.value = prompt.body;
    widget.callback?.(widget.value, app.canvas, node, undefined, widget);
    node.setDirtyCanvas?.(true, true);
    app.graph?.setDirtyCanvas?.(true, true);
    setStatus("Inserted", "success");
    return;
  }

  setStatus("Select a text node first", "danger");
}

function showFolderDialog(folder = null) {
  const dialog = createDialog(folder ? "Edit Folder" : "New Folder");
  dialog.body.innerHTML = `
    <div class="cpp-field">
      <label>Name</label>
      <input class="cpp-input" name="name" value="${escapeHtml(folder?.name ?? "")}" />
    </div>
  `;
  dialog.saveButton.textContent = "Save Folder";
  dialog.saveButton.addEventListener("click", () => {
    const name = dialog.root.querySelector('[name="name"]').value.trim();
    if (!name) return;
    if (folder) {
      folder.name = name;
    } else {
      const newFolder = { id: uid("folder"), name, prompts: [] };
      state.data.folders.push(newFolder);
      state.selectedFolderId = newFolder.id;
    }
    dialog.close();
    render();
    scheduleSave();
  });
}

function showPromptDialog(prompt = null) {
  const folder = currentFolder();
  if (!folder) return;

  const dialog = createDialog(prompt ? "Edit Prompt" : "New Prompt");
  dialog.body.innerHTML = `
    <div class="cpp-field">
      <label>Title</label>
      <input class="cpp-input" name="title" value="${escapeHtml(prompt?.title ?? "")}" />
    </div>
    <div class="cpp-field">
      <label>Type</label>
      <select class="cpp-select" name="type">
        ${PROMPT_TYPES.map((type) => `<option value="${type}" ${type === (prompt?.type ?? "positive") ? "selected" : ""}>${escapeHtml(type)}</option>`).join("")}
      </select>
    </div>
    <div class="cpp-field">
      <label>Prompt</label>
      <textarea class="cpp-textarea" name="body">${escapeHtml(prompt?.body ?? "")}</textarea>
    </div>
    <div class="cpp-field">
      <label>Tags</label>
      <input class="cpp-input" name="tags" value="${escapeHtml((prompt?.tags ?? []).join(", "))}" />
    </div>
    <div class="cpp-field">
      <label>Notes</label>
      <textarea class="cpp-textarea" name="notes">${escapeHtml(prompt?.notes ?? "")}</textarea>
    </div>
  `;
  dialog.saveButton.textContent = "Save Prompt";

  if (prompt) {
    const deleteButton = document.createElement("button");
    deleteButton.className = "cpp-button";
    deleteButton.dataset.kind = "danger";
    deleteButton.type = "button";
    deleteButton.textContent = "Delete";
    deleteButton.addEventListener("click", () => {
      if (!window.confirm("Delete this prompt?")) return;
      folder.prompts = folder.prompts.filter((item) => item.id !== prompt.id);
      dialog.close();
      render();
      scheduleSave("Deleted");
    });
    dialog.actions.prepend(deleteButton);
  }

  dialog.saveButton.addEventListener("click", () => {
    const title = dialog.root.querySelector('[name="title"]').value.trim();
    const body = dialog.root.querySelector('[name="body"]').value.trim();
    if (!title || !body) return;

    const nextPrompt = prompt ?? {
      id: uid("prompt"),
      created_at: currentTimestamp(),
    };

    nextPrompt.title = title;
    nextPrompt.type = dialog.root.querySelector('[name="type"]').value;
    nextPrompt.body = body;
    nextPrompt.tags = dialog.root
      .querySelector('[name="tags"]')
      .value.split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);
    nextPrompt.notes = dialog.root.querySelector('[name="notes"]').value.trim();
    nextPrompt.updated_at = currentTimestamp();

    if (!prompt) folder.prompts.unshift(nextPrompt);
    dialog.close();
    render();
    scheduleSave();
  });
}

function createDialog(title) {
  const root = document.createElement("div");
  root.className = "cpp-dialog-backdrop";
  root.innerHTML = `
    <form class="cpp-dialog">
      <h2>${escapeHtml(title)}</h2>
      <div data-dialog-body></div>
      <div class="cpp-dialog-actions">
        <button class="cpp-button" data-action="cancel" type="button">Cancel</button>
        <button class="cpp-button" data-kind="primary" data-action="save" type="button">Save</button>
      </div>
    </form>
  `;
  document.body.appendChild(root);

  const close = () => root.remove();
  root.querySelector("form").addEventListener("submit", (event) => event.preventDefault());
  root.addEventListener("mousedown", (event) => {
    if (event.target === root) close();
  });
  root.querySelector('[data-action="cancel"]').addEventListener("click", close);

  return {
    root,
    body: root.querySelector("[data-dialog-body]"),
    actions: root.querySelector(".cpp-dialog-actions"),
    saveButton: root.querySelector('[data-action="save"]'),
    close,
  };
}

function exportPrompts() {
  const blob = new Blob([JSON.stringify(state.data, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "comfy-prompt-picker-prompts.json";
  link.click();
  URL.revokeObjectURL(link.href);
  setStatus("Exported", "success");
}

function importPrompts() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "application/json";
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const imported = JSON.parse(await file.text());
      if (!Array.isArray(imported.folders)) throw new Error("Missing folders array");
      state.data = imported;
      ensureSelection();
      render();
      scheduleSave("Imported");
    } catch (error) {
      console.error(error);
      setStatus("Import failed", "danger");
    }
  });
  input.click();
}

function getToolbarButtons() {
  return [...document.querySelectorAll("#comfy-prompt-picker-button, button.cpp-toolbar-button")];
}

function normalizeToolbarButton(button) {
  button.id = "comfy-prompt-picker-button";
  button.className = "cpp-toolbar-button comfyui-button comfyui-menu-mobile-collapse";
  button.type = "button";
  button.title = "Open Prompt Picker";
  button.textContent = "Prompt Picker";
  button.onclick = openPanel;
  return button;
}

function addToolbarButton() {
  const existingButtons = getToolbarButtons();
  const button = normalizeToolbarButton(existingButtons[0] ?? document.createElement("button"));
  for (const duplicate of existingButtons.slice(1)) {
    duplicate.remove();
  }

  const settingsGroup = app.menu?.settingsGroup?.element;
  if (settingsGroup?.parentElement) {
    button.classList.remove("cpp-floating-trigger");
    settingsGroup.before(button);
    return true;
  }

  const menuContainer = app.ui?.menuContainer;
  if (menuContainer?.isConnected && !menuContainer.hidden) {
    button.classList.remove("cpp-floating-trigger");
    menuContainer.appendChild(button);
    return true;
  }

  const candidates = [
    ".comfyui-menu",
    ".comfyui-menu-right",
    ".comfyui-menu-left",
    ".comfyui-body-top",
    ".comfyui-topbar",
    ".comfyui-top-bar",
    ".comfy-menu",
    "#comfyui-menu",
    ".p-toolbar",
    ".topbar",
    "header",
  ];
  const host = candidates
    .map((selector) => document.querySelector(selector))
    .find((element) => element && element.isConnected && element.getClientRects().length);
  if (host) {
    button.classList.remove("cpp-floating-trigger");
    host.appendChild(button);
    return true;
  }

  button.classList.add("cpp-floating-trigger");
  document.body.appendChild(button);
  return false;
}

app.registerExtension({
  name: EXTENSION_NAME,
  commands: [
    {
      id: "comfyPromptPicker.open",
      label: "Open Prompt Picker",
      function: openPanel,
    },
  ],
  menuCommands: [
    {
      path: ["Extensions"],
      commands: ["comfyPromptPicker.open"],
    },
  ],
  async setup() {
    injectStyles();
    addToolbarButton();
    window.setTimeout(addToolbarButton, 500);
    window.setTimeout(addToolbarButton, 1500);
    window.setTimeout(addToolbarButton, 3500);
    const observer = new MutationObserver(() => {
      if (addToolbarButton()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.setTimeout(() => observer.disconnect(), 10000);
    try {
      state.data = await fetchData();
      ensureSelection();
    } catch (error) {
      console.warn("Prompt Picker could not load initial data.", error);
    }
  },
});
