#!/usr/bin/env python3
"""Export TovCore open-source subset from private repo main via GitHub API.

Selection per audit ~/workspace/your_files/tovcore-开源分离审计-2026-12-27.md:
code + metadata samples + theology rubric public; modern lyrics stay server-side API.
Excludes: trial/results*, data/i18n, score packs, harvested drafts, docs/archive,
brand originals, workers/audio-proxy, harvest/ (scraping scripts, pending review).
"""
import base64, concurrent.futures, json, os, re, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ghapi import api

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "out")
REPO = "JoshLabs-App/tovcore"

DOCS = ["ARCHITECTURE.md","MISSION.md","THEOLOGY-RUBRIC.md","THEOLOGY-RUBRIC.en.md",
        "THEOLOGY-RUBRIC-v1.md","REVIEW-STANDARD.md","MCP-LISTING.md","ACCOUNT-DELETE.md",
        "FLOW-TESTS.md","WEB_V2_CONVERGENCE.md","评鉴输出格式.md"]

def selected():
    trees = json.load(open(os.path.join(ROOT,"trees.json")))
    items = []  # (out_path, blob_sha, size, mode)
    def add(prefix, e): items.append((prefix+e["path"], e["sha"], e["size"], e["mode"]))
    for e in trees["web"]:
        if e["path"].startswith(".vscode/"): continue
        add("web/", e)
    for e in trees["workers"]:
        if e["path"].startswith("audio-proxy/"): continue
        add("workers/", e)
    for d in ["v2","scripts","tools","recommendation"]:
        for e in trees[d]: add(d+"/", e)
    for e in trees["docs"]:
        if e["path"] in DOCS: add("docs/", e)
    for e in trees[".github"]:
        if e["path"] == "workflows/ci.yml": add(".github/", e)
    for e in trees[".githooks"]: add(".githooks/", e)
    return items

def extra_items():
    """trial code (top-level .py/.sh only), bible PD texts, small taxonomy, root package.json"""
    src = json.load(open(os.path.join(ROOT,"source.json")))
    s,t = api("GET", f"/repos/{REPO}/git/trees/{src['tree']}")
    tops = {e["path"]:e for e in t["tree"]}
    items = []
    s,tr = api("GET", f"/repos/{REPO}/git/trees/{tops['trial']['sha']}")
    for e in tr["tree"]:
        if e["type"]=="blob" and (e["path"].endswith(".py") or e["path"].endswith(".sh")):
            items.append(("trial/"+e["path"], e["sha"], e.get("size",0), e["mode"]))
    s,tr = api("GET", f"/repos/{REPO}/git/trees/{tops['data']['sha']}")
    for e in tr["tree"]:
        if e["type"]=="blob" and e["path"] in ("taxonomy.json","style-taxonomy.json"):
            items.append(("data/"+e["path"], e["sha"], e.get("size",0), e["mode"]))
        if e["type"]=="tree" and e["path"]=="bible":
            s2,tr2 = api("GET", f"/repos/{REPO}/git/trees/{e['sha']}")
            for b in tr2["tree"]:
                if b["type"]=="blob":
                    items.append(("data/bible/"+b["path"], b["sha"], b.get("size",0), b["mode"]))
    e = tops["package.json"]
    items.append(("package.json", e["sha"], e.get("size",0), e["mode"]))
    return items

LITERAL_REPLACEMENTS = [
    (b"josh.zeng.ca@gmail.com", b"you@example.com"),
    (b"hello@cabinetx.app", b"hello@tovcore.com"),
    (b"AJ2998VZH6", b"YOUR_APPLE_TEAM_ID"),
]
# Cloudflare account id value is replaced wherever it appears (derived at runtime
# from scripts/build_and_upload_reco_r2.py in the private source; see sync doc).
TRANSFORMS = [
    (re.compile(rb'(account_id\s*=\s*")[0-9a-f]{32}(")'), rb'\1YOUR_CLOUDFLARE_ACCOUNT_ID\2'),
    (re.compile(rb'("account_id"\s*:\s*")[0-9a-f]{32}(")'), rb'\1YOUR_CLOUDFLARE_ACCOUNT_ID\2'),
    (re.compile(rb'(database_id\s*=\s*")[0-9a-f-]{36}(")'), rb'\1YOUR_D1_DATABASE_ID\2'),
    (re.compile(rb'("database_id"\s*:\s*")[0-9a-f-]{36}(")'), rb'\1YOUR_D1_DATABASE_ID\2'),
    (re.compile(rb'(\bid\s*=\s*")[0-9a-f]{32}(")'), rb'\1YOUR_KV_NAMESPACE_ID\2'),
]

def fetch(item):
    path, sha, size, mode = item
    s, r = api("GET", f"/repos/{REPO}/git/blobs/{sha}")
    if s != 200: raise RuntimeError(f"blob {path} {s}")
    data = base64.b64decode(r["content"])
    for pat, rep in TRANSFORMS:
        data = pat.sub(rep, data)
    dest = os.path.join(OUT, path)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with open(dest, "wb") as f: f.write(data)
    if mode == "100755": os.chmod(dest, 0o755)
    return path, len(data)

def main():
    if os.path.exists(OUT): shutil.rmtree(OUT)
    os.makedirs(OUT)
    items = selected() + extra_items()
    print(f"selected {len(items)} files, {sum(i[2] for i in items)} bytes")
    done = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for res in ex.map(fetch, items):
            done.append(res)
    print(f"fetched {len(done)} files, {sum(d[1] for d in done)} bytes")
    json.dump(sorted(done), open(os.path.join(ROOT,"manifest.json"),"w"), ensure_ascii=False, indent=1)

if __name__ == "__main__":
    main()
