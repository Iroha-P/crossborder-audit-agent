#!/bin/bash
# Build a fresh, local O2 evaluation from an explicitly supplied teaching archive.
set -euo pipefail
archive="${1:?Usage: bash benchmarks/o2/reproduce.sh /absolute/path/to/o2.zip}"
[[ -f "$archive" ]] || { echo 'Archive not found.' >&2; exit 1; }
archive="$(cd "$(dirname "$archive")" && pwd)/$(basename "$archive")"
cd "$(dirname "$0")"
if [[ -e local ]]; then
  echo 'Existing local directory preserved. Run this in a fresh clone.' >&2
  exit 1
fi
python3 prepare.py "$archive"
python3 -B -m unittest -q
swiftc scan.swift -o local/scan
swiftc zoom.swift -o local/zoom
local/scan local/data/03_公开开发集/inputs local/original-ocr.json
cp local/original-ocr.json local/ocr.json
python3 -B evaluate.py
cp local/summary.json local/baseline.json
cp local/predictions.json local/original-predictions.json
local/zoom local/data/03_公开开发集/inputs local/original-ocr.json local/ocr.json
python3 -B evaluate.py
python3 -B regression.py
