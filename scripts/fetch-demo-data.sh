#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

download() {
  local target=$1 url=$2
  mkdir -p "$(dirname "$target")"
  if [[ -s "$target" ]]; then
    printf 'Keeping %s\n' "$target"
    return
  fi
  printf 'Downloading %s\n' "$target"
  curl --fail --location --silent --show-error --retry 2 --max-time 180 \
    --output "$target.partial" "$url"
  mv "$target.partial" "$target"
}

download data/raw/hpo/hp.json https://purl.obolibrary.org/obo/hp.json
download data/raw/hpo/phenotype.hpoa https://purl.obolibrary.org/obo/hp/hpoa/phenotype.hpoa
for product in en_product1 en_product4 en_product9_prev en_product9_ages; do
  download "data/raw/orphadata/$product.xml" "https://www.orphadata.com/data/xml/$product.xml"
done
if [[ ${1:-} == --published-cases ]]; then
  download data/raw/phenopackets/all_phenopackets.zip \
    https://github.com/monarch-initiative/phenopacket-store/releases/latest/download/all_phenopackets.zip
fi
npm -w server run sync:knowledge
