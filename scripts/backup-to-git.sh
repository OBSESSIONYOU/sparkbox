#!/usr/bin/env bash
# Retired: the legacy uploader committed unencrypted D1 database exports.
set -euo pipefail
printf '%s\n' '[backup] Legacy plaintext SQL uploads are disabled. Use the existing local encrypted backup.' >&2
exit 1
