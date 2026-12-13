#!/bin/sh
set -eu
list() { temporal operator search-attribute list --namespace default --address temporal:7233; }
for attr in organizationId postId; do
  rows="$(list)"
  if printf '%s\n' "$rows" | grep -w "$attr" >/dev/null; then
    printf '%s\n' "$rows" | grep -w "$attr" | grep -i text >/dev/null || { echo "Wrong search attribute type"; exit 1; }
  else
    temporal operator search-attribute create --namespace default --address temporal:7233 --name "$attr" --type Text
  fi
done
for attr in organizationId postId; do
  list | grep -w "$attr" | grep -i text >/dev/null
done
echo 'Temporal search attributes verified'
