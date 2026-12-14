#!/usr/bin/env bash
# Run the engine's Rust tests (and check the WASM build) inside WSL.
# On this Windows PC Smart App Control blocks the locally built Rust helper DLLs,
# so `cargo test` fails there; Linux in WSL builds the same code without that.
#   wsl -d Ubuntu-24.04 -- bash tools/test_rust_wsl.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR="$HOME/.cache/rust-sword-target"   # keep Linux build output off the Windows drive
source "$HOME/.cargo/env"
cargo test -p rsword-core "$@"
cargo check -p rsword-wasm --target wasm32-unknown-unknown
