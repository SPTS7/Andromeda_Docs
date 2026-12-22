# 🌌 Andromeda Server Documentation

[![Proxmox VE](https://img.shields.io/badge/Proxmox_VE-9.3.1-E57000?logo=proxmox&logoColor=white)](https://www.proxmox.com/)
[![Kernel](https://img.shields.io/badge/Kernel-7.0.14--35--pve-black?logo=linux&logoColor=white)](https://kernel.org)
[![Containers](https://img.shields.io/badge/LXC_Containers-18_Active-10b981)]()
[![Disaster Recovery](https://img.shields.io/badge/Disaster_Recovery-Runbook-red)](docs/disaster-recovery.md)
[![Agent Guide](https://img.shields.io/badge/Agent_Rules-.agents-8b5cf6)](.agents)

Welcome to the central documentation and operational control center for the **Andromeda Proxmox Home Server** (Dell Precision 3630). This repository serves as the single source of truth for the server's hardware, containers, storage pools, network routing, and disaster recovery runbooks.

---

## 🚀 Quick Access

* 🖥️ [**Control Center Dashboard**](index.html): Interactive modular dashboard with dynamic architecture diagram and container inspector.
* 🚨 [**Disaster Recovery Runbook**](docs/disaster-recovery.md): Step-by-step restoration procedures for drive failures and container recovery.
* 🤖 [**AI Agent Instructions**](.agents): Operational rules and schemas for autonomous agents (Hermes, Ginius, etc.).

---

## 🛠️ System Overview

### Hardware & Hypervisor
* **Host:** Dell Precision 3630 Tower (`server`)
* **CPU:** Intel Core i7-8700K (6 Cores / 12 Threads @ 3.70GHz)
* **RAM:** 32 GB DDR4
* **OS:** Proxmox VE 9.3.1 (Kernel `7.0.14-35-pve`)

### Storage Strategy
| Drive | Model | Pool | Role & Mountpoint |
| :--- | :--- | :--- | :--- |
| **`nvme0n1`** (512GB) | Patriot M.2 P320 NVMe | `rpool` | **Fast Tier:** Host OS root (`/`), 18 LXC rootfs disks and the Home Assistant VM disks (`/rpool/data`), templates |
| **`sda`** (8.0TB) | Seagate ST8000NM000A HDD | `media-pool` | **Bulk + Backup Tier:** Media archive at `/mnt/media` (Jellyfin, Arr stack, qBittorrent) and backups at `/mnt/backups` (`local-backups`, hidden from containers) |
| **`sdb`** (1.0TB) | WDC WD10EARS HDD | `experiments` | **Experiments only:** test workspace at `/mnt/experiments` (retired from backups: old disk with SMART warnings) |

### Active Guests (18 LXC + 1 VM)
* **Media Stack:** `jellyfin` (103), `seerr` (101), `sonarr` (107), `radarr` (108), `bazarr` (106), `lidarr` (118)
* **Gateway & VPN:** `wireguard` (109) with isolated VPN routing for `qbittorrent` (110), `prowlarr` (105) and `flaresolverr` (113); `tailscale` (119) for private remote access
* **AI & Automation:** `hermesagent` (117), `n8n` (114)
* **Virtual Machine:** `homeassistant` (VM 104, Home Assistant OS, USB dongle passthrough)
* **Tools & Utilities:** `homepage` (102), `pulse` (116), `paperless-ngx` (112), `bentopdf` (111), `docker` (100)

---

## 📂 Repository Structure

```
Andromeda_Docs/
├── .agents                   # Operational instructions for AI agents
├── AGENTS.md                 # Markdown duplicate for GitHub / tool discovery
├── data/                     # Single Source of Truth (Pure Data Layer)
│   ├── system.json           # Host specs, CPU, RAM, Proxmox kernel, VMs
│   ├── containers.json       # Specifications & limits for all 18 LXCs
│   ├── storage.json          # Block devices, ZFS pools, datasets, mountpoints
│   ├── network.json          # Bridge interfaces & WireGuard gateway routing
│   └── topology.json         # Route map names, notes and route texts
├── js/                       # Modular Frontend Engine
│   ├── app.js                # State management and tab router
│   ├── routeMap.js           # Data-driven route map (web, VPN, tailnet)
│   └── components/           # Containers, Network, and Storage tab views
├── docs/
│   └── disaster-recovery.md  # Complete bare-metal & container recovery runbook
├── scripts/
│   ├── sync_from_pve.py      # Live server sync script for autonomous agents
│   └── generate_docs.py      # Static markdown generator
├── index.html                # Lightweight, clean dashboard entrypoint
└── README.md
```

---

## 💾 Backups & Scheduled Maintenance

Sundays, host time:

| Time | Job | Details |
| :--- | :--- | :--- |
| 01:30 | `sanoid` (timer) | Weekly ZFS snapshot of `rpool/data` (all guest disks), keeps 4. Fast rollback, not a backup |
| 02:00 | Proxmox job `weekly-all-guests` | `vzdump` of all CTs + VM 104 to `local-backups` (`/mnt/backups` on `sda`), snapshot mode, zstd, `keep-last=3,keep-weekly=4`. Scheduled by `pvescheduler`, results emailed via n8n |
| 03:00 | `backup-pve-host.sh` (root crontab) | Archives host config (`/etc/pve`, root crontab, `/usr/local` scripts, SSH, kernel/boot settings, package lists) to `/mnt/backups/host-config` (mode 600, keeps last 4) |
| 04:00 | `update-all-lxcs.sh` (root crontab) | Updates packages in all running containers except `117` and `100` (no internet by design), reboots those that need it. The app-level community update is skipped for the VPN gateway (CT 109), which only gets package updates. Logs in `/var/log/lxc-updates/` |

Every 30 minutes (any day): `vpn-watchdog.sh` (root crontab) checks the VPN tunnel and the kill switch on the gateway and that the routed containers exit through the VPN, and sends an email only when the state changes.

Backups live on `sda` (separate from the NVMe system disk) but share it with the media library, and there is no offsite copy. See the [Disaster Recovery Runbook](docs/disaster-recovery.md) for restores, alerts and the restore test.

---

## 🔄 Live Sync & Maintenance

To sync live changes from the Proxmox hypervisor into this repository:
```bash
python3 scripts/sync_from_pve.py
```
This updates `data/containers.json`, `data/storage.json`, and `data/system.json`. The web dashboard and topology diagram update automatically without modifying any HTML.
