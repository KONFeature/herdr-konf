"""Copy this repository's mods (and its layout) into a Herdr app home, for local development.

Adapted from herdr-powertools' docs/sync-mods.py (Apache-2.0).
"""

import argparse
from fnmatch import fnmatch
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
EXCLUDE = (".*", "*.d.ts", "jsconfig.json", "node_modules", "__pycache__")
LAYOUTS = ("herdr-konf.json",)


def default_home():
    return Path(os.environ.get("HERDR_APP_HOME") or Path.home() / ".config" / "herdr-app")


def sources():
    mods = {}
    for manifest in sorted((ROOT / "packages").glob("*/mods/*/mod.json")):
        source = manifest.parent
        if source.name in mods:
            raise ValueError(f"More than one package contains {source.name}")
        mods[source.name] = source
    if not mods:
        raise ValueError("No packaged mods found")
    return mods


def snapshot(mods):
    def included(name):
        return not any(fnmatch(name, pattern) for pattern in EXCLUDE)

    files = {}
    roots = list(mods.values())
    for source in roots:
        for folder, dirs, names in os.walk(source):
            dirs[:] = [name for name in dirs if included(name)]
            for name in filter(included, names):
                path = Path(folder, name)
                try:
                    st = path.stat()
                except FileNotFoundError:
                    continue  # An editor can replace a file during a scan.
                files[path] = (st.st_ino, st.st_size, st.st_mtime_ns, st.st_mode)
    for name in LAYOUTS:
        path = ROOT / "layouts" / name
        if path.exists():
            st = path.stat()
            files[path] = (st.st_ino, st.st_size, st.st_mtime_ns, st.st_mode)
    return files


def rsync_command(rsync):
    command = [rsync, "-rcp", "--delete-after", "--delay-updates", "--itemize-changes"]
    command.extend(f"--exclude={pattern}" for pattern in EXCLUDE)
    return command


def check(mods, home, rsync):
    """The packaged mods whose copy under <home>/mods differs, each with what a sync would change."""
    stale = {}
    for name, source in mods.items():
        dest = home / "mods" / name
        if dest.is_symlink() or not dest.is_dir():
            stale[name] = ["no copy"]
            continue
        out = subprocess.check_output(
            [*rsync_command(rsync), "--dry-run", str(source) + "/", str(dest) + "/"], text=True
        )
        lines = [line for line in out.splitlines() if line.strip()]
        if lines:
            stale[name] = lines
    return stale


def sync(mods, home, rsync, layouts):
    runtime = home / "mods"
    if runtime.is_symlink():
        raise ValueError(f"Expected a real directory at {runtime}")
    runtime.mkdir(parents=True, exist_ok=True)
    for name in mods:
        dest = runtime / name
        if dest.is_symlink() or (dest.exists() and not dest.is_dir()):
            raise ValueError(f"Expected a real directory at {dest}")

    for name, source in mods.items():
        dest = runtime / name
        command = rsync_command(rsync)

        def copy_to(folder):
            return subprocess.check_output([*command, str(source) + "/", str(folder) + "/"], text=True)

        if dest.exists():
            changed = copy_to(dest)
        else:
            # Let Herdr see the new mod only once its manifest and files are ready: a folder it
            # sees without a mod.json gets docked into the shown layout.
            with tempfile.TemporaryDirectory(prefix=".sync-", dir=runtime) as stage:
                folder = Path(stage) / name
                folder.mkdir()
                changed = copy_to(folder)
                folder.rename(dest)
        if changed:
            print(f"Synced mods/{name}", flush=True)

    if layouts:
        for name in LAYOUTS:
            source = ROOT / "layouts" / name
            dest = home / "layouts" / name
            if source.exists() and (not dest.exists() or dest.read_bytes() != source.read_bytes()):
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, dest)
                print(f"Synced layouts/{name}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=default_home(),
                        help="destination app home (default: $HERDR_APP_HOME or ~/.config/herdr-app)")
    parser.add_argument("--layouts", action="store_true", help="also copy layouts/herdr-konf.json")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--watch", action="store_true", help="sync when package sources change")
    mode.add_argument("--check", action="store_true", help="change nothing; fail if a copy differs from its package")
    args = parser.parse_args()
    rsync = shutil.which("rsync")
    if not rsync:
        parser.error("rsync is required")
    home = args.home.expanduser()

    try:
        mods = sources()
        if args.check:
            stale = check(mods, home, rsync)
            for name, lines in stale.items():
                print(f"mods/{name} differs from its package:", file=sys.stderr)
                for line in lines[:10]:
                    print(f"  {line}", file=sys.stderr)
                if len(lines) > 10:
                    print(f"  and {len(lines) - 10} more", file=sys.stderr)
            if stale:
                parser.exit(1, "Run python3 scripts/sync-mods.py to copy the packages into the app home.\n")
            return
        previous = snapshot(mods) if args.watch else None
        sync(mods, home, rsync, args.layouts)
        if args.watch:
            print("Watching packaged mods. Press Ctrl+C to stop.", flush=True)
            while True:
                time.sleep(1)
                mods = sources()
                current = snapshot(mods)
                if current != previous:
                    sync(mods, home, rsync, args.layouts)
                    previous = current
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
