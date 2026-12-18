#!/usr/bin/env bash
# Cloud session setup for OVIS: npm dependencies, the Supabase CLI, and psql when the
# package manager allows it. Safe to re-run. Needs no secrets; see CLAUDE.md
# ("Cloud sessions") for the environment variables a session needs.
set -euo pipefail

cd "$(dirname "$0")/.."

echo "== npm dependencies"
npm ci --no-audit --no-fund

echo "== Supabase CLI"
if command -v supabase >/dev/null 2>&1; then
  echo "already installed: $(supabase --version)"
else
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64)  asset=supabase_linux_amd64.tar.gz ;;
    Linux-aarch64|Linux-arm64) asset=supabase_linux_arm64.tar.gz ;;
    Darwin-*)      asset=supabase_darwin_$( [ "$(uname -m)" = arm64 ] && echo arm64 || echo amd64 ).tar.gz ;;
    *) echo "unsupported platform $(uname -s)-$(uname -m)" >&2; exit 1 ;;
  esac
  bindir="${SUPABASE_BIN_DIR:-$HOME/.local/bin}"
  mkdir -p "$bindir"
  curl -fsSL "https://github.com/supabase/cli/releases/latest/download/$asset" | tar -xz -C "$bindir" supabase
  case ":$PATH:" in *":$bindir:"*) ;; *) echo "export PATH=\"$bindir:\$PATH\"" >> "$HOME/.bashrc"; export PATH="$bindir:$PATH" ;; esac
  echo "installed: $(supabase --version)"
fi

echo "== psql (optional: migrations fall back to the management API without it)"
if command -v psql >/dev/null 2>&1; then
  echo "already installed: $(psql --version)"
elif command -v apt-get >/dev/null 2>&1; then
  SUDO=""; [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && SUDO=sudo
  ($SUDO apt-get update -qq && $SUDO apt-get install -y -qq postgresql-client >/dev/null && psql --version) \
    || echo "could not install postgresql-client; use the management API path"
else
  echo "no apt-get; use the management API path"
fi

echo "== environment check (names only)"
for v in DATABASE_URL SUPABASE_URL VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY; do
  if [ -n "${!v:-}" ]; then echo "  set:     $v"; else echo "  missing: $v"; fi
done
# The Supabase Management API token is injected as an API credential in cloud sessions,
# not as SUPABASE_ACCESS_TOKEN, so an unset variable is expected. Check the API itself.
auth=(); [ -n "${SUPABASE_ACCESS_TOKEN:-}" ] && auth=(-H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN")
code=$(curl -s -o /dev/null -w '%{http_code}' ${auth[@]+"${auth[@]}"} \
  https://api.supabase.com/v1/projects/rqbvcvwbziilnycqtmnc || true)
echo "  Supabase Management API: HTTP $code (200 = credential works; 401/403 = none)"

echo "done"
