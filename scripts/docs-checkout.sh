#!/usr/bin/env bash
# Check out the docs repository that loam.json points at (docsDir: .loam-docs).
#
# This repository keeps no copy of its requirements: they live in Vizzori/docs. This script clones
# it into .loam-docs (gitignored) at the ref below, or moves an existing checkout to that ref.
#
#   VIZZORI_DOCS_REPO  the docs repository, or a path   (default https://github.com/Vizzori/docs)
#   VIZZORI_DOCS_REF   a branch, tag or commit          (default: the pinned commit below)
#
# The pin is the docs commit the code in this revision is written against. Move it forward
# deliberately, in its own commit, when the docs change.
set -euo pipefail

PINNED_REF="fcdc3f6e65591ce81248576c9d35dbe4688151bc"   # Vizzori/docs, main
REPO="${VIZZORI_DOCS_REPO:-https://github.com/Vizzori/docs}"
REF="${VIZZORI_DOCS_REF:-$PINNED_REF}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT/.loam-docs"

if [ ! -d "$DEST/.git" ]; then
  git init -q "$DEST"
  git -C "$DEST" remote add origin "$REPO"
fi
git -C "$DEST" fetch -q --depth 1 origin "$REF"
git -C "$DEST" checkout -q --detach FETCH_HEAD
echo "docs: $(git -C "$DEST" rev-parse HEAD) from $REPO ($REF) in .loam-docs"
