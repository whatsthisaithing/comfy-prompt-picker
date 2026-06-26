"""ComfyUI Prompt Picker.

A small frontend-focused custom node package that stores favorite prompts in a
server-side JSON file and exposes them through ComfyUI's extension loader.
"""

from __future__ import annotations

import copy
import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from aiohttp import web
except Exception:  # pragma: no cover - ComfyUI provides aiohttp at runtime.
    web = None
try:
    from server import PromptServer
except Exception:  # pragma: no cover - lets metadata tools import the module.
    PromptServer = None


WEB_DIRECTORY = "./js"
NODE_CLASS_MAPPINGS: dict[str, type] = {}
NODE_DISPLAY_NAME_MAPPINGS: dict[str, str] = {}

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]

PLUGIN_SLUG = "comfy-prompt-picker"
DATA_FILENAME = "prompts.json"
MAX_REQUEST_BYTES = 2 * 1024 * 1024

DEFAULT_DATA: dict[str, Any] = {
    "version": 1,
    "folders": [
        {
            "id": "folder-favorites",
            "name": "Favorites",
            "prompts": [
                {
                    "id": "prompt-example",
                    "title": "Cinematic portrait starter",
                    "body": (
                        "cinematic portrait, soft key light, detailed eyes, "
                        "natural skin texture, shallow depth of field"
                    ),
                    "type": "positive",
                    "tags": ["portrait", "starter"],
                    "notes": "Edit or delete this sample once your library starts to grow.",
                    "created_at": None,
                    "updated_at": None,
                }
            ],
        }
    ],
    "updated_at": None,
}


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_data_dir() -> Path:
    """Return a user-writable data directory.

    ComfyUI exposes folder_paths.get_user_directory in normal runtime. The
    fallback keeps local development and basic import checks functional.
    """

    try:
        import folder_paths

        root = Path(folder_paths.get_user_directory())
    except Exception:
        root = Path(__file__).resolve().parent / "user_data"

    data_dir = root / PLUGIN_SLUG
    data_dir.mkdir(parents=True, exist_ok=True)
    return data_dir


def _get_data_path() -> Path:
    return _get_data_dir() / DATA_FILENAME


def _normalize_string(value: Any, fallback: str = "") -> str:
    if isinstance(value, str):
        return value
    if value is None:
        return fallback
    return str(value)


def _normalize_tags(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []

    tags: list[str] = []
    for item in value:
        tag = _normalize_string(item).strip()
        if tag and tag not in tags:
            tags.append(tag[:80])
    return tags[:32]


def _normalize_prompt(value: Any) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None

    prompt_id = _normalize_string(value.get("id")).strip()
    body = _normalize_string(value.get("body")).strip()
    title = _normalize_string(value.get("title")).strip()

    if not prompt_id:
        return None
    if not title and not body:
        return None

    prompt_type = _normalize_string(value.get("type"), "positive").strip() or "positive"
    if prompt_type not in {"positive", "negative", "style", "character", "setting", "note"}:
        prompt_type = "positive"

    return {
        "id": prompt_id[:120],
        "title": (title or body[:72])[:160],
        "body": body[:20000],
        "type": prompt_type,
        "tags": _normalize_tags(value.get("tags")),
        "notes": _normalize_string(value.get("notes")).strip()[:4000],
        "created_at": value.get("created_at") if isinstance(value.get("created_at"), str) else None,
        "updated_at": value.get("updated_at") if isinstance(value.get("updated_at"), str) else None,
    }


def _normalize_folder(value: Any) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None

    folder_id = _normalize_string(value.get("id")).strip()
    folder_name = _normalize_string(value.get("name")).strip()

    if not folder_id:
        return None

    prompts = []
    for prompt in value.get("prompts", []):
        normalized = _normalize_prompt(prompt)
        if normalized is not None:
            prompts.append(normalized)

    return {
        "id": folder_id[:120],
        "name": (folder_name or "Untitled Folder")[:120],
        "prompts": prompts[:500],
    }


def _normalize_data(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        value = {}

    folders = []
    seen_folder_ids: set[str] = set()
    for folder in value.get("folders", []):
        normalized = _normalize_folder(folder)
        if normalized is None or normalized["id"] in seen_folder_ids:
            continue
        seen_folder_ids.add(normalized["id"])
        folders.append(normalized)

    if not folders:
        folders = copy.deepcopy(DEFAULT_DATA["folders"])

    return {
        "version": 1,
        "folders": folders[:100],
        "updated_at": value.get("updated_at") if isinstance(value.get("updated_at"), str) else None,
    }


def _load_data() -> dict[str, Any]:
    data_path = _get_data_path()
    if not data_path.exists():
        data = copy.deepcopy(DEFAULT_DATA)
        data["updated_at"] = _utc_now()
        _save_data(data)
        return data

    with data_path.open("r", encoding="utf-8") as handle:
        return _normalize_data(json.load(handle))


def _save_data(data: dict[str, Any]) -> None:
    normalized = _normalize_data(data)
    normalized["updated_at"] = _utc_now()

    data_path = _get_data_path()
    with tempfile.NamedTemporaryFile(
        "w",
        encoding="utf-8",
        dir=str(data_path.parent),
        delete=False,
    ) as handle:
        json.dump(normalized, handle, indent=2, ensure_ascii=False)
        handle.write("\n")
        temp_name = handle.name

    os.replace(temp_name, data_path)


if PromptServer is not None and web is not None:
    routes = PromptServer.instance.routes

    @routes.get("/prompt_picker/data")
    async def get_prompt_picker_data(request: web.Request) -> web.Response:
        return web.json_response(_load_data())

    @routes.post("/prompt_picker/data")
    async def save_prompt_picker_data(request: web.Request) -> web.Response:
        if request.content_length and request.content_length > MAX_REQUEST_BYTES:
            raise web.HTTPRequestEntityTooLarge(
                max_size=MAX_REQUEST_BYTES,
                actual_size=request.content_length,
            )

        try:
            payload = await request.json()
        except json.JSONDecodeError as exc:
            raise web.HTTPBadRequest(text="Invalid JSON body") from exc

        _save_data(payload)
        return web.json_response(_load_data())
