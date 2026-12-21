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
#
# Optional overrides (see .env.example):
#   MEMO_OUTBOX_NETWORK      (default: testnet; only testnet/local are allowed)
#   MEMO_OUTBOX_ADMIN        (default: memo-admin)     CLI identity name
#   MEMO_OUTBOX_RELAYER      (default: memo-relayer)   CLI identity name
#   MEMO_OUTBOX_ALIAS        (default: memo_outbox)
#   MIN_DEADLINE_LEDGERS     (default: 60     ~5 min)
#   MAX_DEADLINE_LEDGERS     (default: 17280  ~1 day)
set -euo pipefail

NETWORK="${MEMO_OUTBOX_NETWORK:-testnet}"
ADMIN_ID="${MEMO_OUTBOX_ADMIN:-memo-admin}"
RELAYER_ID="${MEMO_OUTBOX_RELAYER:-memo-relayer}"
ALIAS="${MEMO_OUTBOX_ALIAS:-memo_outbox}"
XLM_ALIAS="${ALIAS}_xlm_sac"
MIN_DL="${MIN_DEADLINE_LEDGERS:-60}"
MAX_DL="${MAX_DEADLINE_LEDGERS:-17280}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WASM="$ROOT/target/wasm32v1-none/release/memo_outbox.wasm"

# Keep CLI logs off stdout so captured values stay clean.
export STELLAR_QUIET=1

log() { printf '\033[1;36m==>\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

case "$NETWORK" in
  testnet|local) ;;
  *) die "Refusing to run against '$NETWORK'. This script is for testnet/local only." ;;
esac
command -v stellar >/dev/null || die "stellar CLI not found"
[[ "$MIN_DL" =~ ^[0-9]+$ && "$MAX_DL" =~ ^[0-9]+$ ]] || die "deadline bounds must be integers"
(( MIN_DL > 0 && MIN_DL <= MAX_DL )) || die "need 0 < MIN_DEADLINE_LEDGERS <= MAX_DEADLINE_LEDGERS"

ensure_identity() {
  local id="$1"
  if stellar keys address "$id" >/dev/null 2>&1; then
    log "Reusing identity '$id' ($(stellar keys address "$id"))"
    # Top up / make sure it exists on-chain. Friendbot errors if already funded; that's fine.
    stellar keys fund "$id" --network "$NETWORK" >/dev/null 2>&1 || true
  else
    log "Generating + funding identity '$id' via Friendbot"
    stellar keys generate "$id" --network "$NETWORK" --fund >/dev/null
  fi
}

invoke() { stellar contract invoke --id "$ALIAS" --network "$NETWORK" "$@"; }

# 1. Identities
ensure_identity "$ADMIN_ID"
ensure_identity "$RELAYER_ID"
ADMIN_ADDR="$(stellar keys address "$ADMIN_ID")"
RELAYER_ADDR="$(stellar keys address "$RELAYER_ID")"

# 2. Build
log "Building contract"
(cd "$ROOT" && stellar contract build --package memo-outbox >/dev/null)
[[ -f "$WASM" ]] || die "WASM not found at $WASM"
log "WASM size: $(wc -c < "$WASM") bytes"

# 3. Deploy + init (back-to-back)
log "Deploying as alias '$ALIAS'"
stellar contract deploy \
  --wasm "$WASM" \
  --source-account "$ADMIN_ID" \
  --network "$NETWORK" \
  --alias "$ALIAS" >/dev/null

log "init(admin, relayer, $MIN_DL, $MAX_DL)"
invoke --source-account "$ADMIN_ID" -- init \
  --admin "$ADMIN_ADDR" \
  --relayer "$RELAYER_ADDR" \
  --min_deadline_ledgers "$MIN_DL" \
  --max_deadline_ledgers "$MAX_DL" >/dev/null

CONFIG_JSON="$(invoke --source-account "$ADMIN_ID" --send=no -- get_config)"
grep -q "$ADMIN_ADDR" <<<"$CONFIG_JSON" || die "Stored admin does not match $ADMIN_ADDR. Someone may have called init first: $CONFIG_JSON"

# 4. Whitelist the native XLM Stellar Asset Contract (already deployed on testnet).
XLM_SAC="$(stellar contract asset id --asset native --network "$NETWORK")"
stellar contract alias add "$XLM_ALIAS" --id "$XLM_SAC" --network "$NETWORK" --overwrite >/dev/null
log "register_token(native XLM SAC $XLM_SAC)"
# asset_issuer omitted => None (native)
invoke --source-account "$ADMIN_ID" -- register_token \
  --token_sac "$XLM_SAC" \
  --asset_code XLM >/dev/null

SUPPORTED="$(invoke --source-account "$ADMIN_ID" --send=no -- is_token_supported --token "$XLM_SAC")"
[[ "$SUPPORTED" == "true" ]] || die "XLM SAC registration check failed (got: $SUPPORTED)"

# 5. Summary (public info only)
cat >&2 <<EOF

MemoOutbox deployed on $NETWORK
  contract alias : $ALIAS  ($(stellar contract alias show "$ALIAS" --network "$NETWORK" 2>/dev/null || echo "see: stellar contract alias ls"))
  admin          : $ADMIN_ID  $ADMIN_ADDR
  relayer        : $RELAYER_ID  $RELAYER_ADDR
  XLM SAC        : $XLM_ALIAS  $XLM_SAC
  deadline range : [$MIN_DL, $MAX_DL] ledgers
  config         : $CONFIG_JSON

Try:  stellar contract invoke --id $ALIAS --network $NETWORK --send=no -- next_id
EOF
