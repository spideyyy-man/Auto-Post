#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
dest="${1:?Provide an absolute release directory}"
test ! -e "$dest" || { echo 'Release destination already exists'; exit 1; }
mkdir -p "$dest"
# Fixed local aliases are necessary because docker save/load does not
# reliably preserve repository-digest aliases across image stores.
refs=(
 'ghcr.io/spideyyy-man/content-os-workspace:preview-0.1'
 'ghcr.io/spideyyy-man/postiz-lite-build@sha256:6284d27788b500b11fd406ee70a14dff2b1cf4828487c54f6313542c9402b396'
 'docker.io/library/postgres:17-alpine@sha256:cc4e2396139bef278ab10859a6c70354cdf388d845381a01ca0aadce12f104c0'
 'docker.io/library/redis:7.2@sha256:8ee762cfc4d740ebe5f1371b108487a129cf5fd68b40156d183fc17f0ae512dc'
 'docker.io/temporalio/auto-setup:1.28.1@sha256:607d68caa111338d754771efb876c92dfcdae06d056e4530bb31cd0f37406e6a'
 'content-os/openwa:5.13.0'
)
aliases=( 'content-os/workspace:product-0.1' 'content-os/postiz-lite:v4-product-0.1' 'content-os/postgres:17-product-0.1' 'content-os/redis:7.2-product-0.1' 'content-os/temporal:1.28.1-product-0.1' 'content-os/openwa:5.13.0' )
cp compose.yaml "$dest/compose.yaml"
for i in "${!refs[@]}"; do
 ref="${refs[$i]}"; alias="${aliases[$i]}"
 docker tag "$ref" "$alias"
 id="$(docker image inspect "$alias" --format '{{.Id}}')"
 printf '%s %s\n' "$alias" "$id" >> "$dest/IMAGE-IDS.txt"
 # Preserve provenance without needing the source registry at installation.
 printf '%s %s\n' "$alias" "$ref" >> "$dest/IMAGE-SOURCES.txt"
 python3 - "$dest/compose.yaml" "$ref" "$alias" <<'PY'
import pathlib,sys
p=pathlib.Path(sys.argv[1]); s=p.read_text()
assert sys.argv[2] in s
p.write_text(s.replace(sys.argv[2],sys.argv[3]))
PY
done
# Save local aliases only; no sessions, databases, credentials or container snapshots.
docker save "${aliases[@]}" | gzip -1 > "$dest/content-os-product-images.tar.gz"
cp init-postgres.sh init-temporal.sh init-schema.cjs generate-env.cjs start-content-os.cmd start-content-os.sh start-second-account.cmd start-second-account.sh README.md "$dest/"
# Match the alias in the installer and disable all implicit registry pulls.
sed -i 's|ghcr.io/spideyyy-man/content-os-workspace:preview-0.1|content-os/workspace:product-0.1|g' "$dest/start-content-os.cmd" "$dest/start-content-os.sh"
(cd "$dest"; sha256sum content-os-product-images.tar.gz compose.yaml init-postgres.sh init-temporal.sh init-schema.cjs generate-env.cjs start-content-os.cmd start-content-os.sh start-second-account.cmd start-second-account.sh IMAGE-IDS.txt IMAGE-SOURCES.txt > SHA256SUMS)
echo "Product image archive and lock manifest prepared"
