#!/usr/bin/env python3
"""Bounded soak for issue #34: repeated, cancelled and parallel downloads.

Starts one Blood `drop` serving a file, then loops complete downloads,
cancelled downloads (read ~1 MiB, close) and 4-way parallel downloads,
sampling VmRSS/VmHWM/open-fd count every few seconds. This is an
accelerated stand-in for the one-hour run in #34, not a literal hour:
pass --seconds to say exactly how long your run was.

Usage:
  python3 blood/measure34-soak.py --binary ./blood/drop --file <bigfile> --seconds 300
"""

import argparse
import os
import re
import socket
import subprocess
import sys
import time


def sample(pid):
    rss = hwm = None
    with open(f"/proc/{pid}/status") as f:
        for line in f:
            if line.startswith("VmRSS:"):
                rss = int(line.split()[1])
            elif line.startswith("VmHWM:"):
                hwm = int(line.split()[1])
    fds = len(os.listdir(f"/proc/{pid}/fd"))
    return rss, hwm, fds


def cancelled_download(port_path):
    s = socket.create_connection(("127.0.0.1", port_path[0]), timeout=10)
    s.sendall(f"GET {port_path[1]}?download=1 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n".encode())
    got = 0
    head = b""
    while b"\r\n\r\n" not in head:
        data = s.recv(65536)
        if not data:
            s.close()
            raise RuntimeError(f"cancelled download ended in headers after {got} bytes")
        head += data
        got += len(data)
    if not head.startswith(b"HTTP/1.1 200"):
        s.close()
        raise RuntimeError(f"cancelled download got non-200 head: {head[:60]!r}")
    while got < 1024 * 1024:
        data = s.recv(65536)
        if not data:
            s.close()
            raise RuntimeError(f"cancelled download ended early after {got} bytes")
        got += len(data)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, b"\x01\x00\x00\x00\x00\x00\x00\x00")
    s.close()
    return got


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--binary", required=True)
    ap.add_argument("--file", required=True)
    ap.add_argument("--seconds", type=int, default=300)
    ap.add_argument("--port", type=int, default=18551)
    args = ap.parse_args()

    logpath = args.file + ".soak.log"
    log = open(logpath, "wb")
    proc = subprocess.Popen(
        [args.binary, args.file, "-t", f"{args.seconds + 600}s", "-p", str(args.port), "--host", "127.0.0.1"],
        stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.PIPE,
    )
    samples = []
    counts = {"complete": 0, "cancelled": 0, "parallel_rounds": 0, "errors": 0}
    final_http = ""
    final_ok = False
    try:
        url = None
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline and not url:
            time.sleep(0.05)
            log.flush()
            text = open(logpath, errors="replace").read()
            m = re.findall(r"http://127\.0\.0\.1:\d+(/\S+)", text)
            if m:
                url = m[-1]
        assert url, open(logpath, errors="replace").read()
        size = os.path.getsize(args.file)
        print(f"soak start binary={args.binary} file={args.file} bytes={size} url=http://127.0.0.1:{args.port}{url}", flush=True)
        print(f"sample t_s rss_kb hwm_kb fds", flush=True)
        rss, hwm, fds = sample(proc.pid)
        print(f"sample 0 {rss} {hwm} {fds}", flush=True)
        samples.append((0, rss, hwm, fds))
        workload_start = time.monotonic()
        t_end = workload_start + args.seconds
        last_sample = workload_start
        cycle = 0
        while time.monotonic() < t_end:
            cycle += 1
            r = subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{size_download}",
                                f"http://127.0.0.1:{args.port}{url}?download=1"],
                               capture_output=True, text=True, timeout=120)
            if r.returncode == 0 and int(r.stdout.strip() or 0) == size:
                counts["complete"] += 1
            else:
                counts["errors"] += 1
                print(f"complete-download error cycle={cycle} rc={r.returncode} out={r.stdout!r}", flush=True)
            try:
                cancelled_download((args.port, url))
                counts["cancelled"] += 1
            except Exception as e:
                counts["errors"] += 1
                print(f"cancelled-download error cycle={cycle} {e!r}", flush=True)
            procs = [subprocess.Popen(["curl", "-s", "-o", "/dev/null", "-w", "%{size_download}",
                                       f"http://127.0.0.1:{args.port}{url}?download=1"],
                                      stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
                     for _ in range(4)]
            ok = 0
            for p in procs:
                out, _ = p.communicate(timeout=180)
                if p.returncode == 0 and int((out or "0").strip() or 0) == size:
                    ok += 1
            counts["parallel_rounds"] += 1
            if ok != 4:
                counts["errors"] += 1
                print(f"parallel error cycle={cycle} ok={ok}/4", flush=True)
            if time.monotonic() - last_sample >= 5:
                if proc.poll() is not None:
                    counts["errors"] += 1
                    print(f"SERVER DIED rc={proc.returncode} cycle={cycle}", flush=True)
                    break
                rss, hwm, fds = sample(proc.pid)
                t = round(time.monotonic() - workload_start)
                print(f"sample {t} {rss} {hwm} {fds}", flush=True)
                samples.append((t, rss, hwm, fds))
                last_sample = time.monotonic()
        rss, hwm, fds = sample(proc.pid)
        samples.append((round(time.monotonic() - workload_start), rss, hwm, fds))
        r = subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}",
                            f"http://127.0.0.1:{args.port}{url}"], capture_output=True, text=True, timeout=30)
        final_http = r.stdout.strip()
        final_ok = r.returncode == 0 and final_http == "200"
        print(f"final_page_http={final_http} final_curl_rc={r.returncode} counts={counts}", flush=True)
        print(f"first_sample={samples[0]} last_sample={samples[-1]}", flush=True)
        print(f"rss_delta_kb={samples[-1][1] - samples[0][1]} hwm_max_kb={max(s[2] for s in samples)} fd_delta={samples[-1][3] - samples[0][3]} fd_max={max(s[3] for s in samples)}", flush=True)
    finally:
        shutdown_ok = True
        if proc.poll() is None:
            proc.send_signal(2)
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                shutdown_ok = False
                proc.kill()
                proc.wait(timeout=10)
        print(f"server_exit={proc.returncode}", flush=True)
        log.close()
    if counts["errors"] or not final_ok or not shutdown_ok or proc.returncode != 0:
        print(f"soak FAILED errors={counts['errors']} final_http={final_http} shutdown_ok={shutdown_ok} exit={proc.returncode}", flush=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
