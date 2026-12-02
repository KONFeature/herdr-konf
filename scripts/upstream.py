"""Bring herdr-powertools changes into this repository's forks of its mods.

`upstream.json` names the upstream repository, the commit the forks were last merged with, and
where each forked mod lives here. `check` lists the upstream commits that touched a forked mod since
then. `merge` merges each file three ways (`git merge-file`: the recorded commit's version, ours,
upstream's) and records the new commit. A file with conflicts gets conflict markers and the commit is
not recorded until you resolve them and run `merge --record` again.

    python3 scripts/upstream.py check [--ref main]
    python3 scripts/upstream.py merge [--ref main]
    python3 scripts/upstream.py merge --record   # after resolving conflicts by hand
"""

import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "upstream.json"
CACHE = ROOT / ".cache" / "upstream"
SKIP = (".d.ts", "jsconfig.json")


def git(*args, cwd=CACHE, text=True, check=True):
    return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=text, check=check)


def fetch(source):
    if not (CACHE / ".git").exists():
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["git", "clone", "--quiet", f"https://github.com/{source}.git", str(CACHE)], check=True)
    else:
        git("fetch", "--quiet", "--prune", "origin")


def resolve(ref):
    for candidate in (f"origin/{ref}", ref):
        out = git("rev-parse", "--verify", "--quiet", f"{candidate}^{{commit}}", check=False)
        if out.returncode == 0:
            return out.stdout.strip()
    raise ValueError(f"Unknown upstream ref: {ref}")


def upstream_dir(commit, mod):
    """Where `mod` lives in the upstream tree at `commit`: packages/<feature>/mods/<mod>."""
    out = git("ls-tree", "-d", "--name-only", commit, "packages/").stdout.split()
    for feature in out:
        path = f"{feature}/mods/{mod}"
        if git("cat-file", "-e", f"{commit}:{path}", check=False).returncode == 0:
            return path
    return None


def files_at(commit, folder):
    if folder is None:
        return {}
    out = git("ls-tree", "-r", "--name-only", commit, folder + "/").stdout.splitlines()
    return {p[len(folder) + 1:]: p for p in out if not p.endswith(SKIP)}


def blob(commit, path):
    return git("show", f"{commit}:{path}", text=False).stdout


def merge_file(ours, base, theirs):
    """git merge-file on bytes: (merged, conflicts)."""
    with tempfile.TemporaryDirectory() as tmp:
        paths = []
        for name, data in (("ours", ours), ("base", base), ("theirs", theirs)):
            p = Path(tmp, name)
            p.write_bytes(data)
            paths.append(str(p))
        r = subprocess.run(["git", "merge-file", "-p", "-L", "konf", "-L", "base", "-L", "upstream", *paths],
                           capture_output=True)
        if r.returncode < 0 or r.returncode > 127:
            raise RuntimeError(r.stderr.decode())
        return r.stdout, r.returncode


def changed_commits(base, target, folders):
    folders = [f for f in folders if f]
    if not folders or base == target:
        return []
    return git("log", "--oneline", f"{base}..{target}", "--", *folders).stdout.splitlines()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=["check", "merge"])
    parser.add_argument("--ref", default="main", help="upstream branch, tag or commit (default: main)")
    parser.add_argument("--record", action="store_true", help="only record --ref as merged (after resolving conflicts)")
    args = parser.parse_args()

    config = json.loads(CONFIG.read_text())
    fetch(config["source"])
    base = config["commit"]
    target = resolve(args.ref)

    if args.record:
        config["commit"] = target
        CONFIG.write_text(json.dumps(config, indent=2) + "\n")
        print(f"Recorded {target[:12]} as merged.")
        return

    conflicts, touched = [], []
    for mod, here in config["mods"].items():
        old, new = upstream_dir(base, mod), upstream_dir(target, mod)
        commits = changed_commits(base, target, [old, new])
        if args.action == "check":
            print(f"{mod}: {'up to date' if not commits else f'{len(commits)} upstream commit(s)'}")
            for line in commits:
                print(f"  {line}")
            continue
        if not commits:
            continue
        base_files, new_files = files_at(base, old), files_at(target, new)
        ours_dir = ROOT / here
        names = set(base_files) | set(new_files)
        for name in sorted(names):
            b = blob(base, base_files[name]) if name in base_files else None
            t = blob(target, new_files[name]) if name in new_files else None
            dest = ours_dir / name
            o = dest.read_bytes() if dest.exists() else None
            if t == b or t == o:
                continue  # upstream didn't change it, or we already have upstream's
            if o == b:  # only upstream changed it: take theirs (or its deletion)
                if t is None:
                    dest.unlink()
                else:
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(t)
                touched.append(f"{here}/{name}")
                continue
            merged, n = merge_file(o or b"", b or b"", t or b"")
            if merged == o:
                continue  # ours already has upstream's change
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(merged)
            touched.append(f"{here}/{name}")
            if n:
                conflicts.append(f"{here}/{name} ({n} conflict{'s' if n > 1 else ''})")

    if args.action == "check":
        return
    for path in touched:
        print(f"updated {path}")
    if conflicts:
        print("\nConflicts to resolve (look for <<<<<<< konf):", file=sys.stderr)
        for line in conflicts:
            print(f"  {line}", file=sys.stderr)
        print(f"\nThen run: python3 scripts/upstream.py merge --record --ref {target[:12]}", file=sys.stderr)
        sys.exit(1)
    config["commit"] = target
    CONFIG.write_text(json.dumps(config, indent=2) + "\n")
    print(f"Merged upstream {target[:12]}." if touched else f"Nothing to merge; recorded {target[:12]}.")


if __name__ == "__main__":
    main()
