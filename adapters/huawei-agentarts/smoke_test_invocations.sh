#!/usr/bin/env bash
set -euo pipefail

base_url="${1:-http://127.0.0.1:8080}"
base_url="${base_url%/}"
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
python_bin="${PYTHON_BIN:-python3}"

request_json="$("$python_bin" -c '
import json, sys
with open(sys.argv[1], encoding="utf-8") as source:
    case = json.load(source)["cases"][0]
print(json.dumps(case["request"]))
' "$repo_root/datasets/cases_index.json")"

curl --fail --silent --show-error --max-time 10 "$base_url/ping" |
    "$python_bin" -c '
import json, sys
ping = json.load(sys.stdin)
status = ping.get("status")
if status not in {"Healthy", "HealthyBusy"}:
    sys.exit(f"Unexpected AgentArts health status: {ping}")
print(f"GET /ping: {status}")
'

curl --fail --silent --show-error --max-time 60 \
    --header 'Content-Type: application/json' --data-binary "$request_json" \
    "$base_url/invocations" |
    "$python_bin" -c '
import json, sys
response = json.load(sys.stdin)
request = json.loads(sys.argv[1])
schema = json.load(open(sys.argv[2], encoding="utf-8"))
required = schema["$defs"]["AuditResponse"]["required"]
missing = set(required) - response.keys()
if missing:
    sys.exit(f"Missing AuditResponse fields: {sorted(missing)}")
for key in ("case_id", "rule_version"):
    if response[key] != request[key]:
        sys.exit(f"Unexpected {key}: {response[key]}")
if response["overall_verdict"] != "REJECT" or not response["rule_results"]:
    sys.exit(f"Unexpected audit verdict or empty findings: {response}")
print("POST /invocations: {case_id} {rule_version} {overall_verdict}".format(**response))
' "$request_json" "$repo_root/contracts/audit_schema.json"
