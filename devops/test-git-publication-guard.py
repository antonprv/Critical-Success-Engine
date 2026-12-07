#!/usr/bin/env python3
"""Real Git fixture tests for the publication guard (local remotes only)."""
import hashlib
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("git-publication-guard.py").resolve()
spec = importlib.util.spec_from_file_location("guard", SCRIPT)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="cse-publication-fixture-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / "repo"
        self.remote = self.root / "remote.git"
        self.call("init", "--bare", str(self.remote), cwd=self.root)
        self.call("init", "-b", "main", str(self.repo), cwd=self.root)
        self.call("config", "user.name", "CSE Test")
        self.call("config", "user.email", "test@example.invalid")
        self.write("README.md", b"fixture\n")
        self.base = self.commit("Initial fixture")
        self.call("remote", "add", "origin", str(self.remote))
        self.call("push", "origin", "main")
        self.original = Path.cwd()
        os.chdir(self.repo)
        self.addCleanup(os.chdir, self.original)

    def call(self, *args, cwd=None, check=True, data=None):
        result = subprocess.run(["git", *args], cwd=cwd or self.repo, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if check:
            self.assertEqual(result.returncode, 0, result.stderr.decode(errors="replace"))
        return result

    def write(self, name, data):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        self.call("add", "-f", "--", name)

    def commit(self, message):
        self.call("commit", "-m", message)
        return self.call("rev-parse", "HEAD").stdout.strip()

    def update(self, head=None, old=None):
        head = head or self.call("rev-parse", "HEAD").stdout.strip()
        old = old or self.base
        return b"refs/heads/main " + head + b" refs/heads/main " + old + b"\n"

    def install(self):
        result = subprocess.run([sys.executable, str(SCRIPT), "--install"], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertEqual(result.returncode, 0, result.stderr.decode(errors="replace"))

    def test_real_hook_blocks_deleted_dependency(self):
        self.install()
        self.write("node_modules/accidental.js", b"dependency\n")
        self.commit("Accidental dependency")
        self.call("rm", "node_modules/accidental.js")
        self.commit("Delete dependency")
        result = self.call("push", "origin", "main", check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"Generated/dependency path", result.stderr)
        self.assertEqual(self.call("ls-remote", "origin", "refs/heads/main").stdout.split()[0], self.base)

    def test_real_hook_accepts_source_and_calls_lfs(self):
        self.install()
        self.write("src/CSEngine/Modules/Common/Build/source.c", b"int a;\n")
        sha = self.commit("Add build source")
        result = self.call("push", "origin", "main")
        self.assertIn(b"CSE publication guard", result.stderr)
        self.assertEqual(self.call("ls-remote", "origin", "refs/heads/main").stdout.split()[0], sha)

    def test_compiled_signature(self):
        self.write("hidden.txt", b"\x00asm\x01\x00\x00\x00")
        self.commit("Hidden compiled object")
        with self.assertRaisesRegex(guard.Rejected, "signature"):
            guard.audit(self.update())

    def test_agent_main(self):
        self.write("stage-reports/fixture.md", b"agent evidence\n")
        self.commit("Ordinary message")
        with self.assertRaisesRegex(guard.Rejected, "Agent path"):
            guard.audit(self.update())

    def test_agent_master(self):
        self.write("stage-reports/fixture.md", b"agent evidence\n")
        self.commit("Ordinary message")
        with self.assertRaisesRegex(guard.Rejected, "Agent path"):
            guard.audit(self.update().replace(b"refs/heads/main", b"refs/heads/master"))

    def test_agent_subject_master(self):
        self.write("src/fixture.ts", b"export {};\n")
        self.commit("AGENT COMMIT: fixture")
        with self.assertRaisesRegex(guard.Rejected, "Agent commit"):
            guard.audit(self.update().replace(b"refs/heads/main", b"refs/heads/master"))

    def test_individual_budget(self):
        self.write("large.txt", b"a" * 2500)
        self.commit("Large source")
        with self.assertRaisesRegex(guard.Rejected, "Commit .* exceeds"):
            guard.audit(self.update(), budget=2000)

    def test_combined_budget(self):
        self.write("a.txt", b"a" * 1300)
        self.commit("First slice")
        self.write("b.txt", b"b" * 1300)
        self.commit("Second slice")
        with self.assertRaisesRegex(guard.Rejected, "Push Git object budget"):
            guard.audit(self.update(), budget=2300)

    def test_lfs_required(self):
        self.write("asset.glb", b"glTF fixture")
        self.commit("Raw resource")
        with self.assertRaisesRegex(guard.Rejected, "requires Git LFS"):
            guard.audit(self.update())

    def test_lfs_real_clean_and_missing_payload(self):
        self.install()
        self.write(".gitattributes", b"*.glb filter=lfs diff=lfs merge=lfs -text\n")
        payload = b"glTF" + bytes(range(256)) * 8
        self.write("asset.glb", payload)
        self.commit("LFS resource")
        self.assertIsNotNone(guard.POINTER.fullmatch(self.call("show", "HEAD:asset.glb").stdout))
        count, total = guard.audit(self.update())
        self.assertEqual(count, 1)
        self.assertGreater(total, len(payload))
        with self.assertRaisesRegex(guard.Rejected, "including LFS"):
            guard.audit(self.update(), budget=1800)
        oid = hashlib.sha256(payload).hexdigest()
        path = guard.media_directory() / oid[:2] / oid[2:4] / oid
        path.unlink()
        with self.assertRaisesRegex(guard.Rejected, "Missing"):
            guard.audit(self.update())

    def test_lfs_hidden_compiled_payload(self):
        self.install()
        self.write(".gitattributes", b"*.glb filter=lfs diff=lfs merge=lfs -text\n")
        self.write("asset.glb", b"\x00asm\x01\x00\x00\x00")
        self.commit("Hidden compiled LFS object")
        with self.assertRaisesRegex(guard.Rejected, "signature"):
            guard.audit(self.update())

    def test_accepts_exact_standard_lfs_hook(self):
        self.call("lfs", "install", "--local")
        path = self.repo / ".git" / "hooks" / "pre-push"
        self.assertEqual(path.read_text(encoding="utf-8"), guard.STANDARD_LFS_HOOK)
        self.install()
        self.assertEqual(path.read_bytes(), guard.HOOK.encode("utf-8"))
        self.install()

    def test_refuses_foreign_hook(self):
        path = self.repo / ".git" / "hooks" / "pre-push"
        path.write_bytes(b"#!/bin/sh\nexit 0\n")
        result = subprocess.run([sys.executable, str(SCRIPT), "--install"], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(path.read_bytes(), b"#!/bin/sh\nexit 0\n")

if __name__ == "__main__":
    unittest.main(verbosity=2)
