#!/usr/bin/env python3
"""Measure Bun-compiled drop vs Blood drop on this machine (issue #34).

Same method for both binaries: free port per run, `--host 127.0.0.1`,
startup = Popen to first HTTP 200 on the printed URL, memory from
/proc/<pid>/status (VmRSS now, VmHWM peak since start), downloads and
uploads are 1 GiB through curl (download to /dev/null, multipart field
`file` for upload, `--max-upload 2gb` for receive).

Usage:
  python3 blood/measure34.py --blood ./blood/drop --bun ./dist-measure/drop-bun-baseline \
      --scratch "$HOME/drop34-scratch" --runs 5 --out results.json
"""

import argparse
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.request
import urllib.error


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def mem_kb(pid):
    out = {}
    with open(f"/proc/{pid}/status") as f:
        for line in f:
            if line.startswith(("VmRSS:", "VmHWM:")):
                key, val = line.split()[:2]
                out[key.rstrip(":")] = int(val)
    return out


class Running:
    def __init__(self, binary, args, logpath):
        self.port = free_port()
        self.logpath = logpath
        self.t0 = time.monotonic()
        self.log = open(logpath, "wb")
        full = [binary, *args, "-p", str(self.port), "--host", "127.0.0.1"]
        self.proc = subprocess.Popen(
            full, stdout=self.log, stderr=subprocess.STDOUT,
            stdin=subprocess.PIPE,
        )

    def printed_url(self):
        self.log.flush()
        text = open(self.logpath, errors="replace").read()
        matches = re.findall(r"http://127\.0\.0\.1:\d+(/\S*)?", text)
        urls = re.findall(r"http://127\.0\.0\.1:\d+(/\S*)?", text)
        if not urls:
            return None
        tail = urls[-1] or "/"
        return f"http://127.0.0.1:{self.port}{tail}"

    def wait_link_works(self, timeout_s=30):
        printed_at = None
        url = None
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            if self.proc.poll() is not None:
                raise RuntimeError(f"exited early rc={self.proc.returncode}: {open(self.logpath, errors='replace').read()[-2000:]}")
            url = self.printed_url()
            if url and printed_at is None:
                printed_at = time.monotonic()
            if url:
                try:
                    with urllib.request.urlopen(url, timeout=2) as r:
                        if r.status == 200:
                            r.read(1)
                            return url, printed_at, time.monotonic()
                except Exception:
                    pass
            time.sleep(0.01)
        raise RuntimeError(f"link never worked: {open(self.logpath, errors='replace').read()[-2000:]}")

    def stop(self):
        if self.proc.poll() is None:
            self.proc.send_signal(2)
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=5)
        self.log.close()
        return self.proc.returncode


def curl(args, timeout=600, outfile="/dev/null"):
    started = time.monotonic()
    r = subprocess.run(["curl", "-s", "-o", outfile, "-w", "%{http_code} %{size_download} %{time_total}", *args],
                       capture_output=True, text=True, timeout=timeout)
    elapsed = time.monotonic() - started
    parts = r.stdout.split()
    return {"rc": r.returncode, "http": parts[0] if parts else "", "bytes": int(parts[1]) if len(parts) > 1 else 0,
            "curl_time_s": float(parts[2]) if len(parts) > 2 else elapsed, "wall_s": round(elapsed, 3), "stderr": r.stderr[-500:]}


def summary(values):
    vals = sorted(values)
    n = len(vals)
    median = vals[n // 2] if n % 2 else (vals[n // 2 - 1] + vals[n // 2]) / 2
    return {"n": n, "median": median, "min": vals[0], "max": vals[-1], "values": vals}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--blood", required=True)
    ap.add_argument("--bun", required=True)
    ap.add_argument("--scratch", required=True)
    ap.add_argument("--runs", type=int, default=5)
    ap.add_argument("--gib", type=float, default=1.0)
    ap.add_argument("--folder-files", type=int, default=10000)
    ap.add_argument("--out")
    args = ap.parse_args()

    os.makedirs(args.scratch, exist_ok=True)
    logs = os.path.join(args.scratch, "logs")
    os.makedirs(logs, exist_ok=True)
    big = os.path.join(args.scratch, "big.bin")
    big_bytes = int(args.gib * 1024**3)
    if not os.path.exists(big) or os.path.getsize(big) != big_bytes:
        with open(big, "wb") as f:
            chunk = b"\x5a" * (4 * 1024 * 1024)
            remaining = big_bytes
            while remaining:
                n = min(remaining, len(chunk))
                f.write(chunk[:n])
                remaining -= n
    small = os.path.join(args.scratch, "hello.txt")
    with open(small, "w") as f:
        f.write("hello world\n")
    folder = os.path.join(args.scratch, "folder10k")
    if not os.path.isdir(folder):
        os.makedirs(folder)
        payload = "x" * 100 + "\n"
        for i in range(args.folder_files):
            with open(os.path.join(folder, f"f{i:05d}.txt"), "w") as f:
                f.write(payload)

    results = {"binary_sizes": {}, "runs": []}
    for label, binary in (("blood", args.blood), ("bun", args.bun)):
        results["binary_sizes"][label] = os.path.getsize(binary)

    def record(label, kind, data):
        row = {"binary": label, "kind": kind, **data}
        results["runs"].append(row)
        print(json.dumps(row), flush=True)

    for label, binary in (("blood", args.blood), ("bun", args.bun)):
        for kind, target in (("startup_file", small), ("startup_folder10k", folder)):
            for i in range(args.runs):
                run = Running(binary, [target, "-t", "120s"], os.path.join(logs, f"{label}-{kind}-{i}.log"))
                try:
                    url, printed_at, works_at = run.wait_link_works()
                    time.sleep(0.5)
                    m = mem_kb(run.proc.pid)
                    record(label, kind, {
                        "run": i, "ms_to_printed": round((printed_at - run.t0) * 1000, 1),
                        "ms_to_first200": round((works_at - run.t0) * 1000, 1),
                        "rest_vmrss_kb": m.get("VmRSS"), "rest_vmhwm_kb": m.get("VmHWM"),
                    })
                finally:
                    run.stop()
        for i in range(args.runs):
            run = Running(binary, [big, "-t", "300s"], os.path.join(logs, f"{label}-download-{i}.log"))
            try:
                url, _, _ = run.wait_link_works()
                before = mem_kb(run.proc.pid)
                got = curl([f"{url}?download=1"])
                if got["rc"] != 0 or got["http"] != "200" or got["bytes"] != big_bytes:
                    raise RuntimeError(f"download failed validation {label} run {i}: {got}")
                after = mem_kb(run.proc.pid)
                record(label, "download_1gib", {
                    "run": i, "bytes": got["bytes"], "http": got["http"], "wall_s": got["wall_s"],
                    "mib_per_s": round(got["bytes"] / got["wall_s"] / 1024**2, 1) if got["wall_s"] else None,
                    "hwm_before_kb": before.get("VmHWM"), "hwm_after_kb": after.get("VmHWM"),
                    "rss_after_kb": after.get("VmRSS"),
                })
            finally:
                run.stop()
        for i in range(args.runs):
            run = Running(binary, ["receive", "-t", "300s", "--max-upload", "2gb"], os.path.join(logs, f"{label}-upload-{i}.log"))
            try:
                url, _, _ = run.wait_link_works()
                before = mem_kb(run.proc.pid)
                resp_path = os.path.join(logs, f"{label}-upload-{i}.json")
                got = curl(["-F", f"file=@{big}", f"http://127.0.0.1:{run.port}/_/upload"], outfile=resp_path)
                with open(resp_path) as rf:
                    resp = json.load(rf)
                if got["rc"] != 0 or got["http"] != "200" or resp.get("fileSize") != big_bytes:
                    raise RuntimeError(f"upload failed validation {label} run {i}: {got} resp={resp}")
                after = mem_kb(run.proc.pid)
                record(label, "upload_1gib", {
                    "run": i, "file_size": resp.get("fileSize"), "http": got["http"], "wall_s": got["wall_s"],
                    "hwm_before_kb": before.get("VmHWM"), "hwm_after_kb": after.get("VmHWM"),
                    "rss_after_kb": after.get("VmRSS"),
                })
            finally:
                run.stop()

    agg = {}
    for label in ("blood", "bun"):
        agg[label] = {}
        for kind in ("startup_file", "startup_folder10k", "download_1gib", "upload_1gib"):
            rows = [r for r in results["runs"] if r["binary"] == label and r["kind"] == kind]
            if kind.startswith("startup"):
                agg[label][kind] = {
                    "ms_to_first200": summary([r["ms_to_first200"] for r in rows]),
                    "ms_to_printed": summary([r["ms_to_printed"] for r in rows]),
                    "rest_vmrss_kb": summary([r["rest_vmrss_kb"] for r in rows]),
                    "rest_vmhwm_kb": summary([r["rest_vmhwm_kb"] for r in rows]),
                }
            elif kind == "download_1gib":
                agg[label][kind] = {
                    "wall_s": summary([r["wall_s"] for r in rows]),
                    "mib_per_s": summary([r["mib_per_s"] for r in rows]),
                    "hwm_after_kb": summary([r["hwm_after_kb"] for r in rows]),
                }
            else:
                agg[label][kind] = {
                    "wall_s": summary([r["wall_s"] for r in rows]),
                    "hwm_after_kb": summary([r["hwm_after_kb"] for r in rows]),
                    "rss_after_kb": summary([r["rss_after_kb"] for r in rows]),
                }
    results["summary"] = agg
    print("SUMMARY " + json.dumps(agg, indent=1))
    if args.out:
        with open(args.out, "w") as f:
            json.dump(results, f, indent=1)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
