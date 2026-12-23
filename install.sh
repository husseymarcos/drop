#!/bin/sh
set -eu

REPO="husseymarcos/drop"
INSTALL_DIR="${DROP_INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${DROP_VERSION:-latest}"

fail() {
  printf 'drop install: %s\n' "$1" >&2
  exit 1
}

os_name="$(uname -s)"
case "$os_name" in
  Darwin) os="darwin" ;;
  Linux) os="linux" ;;
  MINGW* | MSYS* | CYGWIN* | Windows*)
    fail "Windows is not supported: there is no Blood build of drop for Windows. Supported: macOS (Apple silicon), Linux (x64, arm64)" ;;
  *) fail "unsupported OS ${os_name}. Supported: macOS (Apple silicon), Linux (x64, arm64)" ;;
esac

arch_name="$(uname -m)"
case "$arch_name" in
  arm64 | aarch64) arch="arm64" ;;
  x86_64 | amd64) arch="x64" ;;
  *) fail "unsupported CPU ${arch_name}. Supported: arm64, x86_64" ;;
esac

if [ "$os" = "darwin" ] && [ "$arch" = "x64" ]; then
  if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then
    arch="arm64"
  else
    fail "Intel Macs (macOS x86_64) are not supported: Blood v0.0.19 has no macOS x86_64 build, so there is no drop binary for Intel Macs. Supported: Apple silicon Macs, Linux (x64, arm64)"
  fi
fi

asset="drop-${os}-${arch}"
if [ -n "${DROP_DOWNLOAD_BASE:-}" ]; then
  base="$DROP_DOWNLOAD_BASE"
elif [ "$VERSION" = "latest" ]; then
  base="https://github.com/${REPO}/releases/latest/download"
else
  base="https://github.com/${REPO}/releases/download/${VERSION}"
fi

command -v curl >/dev/null 2>&1 || fail "curl is required to download drop"

if command -v sha256sum >/dev/null 2>&1; then
  hash_tool="sha256sum"
elif command -v shasum >/dev/null 2>&1; then
  hash_tool="shasum"
else
  fail "need sha256sum or shasum to verify the download; install one and retry"
fi

mkdir -p "$INSTALL_DIR" 2>/dev/null || fail "cannot create install directory ${INSTALL_DIR}; set DROP_INSTALL_DIR to a writable path and retry"
if [ ! -w "$INSTALL_DIR" ] || [ ! -x "$INSTALL_DIR" ]; then
  fail "install directory ${INSTALL_DIR} cannot be written to; set DROP_INSTALL_DIR to a writable path and retry"
fi
if [ -d "${INSTALL_DIR}/drop" ]; then
  fail "install destination ${INSTALL_DIR}/drop is a directory; remove it or set DROP_INSTALL_DIR to another path and retry"
fi

stage_dir="$(mktemp -d "${INSTALL_DIR}/.drop-staged.XXXXXX")" || fail "cannot create a staging area in ${INSTALL_DIR}; set DROP_INSTALL_DIR to a writable path and retry"
trap 'rm -rf "$stage_dir"' EXIT INT TERM
tmp="$(mktemp -d)" || fail "cannot create a temporary download directory; check TMPDIR and retry"
trap 'rm -rf "$tmp"; rm -rf "$stage_dir"' EXIT INT TERM
staged="${stage_dir}/drop"

printf 'Downloading %s (%s)...\n' "$asset" "$VERSION"
curl -fsSL "${base}/${asset}" -o "${tmp}/${asset}" || fail "could not download ${base}/${asset}"
curl -fsSL "${base}/checksums.txt" -o "${tmp}/checksums.txt" || fail "could not download checksums.txt"

expected="$(grep " ${asset}\$" "${tmp}/checksums.txt" | cut -d ' ' -f 1)"
[ -n "$expected" ] || fail "no checksum listed for ${asset}"

if [ "$hash_tool" = "sha256sum" ]; then
  actual="$(sha256sum "${tmp}/${asset}" | cut -d ' ' -f 1)"
else
  actual="$(shasum -a 256 "${tmp}/${asset}" | cut -d ' ' -f 1)"
fi
[ "$expected" = "$actual" ] || fail "checksum mismatch for ${asset}"

cp "${tmp}/${asset}" "$staged"
chmod +x "$staged"

installed_version="$("$staged" --version)" || fail "the new binary does not run on this machine and nothing was installed (on Linux, drop needs glibc 2.36 or newer); see the platform requirements on the release page"
mv "$staged" "${INSTALL_DIR}/drop"
printf 'Installed drop %s to %s/drop\n' "$installed_version" "$INSTALL_DIR"

case ":${PATH}:" in
  *":${INSTALL_DIR}:"*) printf 'Try it: drop ./some-file\n' ;;
  *) printf 'Add %s to your PATH, then run: drop ./some-file\n' "$INSTALL_DIR" ;;
esac
