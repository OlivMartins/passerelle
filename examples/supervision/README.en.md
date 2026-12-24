# Monitoring physical machines and VMs

[Version française](README.md)

Sixteen Kibana dashboards for SREs, 140 panels: CPU, memory, disk, load, network, processes. And the same ones drawn by Passerelle with ClickHouse behind. A made-up fleet of sixteen hosts, failures included, lets you try everything without plugging anything in.

| In Kibana, on Elasticsearch | In Passerelle, on ClickHouse |
|---|---|
| ![Fleet overview in Kibana 9.5](../../docs/assets/supervision-kibana.jpg) | ![The same one, rendered by Passerelle](../../docs/assets/supervision-clickhouse.jpg) |

## Try it

With ClickHouse alone:

```bash
node examples/supervision/parc.mjs --clickhouse=http://localhost:8123
passerelle verify dashboards examples/supervision/tableaux.en.ndjson --lang en \
  --config examples/supervision/passerelle.yaml --no-es --last 24h --lag 0m --out rendering/
```

Open the `.html` file written to `rendering/`. Careful: `parc.mjs` creates the table `metrics.systeme` and **empties** it before filling it.

With Elasticsearch and Kibana as well:

```bash
node examples/supervision/parc.mjs --elasticsearch=http://localhost:9200
```

Then, in Kibana 8.19 or 9: Stack Management › Saved Objects › Import, and `tableaux.en.ndjson`. Start with “SRE · Fleet overview”. Without `--no-es`, `verify` then compares every panel on both sides.

## The dashboards

| Dashboard | The question it answers |
|---|---|
| Fleet overview | What is alerting, and on which host? |
| USE method | Which resource is used, saturated, in error? |
| Host details | What is going on with this host? |
| CPU | Who uses it, and for what: computing, waiting for the disk, stolen time, a single pegged core? |
| Memory and swap | Who is running out? Does a process leak? |
| Load average | Are processes waiting, and is the disk to blame? |
| Storage: space and inodes | Which partition is filling up? Are there inodes left? |
| Storage: disk I/O | Which disk is saturated, with what latency? |
| Network and connections | Are packets dropped? Do connections stay open? |
| Processes | Which ones are hungry, zombies, close to their file limit? |
| Virtual machines | Does a neighbour steal CPU? Which VM is too large? |
| Physical machines | Is a RAID array degraded? |
| Availability and silent agents | Which host stopped reporting? Which one rebooted? |
| Plan ahead: capacity over 14 days | How many days until this disk is full? |
| Today against yesterday | What changed since the release? |
| Time spent above thresholds | A lone spike, or a real problem? |

The failures of the made-up fleet, to check that each dashboard shows them: a backup that saturates the disk of `db-phy-01`, a memory leak on `app-vm-02`, stolen time on the VMs of `hv-par-02`, builds that take all of `ci-vm-01` and use up its inodes, a disk of `sto-phy-01` being rebuilt, `web-vm-04` silent, `app-vm-03` rebooted, packets dropped on `cache-vm-01`.

## With your own hosts

The fields are those of the **System** and **Linux** integrations of Elastic Agent, and those of Metricbeat (`system` and `linux` modules). Three settings:

- **Metricbeat**: in Kibana, the data view “Host monitoring” targets `metrics-system.*,metrics-linux.*`. Replace that pattern with `metricbeat-*`, and do the same in `passerelle.yaml`.
- **Physical, virtual, role**: no agent knows. Add three labels to its configuration; without them, the “Virtual machines” and “Physical machines” dashboards stay almost empty.

  ```yaml
  processors:
    - add_labels:
        labels: { machine: vm, hypervisor: hv-par-01, role: web }   # machine: physical or vm
  ```

- **Metricsets**: in Metricbeat, enable `core`, `diskio` and `raid`; the others are on by default. In Elastic Agent, check them in the System integration; `raid` comes from the Linux integration.

To write these metrics to ClickHouse, `vector.yaml` receives Metricbeat and fills `metrics.systeme`.

## The files

| File | Role |
|---|---|
| `tableaux.ndjson`, `tableaux.en.ndjson` | The Kibana export, in French and in English. Built by `scripts/supervision.mjs` |
| `table.sql` | The ClickHouse table. Its sorting key is the one recommended by `passerelle schema ddl --queries tableaux.ndjson` |
| `passerelle.yaml` | The Passerelle configuration for this table |
| `vector.yaml` | The collection: Metricbeat, Vector, ClickHouse |
| `parc.mjs` | The made-up fleet |
| `modele-elasticsearch.json` | The index template of the made-up fleet |

## Good to know

- `npm run test:supervision` replays everything. In CI, every panel is compared between Elasticsearch and ClickHouse, and every query with the one Kibana sends, on 8.19 and 9.5.
- Only the made-up fleet has been tried, no real hosts. The `vector.yaml` chain was run with its samples, without Metricbeat.
- The thresholds (CPU 70 and 90%, memory 80 and 92%, disk 80 and 90%…) are a starting point: change them in each panel, or all at once in `scripts/supervision.mjs`.
- A silent host keeps a grey tile in Passerelle. Kibana paints it green, with “N/A”: trust the “Availability” dashboard.
