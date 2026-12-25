#!/usr/bin/env python3
"""Real local deployment proof for Runway (stdlib only).

Drives one live local instance (started separately, pointed at local Docker
and Traefik) through:
  static site, Node app, Dockerfile app, static + api/ functions
  unchanged redeploy (skips build), changed redeploy + rollback,
  failing build, mid-build cancel, and secret redaction in build logs.

Usage:
  python3 scripts/verify/phase11b-real-deploy.py \
      --base http://127.0.0.1:18000 --traefik http://127.0.0.1:18090 \
      --email admin@p11b.local --password p11b-pass-123
"""
import argparse, http.cookiejar, json, os, shutil, tarfile, time, urllib.error, urllib.parse, urllib.request

class Client:
    def __init__(self, base):
        self.base = base.rstrip("/")
        self.jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
    def req(self, method, path, body=None, headers=None, raw=False, expect=range(200, 300)):
        h = dict(headers or {})
        data = body
        if body is not None and not raw:
            data = json.dumps(body).encode()
            h.setdefault("content-type", "application/json")
        r = urllib.request.Request(self.base + path, data=data, headers=h, method=method)
        try:
            with self.op.open(r, timeout=120) as res:
                b, st, hd = res.read(), res.status, res.headers
        except urllib.error.HTTPError as e:
            b, st, hd = e.read(), e.code, e.headers
        if st not in expect:
            raise RuntimeError(f"{method} {path} -> {st}: {b[:400]!r}")
        return st, hd, (b if raw else (json.loads(b) if b else None))

def write_app(root, name, files):
    d = os.path.join(root, name)
    shutil.rmtree(d, ignore_errors=True)
    for rel, content in files.items():
        p = os.path.join(d, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as f:
            f.write(content)
    return d

def tar_gz(src):
    out = src + ".tar.gz"
    with tarfile.open(out, "w:gz") as t:
        for base, dirs, files in os.walk(src):
            for f in files:
                p = os.path.join(base, f)
                t.add(p, arcname=os.path.relpath(p, src))
    return out

def deploy(c, project_id, app_dir):
    tgz = tar_gz(app_dir)
    with open(tgz, "rb") as f:
        data = f.read()
    t0 = time.time()
    _, _, raw = c.req("POST", f"/api/v1/projects/{project_id}/deployments/upload", data,
                      {"content-type": "application/gzip"}, raw=True)
    return json.loads(raw)["id"], t0

def wait(c, dep_id, timeout=360):
    deadline = time.time() + timeout
    seen = None
    while time.time() < deadline:
        _, _, d = c.req("GET", f"/api/v1/deployments/{dep_id}")
        st = (d.get("status"), d.get("conclusion"))
        if st != seen:
            seen = st
            print(f"    {dep_id[:8]} status={st[0]} conclusion={st[1]}")
        if d.get("conclusion") in ("succeeded", "failed", "canceled"):
            return d
        time.sleep(0.25)
    raise TimeoutError(f"deployment {dep_id} did not conclude")

def get_logs(c, dep_id):
    _, _, raw = c.req("GET", f"/api/v1/deployments/{dep_id}/logs?tail=2000", raw=True)
    out = []
    for s in raw.decode("utf-8", "replace").splitlines():
        parts = s.split("\t", 2)
        out.append(parts[2] if len(parts) == 3 else s)
    return out

def fetch_site(traefik, host, path="/"):
    url = traefik.rstrip("/") + path
    r = urllib.request.Request(url, headers={"Host": host})
    try:
        with urllib.request.urlopen(r, timeout=10) as res:
            return res.status, res.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")

def host_of(dep):
    u = urllib.parse.urlsplit(dep["url"])
    return u.hostname

def wait_site(traefik, host, needle, path="/", timeout=15):
    deadline = time.time() + timeout
    last = (0, "")
    while time.time() < deadline:
        st, body = fetch_site(traefik, host, path)
        if st == 200 and needle in body:
            return st, body
        last = (st, body)
        time.sleep(0.4)
    return last

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:18000")
    ap.add_argument("--traefik", default="http://127.0.0.1:18090")
    ap.add_argument("--email", default="admin@p11b.local")
    ap.add_argument("--password", default="p11b-pass-123")
    ap.add_argument("--workdir", default=os.path.expanduser("~/.cache/runway-work/real-deploy"))
    ap.add_argument("--keep", action="store_true")
    args = ap.parse_args()
    c = Client(args.base)
    c.req("POST", "/api/auth/login", {"email": args.email, "password": args.password})
    root = args.workdir
    os.makedirs(root, exist_ok=True)
    tag = str(int(time.time()))
    projects = []

    def cleanup():
        _, _, pl = c.req("GET", "/api/v1/projects")
        for p in pl.get("projects", []):
            if p.get("name", "").startswith("p11b-"):
                try:
                    c.req("DELETE", f"/api/v1/projects/{p['id']}?confirm=true")
                except Exception:
                    pass
        time.sleep(4)

    cleanup()

    def project(name):
        body = {"name": f"p11b-{name}-{tag}", "provider": "upload",
                "repo_full_name": f"p11b/{name}-{tag}", "branch": "main"}
        _, _, p = c.req("POST", "/api/v1/projects", body)
        projects.append(p["id"])
        return p["id"]

    results = {}
    # 1. static
    print("== static site")
    app = write_app(root, "static", {
        "index.html": "<!doctype html><h1>p11b static ok</h1>",
        "style.css": "body{color:#111}",
    })
    pid = project("static")
    did, t0 = deploy(c, pid, app)
    d = wait(c, did)
    assert d["conclusion"] == "succeeded", d
    results["static_seconds"] = round(time.time() - t0, 2)
    status, body = wait_site(args.traefik, host_of(d), "p11b static ok")
    assert status == 200 and "p11b static ok" in body, (status, body[:200])
    print(f"    live via Traefik in {results['static_seconds']}s")

    # 1b. unchanged redeploy skips build
    print("== unchanged redeploy (skip build)")
    t1 = time.time()
    _, _, rd = c.req("POST", f"/api/v1/deployments/{did}/redeploy")
    rd = wait(c, rd["id"])
    assert rd["conclusion"] == "succeeded", rd
    results["static_redeploy_seconds"] = round(time.time() - t1, 2)
    logs = "\n".join(get_logs(c, rd["id"]))
    assert "Unchanged inputs: reusing build artifact" in logs, logs
    print(f"    redeploy in {results['static_redeploy_seconds']}s, build skipped")

    # 1c. changed deploy then rollback
    print("== changed deploy + rollback")
    app_v2 = write_app(root, "static-v2", {
        "index.html": "<!doctype html><h1>p11b static v2</h1>",
    })
    did2, _ = deploy(c, pid, app_v2)
    d2 = wait(c, did2)
    assert d2["conclusion"] == "succeeded", d2
    status, body = wait_site(args.traefik, host_of(d2), "p11b static v2")
    assert "p11b static v2" in body, (status, body[:200])
    _, _, rb = c.req("POST", f"/api/v1/projects/{pid}/environments/{d2['environment_id']}/rollback")
    assert rb["deployment_id"] != d2["id"], rb
    status, body = wait_site(args.traefik, d2["urls"]["environment"], "p11b static ok")
    assert "p11b static ok" in body and "v2" not in body, (status, body[:200])
    print("    rollback restored the previous deployment")

    # 2. Node app
    print("== Node app")
    app = write_app(root, "node", {
        "package.json": json.dumps({"name": "p11b-node", "private": True,
            "scripts": {"build": "echo node-build-ok", "start": "node server.js"}}),
        "server.js": "const http=require('http');const p=process.env.PORT||3000;"
            "http.createServer((q,s)=>{s.setHeader('content-type','text/plain');s.end('p11b node ok')}).listen(p,'0.0.0.0');",
    })
    pid = project("node")
    did, t0 = deploy(c, pid, app)
    d = wait(c, did)
    assert d["conclusion"] == "succeeded", (d, get_logs(c, did))
    results["node_seconds"] = round(time.time() - t0, 2)
    status, body = wait_site(args.traefik, host_of(d), "p11b node ok")
    assert status == 200 and "p11b node ok" in body, (status, body[:200])
    print(f"    live via Traefik in {results['node_seconds']}s")

    # 3. Dockerfile app
    print("== Dockerfile app")
    app = write_app(root, "dockerfile", {
        "Dockerfile": "FROM node:24-alpine\nWORKDIR /app\nCOPY server.js .\n"
            "ENV PORT=3000\nCMD [\"node\",\"server.js\"]\n",
        "server.js": "const http=require('http');"
            "http.createServer((q,s)=>{s.setHeader('content-type','text/plain');s.end('p11b dockerfile ok')}).listen(process.env.PORT||3000,'0.0.0.0');",
    })
    pid = project("dockerfile")
    did, t0 = deploy(c, pid, app)
    d = wait(c, did)
    assert d["conclusion"] == "succeeded", (d, get_logs(c, did))
    results["dockerfile_seconds"] = round(time.time() - t0, 2)
    status, body = wait_site(args.traefik, host_of(d), "p11b dockerfile ok")
    assert status == 200 and "p11b dockerfile ok" in body, (status, body[:200])
    print(f"    live via Traefik in {results['dockerfile_seconds']}s")
    t1 = time.time()
    _, _, rd = c.req("POST", f"/api/v1/deployments/{did}/redeploy")
    rd = wait(c, rd["id"])
    assert rd["conclusion"] == "succeeded", rd
    results["dockerfile_redeploy_seconds"] = round(time.time() - t1, 2)
    logs = "\n".join(get_logs(c, rd["id"]))
    assert "Unchanged inputs: reusing built image" in logs, logs
    status, body = wait_site(args.traefik, host_of(rd), "p11b dockerfile ok")
    assert status == 200, (status, body[:200])
    print(f"    unchanged redeploy in {results['dockerfile_redeploy_seconds']}s, image reused")

    # 4. static + api/ functions
    print("== static + api/ functions")
    app = write_app(root, "functions", {
        "index.html": "<!doctype html><h1>p11b functions static ok</h1>",
        "api/hello.js": "module.exports=(req,res)=>{res.status(200).json({ok:true,route:'hello',x:req.query.x||null,method:req.method})};\n",
    })
    pid = project("functions")
    did, t0 = deploy(c, pid, app)
    d = wait(c, did)
    assert d["conclusion"] == "succeeded", (d, get_logs(c, did))
    results["functions_seconds"] = round(time.time() - t0, 2)
    h = host_of(d)
    status, body = wait_site(args.traefik, h, "p11b functions static ok", "/")
    assert status == 200 and "p11b functions static ok" in body, (status, body[:200])
    deadline = time.time() + 15
    while True:
        status, body = fetch_site(args.traefik, h, "/api/hello?x=1")
        if status == 200:
            break
        if time.time() > deadline:
            break
        time.sleep(0.4)
    j = json.loads(body)
    assert status == 200 and j["ok"] and j["route"] == "hello" and j["x"] == "1", (status, body)
    print(f"    live static + /api/hello in {results['functions_seconds']}s")
    t1 = time.time()
    _, _, rd = c.req("POST", f"/api/v1/deployments/{did}/redeploy")
    rd = wait(c, rd["id"])
    assert rd["conclusion"] == "succeeded", rd
    results["functions_redeploy_seconds"] = round(time.time() - t1, 2)
    logs = "\n".join(get_logs(c, rd["id"]))
    assert "reusing functions image" in logs, logs
    deadline = time.time() + 15
    while True:
        status, body = fetch_site(args.traefik, host_of(rd), "/api/hello?x=2")
        if status == 200:
            break
        if time.time() > deadline:
            break
        time.sleep(0.4)
    assert status == 200 and json.loads(body)["x"] == "2", (status, body)
    print(f"    unchanged redeploy in {results['functions_redeploy_seconds']}s, functions image reused")

    # 5. failing build
    print("== failing build")
    app = write_app(root, "fail", {
        "index.html": "<h1>never</h1>",
        "runway.json": json.dumps({"build_command": "echo P11B_FAIL_MARKER && exit 7"}),
    })
    pid = project("fail")
    did, _ = deploy(c, pid, app)
    d = wait(c, did)
    assert d["conclusion"] == "failed", d
    logs = "\n".join(get_logs(c, did))
    assert "P11B_FAIL_MARKER" in logs, logs
    assert "exit code 7" in json.dumps(d.get("error")), d.get("error")
    print("    build failed with exit code 7 and readable log")

    # 6. cancel mid-build
    print("== mid-build cancel")
    app = write_app(root, "cancel", {
        "index.html": "<h1>cancel</h1>",
        "runway.json": json.dumps({"build_command": "echo P11B_SLEEP_MARKER && sleep 90"}),
    })
    pid = project("cancel")
    did, _ = deploy(c, pid, app)
    deadline = time.time() + 30
    while time.time() < deadline:
        if "P11B_SLEEP_MARKER" in "\n".join(get_logs(c, did)):
            break
        time.sleep(0.3)
    _, _, cd = c.req("POST", f"/api/v1/deployments/{did}/cancel")
    d = wait(c, did)
    assert d["conclusion"] == "canceled", (d, get_logs(c, did))
    if shutil.which("docker"):
        import subprocess
        time.sleep(1)
        left = subprocess.run(
            ["docker", "ps", "-aq", "--filter", f"label=runway.deployment_id={did}"],
            capture_output=True, text=True,
        ).stdout.strip()
        assert left == "", f"build container still running after cancel: {left}"
    print("    canceled mid-build and stopped its build container")

    # 7. secret redaction
    print("== secret redaction in build logs")
    secret = "P11B_SUPER_SECRET_VALUE_9f3a"
    app = write_app(root, "secret", {
        "index.html": "<h1>secret</h1>",
        "runway.json": json.dumps({"build_command": "echo leaked=$P11B_SECRET"}),
    })
    pid = project("secret")
    c.req("PUT", f"/api/v1/projects/{pid}/env", [{"key": "P11B_SECRET", "value": secret}])
    did, _ = deploy(c, pid, app)
    d = wait(c, did)
    assert d["conclusion"] == "succeeded", (d, get_logs(c, did))
    logs = "\n".join(get_logs(c, did))
    assert secret not in logs, "secret leaked into build logs"
    assert "[REDACTED]" in logs, logs
    print("    secret redacted from stored logs")

    if not args.keep:
        cleanup()
    print(json.dumps({"results": results, "status": "all passed"}, indent=2))

if __name__ == "__main__":
    main()
