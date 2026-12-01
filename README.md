# ComfyUI Prompt Picker

Prompt Picker is a lightweight ComfyUI custom node extension for collecting, organizing, copying, and reusing favorite media-generation prompts.

It adds a **Prompt Picker** button to the ComfyUI toolbar when possible, plus an `Extensions > Open Prompt Picker` command as a fallback on newer frontends.

## Features

- Independent prompt sets for projects, models, or different generation tasks
- Folder-based organization inside each set, with folder renaming and deletion
- Drag-handle sorting for folders and prompts, with keyboard sorting as an alternative
- Prompt create, edit, delete, copy, search, tag filtering, and type filtering
- Prompt types for positive, negative, style, character, setting, and note snippets
- One-click copy to clipboard
- Best-effort insert into the first text-like widget on a selected ComfyUI node
- Per-set JSON import and export for backup or sharing (including older exports)
- Server-side JSON persistence under ComfyUI's user directory
- No build step and no extra Python dependencies beyond ComfyUI's runtime

## Installation

Clone this repository into your ComfyUI `custom_nodes` directory:

```powershell
git clone https://github.com/whatsthisaithing/comfy-prompt-picker
```

Restart ComfyUI and refresh the browser.

## Usage

1. Click **Prompt Picker** in the toolbar, or use `Extensions > Open Prompt Picker`.
2. Choose a **Prompt Set**, or use the adjacent plus button to create one. The pencil button renames or deletes the active set. Your last selected set is remembered in this browser.
3. Create folders with the folder-plus button, then add prompts with tags and optional notes. The prompt editor's folder selector can also move a prompt to another folder in the active set.
4. Click **Copy** to put a prompt on the clipboard.
5. Select a text/prompt node and click **Insert** to place the prompt directly into the first compatible text widget.

Search defaults to all folders in the active set and never includes other sets. Select a folder to narrow the view; select it again to restore the whole-set view. Starting a new search also restores the whole-set scope. Tag and type filters apply within the displayed view.

Hover over a folder or prompt to reveal its narrow, dotted drag strip just outside the left edge. Handles also appear on keyboard focus, without shifting the content. Drop on the upper or lower half of another item to place it before or after that item. Folders reorder within the set; prompts reorder within their folder. Prompt sorting is disabled while search or filters are active. Keyboard users can focus a handle and press Up/Down. Folder and prompt order is saved automatically.

The trash icon deletes a folder after confirmation. Nonempty folders require a second confirmation showing how many prompts will be deleted. Deleting the last folder leaves the set empty, without restoring sample prompts. Set deletion uses the same confirmation rules; at least one set must remain.

**Export Set** exports only the active set. **Import Set** creates a separate new set and never replaces an existing one, even if the file contains the same IDs. Both version 1 exports and version 2 set files are accepted.

## Storage and Migration

Prompt data is stored on the server:

```text
<ComfyUI user directory>/comfy-prompt-picker/
  catalog.json                    # Set IDs and display names only
  sets/
    default.json                  # Migrated library, or initial sample set
    <unique-id>.json               # One complete document per additional set
  prompts.json                    # Existing library, left unchanged
  prompts.pre-sets.backup.json     # Byte-for-byte backup before migration
```

When ComfyUI's user directory is unavailable, local development falls back to:

```text
./user_data/comfy-prompt-picker/
```

### Upgrading an Existing Library

Restart ComfyUI and hard-refresh its browser tab after updating the extension. On the first open, Prompt Picker automatically backs up the existing `prompts.json` and copies all its folders and prompts into **Default**. No manual conversion is needed. The old file is not modified; after migration, new edits go to files under `sets/`. Migration preserves all content and array order without the old silent length/count truncation. Malformed source files stop migration instead of being replaced with defaults.

Each set has a stable file ID independent of its name, so renaming a set never renames its file. The small catalog lets the picker list sets without loading every prompt file. Only the active set is loaded and saved. Back up the entire data directory to retain all sets, their names, and the original library. The only browser-local storage is the last-selected set ID, not prompt content.

Writes use atomic file replacement. Saves are serialized, and switching sets flushes pending changes before loading another set. Revision checks reject stale writes from another tab rather than overwriting newer data. A failed save keeps edits in memory and displays an error; export the active set to preserve those edits before using the refresh icon to discard them and reload from disk. Old browser tabs using the pre-sets API are prevented from saving until refreshed. HTTP uploads are limited to 32 MiB per set; oversized documents are rejected, never truncated.

## Development Notes

This project follows ComfyUI's frontend extension convention:

- `__init__.py` exports `WEB_DIRECTORY = "./js"`
- ComfyUI loads JavaScript files from `js/`
- `js/prompt_picker.js` registers an extension through `app.registerExtension`
- Backend persistence uses custom aiohttp routes registered on `PromptServer.instance.routes`
- UI icons reuse the PrimeIcons font already loaded by the ComfyUI frontend

### Tests

The tests use temporary directories and never touch a real ComfyUI user library:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements-dev.txt
.\.venv\Scripts\python -m unittest discover -s tests -v
```

`tests/browser.cjs` exercises the real JavaScript and HTTP routes in an isolated ComfyUI shell. It requires Playwright available through Node's module search path and an installed Edge browser (or `BROWSER_CHANNEL=chrome`). Run `node tests/browser.cjs`; optional `PYTHON` overrides the default Windows `.venv` interpreter. Screenshots are written to the ignored `test-results/` directory. This harness verifies the extension UI, not integration with a running ComfyUI installation.

Relevant ComfyUI docs:

- [JavaScript Extensions](https://docs.comfy.org/custom-nodes/js/javascript_overview)
- [Topbar Menu](https://docs.comfy.org/custom-nodes/js/javascript_topbar_menu)
- [Server Routes](https://docs.comfy.org/development/comfyui-server/comms_routes)

## License

MIT
