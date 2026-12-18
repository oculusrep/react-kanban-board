#!/usr/bin/env bash
# Cloud session setup for OVIS: npm dependencies, the Supabase CLI, and psql when the
# package manager allows it. Safe to re-run. Can be run from the repo
# (scripts/cloud-setup.sh) or pasted into the cloud environment's setup script box.
#
# Never fails the session: every step reports and carries on, and the script always
# exits 0. Setup scripts run BEFORE environment variables load, so the variable check
# below is informational only. Network secrets (the injected Supabase API credential)
# are attached only to commands prefixed with `with-network-secrets`, when the session
# has it. See CLAUDE.md, "Cloud sessions".

# Repo root: works both as a file in scripts/ and pasted into a setup box.
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || true
echo "== working directory: $(pwd)"

echo "== npm dependencies"
if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund || echo "npm ci failed; run it again in the session"
else
  echo "no package-lock.json here; skipped"
fi

echo "== Supabase CLI"
if command -v supabase >/dev/null 2>&1; then
  echo "already installed: $(supabase --version 2>/dev/null)"
else
  asset=""
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64)               asset=supabase_linux_amd64.tar.gz ;;
    Linux-aarch64|Linux-arm64)  asset=supabase_linux_arm64.tar.gz ;;
    Darwin-arm64)               asset=supabase_darwin_arm64.tar.gz ;;
    Darwin-x86_64)              asset=supabase_darwin_amd64.tar.gz ;;
    *) echo "unsupported platform $(uname -s)-$(uname -m); skipped" ;;
  esac
  if [ -n "$asset" ]; then
    bindir="${SUPABASE_BIN_DIR:-$HOME/.local/bin}"
    mkdir -p "$bindir" || true
    if curl -fsSL "https://github.com/supabase/cli/releases/latest/download/$asset" | tar -xz -C "$bindir" supabase; then
      case ":$PATH:" in
        *":$bindir:"*) ;;
        *) echo "export PATH=\"$bindir:\$PATH\"" >> "$HOME/.bashrc" || true; export PATH="$bindir:$PATH" ;;
      esac
      echo "installed: $(supabase --version 2>/dev/null)"
    else
      echo "Supabase CLI download failed; skipped"
    fi
  fi
fi

echo "== psql (optional: migrations fall back to the Management API without it)"
if command -v psql >/dev/null 2>&1; then
  echo "already installed: $(psql --version)"
elif command -v apt-get >/dev/null 2>&1; then
  SUDO=""
  if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then SUDO=sudo; fi
  { $SUDO apt-get update -qq && $SUDO apt-get install -y -qq postgresql-client >/dev/null && psql --version; } \
    || echo "could not install postgresql-client; use the Management API path"
else
  echo "no apt-get; use the Management API path"
fi

echo "== environment variables (informational: setup runs before they load)"
for v in DATABASE_URL SUPABASE_URL VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY; do
  if [ -n "${!v:-}" ]; then echo "  set:     $v"; else echo "  not set: $v"; fi
done

echo "== Supabase Management API (report only)"
# The token is injected as an API credential through with-network-secrets, not as
# SUPABASE_ACCESS_TOKEN. Use the variable only if it happens to be set.
auth=()
if [ -n "${SUPABASE_ACCESS_TOKEN:-}" ]; then auth=(-H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN"); fi
url=https://api.supabase.com/v1/projects/rqbvcvwbziilnycqtmnc
if command -v with-network-secrets >/dev/null 2>&1; then
  code=$(with-network-secrets curl -s -o /dev/null -w '%{http_code}' --max-time 20 ${auth[@]+"${auth[@]}"} "$url" 2>/dev/null) || true
  via="with-network-secrets"
else
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 ${auth[@]+"${auth[@]}"} "$url" 2>/dev/null) || true
  via="plain curl (with-network-secrets not available)"
fi
echo "  HTTP ${code:-none} via $via (200 = credential works; 401/403 = none; may only work later in the session)"

echo "done"
exit 0
