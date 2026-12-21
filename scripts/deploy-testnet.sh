#!/usr/bin/env bash
# Deploy MemoOutbox to Stellar Testnet.
#
#   ./scripts/deploy-testnet.sh
#
# - Uses named CLI identities (stored by the Stellar CLI under ~/.config/stellar,
#   OUTSIDE this repo). No secret key is printed, written to disk here, or committed.
# - Funds new identities through Testnet Friendbot (`--fund`).
# - Stores the contract id as a CLI alias (`memo_outbox`) instead of an env var,
#   following `stellar skill` conventions. Later commands use `--id memo_outbox`.
# - Deploys and calls `init` back-to-back, then checks the stored admin, which
#   closes the gap where someone else could call `init` first.
# - Prints every transaction hash with a Stellar Expert link (public data only).
#
# Optional overrides (see .env.example):
#   MEMO_OUTBOX_NETWORK      (default: testnet; only testnet/local are allowed)
#   MEMO_OUTBOX_ADMIN        (default: memo-admin)     CLI identity name
#   MEMO_OUTBOX_RELAYER      (default: memo-relayer)   CLI identity name
#   MEMO_OUTBOX_ALIAS        (default: memo_outbox)
#   MIN_DEADLINE_LEDGERS     (default: 12     ~60 s, fast Testnet demos / refund tests)
#   MAX_DEADLINE_LEDGERS     (default: 17280  ~24 h)
set -euo pipefail

NETWORK="${MEMO_OUTBOX_NETWORK:-testnet}"
ADMIN_ID="${MEMO_OUTBOX_ADMIN:-memo-admin}"
RELAYER_ID="${MEMO_OUTBOX_RELAYER:-memo-relayer}"
ALIAS="${MEMO_OUTBOX_ALIAS:-memo_outbox}"
XLM_ALIAS="${ALIAS}_xlm_sac"
MIN_DL="${MIN_DEADLINE_LEDGERS:-12}"
MAX_DL="${MAX_DEADLINE_LEDGERS:-17280}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WASM="$ROOT/target/wasm32v1-none/release/memo_outbox.wasm"
EXPERT="https://stellar.expert/explorer/testnet"

log() { printf '\033[1;36m==>\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

case "$NETWORK" in
  testnet|local) ;;
  *) die "Refusing to run against '$NETWORK'. This script is for testnet/local only." ;;
esac
command -v stellar >/dev/null || die "stellar CLI not found"
[[ "$MIN_DL" =~ ^[0-9]+$ && "$MAX_DL" =~ ^[0-9]+$ ]] || die "deadline bounds must be integers"
(( MIN_DL > 0 && MIN_DL <= MAX_DL )) || die "need 0 < MIN_DEADLINE_LEDGERS <= MAX_DEADLINE_LEDGERS"

# Read-only CLI calls: quiet, stdout only.
q() { stellar "$@" -q 2>/dev/null; }

# State-changing CLI calls: keep stdout (return value), scan stderr for
# "Signing transaction: <hash>" so the hashes can be recorded.
TX_SUMMARY=()
tx() {
  local label="$1"; shift
  local errf out hashes
  errf="$(mktemp)"
  if ! out="$(stellar "$@" 2>"$errf")"; then
    grep -vE 'dotenv_parent_resolution|^\s*\+|^\s*$' "$errf" >&2 || true
    rm -f "$errf"
    die "$label failed"
  fi
  hashes="$(grep -oE 'Signing transaction: [0-9a-f]{64}' "$errf" | awk '{print $3}' || true)"
  rm -f "$errf"
  local i=0 h
  for h in $hashes; do
    i=$((i + 1))
    TX_SUMMARY+=("$(printf '%-24s %s  %s/tx/%s' "$label${i:+#$i}" "$h" "$EXPERT" "$h")")
  done
  [[ -n "$hashes" ]] || TX_SUMMARY+=("$(printf '%-24s (no new tx: already on-chain)' "$label")")
  printf '%s' "$out"
}

ensure_identity() {
  local id="$1"
  if q keys address "$id" >/dev/null; then
    log "Reusing identity '$id' ($(q keys address "$id"))"
    # Make sure it exists on-chain. Friendbot errors if already funded; that's fine.
    stellar keys fund "$id" --network "$NETWORK" >/dev/null 2>&1 || true
  else
    log "Generating + funding identity '$id' via Friendbot"
    stellar keys generate "$id" --network "$NETWORK" --fund >/dev/null 2>&1 || die "could not create $id"
  fi
}

invoke() { stellar contract invoke --id "$ALIAS" --network "$NETWORK" "$@"; }

# 1. Identities
ensure_identity "$ADMIN_ID"
ensure_identity "$RELAYER_ID"
ADMIN_ADDR="$(q keys address "$ADMIN_ID")"
RELAYER_ADDR="$(q keys address "$RELAYER_ID")"

# 2. Build
log "Building contract"
(cd "$ROOT" && stellar contract build --package memo-outbox >/dev/null 2>&1) || die "build failed"
[[ -f "$WASM" ]] || die "WASM not found at $WASM"
log "WASM size: $(wc -c < "$WASM") bytes"

# 3. Deploy + init (back-to-back). Deploy = upload wasm + create contract (2 txs).
log "Deploying as alias '$ALIAS'"
tx "deploy" contract deploy \
  --wasm "$WASM" \
  --source-account "$ADMIN_ID" \
  --network "$NETWORK" \
  --alias "$ALIAS" >/dev/null
CONTRACT_ID="$(q contract alias show "$ALIAS" --network "$NETWORK")"

log "init(admin, relayer, $MIN_DL, $MAX_DL)"
tx "init" contract invoke --id "$ALIAS" --network "$NETWORK" --source-account "$ADMIN_ID" -- init \
  --admin "$ADMIN_ADDR" \
  --relayer "$RELAYER_ADDR" \
  --min_deadline_ledgers "$MIN_DL" \
  --max_deadline_ledgers "$MAX_DL" >/dev/null

CONFIG_JSON="$(invoke --source-account "$ADMIN_ID" --send=no -q -- get_config 2>/dev/null)"
grep -q "$ADMIN_ADDR" <<<"$CONFIG_JSON" || die "Stored admin does not match $ADMIN_ADDR. Someone may have called init first: $CONFIG_JSON"

# 4. Whitelist the native XLM Stellar Asset Contract (already deployed on testnet).
XLM_SAC="$(q contract asset id --asset native --network "$NETWORK")"
q contract alias add "$XLM_ALIAS" --id "$XLM_SAC" --network "$NETWORK" --overwrite >/dev/null || true
log "register_token(native XLM SAC $XLM_SAC)"
# asset_issuer omitted => None (native)
tx "register_token" contract invoke --id "$ALIAS" --network "$NETWORK" --source-account "$ADMIN_ID" -- register_token \
  --token_sac "$XLM_SAC" \
  --asset_code XLM >/dev/null

SUPPORTED="$(invoke --source-account "$ADMIN_ID" --send=no -q -- is_token_supported --token "$XLM_SAC" 2>/dev/null)"
[[ "$SUPPORTED" == "true" ]] || die "XLM SAC registration check failed (got: $SUPPORTED)"

# 5. Summary (public info only)
{
  echo
  echo "MemoOutbox deployed on $NETWORK"
  echo "  contract       : $ALIAS  $CONTRACT_ID"
  echo "                   $EXPERT/contract/$CONTRACT_ID"
  echo "  admin          : $ADMIN_ID  $ADMIN_ADDR"
  echo "  relayer        : $RELAYER_ID  $RELAYER_ADDR"
  echo "  XLM SAC        : $XLM_ALIAS  $XLM_SAC"
  echo "  deadline range : [$MIN_DL, $MAX_DL] ledgers"
  echo "  config         : $CONFIG_JSON"
  echo
  echo "Transactions:"
  printf '  %s\n' "${TX_SUMMARY[@]}"
  echo
  echo "Try:  stellar contract invoke --id $ALIAS --network $NETWORK --send=no -- next_id"
} >&2
