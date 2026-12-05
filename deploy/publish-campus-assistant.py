#!/usr/bin/env python3
"""Install the static campus assistant without rebuilding the main application."""

import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

WEB = "dufesh-web-1"
MOUNT = "/etc/caddy/Caddyfile"
ROOT = Path("/srv/apps/dufesh/shared/resources/published/dufesh-assistant")
FILES = ("index.html", "assistant.css", "assistant.mjs", "engine.mjs")
ANCHOR = b"\tredir /campus-lab /campus-lab/ 308\n"
EXPECTED_MOUNT_ROOT = Path("/srv/apps/dufesh/releases")
LIVE = "https://dufesh.cn"
CHECKS = ("/", "/materials", "/teachers", "/data/course-data.json", "/api/auth/session")


def command(*args):
    return subprocess.check_output(args, stderr=subprocess.PIPE, timeout=22)


def web(*args):
    return command("docker", "exec", WEB, *args)


def probe(path):
    return command("curl", "-fsS", "--max-time", "8", "--resolve", "dufesh.cn:443:127.0.0.1", LIVE + path)


def reload_live():
    web("caddy", "reload", "--config", MOUNT, "--adapter", "caddyfile")


def main(package):
    contents = {name: (package / "assistant" / name).read_bytes() for name in FILES}
    config = (package / "Caddyfile").read_bytes().replace(b"\r\n", b"\n")
    block = re.search(rb"(?m)^\tredir /assistant /assistant/ 308\n.*?^\thandle_path /assistant/\* \{.*?\n\t\}\n", config, re.S)
    if not block:
        raise ValueError("Assistant route missing from the release")
    route = block.group()
    release_id = hashlib.sha256(route + b"".join(contents.values())).hexdigest()[:16]
    mounts = json.loads(command("docker", "inspect", "--format", "{{json .Mounts}}", WEB))
    source = Path(next(m["Source"] for m in mounts if m["Destination"] == MOUNT)).resolve(strict=True)
    if EXPECTED_MOUNT_ROOT not in source.parents or source.name != "Caddyfile":
        raise RuntimeError("Unexpected gateway config path")
    if not any(m["Destination"] == "/srv/resources" and Path(m["Source"]) == ROOT.parent and not m["RW"] for m in mounts):
        raise RuntimeError("Gateway static volume differs from the expected read-only mount")

    os.umask(0o022)
    ROOT.mkdir(mode=0o755, parents=False, exist_ok=True)
    with (ROOT / ".deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        original = source.read_bytes()
        current_config = json.loads(web("wget", "-qO-", "http://127.0.0.1:2019/config/"))
        mounted_config = json.loads(web("caddy", "adapt", "--config", MOUNT, "--adapter", "caddyfile"))
        if current_config != mounted_config:
            raise RuntimeError("Running gateway config differs from the file. Resolve that drift before deploying.")
        if route in original:
            updated = original
        elif b"/assistant" in original or original.count(ANCHOR) != 1:
            raise RuntimeError("Ambiguous gateway route or insertion point")
        else:
            updated = original.replace(ANCHOR, ANCHOR + b"\n" + route, 1)
        for path in CHECKS:
            probe(path)

        releases = ROOT / "releases"
        releases.mkdir(exist_ok=True)
        release = releases / release_id
        if not release.exists():
            staging = Path(tempfile.mkdtemp(dir=str(releases)))
            staging.chmod(0o755)
            for name, body in contents.items():
                (staging / name).write_bytes(body)
            staging.rename(release)
        if any((release / name).read_bytes() != body for name, body in contents.items()):
            raise RuntimeError("Content-addressed release does not match the supplied package")

        current = ROOT / "current"
        previous = os.readlink(str(current)) if current.is_symlink() else None

        def link(target):
            with tempfile.TemporaryDirectory(dir=str(ROOT)) as temp:
                marker = Path(temp) / "current"
                marker.symlink_to(target, target_is_directory=True)
                marker.replace(current)

        with tempfile.TemporaryDirectory() as temp:
            proposed = Path(temp) / "Caddyfile"
            proposed.write_bytes(updated)
            container_tmp = "/tmp/dufesh-assistant-" + release_id + ".caddy"
            try:
                command("docker", "cp", str(proposed), WEB + ":" + container_tmp)
                web("caddy", "validate", "--config", container_tmp, "--adapter", "caddyfile")
                if source.read_bytes() != original:
                    raise RuntimeError("Gateway file changed while preparing the deployment")
                backup = ROOT / ("gateway-" + hashlib.sha256(original).hexdigest()[:16] + ".bak")
                # Gateway backups contain configuration and are kept out of the published volume.
                backup_dir = Path("/srv/apps/dufesh/shared/backups/dufesh-assistant")
                backup_dir.mkdir(mode=0o700, parents=False, exist_ok=True)
                backup_path = backup_dir / backup.name
                if not backup_path.exists():
                    backup_path.touch(mode=0o600, exist_ok=False)
                    backup_path.write_bytes(original)
                link(release.relative_to(ROOT))
                changed = updated != original
                try:
                    if changed:
                        # Preserve the bind-mounted inode used by the live gateway.
                        source.write_bytes(updated)
                        reload_live()
                    for path in CHECKS:
                        probe(path)
                    for name, body in contents.items():
                        request = "/assistant/" if name == "index.html" else "/assistant/" + name
                        if probe(request) != body:
                            raise RuntimeError("Published content does not match " + name)
                except Exception:
                    if changed:
                        source.write_bytes(original)
                        reload_live()
                    if previous is not None:
                        link(previous)
                    else:
                        current.unlink()
                    raise
            finally:
                web("rm", "-f", container_tmp)
    print("Published", release_id, LIVE + "/assistant/")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
