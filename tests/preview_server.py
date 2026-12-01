"""Isolated UI harness; never reads or writes a real ComfyUI user directory."""

import asyncio
import copy
import json
import tempfile
from pathlib import Path

from aiohttp import web

from support import ROOT, load_backend


async def main():
    with tempfile.TemporaryDirectory(prefix="prompt-picker-tests-") as directory:
        routes = web.RouteTableDef()
        backend = load_backend(routes)
        backend._get_data_dir = lambda: Path(directory)
        legacy = copy.deepcopy(backend.DEFAULT_DATA)
        legacy["folders"] = [
            {"id": "birds", "name": "Birds", "prompts": [
                {"id": "eagle", "title": "Eagle portrait", "body": "detailed eagle portrait", "type": "positive", "tags": ["wildlife"]},
                {"id": "owl", "title": "Owl at night", "body": "owl in moonlight", "type": "style", "tags": ["night"]},
                {"id": "robin", "title": "Robin", "body": "robin in a meadow", "type": "positive", "tags": []},
            ]},
            {"id": "landscapes", "name": "Landscapes", "prompts": [
                {"id": "forest", "title": "Ancient forest", "body": "forest morning light", "type": "setting", "tags": []},
            ]},
            {"id": "empty", "name": "Empty", "prompts": []},
        ]
        (Path(directory) / "prompts.json").write_text(json.dumps(legacy), encoding="utf-8")

        async def index(request):
            return web.Response(text='''<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Prompt Picker Test Harness</title>
<style>body{margin:0;background:#292929;font:14px system-ui} .toolbar{display:flex;justify-content:flex-end;padding:10px} .pi{font-style:normal}.pi-ellipsis-v:before{content:"\\22ee"}.pi-pencil:before{content:"\\270e"}.pi-trash:before{content:"\\00d7"}.pi-plus:before,.pi-folder-plus:before{content:"+"}.pi-refresh:before{content:"\\21bb"}</style></head><body><div class="toolbar"><div id="settings"></div></div><script type="module" src="/extensions/prompt_picker/prompt_picker.js"></script></body></html>''', content_type="text/html")

        async def app_stub(request):
            return web.Response(text='''export const app = {
menu:{settingsGroup:{element:document.getElementById("settings")}},
canvas:{selected_nodes:{1:{widgets:[{name:"text",type:"text",value:""}]}}},
registerExtension(extension){window.testApp=this;window.testExtension=extension;extension.setup();}
};''', content_type="application/javascript")

        async def javascript(request):
            return web.FileResponse(ROOT / "js" / "prompt_picker.js")

        app = web.Application()
        app.add_routes(routes)
        app.router.add_get("/", index)
        app.router.add_get("/scripts/app.js", app_stub)
        app.router.add_get("/extensions/prompt_picker/prompt_picker.js", javascript)
        runner = web.AppRunner(app)
        await runner.setup()
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        print(f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}", flush=True)
        try:
            await asyncio.Event().wait()
        finally:
            await runner.cleanup()


if __name__ == "__main__":
    asyncio.run(main())
