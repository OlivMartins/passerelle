
E=http://127.0.0.1:9200
j() { curl -s -H 'content-type: application/json' -X "$1" "$E$2" -d "$3"; echo; }
j PUT /sonde '{"mappings":{"properties":{"@timestamp":{"type":"date"},"k":{"type":"keyword"},"n":{"type":"long"},"d":{"type":"date"},"ip":{"type":"ip"}}}}'
curl -s -H 'content-type: application/x-ndjson' -X POST "$E/sonde/_bulk?refresh" --data-binary $'{"index":{}}\n{"@timestamp":"2026-05-01T00:00:00Z","k":"a","n":1,"d":"2026-02-01"}\n{"index":{}}\n{"@timestamp":"2026-05-02T00:00:00Z","k":"b","n":2}\n{"index":{}}\n{"@timestamp":"2026-05-03T00:00:00Z","k":"a","n":3,"d":"2026-03-01"}\n' >/dev/null
q() { echo "?? $1"; j POST /_query "$(python3 -c 'import json,sys;print(json.dumps({"query":sys.argv[1]}))' "$1")"; }
q 'FROM sonde | STATS e = SUM(n), h = SUM(n) WHERE k == "z" BY k | EVAL h = COALESCE(h, 0), c = e - h | KEEP k, e, h, c'
q 'FROM sonde | STATS e = SUM(n), h = SUM(n) WHERE k == "z" BY k | EVAL h = COALESCE(h, 0) | EVAL c = e - h | KEEP k, e, h, c'
q 'ROW h = null::long, e = 5 | EVAL h = COALESCE(h, 0), c = e - h'
q 'FROM sonde | STATS c = COUNT(*) BY y = BUCKET(d, 1 year)'
q 'FROM sonde | STATS c = COUNT(*) BY y = DATE_TRUNC(1 year, d)'
q 'FROM sonde | STATS l = LAST(d, @timestamp) BY k'
