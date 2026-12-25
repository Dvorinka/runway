#!/usr/bin/env python3
"""Repeatable Phase 11 local benchmark (stdlib only).

Usage:
  python3 scripts/verify/phase11-bench.py --base http://127.0.0.1:18001 \
      --email admin@runway.local --password runway-p11-pass \
      --pg-container runway-p11-pg

Measures the measured baseline hot paths with the same seeded shape as
ROADMAP.md Phase 11, including ETag 304 repeat polls, single-call team usage,
preview caching, and job wake latency.
"""
import argparse
import http.cookiejar
import json
import statistics
import subprocess
import time
import urllib.error
import urllib.request

BASELINE = {
    "GET /api/v1/projects": {"ms": 5.80, "bytes": 8990},
    "GET /api/v1/deployments?limit=500&hours=336": {"ms": 13.35, "bytes": 55649},
    "GET /api/v1/notifications": {"ms": 4.06, "bytes": 6168},
    "GET /api/v1/projects/:id/speed?days=30": {"ms": 4.56, "bytes": 373},
    "GET /api/v1/projects/:id/analytics?days=30": {"ms": 4.92, "bytes": 412},
    "Usage N+1 (11 reqs)": {"ms": 28.63, "p95": 66.81, "bytes": 2049},
    "GET /api/v1/deployments/:id/preview (repeat)": {"ms": 4.27, "bytes": 145},
    "Job queue poll/wake": {"ms": 500.0},
}


def percentile(xs, p):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, max(0, int(round((len(xs) - 1) * p))))]


class Client:
    def __init__(self, base):
        self.base = base.rstrip("/")
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.jar)
        )

    def request(self, method, path, body=None, headers=None, expect=range(200, 300)):
        data = None
        hdrs = dict(headers or {})
        if body is not None:
            data = json.dumps(body).encode()
            hdrs.setdefault("content-type", "application/json")
        req = urllib.request.Request(
            self.base + path, data=data, headers=hdrs, method=method
        )
        try:
            with self.opener.open(req, timeout=20) as res:
                raw = res.read()
                status = res.status
                h = res.headers
        except urllib.error.HTTPError as e:
            raw = e.read()
            status = e.code
            h = e.headers
        if status not in expect:
            raise RuntimeError(f"{method} {path} -> {status}: {raw[:300]!r}")
        return status, h, raw

    def json(self, method, path, body=None, headers=None, expect=range(200, 300)):
        status, h, raw = self.request(method, path, body, headers, expect)
        return status, h, json.loads(raw) if raw else None


def bench(fn, iterations=20, warmup=2):
    for _ in range(warmup):
        fn()
    times = []
    last = None
    for _ in range(iterations):
        t0 = time.perf_counter()
        last = fn()
        times.append((time.perf_counter() - t0) * 1000.0)
    return {
        "avg": statistics.mean(times),
        "p50": statistics.median(times),
        "p95": percentile(times, 0.95),
        "last": last,
    }


def fmt_ms(v):
    return f"{v:.2f}ms"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:18001")
    ap.add_argument("--email", default="admin@runway.local")
    ap.add_argument("--password", default="runway-p11-pass")
    ap.add_argument("--iterations", type=int, default=20)
    ap.add_argument("--pg-container", default="")
    args = ap.parse_args()
    c = Client(args.base)
    c.json("POST", "/api/auth/login", {"email": args.email, "password": args.password})
    _, _, me = c.json("GET", "/api/auth/me")
    user_id = me["id"]
    _, _, projects = c.json("GET", "/api/v1/projects")
    project_id = projects["projects"][0]["id"]
    _, _, deps = c.json("GET", "/api/v1/deployments?limit=500&hours=336")
    dep_ids = [d["id"] for d in deps["deployments"]]
    dep_id = dep_ids[0]
    _, _, teams = c.json("GET", "/api/v1/teams")
    team_id = teams["teams"][0]["id"]

    results = {}

    def report(name, res, bytes_len, baseline_key=None, note=""):
        base = BASELINE.get(baseline_key or name, {})
        delta = ""
        if "ms" in base:
            speedup = (1 - res["avg"] / base["ms"]) * 100
            delta = f" | baseline {base['ms']}ms -> {speedup:+.1f}% speedup"
        print(
            f"{name}: avg {fmt_ms(res['avg'])}, p50 {fmt_ms(res['p50'])}, "
            f"p95 {fmt_ms(res['p95'])}, {bytes_len} B{delta}{note}"
        )
        results[name] = {
            "avg_ms": round(res["avg"], 2),
            "p95_ms": round(res["p95"], 2),
            "bytes": bytes_len,
            "baseline_ms": base.get("ms"),
            "speedup_pct": round((1 - res["avg"] / base["ms"]) * 100, 1)
            if "ms" in base
            else None,
        }

    def full_get(path):
        return c.request("GET", path)

    def etag_304(path):
        _, headers, raw = full_get(path)
        etag = headers.get("etag")
        cc = headers.get("cache-control")
        assert etag and etag.startswith('W/"'), f"{path}: missing weak ETag ({etag!r})"
        assert cc == "private, no-cache", f"{path}: bad Cache-Control ({cc!r})"

        def call():
            status, h, body = c.request(
                "GET", path, headers={"if-none-match": etag}, expect=[304]
            )
            assert status == 304 and len(body) == 0
            assert h.get("cache-control") == "private, no-cache"
            return h, len(body)

        return call

    for name, path, bkey in [
        ("GET /api/v1/projects", "/api/v1/projects", "GET /api/v1/projects"),
        (
            "GET /api/v1/deployments?limit=500&hours=336",
            "/api/v1/deployments?limit=500&hours=336",
            "GET /api/v1/deployments?limit=500&hours=336",
        ),
        ("GET /api/v1/notifications", "/api/v1/notifications", "GET /api/v1/notifications"),
    ]:
        res = bench(lambda p=path: full_get(p), args.iterations)
        status, h, raw = full_get(path)
        report(name + " (200 full)", res, len(raw), bkey)
        res304 = bench(etag_304(path), args.iterations)
        report(name + " (ETag 304 repeat)", res304, 0, bkey)

    speed_path = f"/api/v1/projects/{project_id}/speed?days=30"
    res = bench(lambda: full_get(speed_path), args.iterations)
    _, _, raw = full_get(speed_path)
    report(
        "GET /api/v1/projects/:id/speed?days=30",
        res,
        len(raw),
        "GET /api/v1/projects/:id/speed?days=30",
    )

    analytics_path = f"/api/v1/projects/{project_id}/analytics?days=30"
    res = bench(lambda: full_get(analytics_path), args.iterations)
    _, _, raw = full_get(analytics_path)
    report(
        "GET /api/v1/projects/:id/analytics?days=30",
        res,
        len(raw),
        "GET /api/v1/projects/:id/analytics?days=30",
    )

    usage_path = f"/api/v1/teams/{team_id}/usage?days=30"
    res = bench(lambda: full_get(usage_path), args.iterations)
    _, _, raw = full_get(usage_path)
    usage_body = json.loads(raw)
    assert len(usage_body.get("projects", [])) >= 10, "usage projects breakdown missing"
    report("Usage single call (team_usage)", res, len(raw), "Usage N+1 (11 reqs)")
    results["Usage single call (team_usage)"]["projects"] = len(usage_body["projects"])

    preview_path = f"/api/v1/deployments/{dep_id}/preview"
    # Warm the 60s preview cache, then measure repeat probes.
    full_get(preview_path)
    res = bench(lambda: full_get(preview_path), args.iterations)
    _, _, raw = full_get(preview_path)
    report(
        "GET /api/v1/deployments/:id/preview (repeat)",
        res,
        len(raw),
        "GET /api/v1/deployments/:id/preview (repeat)",
    )

    # Job wake: create a throwaway upload project, delete it, and read the
    # worker's claim timestamp from job.locked_at - job.created_at.
    if args.pg_container:
        samples = []
        for i in range(5):
            _, _, created = c.json(
                "POST",
                "/api/v1/projects",
                {
                    "name": f"bench-wake-{int(time.time() * 1000)}-{i}",
                    "provider": "upload",
                    "repo_full_name": "bench/wake",
                    "preset": "static",
                },
            )
            tmp_id = created["id"]
            c.request("DELETE", f"/api/v1/projects/{tmp_id}?confirm=true", expect=[204])
            sql = (
                "SELECT EXTRACT(EPOCH FROM (locked_at - created_at)) * 1000 "
                "FROM job WHERE kind = 'delete_project' AND payload->>'project_id' = "
                f"'{tmp_id}' LIMIT 1"
            )
            latency_ms = None
            for _ in range(100):
                out = subprocess.check_output(
                    [
                        "docker",
                        "exec",
                        args.pg_container,
                        "psql",
                        "-U",
                        "runway",
                        "-d",
                        "runway",
                        "-t",
                        "-A",
                        "-c",
                        sql,
                    ],
                    text=True,
                ).strip()
                if out:
                    latency_ms = float(out)
                    break
                time.sleep(0.005)
            assert latency_ms is not None, "worker did not claim delete_project job"
            samples.append(latency_ms)
        avg_ms = statistics.mean(samples)
        med_ms = statistics.median(samples)
        print(
            f"Job queue wake (enqueue -> claim, 5 runs): median {med_ms:.2f}ms, "
            f"avg {avg_ms:.2f}ms, samples {[round(x, 2) for x in samples]} | "
            f"baseline 500ms poll -> {(1 - med_ms / 500.0) * 100:.1f}% speedup"
        )
        results["Job queue wake (enqueue -> claim)"] = {
            "avg_ms": round(avg_ms, 2),
            "median_ms": round(med_ms, 2),
            "samples_ms": [round(x, 2) for x in samples],
            "baseline_ms": 500.0,
            "speedup_pct": round((1 - med_ms / 500.0) * 100, 1),
        }

    print("\nJSON_SUMMARY=" + json.dumps(results, sort_keys=True))


if __name__ == "__main__":
    main()
