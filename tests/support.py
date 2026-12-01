"""Load the real plugin with an isolated ComfyUI route registry."""

import importlib.util
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load_backend(routes=None):
    server = SimpleNamespace(PromptServer=None)
    if routes is not None:
        server.PromptServer = SimpleNamespace(instance=SimpleNamespace(routes=routes))
    spec = importlib.util.spec_from_file_location("prompt_picker_test_backend", ROOT / "__init__.py")
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, {"server": server}):
        spec.loader.exec_module(module)
    return module
