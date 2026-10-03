#!/usr/bin/env bash
# Build and push the lexoffice-mcp image (linux/amd64), print the digest for the Deployments.
# Usage: ./build.sh <version>   — push only after OK (writes to Harbor).
set -euo pipefail
cd "$(dirname "$0")"
version="${1:?usage: ./build.sh <version>}"
image="registry.example.com/lexoffice-mcp:${version}"
docker buildx build --platform linux/amd64 -t "$image" --push .
docker buildx imagetools inspect "$image" --format '{{json .Manifest.Digest}}'
