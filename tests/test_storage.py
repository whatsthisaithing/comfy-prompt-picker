import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from support import load_backend


class StorageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.backend = load_backend()
        self.backend._get_data_dir = lambda: self.root

    def legacy(self, data=None):
        data = copy.deepcopy(data or self.backend.DEFAULT_DATA)
        path = self.root / "prompts.json"
        path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        return data, path.read_bytes()

    def test_migration_preserves_original_backup_and_large_library(self):
        data = copy.deepcopy(self.backend.DEFAULT_DATA)
        sample = data["folders"][0]["prompts"][0]
        sample["body"] = "  " + "\u732b" * 25001 + "\n"
        sample["notes"] = "n" * 5001
        sample["tags"] = [str(i) for i in range(40)]
        data["folders"] = [
            {"id": f"f-{i}", "name": f"Folder {i}", "prompts": []} for i in range(105)
        ]
        data["folders"][0]["prompts"] = [dict(sample, id=f"p-{i}") for i in range(505)]
        original, raw = self.legacy(data)
        self.assertEqual(self.backend._catalog()["sets"], [{"id": "default", "name": "Default"}])
        migrated = self.backend._load_set("default")
        self.assertEqual(migrated["folders"], original["folders"])
        self.assertEqual((self.root / "prompts.json").read_bytes(), raw)
        self.assertEqual((self.root / "prompts.pre-sets.backup.json").read_bytes(), raw)

    def test_migration_is_idempotent_and_not_reapplied_after_default_deleted(self):
        self.legacy()
        self.backend._catalog()
        other = self.backend._create_set({"name": "Game"})
        self.backend._delete_set("default")
        self.assertEqual(self.backend._catalog()["sets"], [{"id": other["id"], "name": "Game"}])
        self.assertFalse((self.root / "sets" / "default.json").exists())

    def test_malformed_legacy_is_never_overwritten(self):
        path = self.root / "prompts.json"
        path.write_text('{"folders":null}', encoding="utf-8")
        with self.assertRaises(ValueError):
            self.backend._catalog()
        self.assertEqual(path.read_text(), '{"folders":null}')
        self.assertFalse((self.root / "catalog.json").exists())

    def test_interrupted_migration_can_retry(self):
        data, raw = self.legacy()
        write = self.backend._atomic_write

        def fail_catalog(path, value):
            if path.name == "catalog.json":
                raise OSError("simulated power loss")
            return write(path, value)

        with patch.object(self.backend, "_atomic_write", fail_catalog):
            with self.assertRaises(OSError):
                self.backend._catalog()
        self.assertEqual(self.backend._load_set("default")["folders"], data["folders"])
        self.assertEqual((self.root / "prompts.pre-sets.backup.json").read_bytes(), raw)

    def test_independent_files_rename_order_and_empty_set_roundtrip(self):
        self.backend._catalog()
        default_raw = (self.root / "sets" / "default.json").read_bytes()
        created = self.backend._create_set({"name": "Wildlife", "data": self.backend.DEFAULT_DATA})
        path = self.backend._set_path(created["id"])
        created["name"] = "Wildlife / video"
        created["folders"].extend([
            {"id": "b", "name": "B", "prompts": []},
            {"id": "c", "name": "C", "prompts": []},
        ])
        created["folders"].reverse()
        saved = self.backend._save_set(created["id"], created)
        self.assertEqual(self.backend._load_set(created["id"])["folders"], created["folders"])
        self.assertTrue(path.exists())
        self.assertEqual((self.root / "sets" / "default.json").read_bytes(), default_raw)
        self.assertEqual(self.backend._catalog()["sets"][-1]["name"], "Wildlife / video")
        saved["folders"] = []
        self.backend._save_set(saved["id"], saved)
        self.assertEqual(self.backend._load_set(saved["id"])["folders"], [])

    def test_stale_save_cannot_overwrite_newer_data(self):
        self.backend._catalog()
        original = self.backend._load_set("default")
        changed = copy.deepcopy(original)
        changed["folders"] = []
        self.backend._save_set("default", changed)
        with self.assertRaises(self.backend.StaleRevision):
            self.backend._save_set("default", original)
        self.assertEqual(self.backend._load_set("default")["folders"], [])

    def test_import_gets_fresh_identity_and_preserves_existing_sets(self):
        self.backend._catalog()
        exported = self.backend._load_set("default")
        imported = self.backend._create_set({"name": "Imported", "data": exported})
        self.assertNotEqual(imported["id"], exported["id"])
        self.assertEqual(imported["folders"], exported["folders"])
        self.assertEqual(len(self.backend._catalog()["sets"]), 2)

    def test_invalid_import_cannot_modify_catalog(self):
        original = self.backend._catalog()
        with self.assertRaises(ValueError):
            self.backend._create_set({"name": "Bad", "data": {"folders": [{"id": "x"}]}})
        self.assertEqual(self.backend._catalog(), original)

    def test_traversal_and_duplicate_ids_are_rejected(self):
        for value in ("../prompts", "..\\prompts", "A" * 32, "default.json", "x/y"):
            with self.assertRaises(ValueError):
                self.backend._set_path(value)
        data = copy.deepcopy(self.backend.DEFAULT_DATA)
        data["folders"].append(copy.deepcopy(data["folders"][0]))
        with self.assertRaises(ValueError):
            self.backend._validate_data(data)

    def test_atomic_failure_keeps_prior_file_and_cleans_temporary_file(self):
        path = self.root / "example.json"
        self.backend._atomic_write(path, {"a": 1})
        with patch.object(self.backend.os, "replace", side_effect=OSError("locked")):
            with self.assertRaises(OSError):
                self.backend._atomic_write(path, {"a": 2})
        self.assertEqual(json.loads(path.read_text()), {"a": 1})
        self.assertEqual(list(self.root.iterdir()), [path])

    def test_last_set_cannot_be_deleted(self):
        self.backend._catalog()
        with self.assertRaises(ValueError):
            self.backend._delete_set("default")


if __name__ == "__main__":
    unittest.main()
