"""ComfyUI Prompt Picker: independently stored prompt sets and legacy migration."""

from __future__ import annotations

import asyncio
import copy
import json
import os
import re
import shutil
import tempfile
import threading
import uuid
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
MAX_REQUEST_BYTES = 32 * 1024 * 1024
STORE_LOCK = threading.RLock()
SET_ID_PATTERN = re.compile(r"(?:default|[0-9a-f]{32})\Z")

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


def _read_json(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def _atomic_write(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp_name = None
    try:
        with tempfile.NamedTemporaryFile(
            "w", encoding="utf-8", dir=path.parent, delete=False
        ) as handle:
            temp_name = handle.name
            json.dump(data, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_name, path)
    finally:
        if temp_name and os.path.exists(temp_name):
            os.unlink(temp_name)


def _validate_data(value: Any) -> dict[str, Any]:
    """Reject malformed libraries, never silently trim or drop user content."""
    if not isinstance(value, dict) or not isinstance(value.get("folders"), list):
        raise ValueError("A prompt set must contain a folders array")
    if value.get("version", 1) not in (1, 2):
        raise ValueError("Unsupported prompt set version")
    folder_ids = set()
    for folder in value["folders"]:
        if not isinstance(folder, dict):
            raise ValueError("Invalid folder")
        folder_id = folder.get("id")
        if not isinstance(folder_id, str) or not folder_id or folder_id in folder_ids:
            raise ValueError("Folder IDs must be nonempty and unique within a set")
        folder_ids.add(folder_id)
        if not isinstance(folder.get("name"), str) or not isinstance(folder.get("prompts"), list):
            raise ValueError("Folders require a name and prompts array")
        prompt_ids = set()
        for prompt in folder["prompts"]:
            if not isinstance(prompt, dict):
                raise ValueError("Invalid prompt")
            prompt_id = prompt.get("id")
            if not isinstance(prompt_id, str) or not prompt_id or prompt_id in prompt_ids:
                raise ValueError("Prompt IDs must be nonempty and unique within a folder")
            prompt_ids.add(prompt_id)
            for field in ("title", "body"):
                if not isinstance(prompt.get(field), str):
                    raise ValueError(f"Prompt {field} must be text")
            if "notes" in prompt and not isinstance(prompt["notes"], str):
                raise ValueError("Prompt notes must be text")
            if "type" in prompt and not isinstance(prompt["type"], str):
                raise ValueError("Prompt type must be text")
            tags = prompt.get("tags", [])
            if not isinstance(tags, list) or any(not isinstance(tag, str) for tag in tags):
                raise ValueError("Prompt tags must be an array of text")
    return copy.deepcopy(value)


def _set_name(value: Any) -> str:
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > 120:
        raise ValueError("Set name must be between 1 and 120 characters")
    return value.strip()


def _set_path(set_id: str) -> Path:
    if not SET_ID_PATTERN.fullmatch(set_id):
        raise ValueError("Invalid prompt set ID")
    return _get_data_dir() / "sets" / f"{set_id}.json"


def _catalog() -> dict[str, Any]:
    path = _get_data_dir() / "catalog.json"
    if path.exists():
        return _read_json(path)

    # The catalog is committed last, making an interrupted migration safe to retry.
    legacy_path = _get_data_path()
    data = _validate_data(_read_json(legacy_path)) if legacy_path.exists() else copy.deepcopy(DEFAULT_DATA)
    if legacy_path.exists():
        backup = legacy_path.with_name("prompts.pre-sets.backup.json")
        if not backup.exists():
            shutil.copy2(legacy_path, backup)
    data.update(version=2, id="default", name="Default", revision=1, updated_at=_utc_now())
    _atomic_write(_set_path("default"), data)
    catalog = {"version": 2, "sets": [{"id": "default", "name": "Default"}]}
    _atomic_write(path, catalog)
    return catalog


def _load_set(set_id: str) -> dict[str, Any]:
    catalog = _catalog()
    if not any(item["id"] == set_id for item in catalog["sets"]):
        raise KeyError("Prompt set not found")
    data = _validate_data(_read_json(_set_path(set_id)))
    # Catalog metadata wins if a rename was interrupted between the two writes.
    data["name"] = next(item["name"] for item in catalog["sets"] if item["id"] == set_id)
    return data


def _create_set(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Expected a JSON object")
    catalog = _catalog()
    name = _set_name(payload.get("name"))
    source = payload.get("data", {"version": 2, "folders": []})
    data = _validate_data(source)
    set_id = uuid.uuid4().hex
    data.update(version=2, id=set_id, name=name, revision=1, updated_at=_utc_now())
    _atomic_write(_set_path(set_id), data)
    catalog["sets"].append({"id": set_id, "name": name})
    _atomic_write(_get_data_dir() / "catalog.json", catalog)
    return data


class StaleRevision(ValueError):
    pass


def _save_set(set_id: str, payload: Any) -> dict[str, Any]:
    current = _load_set(set_id)
    data = _validate_data(payload)
    if data.get("revision") != current["revision"]:
        raise StaleRevision("This set changed in another tab. Export unsaved edits, then use Reload saved prompts.")
    name = _set_name(data.get("name"))
    data.update(version=2, id=set_id, name=name, revision=current["revision"] + 1, updated_at=_utc_now())
    _atomic_write(_set_path(set_id), data)
    if name != current["name"]:
        catalog = _catalog()
        next(item for item in catalog["sets"] if item["id"] == set_id)["name"] = name
        _atomic_write(_get_data_dir() / "catalog.json", catalog)
    return data


def _delete_set(set_id: str) -> None:
    _load_set(set_id)
    catalog = _catalog()
    if len(catalog["sets"]) == 1:
        raise ValueError("Keep at least one prompt set")
    catalog["sets"] = [item for item in catalog["sets"] if item["id"] != set_id]
    _atomic_write(_get_data_dir() / "catalog.json", catalog)
    _set_path(set_id).unlink(missing_ok=True)


if PromptServer is not None and web is not None:
    routes = PromptServer.instance.routes

    async def _payload(request):
        # Bound streamed bodies too, without changing ComfyUI's application limit.
        request = request.clone(client_max_size=MAX_REQUEST_BYTES)
        try:
            return await request.json()
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise web.HTTPBadRequest(text="Invalid JSON body") from exc

    async def _respond(operation, *args):
        def execute():
            with STORE_LOCK:
                return web.json_response(operation(*args))
        try:
            # Large library reads/writes must not stall ComfyUI's event loop.
            return await asyncio.to_thread(execute)
        except StaleRevision as exc:
            raise web.HTTPConflict(text=str(exc)) from exc
        except ValueError as exc:
            raise web.HTTPBadRequest(text=str(exc)) from exc
        except KeyError as exc:
            raise web.HTTPNotFound(text="Prompt set not found") from exc

    @routes.get("/prompt_picker/sets")
    async def list_prompt_sets(request):
        return await _respond(_catalog)

    @routes.post("/prompt_picker/sets")
    async def create_prompt_set(request):
        return await _respond(_create_set, await _payload(request))

    @routes.get("/prompt_picker/sets/{set_id}")
    async def get_prompt_set(request):
        return await _respond(_load_set, request.match_info["set_id"])

    @routes.post("/prompt_picker/sets/{set_id}")
    async def save_prompt_set(request):
        return await _respond(_save_set, request.match_info["set_id"], await _payload(request))

    @routes.delete("/prompt_picker/sets/{set_id}")
    async def delete_prompt_set(request):
        return await _respond(_delete_set, request.match_info["set_id"])

    @routes.get("/prompt_picker/data")
    async def get_legacy_data(request):
        return await _respond(lambda: _load_set(_catalog()["sets"][0]["id"]))

    @routes.post("/prompt_picker/data")
    async def reject_legacy_save(request):
        raise web.HTTPConflict(text="Prompt Picker now uses sets. Refresh ComfyUI before editing.")
