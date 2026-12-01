import asyncio
import io
import json
import tempfile
import unittest
from pathlib import Path

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from support import load_backend


class RouteTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        routes = web.RouteTableDef()
        self.backend = load_backend(routes)
        self.backend._get_data_dir = lambda: Path(self.temp.name)
        app = web.Application()
        app.add_routes(routes)
        self.client = TestClient(TestServer(app))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)

    async def test_crud_and_revision_conflict(self):
        response = await self.client.get("/prompt_picker/sets")
        self.assertEqual(response.status, 200)
        response = await self.client.post("/prompt_picker/sets", json={"name": "Game"})
        created = await response.json()
        path = f'/prompt_picker/sets/{created["id"]}'
        created["folders"] = [{"id": "a", "name": "A", "prompts": []}]
        self.assertEqual((await self.client.post(path, json=created)).status, 200)
        self.assertEqual((await self.client.post(path, json=created)).status, 409)
        self.assertEqual((await self.client.delete(path)).status, 200)
        self.assertEqual((await self.client.get(path)).status, 404)

    async def test_invalid_and_old_client_requests_do_not_write(self):
        await self.client.get("/prompt_picker/sets")
        for payload in (None, [], {"name": ""}, {"name": "Bad", "data": {"folders": None}}):
            response = await self.client.post("/prompt_picker/sets", data=json.dumps(payload), headers={"Content-Type": "application/json"})
            self.assertEqual(response.status, 400)
        self.assertEqual((await self.client.post("/prompt_picker/sets", data="not JSON")).status, 400)
        self.assertEqual((await self.client.post("/prompt_picker/data", json={"folders": []})).status, 409)
        self.assertEqual((await self.client.get("/prompt_picker/data")).status, 200)

    async def test_simultaneous_saves_have_only_one_winner(self):
        await self.client.get("/prompt_picker/sets")
        data = await (await self.client.get("/prompt_picker/sets/default")).json()
        responses = await asyncio.gather(
            self.client.post("/prompt_picker/sets/default", json={**data, "name": "First"}),
            self.client.post("/prompt_picker/sets/default", json={**data, "name": "Second"}),
        )
        self.assertEqual(sorted(response.status for response in responses), [200, 409])
        winner = await next(response for response in responses if response.status == 200).json()
        stored = await (await self.client.get("/prompt_picker/sets/default")).json()
        self.assertEqual(stored["name"], winner["name"])

    async def test_reader_accepts_large_sets_and_rejects_chunked_oversize(self):
        data = self.backend.DEFAULT_DATA.copy()
        data["padding"] = "x" * (2 * 1024 * 1024)
        body = io.BytesIO(json.dumps({"name": "Large", "data": data}).encode())
        response = await self.client.post("/prompt_picker/sets", data=body, headers={"Content-Type": "application/json"})
        self.assertEqual(response.status, 200)
        self.backend.MAX_REQUEST_BYTES = 1024

        async def chunks():
            yield b'{"name":"' + b"x" * 600
            yield b"x" * 600 + b'"}'

        response = await self.client.post("/prompt_picker/sets", data=chunks())
        self.assertEqual(response.status, 413)


if __name__ == "__main__":
    unittest.main()
