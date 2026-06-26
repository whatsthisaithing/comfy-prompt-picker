# ComfyUI Prompt Picker

Prompt Picker is a lightweight ComfyUI custom node extension for collecting, organizing, copying, and reusing favorite media-generation prompts.

It adds a **Prompt Picker** button to the ComfyUI toolbar when possible, plus an `Extensions > Open Prompt Picker` command as a fallback on newer frontends.

## Features

- Folder-based prompt organization
- Prompt create, edit, delete, copy, search, tag filtering, and type filtering
- Prompt types for positive, negative, style, character, setting, and note snippets
- One-click copy to clipboard
- Best-effort insert into the first text-like widget on a selected ComfyUI node
- JSON import and export for backup or sharing
- Server-side JSON persistence under ComfyUI's user directory
- No build step and no extra Python dependencies beyond ComfyUI's runtime

## Installation

Clone this repository into your ComfyUI `custom_nodes` directory:

```powershell
cd path\to\ComfyUI\custom_nodes
git clone <this-repo-url> comfy-prompt-picker
```

Restart ComfyUI and refresh the browser.

## Usage

1. Click **Prompt Picker** in the toolbar, or use `Extensions > Open Prompt Picker`.
2. Create folders for prompt groups such as styles, characters, negatives, or project-specific snippets.
3. Add prompts with tags and optional notes.
4. Click **Copy** to put a prompt on the clipboard.
5. Select a text/prompt node and click **Insert** to place the prompt directly into the first compatible text widget.

Prompt data is stored in:

```text
<ComfyUI user directory>/comfy-prompt-picker/prompts.json
```

When ComfyUI's user directory is unavailable, local development falls back to:

```text
./user_data/comfy-prompt-picker/prompts.json
```

## Development Notes

This project follows ComfyUI's frontend extension convention:

- `__init__.py` exports `WEB_DIRECTORY = "./js"`
- ComfyUI loads JavaScript files from `js/`
- `js/prompt_picker.js` registers an extension through `app.registerExtension`
- Backend persistence uses custom aiohttp routes registered on `PromptServer.instance.routes`

Relevant ComfyUI docs:

- [JavaScript Extensions](https://docs.comfy.org/custom-nodes/js/javascript_overview)
- [Topbar Menu](https://docs.comfy.org/custom-nodes/js/javascript_topbar_menu)
- [Server Routes](https://docs.comfy.org/development/comfyui-server/comms_routes)

## License

MIT
