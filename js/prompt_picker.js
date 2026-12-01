import { app } from "../../scripts/app.js";

const EXTENSION_NAME = "comfy.prompt_picker";
const API_PATH = "/prompt_picker/sets";
const PROMPT_TYPES = ["positive", "negative", "style", "character", "setting", "note"];
const ACTIVE_SET_KEY = "comfyPromptPicker.activeSet";

let state = {
  data: { version: 2, folders: [] },
  sets: [],
  ready: false,
  busy: false,
  folderViewId: null,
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

let editVersion = 0;
let savedVersion = 0;
let savePromise = null;
let dragItem = null;

const iconButton = (action, icon, label, extraClass = "") =>
  `<button class="cpp-icon ${extraClass}" data-action="${action}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" type="button"><i class="pi pi-${icon}" aria-hidden="true"></i></button>`;

const escapeHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;

const currentTimestamp = () => new Date().toISOString();

function rememberedSet() {
  try { return localStorage.getItem(ACTIVE_SET_KEY); } catch { return null; }
}

function rememberSet(id) {
  try { localStorage.setItem(ACTIVE_SET_KEY, id); } catch { /* Browser preferences are optional. */ }
}

const currentFolder = () =>
  state.data.folders.find((folder) => folder.id === state.selectedFolderId) ?? state.data.folders[0] ?? null;

function setStatus(message, tone = "neutral") {
  window.clearTimeout(ui.statusTimer);
  state.status = message;
  if (!ui.status) return;
  ui.status.textContent = message;
  ui.status.dataset.tone = tone;
  if (message && tone !== "danger") {
    ui.statusTimer = window.setTimeout(() => setStatus(""), 2500);
  }
}

async function api(path = "", method = "GET", data) {
  const response = await fetch(`${API_PATH}${path}`, {
    method,
    credentials: "same-origin",
    ...(data === undefined ? {} : {
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    }),
  });
  if (!response.ok) throw new Error(await response.text() || `Request failed: ${response.status}`);
  return response.json();
}

async function saveDataNow() {
  window.clearTimeout(ui.saveTimer);
  if (savePromise) return savePromise;
  savePromise = (async () => {
    while (savedVersion < editVersion) {
      const version = editVersion;
      const result = await api(`/${encodeURIComponent(state.data.id)}`, "POST", state.data);
      // Do not replace live edits made while the request was in flight.
      state.data.revision = result.revision;
      state.data.updated_at = result.updated_at;
      savedVersion = version;
      const item = state.sets.find((set) => set.id === result.id);
      if (item) item.name = result.name;
    }
  })();
  try { await savePromise; }
  finally { savePromise = null; }
}

function scheduleSave(message = "Saved") {
  editVersion += 1;
  setStatus("Saving...");
  window.clearTimeout(ui.saveTimer);
  ui.saveTimer = window.setTimeout(async () => {
    try {
      await saveDataNow();
      setStatus(message, "success");
    } catch (error) {
      console.error(error);
      setStatus(`Not saved: ${error.message}`, "danger");
    }
  }, 250);
}

function ensureSelection() {
  if (!Array.isArray(state.data.folders)) state.data.folders = [];
  if (!state.data.folders.some((folder) => folder.id === state.selectedFolderId)) {
    state.selectedFolderId = state.data.folders[0]?.id ?? null;
  }
}

function setBusy(value) {
  state.busy = value;
  if (!ui.drawer) return;
  ui.drawer.setAttribute("aria-busy", String(value));
  for (const control of ui.drawer.querySelectorAll("button, input, select")) {
    control.disabled = value || (control.dataset.drag === "prompt" && Boolean(state.query || state.tagFilter || state.typeFilter));
  }
}

async function switchSet(setId, reload = false) {
  if (state.busy || (!reload && state.data.id === setId)) return;
  setBusy(true);
  try {
    await saveDataNow();
    const catalog = await api();
    const id = catalog.sets.some((set) => set.id === setId) ? setId : catalog.sets[0]?.id;
    const data = await api(`/${encodeURIComponent(id)}`);
    state.sets = catalog.sets;
    state.data = data;
    rememberSet(data.id);
    state.ready = true;
    editVersion = savedVersion = 0;
    state.selectedFolderId = data.folders[0]?.id ?? null;
    state.folderViewId = null;
    state.query = state.tagFilter = state.typeFilter = "";
    ensureSelection();
    render();
    setStatus("");
  } catch (error) {
    console.error(error);
    setStatus(`Could not switch sets: ${error.message}`, "danger");
    renderSets();
  } finally { setBusy(false); }
}

function filteredPrompts() {
  const query = state.query.trim().toLowerCase();
  const tag = state.tagFilter.trim().toLowerCase();
  const type = state.typeFilter.trim();

  return state.data.folders
    .filter((folder) => !state.folderViewId || folder.id === state.folderViewId)
    .flatMap((folder) => folder.prompts.map((prompt) => ({ folder, prompt })))
    .filter(({ prompt }) => {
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
      max-width: 100vw;
      width: 1080px;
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
      grid-template-columns: 280px minmax(0, 1fr);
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
      grid-template-rows: auto minmax(0, 1fr) auto;
      min-width: 0;
      min-height: 0;
    }
    .cpp-tools {
      align-items: center;
      border-bottom: 1px solid rgba(255,255,255,.1);
      display: grid;
      gap: 8px;
      grid-template-columns: minmax(140px, 1fr) 130px 120px;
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
    .cpp-folder-list { margin-left: 12px; }
    .cpp-prompt-list {
      align-content: start;
      min-height: 0;
      overflow: auto;
      padding: 12px 12px 12px 24px;
    }
    .cpp-folder {
      align-items: center;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 6px;
      color: #e8edf5;
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto 24px 24px;
      gap: 4px;
      padding: 6px 4px;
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
    .cpp-folder[data-active="true"] {
      background: #243241;
      border-color: rgba(100, 170, 230, .42);
    }
    .cpp-folder-name, .cpp-prompt-title {
      display: block;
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
      min-height: 32px;
      padding: 8px 12px;
      overflow-wrap: anywhere;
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
    .cpp-overlay *, .cpp-dialog-backdrop * { box-sizing: border-box; letter-spacing: 0; }
    .cpp-set-controls { display: grid; grid-template-columns: minmax(0, 1fr) 28px 28px; gap: 4px; align-items: center; margin-bottom: 12px; }
    .cpp-set-label { display: block; font-size: 12px; font-weight: 400; color: #aeb7c5; margin: 0 0 6px; }
    .cpp-folder-tools { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; }
    .cpp-folder-tools > :first-child { flex: 1; margin: 0; }
    .cpp-icon { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 28px; padding: 0; background: transparent; border: 0; border-radius: 4px; color: #aeb7c5; cursor: pointer; flex-shrink: 0; }
    .cpp-icon:hover, .cpp-icon:focus-visible { color: #fff; background: #363d46; }
    .cpp-icon[data-action="delete-folder"]:hover { color: #ff9aa4; }
    .cpp-drag {
      position: absolute;
      left: -15px;
      top: -1px;
      bottom: -1px;
      width: 14px;
      height: auto;
      border-radius: 6px 0 0 6px;
      background: #2b3037;
      opacity: 0;
      cursor: grab;
      touch-action: none;
    }
    .cpp-drag i { font-size: 12px; pointer-events: none; }
    .cpp-folder:hover > .cpp-drag, .cpp-card:hover > .cpp-drag, .cpp-drag:focus { opacity: 1; }
    .cpp-drag:hover, .cpp-drag:focus-visible { background: #454e5b; }
    .cpp-drag:active { background: #526170; cursor: grabbing; }
    .cpp-drag:disabled { cursor: not-allowed; }
    .cpp-drag:disabled i { opacity: .45; }
    [data-drop="before"] { box-shadow: 0 -3px 0 #73d69c; }
    [data-drop="after"] { box-shadow: 0 3px 0 #73d69c; }
    .cpp-folder, .cpp-card { min-width: 0; position: relative; }
    .cpp-card-head > div { min-width: 0; }
    .cpp-meta { overflow-wrap: anywhere; }
    .cpp-dialog [data-dialog-body] { display: grid; gap: 12px; }
    .cpp-button:disabled, .cpp-icon:not(.cpp-drag):disabled { opacity: .45; cursor: not-allowed; }
    @media (hover: none) { .cpp-drag { opacity: 1; } }
    @media (max-width: 960px) {
      .cpp-card-head { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 760px) {
      .cpp-drawer { width: 100vw; max-width: 100vw; }
      .cpp-body { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
      .cpp-sidebar { border-bottom: 1px solid rgba(255,255,255,.1); border-right: 0; max-height: 240px; }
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
      <button class="cpp-button" data-action="new-prompt" data-kind="primary" type="button">New Prompt</button>
      <button class="cpp-button" data-action="export" type="button">Export Set</button>
      <button class="cpp-button" data-action="import" type="button">Import Set</button>
      ${iconButton("reload", "refresh", "Reload saved prompts")}
      <button class="cpp-button" data-action="close" data-kind="ghost" type="button">Close</button>
    </header>
    <div class="cpp-body">
      <aside class="cpp-sidebar">
        <label class="cpp-set-label" for="cpp-set-select">Prompt Set</label>
        <div class="cpp-set-controls">
          <select id="cpp-set-select" class="cpp-select" data-ref="set-select"></select>
          ${iconButton("new-set", "plus", "New prompt set")}
          ${iconButton("edit-set", "pencil", "Manage prompt set")}
        </div>
        <div class="cpp-folder-tools">
          <h2 class="cpp-set-label">Folders</h2>
          ${iconButton("new-folder", "folder-plus", "New folder")}
        </div>
        <div class="cpp-folder-list"></div>
      </aside>
      <main class="cpp-main">
        <div class="cpp-tools">
          <input class="cpp-input" data-ref="search" aria-label="Search active prompt set" placeholder="Search this set" type="search" />
          <select class="cpp-select" data-ref="tag-filter" aria-label="Filter by tag"><option value="">All tags</option></select>
          <select class="cpp-select" data-ref="type-filter" aria-label="Filter by type">
            <option value="">All types</option>
            ${PROMPT_TYPES.map((type) => `<option value="${type}">${escapeHtml(type)}</option>`).join("")}
          </select>
        </div>
        <div class="cpp-prompt-list"></div>
        <div class="cpp-status" aria-live="polite"></div>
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
  ui.setSelect = ui.drawer.querySelector('[data-ref="set-select"]');

  ui.drawer.addEventListener("click", handlePanelClick);
  ui.setSelect.addEventListener("change", () => switchSet(ui.setSelect.value));
  for (const type of ["dragstart", "dragover", "drop", "dragend"]) {
    ui.drawer.addEventListener(type, handleDrag);
  }
  ui.drawer.addEventListener("keydown", handleSortKey);
  ui.searchInput.addEventListener("input", () => {
    state.query = ui.searchInput.value;
    if (state.query.trim()) state.folderViewId = null;
    renderFolders();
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
    if (event.key === "Escape" && ui.overlay?.dataset.open === "true" && !document.querySelector(".cpp-dialog-backdrop")) closePanel();
  });
  window.addEventListener("beforeunload", (event) => {
    if (editVersion <= savedVersion) return;
    event.preventDefault();
    event.returnValue = "";
  });

  ui.panelBuilt = true;
}

async function openPanel() {
  buildPanel();
  ui.overlay.dataset.open = "true";
  await switchSet(state.data.id ?? rememberedSet(), true);
  if (state.ready) render();
}

function closePanel() {
  if (ui.overlay) ui.overlay.dataset.open = "false";
}

function render() {
  if (!ui.panelBuilt) return;
  renderSets();
  renderFolders();
  renderFilters();
  renderPrompts();
}

function renderSets() {
  if (!ui.setSelect) return;
  ui.setSelect.innerHTML = state.sets.map((set) =>
    `<option value="${escapeHtml(set.id)}">${escapeHtml(set.name)}</option>`).join("");
  ui.setSelect.value = state.data.id ?? "";
}

function renderFolders() {
  ensureSelection();
  ui.folderList.innerHTML = state.data.folders
    .map(
      (folder) => `
        <div class="cpp-folder" data-folder-id="${escapeHtml(folder.id)}" data-active="${folder.id === state.folderViewId}">
          ${dragHandle("folder", "Reorder folder")}
          <button class="cpp-folder-select" data-action="select-folder" aria-pressed="${folder.id === state.folderViewId}" title="${folder.id === state.folderViewId ? "Show all folders" : `Show ${escapeHtml(folder.name)}`}" type="button">
            <span class="cpp-folder-name">${escapeHtml(folder.name)}</span>
          </button>
          <span class="cpp-count">${(folder.prompts ?? []).length}</span>
          ${iconButton("edit-folder", "pencil", "Rename folder")}
          ${iconButton("delete-folder", "trash", "Delete folder")}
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
  ui.searchInput.value = state.query;

  if (!state.data.folders.length) {
    ui.promptList.innerHTML = `<div class="cpp-empty">Create a folder to start collecting prompts.</div>`;
    return;
  }

  if (!prompts.length) {
    ui.promptList.innerHTML = `<div class="cpp-empty">No prompts match this view.</div>`;
    return;
  }

  ui.promptList.innerHTML = prompts
    .map(
      ({ prompt, folder }) => `
        <article class="cpp-card" data-prompt-id="${escapeHtml(prompt.id)}" data-folder-id="${escapeHtml(folder.id)}">
          ${dragHandle("prompt", "Reorder prompt", Boolean(state.query || state.tagFilter || state.typeFilter))}
          <div class="cpp-card-head">
            <div>
              <div class="cpp-prompt-title">${escapeHtml(prompt.title)}</div>
              <div class="cpp-meta">${escapeHtml(folder.name)} &middot; ${escapeHtml(prompt.type ?? "positive")}</div>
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

function dragHandle(kind, label, disabled = false) {
  const title = disabled ? "Clear search and filters to reorder prompts" : `${label} (Arrow Up/Down also supported)`;
  return `<button class="cpp-icon cpp-drag" data-drag="${kind}" draggable="${!disabled}" ${disabled ? "disabled" : ""} title="${title}" aria-label="${title}" type="button"><i class="pi pi-ellipsis-v" aria-hidden="true"></i></button>`;
}

function clearDropTargets() {
  ui.drawer?.querySelectorAll("[data-drop]").forEach((element) => delete element.dataset.drop);
}

function sortContext(handle) {
  const kind = handle.dataset.drag;
  const row = handle.closest(kind === "folder" ? ".cpp-folder" : ".cpp-card");
  const folder = state.data.folders.find((item) => item.id === row.dataset.folderId);
  return { kind, folderId: folder.id, id: kind === "folder" ? folder.id : row.dataset.promptId,
    items: kind === "folder" ? state.data.folders : folder.prompts, row };
}

function reorder(items, sourceId, targetId, after) {
  if (sourceId === targetId) return false;
  const source = items.findIndex((item) => item.id === sourceId);
  if (source < 0 || !items.some((item) => item.id === targetId)) return false;
  const [item] = items.splice(source, 1);
  const target = items.findIndex((entry) => entry.id === targetId);
  items.splice(target + Number(after), 0, item);
  return true;
}

function handleDrag(event) {
  if (event.type === "dragend") { dragItem = null; clearDropTargets(); return; }
  if (state.busy || !state.ready) return;
  if (event.type === "dragstart") {
    const handle = event.target.closest("[data-drag]");
    if (!handle || handle.disabled) { event.preventDefault(); return; }
    dragItem = sortContext(handle);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragItem.id);
    event.dataTransfer.setDragImage(dragItem.row, 12, 12);
    event.stopPropagation();
    return;
  }
  if (!dragItem) return;
  const row = event.target.closest(dragItem.kind === "folder" ? ".cpp-folder" : ".cpp-card");
  clearDropTargets();
  if (!row || (dragItem.kind === "prompt" && row.dataset.folderId !== dragItem.folderId)) return;
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = "move";
  const rect = row.getBoundingClientRect();
  const after = event.clientY > rect.top + rect.height / 2;
  row.dataset.drop = after ? "after" : "before";
  if (event.type !== "drop") return;
  const targetId = dragItem.kind === "folder" ? row.dataset.folderId : row.dataset.promptId;
  if (reorder(dragItem.items, dragItem.id, targetId, after)) {
    render();
    scheduleSave("Order saved");
  }
  dragItem = null;
  clearDropTargets();
}

function handleSortKey(event) {
  const handle = event.target.closest("[data-drag]");
  if (!handle || handle.disabled || state.busy || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  const context = sortContext(handle);
  const index = context.items.findIndex((item) => item.id === context.id);
  const offset = event.key === "ArrowUp" ? -1 : 1;
  const neighbor = context.items[index + offset];
  if (!neighbor || !reorder(context.items, context.id, neighbor.id, offset > 0)) return;
  render();
  const rows = ui.drawer.querySelectorAll(context.kind === "folder" ? ".cpp-folder" : ".cpp-card");
  [...rows].find((row) => context.kind === "folder" ? row.dataset.folderId === context.id :
    row.dataset.promptId === context.id && row.dataset.folderId === context.folderId)
    ?.querySelector("[data-drag]").focus();
  scheduleSave("Order saved");
}

function deleteFolder(folder) {
  if (!window.confirm(`Delete folder "${folder.name}"?`)) return;
  if (folder.prompts.length && !window.confirm(
    `This will permanently delete all ${folder.prompts.length} prompts in "${folder.name}". Delete folder and prompts?`,
  )) return;
  state.data.folders = state.data.folders.filter((item) => item.id !== folder.id);
  if (state.folderViewId === folder.id) state.folderViewId = null;
  ensureSelection();
  render();
  scheduleSave("Folder deleted");
}

function showSetDialog(set = null, imported = null, suggestedName = "") {
  const dialog = createDialog(imported ? "Import Prompt Set" : set ? "Manage Prompt Set" : "New Prompt Set");
  dialog.body.innerHTML = `<label class="cpp-field"><span>Name</span><input class="cpp-input" name="name" maxlength="120" required value="${escapeHtml(set?.name ?? suggestedName)}" /></label><div data-error role="alert" class="cpp-meta"></div>`;
  dialog.saveButton.textContent = imported ? "Import Set" : set ? "Save Name" : "Create Set";
  if (set && state.sets.length > 1) {
    const remove = document.createElement("button");
    remove.className = "cpp-button";
    remove.dataset.kind = "danger";
    remove.type = "button";
    remove.textContent = "Delete Set";
    remove.addEventListener("click", async () => {
      if (state.busy) return;
      if (!window.confirm(`Delete prompt set "${set.name}" and all its folders?`)) return;
      const count = set.folders.reduce((sum, folder) => sum + folder.prompts.length, 0);
      if (count && !window.confirm(`Permanently delete all ${count} prompts in "${set.name}"?`)) return;
      remove.disabled = dialog.saveButton.disabled = true;
      setBusy(true);
      try {
        await saveDataNow();
        await api(`/${encodeURIComponent(set.id)}`, "DELETE");
        state.ready = false;
        dialog.close();
        setBusy(false);
        await switchSet(null, true);
      } catch (error) {
        dialog.root.querySelector("[data-error]").textContent = error.message;
      } finally { remove.disabled = dialog.saveButton.disabled = false; setBusy(false); }
    });
    dialog.actions.prepend(remove);
  }
  dialog.saveButton.addEventListener("click", async () => {
    if (state.busy) return;
    const input = dialog.root.querySelector('[name="name"]');
    const name = input.value.trim();
    if (!name) { input.reportValidity(); return; }
    dialog.saveButton.disabled = true;
    setBusy(true);
    try {
      await saveDataNow();
      if (set) {
        state.data.name = name;
        editVersion += 1;
        await saveDataNow();
        renderSets();
      } else {
        const data = await api("", "POST", { name, ...(imported ? { data: imported } : {}) });
        state.sets = (await api()).sets;
        state.data = data;
        rememberSet(data.id);
        state.ready = true;
        state.selectedFolderId = data.folders[0]?.id ?? null;
        state.folderViewId = null;
        state.query = state.tagFilter = state.typeFilter = "";
        editVersion = savedVersion = 0;
        render();
      }
      dialog.close();
      setStatus(imported ? "Set imported" : "Set saved", "success");
    } catch (error) {
      dialog.root.querySelector("[data-error]").textContent = error.message;
    } finally { dialog.saveButton.disabled = false; setBusy(false); }
  });
  dialog.root.querySelector('[name="name"]').focus();
}

async function reloadSet() {
  if (editVersion > savedVersion && !window.confirm(
    "Discard unsaved changes and reload from disk? Cancel and export this set first to keep those edits.",
  )) return;
  setBusy(true);
  try {
    if (savePromise) {
      try { await savePromise; } catch { /* Explicit reload recovers a failed save. */ }
    }
    savedVersion = editVersion;
  } finally { setBusy(false); }
  await switchSet(state.data.id, true);
}

function handlePanelClick(event) {
  const button = event.target.closest("button");
  if (!button) return;

  const action = button.dataset.action;
  if (action === "close") { closePanel(); return; }
  if (action === "reload" && !state.busy) { reloadSet(); return; }
  if (state.busy || !state.ready) return;
  const folderButton = button.closest("[data-folder-id]");
  if (action === "select-folder" && folderButton) {
    state.selectedFolderId = folderButton.dataset.folderId;
    state.folderViewId = state.folderViewId === state.selectedFolderId ? null : state.selectedFolderId;
    render();
    return;
  }
  if (action === "edit-folder" && folderButton) {
    const folder = state.data.folders.find((item) => item.id === folderButton.dataset.folderId);
    if (folder) showFolderDialog(folder);
    return;
  }
  if (action === "delete-folder" && folderButton) {
    const folder = state.data.folders.find((item) => item.id === folderButton.dataset.folderId);
    if (folder) deleteFolder(folder);
    return;
  }
  if (action === "new-set") showSetDialog();
  if (action === "edit-set") showSetDialog(state.data);

  const card = button.closest("[data-prompt-id]");
  const folder = card ? state.data.folders.find((item) => item.id === card.dataset.folderId) : null;
  const prompt = folder?.prompts.find((item) => item.id === card.dataset.promptId);

  if (action === "close") closePanel();
  if (action === "new-folder") showFolderDialog();
  if (action === "new-prompt") showPromptDialog();
  if (action === "edit-prompt" && prompt) showPromptDialog(prompt, folder);
  if (action === "copy" && prompt) copyPrompt(prompt);
  if (action === "insert" && prompt) insertPrompt(prompt);
  if (action === "export") exportPrompts();
  if (action === "import") importPrompts();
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
      state.folderViewId = newFolder.id;
    }
    dialog.close();
    render();
    scheduleSave();
  });
}

function showPromptDialog(prompt = null, sourceFolder = null) {
  let folder = sourceFolder ?? currentFolder();
  if (!folder) { setStatus("Create a folder first", "danger"); return; }

  const dialog = createDialog(prompt ? "Edit Prompt" : "New Prompt");
  dialog.body.innerHTML = `
    <label class="cpp-field">
      <span>Folder</span>
      <select class="cpp-select" name="folder">
        ${state.data.folders.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === folder.id ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}
      </select>
    </label>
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

    const destination = state.data.folders.find((item) => item.id === dialog.root.querySelector('[name="folder"]').value);
    if (prompt && destination !== folder) folder.prompts = folder.prompts.filter((item) => item.id !== prompt.id);
    if (!prompt || destination !== folder) {
      // Imports may reuse IDs in different folders; moving must not create a duplicate.
      if (destination.prompts.some((item) => item.id === nextPrompt.id)) nextPrompt.id = uid("prompt");
      destination.prompts.unshift(nextPrompt);
    }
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
    if (event.target === root && !root.querySelector('[data-action="save"]').disabled) close();
  });
  root.querySelector('[data-action="cancel"]').addEventListener("click", () => {
    if (!root.querySelector('[data-action="save"]').disabled) close();
  });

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
  const name = state.data.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").slice(0, 100) || "prompt-set";
  link.download = `${name}.json`;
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
      showSetDialog(null, imported, String(imported.name || file.name.replace(/\.json$/i, "")).slice(0, 120));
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
  if (button.textContent !== "Prompt Picker") button.textContent = "Prompt Picker";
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
  if (button.parentElement !== document.body) document.body.appendChild(button);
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
    // Large libraries are loaded lazily when the picker opens.
  },
});
