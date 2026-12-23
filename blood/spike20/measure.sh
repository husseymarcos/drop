#!/usr/bin/env bash
# SPIKE (#20) measurement harness: repeats the five questions from issue #20
# against blood/spike20/spike20bin. Builds the binary if missing (or with
# SPIKE_REBUILD=1), writes test files under blood/spike20/scratch/, prints
# PASS/FAIL per question, exits non-zero on any failure.
set -u
export PATH="$HOME/.local/blood:$PATH"
SPIKE_DIR="$(cd "$(dirname "$0")" && pwd)"
BIN="${SPIKE_BIN:-$SPIKE_DIR/spike20bin}"
mkdir -p "$SPIKE_DIR/scratch"
WORK="$(mktemp -d "$SPIKE_DIR/scratch/measure.XXXXXX")"
FAILURES=0

say() { printf '%s\n' "$*"; }
pass() { say "PASS: $*"; }
fail() { say "FAIL: $*"; FAILURES=$((FAILURES + 1)); }

if [ ! -x "$BIN" ] || [ "${SPIKE_REBUILD:-}" = "1" ]; then
  say "building spike binary..."
  (cd "$SPIKE_DIR" && blood build -o spike20bin) || exit 1
fi

SRV_PID=""
cleanup_server() {
  if [ -n "$SRV_PID" ] && kill -0 "$SRV_PID" 2>/dev/null; then
    kill -- "-$SRV_PID" 2>/dev/null || kill "$SRV_PID" 2>/dev/null
  fi
  SRV_PID=""
}
trap cleanup_server EXIT

wait_pid() { # $1=pidfile; succeeds when it names a live process
  for _ in $(seq 1 100); do
    if [ -s "$1" ] && kill -0 "$(cat "$1")" 2>/dev/null; then
      return 0
    fi
    sleep 0.1
  done
  return 1
}

launch_detached() { # $1=log file, rest = command; sets SRV_PID (pidfile raced safely)
  local log="$1"; shift
  rm -f "$WORK/server.pid"
  setsid -f sh -c 'echo $$ >"$1"; shift; exec "$@"' sh "$WORK/server.pid" "$@" >>"$log" 2>&1 </dev/null
  wait_pid "$WORK/server.pid" || return 1
  SRV_PID="$(cat "$WORK/server.pid")"
}

launch_with_code() { # $1=log file $2=exit-code file, rest = command; sets SRV_PID
  local log="$1" code="$2"; shift 2
  rm -f "$code"
  SPIKE_EXIT_CODE="$code" launch_detached "$log" sh -c '"$@"; echo $? > "$SPIKE_EXIT_CODE"' sh "$@"
}

wait_exit_code() { # $1=code file; echoes exit code once recorded (empty after ~5s)
  for _ in $(seq 1 50); do
    [ -s "$1" ] && { cat "$1"; return 0; }
    sleep 0.1
  done
  echo ""
}

start_server() { # $1=file $2..=extra args; sets SRV_PORT
  cleanup_server
  local log="$WORK/server.log"
  : > "$log"
  launch_detached "$log" "$BIN" "$1" 0 ${2+"$@"} || return 1
  SRV_PORT=""
  for _ in $(seq 1 100); do
    if SRV_PORT="$(awk '/^PORT /{print $2; exit}' "$log")"; then
      [ -n "$SRV_PORT" ] && break
    fi
    sleep 0.1
  done
  if [ -z "$SRV_PORT" ]; then
    say "server did not print PORT; log:"; cat "$log"; return 1
  fi
  say "server pid=$SRV_PID port=$SRV_PORT file=$1 ${2:-}"
}

rss_kb() { awk '/^VmRSS:/{print $2}' "/proc/$1/status" 2>/dev/null || echo 0; }

make_pattern_file() { # $1=path $2=size_in_mib; position-dependent 32 KiB blocks
  python3 - "$1" "$2" <<'PYEOF'
import hashlib, sys
path, mib = sys.argv[1], int(sys.argv[2])
with open(path, "wb") as f:
    for block in range(mib * 32):
        f.write(hashlib.sha256(block.to_bytes(8, "little")).digest() * 1024)
PYEOF
}

write_clients() {
  cat > "$WORK/slow_client.py" <<'PYEOF'
import hashlib, socket, sys, time
port, chunk, pause = int(sys.argv[1]), int(sys.argv[2]), float(sys.argv[3])
out_path = sys.argv[4] if len(sys.argv) > 4 else ""
s = socket.create_connection(("127.0.0.1", port))
s.sendall(b"GET /file?download=1 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
buf = b""
while b"\r\n\r\n" not in buf:
    d = s.recv(65536)
    if not d:
        print("ended-in-headers"); sys.exit(1)
    buf += d
head, buf = buf.split(b"\r\n\r\n", 1)
cl = None
for line in head.decode().split("\r\n"):
    if line.lower().startswith("content-length:"):
        cl = int(line.split(":", 1)[1])
h = hashlib.sha256()
got = 0
out = open(out_path, "wb") if out_path else None
t0 = time.time()
ended = "eof"
try:
    while True:
        want = min(chunk, buf.__len__()) if buf else chunk
        if buf:
            d, buf = buf[:want], buf[want:]
        else:
            d = s.recv(chunk)
        if not d:
            break
        h.update(d); got += len(d)
        if out: out.write(d)
        time.sleep(pause)
except (ConnectionResetError, BrokenPipeError) as e:
    ended = type(e).__name__
dt = time.time() - t0
print(f"content_length={cl} got={got} seconds={dt:.2f} ended={ended} sha256={h.hexdigest()}")
if out: out.close()
PYEOF
  cat > "$WORK/fast_client.py" <<'PYEOF'
import socket, sys, time
port, counter_path = int(sys.argv[1]), sys.argv[2]
s = socket.create_connection(("127.0.0.1", port))
s.sendall(b"GET /file?download=1 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
buf = b""
while b"\r\n\r\n" not in buf:
    d = s.recv(65536)
    if not d:
        print("ended-in-headers"); sys.exit(1)
    buf += d
head, buf = buf.split(b"\r\n\r\n", 1)
cl = None
for line in head.decode().split("\r\n"):
    if line.lower().startswith("content-length:"):
        cl = int(line.split(":", 1)[1])
got = len(buf)
t0 = time.time()
ended = "eof"
try:
    while True:
        d = s.recv(1048576)
        if not d:
            break
        got += len(d)
        if got % (64 * 1048576) < 1048576:
            with open(counter_path, "w") as f:
                f.write(str(got))
except (ConnectionResetError, BrokenPipeError) as e:
    ended = type(e).__name__
print(f"content_length={cl} got={got} seconds={time.time() - t0:.2f} ended={ended}")
PYEOF
  cat > "$WORK/partial_client.py" <<'PYEOF'
import socket, sys, time
port = int(sys.argv[1])
s = socket.create_connection(("127.0.0.1", port))
s.sendall(b"GET /file?down")
print("partial head sent; holding socket open", flush=True)
time.sleep(30)
PYEOF
  cat > "$WORK/disconnect_client.py" <<'PYEOF'
import socket, sys
port = int(sys.argv[1])
s = socket.create_connection(("127.0.0.1", port))
s.sendall(b"GET /file?download=1 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
buf = b""
while b"\r\n\r\n" not in buf:
    buf += s.recv(65536)
head, buf = buf.split(b"\r\n\r\n", 1)
read = len(buf)
while read < 1024 * 1024:
    d = s.recv(65536)
    if not d: break
    read += len(d)
print(f"disconnecting after {read} body bytes; head={head.decode().splitlines()[0]}")
s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, b"\x01\x00\x00\x00\x00\x00\x00\x00")
s.close()
PYEOF
}
write_clients

# ---------- Q1: 2 GiB intact, flat memory (+ strace sendfile evidence) ----------
say "== Q1: 2 GiB download intact with flat RSS (strace sendfile sampled on 256 MiB) =="
FILE2G="$WORK/file2g.bin"
make_pattern_file "$FILE2G" 2048
SHA2G="$(sha256sum "$FILE2G" | awk '{print $1}')"
start_server "$FILE2G" || fail "Q1 server start"
BASE_RSS="$(rss_kb "$SRV_PID")"
T_START="$(date +%s.%N)"
curl -sS "http://127.0.0.1:$SRV_PORT/file?download=1" -o "$WORK/file2g.out" &
CURL_PID=$!
MAX_RSS="$BASE_RSS"
while kill -0 "$CURL_PID" 2>/dev/null; do
  R="$(rss_kb "$SRV_PID")"
  [ "$R" -gt "$MAX_RSS" ] && MAX_RSS="$R"
  sleep 0.2
done
wait "$CURL_PID"; CURL_RC=$?
T_END="$(date +%s.%N)"
Q1_SECS="$(python3 -c "print(f'{float(\"$T_END\") - float(\"$T_START\"):.2f}')")"
Q1_BPS="$(python3 -c "print(int(2147483648 / max(float(\"$Q1_SECS\"), 0.01)))")"
say "Q1 throughput: ${Q1_SECS}s for 2 GiB (${Q1_BPS} B/s)"
OUT_SHA="$(sha256sum "$WORK/file2g.out" | awk '{print $1}')"
say "Q1 base_rss_kb=$BASE_RSS max_rss_kb=$MAX_RSS curl_rc=$CURL_RC"
if [ "$CURL_RC" -eq 0 ] && [ "$OUT_SHA" = "$SHA2G" ]; then
  pass "Q1 2 GiB sha256 intact (base ${BASE_RSS} KiB, max ${MAX_RSS} KiB)"
else
  fail "Q1 2 GiB mismatch rc=$CURL_RC want=$SHA2G got=$OUT_SHA"
fi
DELTA=$((MAX_RSS - BASE_RSS))
if [ "$DELTA" -lt 51200 ]; then
  pass "Q1 RSS flat (delta ${DELTA} KiB < 51200 KiB)"
else
  fail "Q1 RSS grew by ${DELTA} KiB"
fi
FILE256="$WORK/file256.bin"
make_pattern_file "$FILE256" 256
cleanup_server
STRACE_LOG="$WORK/strace.log"; : > "$STRACE_LOG"
SRV_LOG="$WORK/server.log"; : > "$SRV_LOG"
launch_detached "$SRV_LOG" strace -f -e trace=sendfile -o "$STRACE_LOG" "$BIN" "$FILE256" 0 || fail "Q1 strace launch"
SRV_PORT=""
for _ in $(seq 1 100); do
  SRV_PORT="$(awk '/^PORT /{print $2; exit}' "$SRV_LOG")"
  [ -n "$SRV_PORT" ] && break
  sleep 0.1
done
[ -n "$SRV_PORT" ] || fail "Q1 strace server start"
curl -sS "http://127.0.0.1:$SRV_PORT/file?download=1" -o /dev/null
cleanup_server
sleep 0.5
SENDFILE_CALLS="$(grep -c 'sendfile(' "$STRACE_LOG" || true)"
say "Q1 strace sendfile calls during 256 MiB download: $SENDFILE_CALLS"
if [ "$SENDFILE_CALLS" -gt 0 ]; then
  pass "Q1 kernel sendfile engaged ($SENDFILE_CALLS calls)"
else
  say "NOTE: no sendfile syscalls observed; fallback path took the transfer (see ADR)"
fi
cleanup_server

# ---------- Q2: 3 concurrent downloads + small page latency ----------
say "== Q2: 3 concurrent 512 MiB downloads while GET / stays fast =="
FILE512="$WORK/file512.bin"
make_pattern_file "$FILE512" 512
SHA512="$(sha256sum "$FILE512" | awk '{print $1}')"
start_server "$FILE512" || fail "Q2 server start"
PIDS=""
for i in 1 2 3; do
  python3 -u "$WORK/slow_client.py" "$SRV_PORT" 1048576 0.01 "$WORK/q2-$i.out" > "$WORK/q2-$i.log" 2>&1 &
  PIDS="$PIDS $!"
done
sleep 1
SIZES1=""
for i in 1 2 3; do SIZES1="$SIZES1 $(stat -c%s "$WORK/q2-$i.out" 2>/dev/null || echo 0)"; done
TIMES=""
CODES_OK=1
for _ in 1 2 3 4 5; do
  R="$(curl -sS -o /dev/null -w '%{http_code} %{time_total}' "http://127.0.0.1:$SRV_PORT/")"
  CODE="${R%% *}"; T="${R##* }"
  [ "$CODE" = "200" ] || CODES_OK=0
  TIMES="$TIMES $T"
done
SIZES2=""
for i in 1 2 3; do SIZES2="$SIZES2 $(stat -c%s "$WORK/q2-$i.out" 2>/dev/null || echo 0)"; done
say "Q2 download sizes bracketing probes: $SIZES1 -> $SIZES2 (of 536870912)"
GROWING=1
set -- $SIZES1; A1=$1; A2=$2; A3=$3
set -- $SIZES2; B1=$1; B2=$2; B3=$3
[ "$B1" -gt "$A1" ] && [ "$B2" -gt "$A2" ] && [ "$B3" -gt "$A3" ] || GROWING=0
INCOMPLETE=1
[ "$B1" -lt 536870912 ] && [ "$B2" -lt 536870912 ] && [ "$B3" -lt 536870912 ] || INCOMPLETE=0
say "Q2 page times (s):$TIMES codes_ok=$CODES_OK still_transferring=$GROWING incomplete=$INCOMPLETE"
Q2_OK=1
for p in $PIDS; do wait "$p" || Q2_OK=0; done
for i in 1 2 3; do
  S="$(sha256sum "$WORK/q2-$i.out" | awk '{print $1}')"
  [ "$S" = "$SHA512" ] || Q2_OK=0
done
MEDIAN="$(printf '%s\n' $TIMES | sort -n | sed -n 3p)"
say "Q2 median page seconds=$MEDIAN downloads_ok=$Q2_OK codes_ok=$CODES_OK growing=$GROWING incomplete=$INCOMPLETE"
if [ "$Q2_OK" = "1" ] && [ "$CODES_OK" = "1" ] && [ "$GROWING" = "1" ] && [ "$INCOMPLETE" = "1" ] && python3 -c "exit(0 if float('$MEDIAN') < 1.0 else 1)"; then
  pass "Q2 3 concurrent intact + transferring during probes + median page ${MEDIAN}s < 1s"
else
  fail "Q2 concurrent/page check (ok=$Q2_OK codes_ok=$CODES_OK growing=$GROWING incomplete=$INCOMPLETE median=$MEDIAN)"
fi
cleanup_server

# ---------- Q3: slow client finishes (no 30s write deadline) ----------
say "== Q3: slow client (64 KiB per 0.14s) finishes a 16 MiB download in >30s =="
FILE16="$WORK/file16.bin"
make_pattern_file "$FILE16" 16
SHA16="$(sha256sum "$FILE16" | awk '{print $1}')"
start_server "$FILE16" || fail "Q3 server start"
SLOW_OUT="$(python3 "$WORK/slow_client.py" "$SRV_PORT" 65536 0.14 "$WORK/file16.out")"
say "Q3 slow_client: $SLOW_OUT"
OUT16="$(sha256sum "$WORK/file16.out" | awk '{print $1}')"
SECS="$(printf '%s' "$SLOW_OUT" | sed -n 's/.*seconds=\([0-9.]*\).*/\1/p')"
if [ "$OUT16" = "$SHA16" ] && python3 -c "exit(0 if float('${SECS:-0}') > 30 else 1)"; then
  pass "Q3 slow client completed intact in ${SECS}s (>30s, no write deadline)"
else
  fail "Q3 slow client (secs=$SECS sha_match=$([ "$OUT16" = "$SHA16" ] && echo yes || echo no))"
fi
cleanup_server

# ---------- Q4: mid-download disconnect; server survives ----------
say "== Q4: client disconnects mid-download (RST after ~1 MiB), server survives =="
start_server "$FILE512" || fail "Q4 server start"
python3 "$WORK/disconnect_client.py" "$SRV_PORT"
sleep 1
CODE="$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:$SRV_PORT/")"
curl -sS "http://127.0.0.1:$SRV_PORT/file?download=1" -o "$WORK/q4.out"
Q4_SHA="$(sha256sum "$WORK/q4.out" | awk '{print $1}')"
say "Q4 page_code_after_disconnect=$CODE"
if [ "$CODE" = "200" ] && [ "$Q4_SHA" = "$SHA512" ]; then
  pass "Q4 server alive and next download intact after RST disconnect"
else
  fail "Q4 after disconnect (code=$CODE sha_match=$([ "$Q4_SHA" = "$SHA512" ] && echo yes || echo no))"
fi
cleanup_server

# ---------- Q5a: SIGTERM cuts an active download (fast reader) ----------
say "== Q5a: SIGTERM to the server process cuts a fast download at once =="
start_server "$FILE2G" || fail "Q5a server start"
python3 "$WORK/fast_client.py" "$SRV_PORT" "$WORK/q5a-counter" > "$WORK/q5a-client.log" 2>&1 &
CLIENT_PID=$!
for _ in $(seq 1 200); do
  SEEN="$(cat "$WORK/q5a-counter" 2>/dev/null || echo 0)"
  [ "$SEEN" -ge 268435456 ] && break
  sleep 0.1
done
say "Q5a counter at kill: $SEEN bytes"
KILL_T="$(date +%s.%N)"
kill -- "-$SRV_PID"
wait "$CLIENT_PID" 2>/dev/null
END_T="$(date +%s.%N)"
CUT_GAP="$(python3 -c "print(f'{float(\"$END_T\") - float(\"$KILL_T\"):.2f}')")"
say "Q5a client: $(cat "$WORK/q5a-client.log") gap_after_kill_s=$CUT_GAP"
GOT5="$(printf '%s' "$(cat "$WORK/q5a-client.log")" | sed -n 's/.*got=\([0-9]*\).*/\1/p')"
if python3 -c "exit(0 if float('$CUT_GAP') < 3.0 else 1)" && [ -n "$GOT5" ] && [ "$GOT5" -lt 2147483648 ]; then
  pass "Q5a SIGTERM cut download within ${CUT_GAP}s (truncated at $GOT5 bytes)"
else
  fail "Q5a SIGTERM cut (gap=$CUT_GAP got=$GOT5)"
fi
SRV_PID=""
sleep 0.5
if curl -sS --max-time 2 "http://127.0.0.1:$SRV_PORT/" >/dev/null 2>&1; then
  fail "Q5a port still answering after SIGTERM"
else
  pass "Q5a port refuses connections after SIGTERM"
fi

# ---------- Q5b: in-process stop (lifetime) cuts downloads + exits ----------
say "== Q5b: --stop-after-ms cuts downloads and exits the server =="
cleanup_server
STOP_MS=3000
say "Q5b stop-after-ms=$STOP_MS with a rate-limited reader (1 MiB per 0.01s, ~21s for 2 GiB)"
SRV_LOG="$WORK/q5b-server.log"; : > "$SRV_LOG"
launch_detached "$SRV_LOG" "$BIN" "$FILE2G" 0 --stop-after-ms "$STOP_MS" || fail "Q5b launch"
SRV_PORT=""
for _ in $(seq 1 100); do
  SRV_PORT="$(awk '/^PORT /{print $2; exit}' "$SRV_LOG")"
  [ -n "$SRV_PORT" ] && break
  sleep 0.1
done
[ -n "$SRV_PORT" ] || fail "Q5b server start"
python3 -u "$WORK/slow_client.py" "$SRV_PORT" 1048576 0.01 "$WORK/q5b.out" > "$WORK/q5b-client.log" 2>&1 &
CLIENT_PID=$!
wait "$CLIENT_PID" 2>/dev/null
say "Q5b client: $(cat "$WORK/q5b-client.log")"
GOT5B="$(printf '%s' "$(cat "$WORK/q5b-client.log")" | sed -n 's/.*seconds=\([0-9.]*\).*/\1/p')"
GOTB="$(printf '%s' "$(cat "$WORK/q5b-client.log")" | sed -n 's/.*got=\([0-9]*\).*/\1/p')"
EXIT_OK=0
for _ in $(seq 1 100); do
  kill -0 "$SRV_PID" 2>/dev/null || { EXIT_OK=1; break; }
  sleep 0.1
done
say "Q5b client_seconds=$GOT5B got=$GOTB server_exited=$EXIT_OK"
STOP_S="$(python3 -c "print(int('$STOP_MS') / 1000)")"
if [ -n "$GOT5B" ] && [ -n "$GOTB" ] && [ "$GOTB" -lt 2147483648 ] && python3 -c "exit(0 if 0.4 * float('$STOP_S') < float('$GOT5B') < 2.5 * float('$STOP_S') + 2.0 else 1)" && [ "$EXIT_OK" = "1" ]; then
  pass "Q5b lifetime stop (${STOP_MS}ms) cut client at ${GOT5B}s truncated=$GOTB and server exited"
else
  fail "Q5b lifetime stop (stop_ms=$STOP_MS client_secs=$GOT5B got=$GOTB exited=$EXIT_OK)"
fi
SRV_PID=""
cleanup_server

# ---------- Q5c: lifetime stop with a partial head held open (S1 regression) ----------
say "== Q5c: --stop-after-ms exits even with a partial request head held open =="
cleanup_server
SRV_LOG="$WORK/q5c-server.log"; : > "$SRV_LOG"
launch_with_code "$SRV_LOG" "$WORK/q5c-exit-code" "$BIN" "$FILE2G" 0 --stop-after-ms 2000 || fail "Q5c launch"
SRV_PORT=""
for _ in $(seq 1 100); do
  SRV_PORT="$(awk '/^PORT /{print $2; exit}' "$SRV_LOG")"
  [ -n "$SRV_PORT" ] && break
  sleep 0.1
done
[ -n "$SRV_PORT" ] || fail "Q5c server start"
python3 -u "$WORK/fast_client.py" "$SRV_PORT" "$WORK/q5c-counter" > "$WORK/q5c-download.log" 2>&1 &
DL_PID=$!
python3 -u "$WORK/partial_client.py" "$SRV_PORT" > "$WORK/q5c-partial.log" 2>&1 &
PARTIAL_PID=$!
PARTIAL_READY=0
for _ in $(seq 1 50); do
  grep -q "partial head sent" "$WORK/q5c-partial.log" 2>/dev/null && { PARTIAL_READY=1; break; }
  sleep 0.1
done
EXIT_OK=0
for _ in $(seq 1 80); do
  kill -0 "$SRV_PID" 2>/dev/null || { EXIT_OK=1; break; }
  sleep 0.1
done
PARTIAL_ALIVE=0
kill -0 "$PARTIAL_PID" 2>/dev/null && PARTIAL_ALIVE=1
SRV_CODE="$(wait_exit_code "$WORK/q5c-exit-code")"
say "Q5c exited=$EXIT_OK code=$SRV_CODE partial_ready=$PARTIAL_READY partial_alive_at_exit=$PARTIAL_ALIVE download=$(cat "$WORK/q5c-download.log" 2>/dev/null)"
wait "$DL_PID" 2>/dev/null
kill "$PARTIAL_PID" 2>/dev/null
if [ "$EXIT_OK" = "1" ] && [ "$SRV_CODE" = "0" ] && [ "$PARTIAL_READY" = "1" ] && [ "$PARTIAL_ALIVE" = "1" ]; then
  pass "Q5c lifetime stop exited (code 0) despite held partial head"
else
  fail "Q5c check (exited=$EXIT_OK code=$SRV_CODE ready=$PARTIAL_READY alive=$PARTIAL_ALIVE)"
fi
cleanup_server

# ---------- Q5d: lifetime stop under fd exhaustion with many partial heads ----------
say "== Q5d: --stop-after-ms exits under RLIMIT_NOFILE=64 with 48 partial heads =="
cleanup_server
SRV_LOG="$WORK/q5d-server.log"; : > "$SRV_LOG"
launch_with_code "$SRV_LOG" "$WORK/q5d-exit-code" prlimit --nofile=64:64 "$BIN" "$FILE2G" 0 --stop-after-ms 2000 || fail "Q5d launch"
SRV_PORT=""
for _ in $(seq 1 100); do
  SRV_PORT="$(awk '/^PORT /{print $2; exit}' "$SRV_LOG")"
  [ -n "$SRV_PORT" ] && break
  sleep 0.1
done
[ -n "$SRV_PORT" ] || fail "Q5d server start"
PARTIAL_PIDS=""
for i in $(seq 1 48); do
  python3 -u "$WORK/partial_client.py" "$SRV_PORT" > "$WORK/q5d-partial-$i.log" 2>&1 &
  PARTIAL_PIDS="$PARTIAL_PIDS $!"
done
READY_COUNT=0
for _ in $(seq 1 50); do
  READY_COUNT="$(grep -l 'partial head sent' "$WORK"/q5d-partial-*.log 2>/dev/null | wc -l)"
  [ "$READY_COUNT" -ge 40 ] && break
  sleep 0.1
done
EXIT_OK=0
for _ in $(seq 1 80); do
  kill -0 "$SRV_PID" 2>/dev/null || { EXIT_OK=1; break; }
  sleep 0.1
done
SRV_CODE="$(wait_exit_code "$WORK/q5d-exit-code")"
say "Q5d exited=$EXIT_OK code=$SRV_CODE partial_ready_count=$READY_COUNT/48"
for p in $PARTIAL_PIDS; do kill "$p" 2>/dev/null; done
if [ "$EXIT_OK" = "1" ] && [ "$SRV_CODE" = "0" ] && [ "$READY_COUNT" -ge 40 ]; then
  pass "Q5d lifetime stop exited (code 0) under fd exhaustion with partial heads held open"
else
  fail "Q5d check (exited=$EXIT_OK code=$SRV_CODE ready=$READY_COUNT)"
fi
cleanup_server

say "== summary: failures=$FAILURES workdir=$WORK =="
[ "$FAILURES" -eq 0 ]
