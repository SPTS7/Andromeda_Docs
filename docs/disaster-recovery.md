# 🚨 Andromeda Disaster Recovery & Bare-Metal Restoration Runbook

This runbook provides complete, tested procedures for restoring the **Andromeda Proxmox Server** in the event of hardware failure, OS corruption, or container destruction.

---

## 💽 Hardware & Storage Architecture Reference

| Device | Model / Specs | Capacity | Filesystem / Pool | Role & Mountpoint |
| :--- | :--- | :--- | :--- | :--- |
| **`nvme0n1`** | Patriot M.2 P320 NVMe | 512 GB | ZFS (`rpool`) | **System Root & Cache:** PVE OS (`/`), LXC rootfs disks (`/rpool/data`), Templates (`/var/lib/vz`) |
| **`sda`** | Seagate ST8000NM000A HDD | 7.3 TB | ZFS (`media-pool`) | **Media Bulk Pool + Backup Target:** media at `/mnt/media` (bind-mounted into Jellyfin, Arr stack, qBittorrent); dataset `media-pool/backups` at `/mnt/backups` (Proxmox storage `local-backups`, **not** visible to any container) |
| **`sdb`** | WDC WD10EARS HDD | 1.0 TB | ZFS (`experiments`) | **Experiments only (retired from backups):** test workspace at `/mnt/experiments`. The disk is ~11 years old with SMART pending/uncorrectable sectors, so it must not hold anything irreplaceable |

---

## 🛡️ Step 0: Ensure Backups Are Active on `sda`

Before a disaster happens, weekly backups of all containers and the Home Assistant VM (104) must be written to the `local-backups` storage on `sda`, and weekly ZFS snapshots must exist on the NVMe.

> **Known limit:** backups share the `sda` disk with the media library, and there is no offsite copy. If `sda` dies, the backups are lost with it (the live guests on the NVMe survive). Replace the disk and run a backup immediately (see Scenario 3).

### 1. Verify Storage Registration in Proxmox
```bash
cat /etc/pve/storage.cfg
```
Ensure the entry for `local-backups` exists (`is_mountpoint` stops Proxmox writing into an unmounted directory and filling the NVMe):
```ini
dir: local-backups
	path /mnt/backups
	content backup
	is_mountpoint yes
```
Recreate it with:
```bash
pvesm add dir local-backups --path /mnt/backups --content backup --is_mountpoint yes
```

### 2. Weekly Backup Job (Datacenter -> Backup)
Job id `weekly-all-guests`, scheduled by `pvescheduler` (there is **no** cron file for it; `/etc/cron.d/vzdump` is empty by design):

| Setting | Value |
| :--- | :--- |
| Schedule | Sunday 02:00 |
| Selection | All guests (18 CTs + VM 104) |
| Mode / compression | snapshot / zstd |
| Storage | `local-backups` |
| Retention | `keep-last=3,keep-weekly=4` |

Check it with `pvesh get /cluster/backup`. Recreate it with:
```bash
pvesh create /cluster/backup --id weekly-all-guests --enabled 1 --schedule "sun 02:00" \
  --storage local-backups --all 1 --mode snapshot --compress zstd \
  --prune-backups "keep-last=3,keep-weekly=4"
```
> A hand-written `/etc/cron.d/vzdump-weekly` was used before 2026-12-13. It had a syntax error (missing `root` user column), cron ignored it, and the Dec 6 and Dec 13 backups never ran. Do not go back to that approach.

### 3. Host Configuration Backup
`/usr/local/bin/backup-pve-host.sh` runs from root's crontab (Sunday 03:00) and writes `pve-host-backup-<date>.tar.gz` to `/mnt/backups/host-config` (mode 600 because it contains SSH keys), keeping the last 4. It refuses to run if `/mnt/backups` is not mounted. The archive contains:
- `/etc/pve`, network config, fstab, hosts, resolv.conf, `/etc/cron*`, **root's crontab** (`/var/spool/cron/crontabs`)
- `/usr/local/bin` and `/usr/local/sbin` (the backup and update scripts), `/root/*.sh`
- `/etc/ssh`, `/root/.ssh`, custom units in `/etc/systemd/system`
- boot and kernel settings (`/etc/kernel`, modprobe, udev, sysctl), APT sources, postfix, chrony, `/etc/zfs`, `/etc/sanoid`
- a `state/` folder with text snapshots: package lists, `zpool status`, `zfs list`, `lsblk`, enabled units, kernel cmdline

Root's crontab must define `PATH` (including `/usr/sbin`) or the `pct`-based scripts fail silently.

### 4. Weekly ZFS Snapshots (fast rollback, not a backup)
`sanoid` (config `/etc/sanoid/sanoid.conf`) snapshots `rpool/data` (all guest disks) every Sunday 01:30, keeping 4. Snapshots live on the same NVMe, so they only protect against bad updates and mistakes.
```bash
zfs list -t snapshot -r rpool/data | head
# Roll one container back (loses changes made after the snapshot):
pct stop <ID>
zfs rollback rpool/data/subvol-<ID>-disk-0@autosnap_<date>_weekly
pct start <ID>
```

### 5. Alerts
Every backup job result (success and failure) is emailed through n8n: Proxmox notification target `n8n-alerts` (webhook to `http://<n8n address>:5678/webhook/pve-backup`) with matcher `backup-alerts` (`type=vzdump`), feeding the n8n workflow "Proxmox backup alerts" (Webhook -> Send Email). **No email on a Sunday means the job did not run**, so check it. Test with `pvesh create /cluster/notifications/targets/n8n-alerts/test`.

### 6. Restore Test
Last tested 2026-12-13: CT 113 was restored from the newest backup to a spare ID, booted, matched the live container, and was destroyed. Repeat after major changes:
```bash
pct restore 999 <archive> --storage local-zfs --unique 1 --start 0
pct set 999 --net0 "$(pct config 999 | awk -F': ' '/^net0:/{print $2}'),link_down=1" --onboot 0
pct start 999   # check it, then:
pct stop 999 && pct destroy 999 --purge 1
```
`--unique 1` gives a new MAC, and `link_down=1` keeps the copy off the network so it cannot clash with the live IP.

---

## 🛑 Scenario 1: Total NVMe SSD (`nvme0n1`) Failure

If the primary NVMe SSD dies completely, the Proxmox host OS and LXC container root disks are lost. Because the 8TB drive (`sda`, which holds the media and the backups) and the 1TB experiments drive (`sdb`) are physically separate disks, all media and backup archives are safe.

### Phase 1: Fresh Proxmox Base Installation
1. Physically replace the defective NVMe drive with a new 512GB+ SSD.
2. Boot from a Proxmox VE 9.x USB installer.
3. During the installation target disk prompt:
   - Select the new NVMe drive.
   - Filesystem: **ZFS (RAID0)**.
   - Hostname: `server`
   - IP, gateway and DNS: same as before. The addresses are kept in the private admin notes, not here.
4. Complete installation and reboot into the new PVE host.

### Phase 2: Re-import Existing ZFS Pools
Both `sda` and `sdb` remain intact. Tell the fresh Proxmox OS to mount them:
```bash
# Force-import surviving pools
zpool import -f media-pool
zpool import -f experiments

# Verify pools and mountpoints are active
zfs list
```
*Verification:*
* `/mnt/media` is active and contains the media library.
* `/mnt/backups` is active and contains the container backup dumps (`dump/`) and host config archives (`host-config/`).

### Phase 3: Register Storage in Proxmox
Register the backup directory:
```bash
pvesm add dir local-backups --path /mnt/backups --content backup --is_mountpoint yes
```

### Phase 4: Batch-Restore All Guests
Up to three archives per guest are kept, so restore only the **newest** archive of each VMID. Restore the 18 LXC containers to the fresh NVMe `local-zfs` pool with `pct restore`, then the Home Assistant VM with `qmrestore`:

```bash
BACKUP_DIR="/mnt/backups/dump"

# Containers: newest archive per VMID
for VMID in 100 101 102 103 105 106 107 108 109 110 111 112 113 114 116 117 118 119; do
    archive=$(ls -t "$BACKUP_DIR"/vzdump-lxc-${VMID}-*.tar.zst 2>/dev/null | head -n 1)
    [ -n "$archive" ] || { echo "!!! No backup found for CT $VMID"; continue; }
    echo ">>> Restoring CT $VMID from $archive..."
    pct restore "$VMID" "$archive" --storage local-zfs
done

# Home Assistant VM (104)
vm_archive=$(ls -t "$BACKUP_DIR"/vzdump-qemu-104-*.vma.zst | head -n 1)
qmrestore "$vm_archive" 104 --storage local-zfs
```

### Phase 4b: Restore Host Configuration
Extract the newest host archive somewhere safe and copy items back selectively. **Do not extract over `/etc/pve`** (it is a live cluster filesystem; guest configs come back through `pct restore`/`qmrestore`):
```bash
mkdir -p /root/restore-host
tar -xzf "$(ls -t /mnt/backups/host-config/pve-host-backup-*.tar.gz | head -1)" -C /root/restore-host
cd /root/restore-host
crontab var/spool/cron/crontabs/root            # Sunday jobs (host backup, LXC updates)
cp -a usr/local/bin/* /usr/local/bin/; cp -a usr/local/sbin/* /usr/local/sbin/
cp -a etc/ssh/. /etc/ssh/; cp -a root/.ssh/. /root/.ssh/     # keeps the server's SSH identity and your keys
cp -a etc/sanoid /etc/                          # then: apt install sanoid
cp etc/pve/jobs.cfg etc/pve/user.cfg /etc/pve/ 2>/dev/null  # backup job and users
cp -a etc/systemd/system/cpu-epp.service etc/systemd/system/zfs-txg-timeout.service etc/systemd/system/powertop.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now cpu-epp.service zfs-txg-timeout.service powertop.service   # power and SSD-wear tuning
diff etc/fstab /etc/fstab                       # review by hand; do not blindly overwrite (see below)
cat state/dpkg-selections.txt | head           # package list for reference; kernel args in state/kernel-cmdline.txt
```
Re-create the notification target and matcher (Step 0, section 5) if `/etc/pve/notifications.cfg` is missing.

**Host tuning that is not in the archive.** These settings were added after the archive layout was fixed. Re-apply them by hand after a rebuild:
- `zfs set atime=off rpool`: a fresh pool defaults to `on`, which turns every read into a metadata write on the SSD.
- `/etc/lvm/lvm.conf`: add `"r|/dev/sd.*|"` to `global_filter` in the `devices` section. The host uses no LVM, and without the filter the LVM scans behind Proxmox's disk list read the HDDs and keep them awake.
- `/etc/hdparm.conf`: spin-down timers for the HDDs (`spindown_time = 242` is about 1 hour for `sda`, `120` is 10 minutes for `sdb`). Apply with `hdparm -S <value> /dev/sdX` or by rebooting.
- `/etc/systemd/journald.conf.d/size.conf` with `SystemMaxUse=200M` to cap the journal.
- `/etc/fstab` must **not** contain an ext4 line for `/mnt/media`. The media is the ZFS pool `media-pool`, which ZFS mounts itself, and a stale line makes every boot wait 90 seconds for a disk that does not exist.
- Services that are intentionally disabled: `ksmtuned`, `multipathd`, `rpcbind`, `nfs-blkmap`.

### Phase 5: Re-link Device Passthrough for Jellyfin & Home Assistant
If Jellyfin (CT 103) requires Intel GPU transcoding, re-verify its `/etc/pve/lxc/<ID>.conf` lines. Also confirm the USB serial dongle (`usb0: host=10c4:ea60`) is still attached to VM 104 (`qm config 104`):
```ini
# CT 103 (Jellyfin)
lxc.cgroup2.devices.allow: c 226:* rwm
lxc.mount.entry: /dev/dri renderD128 none bind,optional,create=file

# CT 103 also binds /dev/dri/card0 and /dev/net/tun (Tailscale)
```

### Phase 6: Start All Services
```bash
pct start 109 # WireGuard VPN Gateway must start first!
sleep 5
pct exec 109 -- iptables -S FORWARD | grep -c '! -o wg0 -j DROP'   # kill switch: expect 6 rules (restored with the container); 0 means the VPN clients could leak if the tunnel drops
pct start 100 101 102 103 105 106 107 108 110 111 112 113 114 116 117 118 119
qm start 104 # Home Assistant
```

---

## ⚠️ Scenario 2: Single Container Corruption or Hack

If a container breaks or becomes corrupted, restore it without affecting other containers or the host (for a bad update, a ZFS snapshot rollback in Step 0 section 4 is faster):

```bash
# 1. Stop and destroy the corrupted container (example: CT 108 Radarr)
pct stop 108
pct destroy 108

# 2. Restore the latest backup from /mnt/backups
LATEST_BACKUP=$(ls -t /mnt/backups/dump/vzdump-lxc-108-*.tar.zst | head -n 1)
pct restore 108 "$LATEST_BACKUP" --storage local-zfs

# 3. Start the restored container
pct start 108
```

---

## 💥 Scenario 3: `sda` Failure (media + backups lost)

The live guests on the NVMe keep running, but the media library and every backup are gone.
1. Replace the disk, recreate the pool (`zpool create media-pool /dev/sdX`) and the datasets, and mount `media-pool` at `/mnt/media` and `media-pool/backups` at `/mnt/backups` (use `recordsize=1M`, `atime=off`).
2. Re-register `local-backups` (Step 0 section 1) and run the backup job once by hand immediately.
3. Media is replaceable: the Arr stack can re-download the library. Only the Arr/Jellyfin settings (inside the container backups) are irreplaceable.
4. Consider a second backup disk or an offsite copy. Neither exists today.

---

## ⚡ Option B: Setting Up a True Real-Time Mirror Partition on `sdb` (not recommended)

> `sdb` is ~11 years old with SMART pending/uncorrectable sectors. Do not rely on it as a boot mirror unless it is replaced first.

If you want the 1TB disk (`sdb`) to maintain an active, bootable hardware mirror of the NVMe SSD:

### 1. Partition Layout Strategy
1. The NVMe SSD (`nvme0n1`) is 512 GB (476.9 GiB).
2. Repartition `sdb` (1 TB) into two partitions:
   - `sdb1` (476.9 GiB): Mirror partition matching `nvme0n1p3`.
   - `sdb2` (~450 GiB): ZFS pool for bulk experiments and testing.
3. Attach `sdb1` as a mirror vdev to `rpool`:
   ```bash
   zpool attach rpool nvme-nvme...-part3 /dev/sdb1
   ```
4. Copy the EFI boot partition (`nvme0n1p2`) to `sdb` and register it with `proxmox-boot-tool`:
   ```bash
   proxmox-boot-tool format /dev/sdb1 --force
   proxmox-boot-tool init /dev/sdb1
   ```
*Result:* If the NVMe SSD fails, you can select the 1TB disk in BIOS/UEFI boot options and boot immediately into Proxmox with zero data loss.
