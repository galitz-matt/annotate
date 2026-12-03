#!/usr/bin/env bash
# Publish a release: tags main and pushes the tag. GitHub Actions then builds the app and attaches the
# .dmg to a GitHub Release (see .github/workflows/release.yml), stamping the version from the tag.
#   scripts/release.sh 0.2.0        # asks before pushing
#   scripts/release.sh 0.2.0 -y     # no prompt
set -euo pipefail

cd "$(dirname "$0")/.."
VERSION="${1:-}"; YES="${2:-}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || { echo "Usage: scripts/release.sh <major.minor.patch> [-y]" >&2; exit 2; }
TAG="v$VERSION"
fail() { echo "error: $*" >&2; exit 1; }

[[ "$(git branch --show-current)" == "main" ]] || fail "run this from the main branch."
[[ -z "$(git status --porcelain)" ]] || fail "you have uncommitted changes."
git fetch origin main --tags --quiet
[[ "$(git rev-parse HEAD)" == "$(git rev-parse origin/main)" ]] || fail "local main differs from origin/main. Pull or push first, so the release matches what's on GitHub."
git rev-parse "$TAG" >/dev/null 2>&1 && fail "tag $TAG already exists."

echo "==> Checks"
bun install --frozen-lockfile >/dev/null
npx tsc --noEmit
bun test
bun run build >/dev/null
( cd src-tauri && cargo test --quiet )

PREV="$(git describe --tags --abbrev=0 2>/dev/null || true)"
echo
echo "Releasing $TAG${PREV:+ (previous: $PREV)}. Changes:"
git log --oneline ${PREV:+$PREV..}HEAD | head -30
echo
if [[ "$YES" != "-y" ]]; then
  read -r -p "Push tag $TAG to origin and start the release build? [y/N] " ans
  [[ "$ans" =~ ^[Yy]$ ]] || { echo "Cancelled."; exit 1; }
fi

git tag -a "$TAG" -m "Annotate $TAG"
git push origin "$TAG"
echo "Pushed $TAG. Watch the build: https://github.com/galitz-matt/annotate/actions"
echo "When it finishes the .dmg is on: https://github.com/galitz-matt/annotate/releases/tag/$TAG"
