# 🤖 AI Agent Guidelines: Andromeda Documentation Repository

> **Target Audience:** Autonomous personal agents (Hermes, Ginius, Antigravity, Claude, Copilot, etc.) maintaining the Andromeda Server documentation.

---

## 🎯 Repository Purpose & Mission
This repository is the **single source of truth** and **Control Center Dashboard** for the **Andromeda Proxmox VE Server** (Dell Precision 3630). 

It is structured as a **data-driven system**:
* The dashboard (`index.html`) is a static presentation layer.
* The SVG topology diagram (`js/routeMap.js`) is dynamically generated from JSON.
* **All state lives in `data/*.json`**.

---

## 🚨 Golden Rules for Agents

1. **NEVER modify `index.html` or JavaScript files to update infrastructure data.**
   * If a container is added, removed, or changed, edit `data/containers.json` and `data/topology.json`.
   * If storage or network changes, edit `data/storage.json` or `data/network.json`.
   * The UI and topology diagram automatically adapt to changes in the data layer.

2. **NEVER re-introduce fake or simulated telemetry.**
   * Do not add random number generators (`Math.random()`), polling intervals for fake CPU loads, or mock telemetry toggles.
   * Display only verified host limits, real container allocations, or real sensor readings.

3. **Maintain Disaster Recovery Integrity:**
   * Any change to ZFS pools, disk layouts, or backup destinations must be reflected in `docs/disaster-recovery.md`.

4. **NEVER add network addresses.**
   * This repository is public. IP addresses, gateways and subnets belong in the private admin notes.

---

## 📂 Data Layer File Directory

| File | Purpose | When to Update |
| :--- | :--- | :--- |
| **`data/containers.json`** | Specifications for all LXC containers (CPU, RAM, Disk, route, tags, descriptions) | When a container is created, resized, rerouted, or removed |
| **`data/topology.json`** | Names, notes and route explanations of the dashboard route map | When adding a service to the diagram or changing traffic routes |
| **`data/storage.json`** | Disks (`nvme0n1`, `sda`, `sdb`), ZFS pools (`rpool`, `media-pool`, `experiments`), datasets | When adding drives, datasets, or reallocating storage |
| **`data/network.json`** | Bridge settings (`vmbr0`) and WireGuard VPN routing policies | When network gateways or VPN routing rules change |
| **`data/system.json`** | Proxmox VE version, kernel release, uptime, and CPU/RAM specs | When upgrading PVE, kernel, or server hardware |

---

## ⚡ How to Add or Update a Service (Agent Recipe)

To add a new container (e.g. `ct-name` with ID `119`):

### Step 1: Add to `data/containers.json`
```json
"ct-name": {
  "id": "119",
  "name": "ct-name",
  "status": "running",
  "bridge": "vmbr0",
  "route": "web",
  "cpu": 2,
  "ram": "2.00 GiB",
  "ramVal": 2,
  "disk": "8.00 GiB",
  "diskVal": 8,
  "desc": "Short description of the service and its purpose.",
  "tags": ["category", "tool"],
  "color": "#3b82f6",
  "docLink": "https://service-url.org",
  "scriptLink": "https://community-scripts.org/"
}
```

### Step 2: Name it in `data/topology.json`
The route map on the dashboard places the container by itself, from its `route` in `containers.json`:
* `vpn`: on the WireGuard line;
* `isolated`: no way out to the web;
* `web`: on the line that goes straight to the web.

A mount that starts with `/mnt/media` marks it as a user of the media disk. Add a readable name and a note of one or two words under `services` (the order there is the order on the map):
```json
"ct-name": { "label": "Readable Name", "note": "what it does" }
```
The texts under `routes` explain each route button. Update them when the routing itself changes.

---

## 🔄 Automated Live Server Sync

When running directly on the Proxmox host or executing remote agent commands:
```bash
python3 scripts/sync_from_pve.py
```
This script automatically queries:
* `pct list` and `/etc/pve/lxc/*.conf` -> updates `data/containers.json`
* `zfs list` and `zpool status` -> updates `data/storage.json`
* `pveversion` and `uname -r` -> updates `data/system.json`

Always validate JSON syntax after edits:
```bash
python3 -m json.tool data/containers.json > /dev/null
```
