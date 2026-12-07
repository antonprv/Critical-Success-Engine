#!/usr/bin/env python3
"""CSE pre-push guard: audit outgoing commits before Git LFS uploads."""
import argparse
import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys

BUDGET = 80_000_000
LARGE_BINARY = 5_000_000
LFS_EXTENSIONS = set(".glb .ktx2 .psd .psb .blend .fbx .exr .tif .tiff .hdr .wav .ogg .mp3 .mp4 .mov".split())
PROFILE_ROOT = "src/csengine/modules/physics/bridge/profiling/"
FORBIDDEN_EXTENSIONS = set(".exe .dll .so .dylib .a .lib .o .obj .wasm .pdb .node .msi .appimage .zip .7z .rar .tar .gz .tgz .jar .class .nupkg .dmp .pyc .pyo .apk .ipa".split())
FORBIDDEN_DIRS = set("node_modules .pnpm .pnpm-store bin obj dist binaries intermediate coverage test-results playwright-report .vite .cache __pycache__ .e2e .perf saved".split())
SOURCE_BUILD_DIRS = {"src/csengine/modules/common/build", "src/csengine/modules/engine/program/build", "src/csengine/modules/engine/ui/build"}
AGENT_DIRS = (".claude/", "agent-reference/", "owner-overrides/", "stage-reports/")
AGENT_FILES = {"agents.md", "claude.md", "report-and-actions.md", "cseditor-plan.md", "completed.md", "devops/agent-status.sh"}
POINTER = re.compile(rb"version https://git-lfs.github.com/spec/v1\noid sha256:([0-9a-f]{64})\nsize (0|[1-9][0-9]*)\n")
OID = re.compile(rb"[0-9a-f]{40}|[0-9a-f]{64}")
STANDARD_LFS_HOOK = """#!/bin/sh
command -v git-lfs >/dev/null 2>&1 || { printf >&2 "\\n%s\\n\\n" "This repository is configured for Git LFS but 'git-lfs' was not found on your path. If you no longer wish to use Git LFS, remove this hook by deleting the 'pre-push' file in the hooks directory (set by 'core.hookspath'; usually '.git/hooks')."; exit 2; }
git lfs pre-push "$@"
"""
HOOK = """#!/bin/sh
# CSE publication guard v1
hook_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
for interpreter in python3 python; do
    if "$interpreter" -c 'import sys; sys.exit(sys.version_info < (3, 9))' >/dev/null 2>&1; then
        exec "$interpreter" "$hook_dir/cse-publication-guard.py" --hook "$@"
    fi
done
echo "CSE publication guard: Python 3.9+ required." >&2
exit 1
"""

class Rejected(RuntimeError):
    pass

def git(*args, data=None):
    r = subprocess.run(["git", *args], input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if r.returncode:
        raise Rejected("git " + " ".join(args[:2]) + ": " + r.stderr.decode(errors="replace").strip())
    return r.stdout

def path_text(raw):
    return raw.decode("utf-8", errors="surrogateescape")

def path_policy(path):
    lower = path.lower()
    parts = lower.split("/")
    for i, part in enumerate(parts[:-1]):
        if part in FORBIDDEN_DIRS or part.startswith("coverage-"):
            raise Rejected("Generated/dependency path: " + path)
        if part == "build" and "/".join(parts[:i + 1]) not in SOURCE_BUILD_DIRS:
            raise Rejected("Unapproved build directory: " + path)
    suffix = PurePosixPath(lower).suffix
    if suffix in FORBIDDEN_EXTENSIONS:
        raise Rejected("Compiled/archive artifact: " + path)
    return suffix in LFS_EXTENSIONS or (lower.startswith(PROFILE_ROOT) and suffix == ".profile")

def parse_updates(data):
    for line in data.splitlines():
        fields = line.split()
        if len(fields) != 4:
            raise Rejected("Malformed pre-push input")
        _, new, remote_ref, old = fields
        if not OID.fullmatch(new) or not OID.fullmatch(old) or len(new) != len(old):
            raise Rejected("Invalid object ID")
        if not new.strip(b"0"):
            continue
        if not remote_ref.startswith(b"refs/heads/"):
            raise Rejected("Only branch publication is supported")
        yield remote_ref, [new.decode()] + (["^" + old.decode()] if old.strip(b"0") else [])

def commit_changes(revisions):
    raw = git("log", "--reverse", "--topo-order", "--root", "--diff-merges=first-parent",
              "--format=%x00C%x00%H%x00%s%x00", "--raw", "--no-abbrev", "--no-renames", "-z", *revisions, "--")
    for entry in raw.split(b"\0C\0")[1:]:
        sha, subject, rest = entry.split(b"\0", 2)
        fields = [x for x in rest.strip(b"\0\n").split(b"\0") if x]
        if len(fields) % 2:
            raise Rejected("Unexpected raw Git diff format")
        changes = []
        for i in range(0, len(fields), 2):
            _, mode, _, oid, _ = fields[i].strip()[1:].split()
            changes.append((fields[i + 1], mode, oid))
        yield sha, subject, changes

def object_info(oids):
    if not oids:
        return {}
    raw = git("cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)", data=b"\n".join(sorted(oids)) + b"\n")
    result = {}
    for line in raw.splitlines():
        fields = line.split()
        if len(fields) != 3:
            raise Rejected("Missing Git object")
        oid, kind, size = fields
        result[oid] = (kind, int(size))
    if set(result) != set(oids):
        raise Rejected("Incomplete Git object inventory")
    return result

def blob_prefixes(oids, info):
    result = {}
    with subprocess.Popen(["git", "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
        try:
            for oid in sorted(oids):
                kind, size = info[oid]
                if kind != b"blob":
                    raise Rejected("Expected a blob")
                proc.stdin.write(oid + b"\n")
                proc.stdin.flush()
                if proc.stdout.readline().split() != [oid, b"blob", str(size).encode()]:
                    raise Rejected("Unexpected Git blob header")
                length = min(size, 8192)
                prefix = proc.stdout.read(length)
                if len(prefix) != length:
                    raise Rejected("Truncated Git blob")
                remaining = size - length
                while remaining:
                    chunk = proc.stdout.read(min(remaining, 1048576))
                    if not chunk:
                        raise Rejected("Truncated Git blob")
                    remaining -= len(chunk)
                if proc.stdout.read(1) != b"\n":
                    raise Rejected("Invalid blob separator")
                result[oid] = prefix
        finally:
            proc.stdin.close()
            if sys.exc_info()[0] is not None:
                proc.kill()
        if proc.wait():
            raise Rejected("git cat-file failed")
    return result

def binary_artifact(prefix):
    return (prefix.startswith((b"\x7fELF", b"\x00asm", b"!<arch>\n", b"PK\x03\x04", b"\x1f\x8b",
                              b"\xfe\xed\xfa\xce", b"\xce\xfa\xed\xfe", b"\xfe\xed\xfa\xcf", b"\xcf\xfa\xed\xfe"))
            or (prefix.startswith(b"MZ") and b"\0" in prefix))

def media_directory():
    for line in git("lfs", "env").decode(errors="replace").splitlines():
        if line.startswith("LocalMediaDir="):
            return Path(line.split("=", 1)[1])
    raise Rejected("Git LFS media directory unavailable")

def verify_lfs(pointers):
    if not pointers:
        return
    directory = media_directory()
    for oid, size in pointers.items():
        name = oid.decode()
        path = directory / name[:2] / name[2:4] / name
        if not path.is_file() or path.stat().st_size != size:
            raise Rejected("Missing or wrong-size local LFS object: " + name)
        digest = hashlib.sha256()
        with path.open("rb") as stream:
            prefix = stream.read(8192)
            if binary_artifact(prefix):
                raise Rejected("Compiled/archive signature in LFS object: " + name)
            digest.update(prefix)
            for chunk in iter(lambda: stream.read(1048576), b""):
                digest.update(chunk)
        if digest.hexdigest() != name:
            raise Rejected("Corrupt local LFS object: " + name)

def audit(data, budget=BUDGET):
    objects, commits, changed, main_commits = set(), {}, set(), set()
    for remote_ref, revisions in parse_updates(data):
        objects.update(git("rev-list", "--objects", "--no-object-names", *revisions).splitlines())
        for sha, subject, changes in commit_changes(revisions):
            commits[sha] = (subject, changes)
            if remote_ref in (b"refs/heads/main", b"refs/heads/master"):
                main_commits.add(sha)
            for path, mode, oid in changes:
                if mode != b"000000":
                    if mode not in (b"100644", b"100755", b"120000"):
                        raise Rejected("Unsupported tracked object: " + path_text(path))
                    changed.add(oid)
    info = object_info(objects | changed)
    raw_bytes = sum(info[oid][1] for oid in objects)
    for sha, (_, changes) in commits.items():
        size = sum(info[oid][1] for _, mode, oid in changes if mode != b"000000")
        if size > budget:
            raise Rejected("Commit " + sha.decode() + " exceeds budget: " + str(size))
    if raw_bytes > budget:
        raise Rejected("Push Git object budget exceeded: " + str(raw_bytes))
    prefixes = blob_prefixes(changed, info)
    pointers = {}
    for sha, (subject, changes) in commits.items():
        if sha in main_commits and subject.startswith((b"AGENT COMMIT:", b"AGENT:")):
            raise Rejected("Agent commit is not permitted on main/master: " + sha.decode())
        size = 0
        attrs_required = []
        for rawpath, mode, oid in changes:
            path = path_text(rawpath)
            lower = path.lower()
            if sha in main_commits and (lower.startswith(AGENT_DIRS) or lower in AGENT_FILES):
                raise Rejected("Agent path is not permitted on main/master: " + path)
            if mode == b"000000":
                continue
            required = path_policy(path)
            z = info[oid][1]
            prefix = prefixes[oid]
            size += z
            match = POINTER.fullmatch(prefix) if z == len(prefix) else None
            if match:
                lfs_oid, lfs_size = match.group(1), int(match.group(2))
                if lfs_oid in pointers and pointers[lfs_oid] != lfs_size:
                    raise Rejected("Inconsistent LFS object size: " + path)
                pointers[lfs_oid] = lfs_size
                size += lfs_size
                attrs_required.append(rawpath)
            else:
                if prefix.startswith(b"version https://git-lfs.github.com/spec/v1"):
                    raise Rejected("Malformed LFS pointer: " + path)
                if required or (z >= LARGE_BINARY and b"\0" in prefix):
                    raise Rejected("Resource requires Git LFS: " + path)
                if binary_artifact(prefix):
                    raise Rejected("Compiled/archive signature: " + path)
        if size > budget:
            raise Rejected("Commit " + sha.decode() + " exceeds budget including LFS: " + str(size))
        if attrs_required:
            attrs = git("check-attr", "--source=" + sha.decode(), "-z", "--stdin", "filter",
                        data=b"\0".join(attrs_required) + b"\0").split(b"\0")
            if len(attrs) != 3 * len(attrs_required) + 1:
                raise Rejected("Incomplete LFS attribute response")
            for i, path in enumerate(attrs_required):
                if attrs[i*3:i*3+3] != [path, b"filter", b"lfs"]:
                    raise Rejected("LFS pointer without LFS filter: " + path_text(path))
    total = raw_bytes + sum(pointers.values())
    if total > budget:
        raise Rejected("Push budget including LFS exceeded: " + str(total))
    verify_lfs(pointers)
    print("CSE publication guard: {} commits; {} Git + LFS bytes (limit {}).".format(len(commits), total, budget), file=sys.stderr)
    return len(commits), total

def install():
    git("rev-parse", "--show-toplevel")
    custom = subprocess.run(["git", "config", "--get", "core.hooksPath"], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if custom.returncode != 1:
        raise Rejected("Custom hooksPath or configuration error; install manually")
    hooks = Path(git("rev-parse", "--git-path", "hooks").decode().strip())
    hooks.mkdir(parents=True, exist_ok=True)
    hook = hooks / "pre-push"
    target = hooks / "cse-publication-guard.py"
    if hook.exists() and hook.read_text(encoding="utf-8") not in (HOOK, STANDARD_LFS_HOOK):
        raise Rejected("Existing non-CSE pre-push hook; refusing to overwrite")
    if target.exists() and not hook.exists():
        raise Rejected("Unowned guard script already exists")
    git("lfs", "install", "--local", "--skip-repo")
    if Path(__file__).resolve() != target.resolve():
        temp = target.with_suffix(".tmp")
        shutil.copyfile(Path(__file__), temp)
        os.replace(temp, target)
    temp_hook = hook.with_suffix(".tmp")
    temp_hook.write_bytes(HOOK.encode("utf-8"))
    temp_hook.chmod(0o755)
    os.replace(temp_hook, hook)
    print("Installed repository-local CSE pre-push guard and Git LFS filters.")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--install", action="store_true")
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--hook", action="store_true")
    parser.add_argument("remote", nargs="*")
    args = parser.parse_args()
    try:
        if args.install:
            install()
            return 0
        data = sys.stdin.buffer.read()
        audit(data)
        if args.hook:
            if len(args.remote) != 2 or os.environ.get("GIT_LFS_SKIP_PUSH"):
                raise Rejected("Invalid hook arguments or GIT_LFS_SKIP_PUSH is set")
            return subprocess.run(["git", "lfs", "pre-push", *args.remote], input=data).returncode
        return 0
    except (Rejected, OSError, ValueError) as error:
        print("CSE publication guard: " + str(error), file=sys.stderr)
        return 1

if __name__ == "__main__":
    sys.exit(main())
