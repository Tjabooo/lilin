#!/bin/sh
# Installs the Linux torrent VPN watchdog (run as root): the script, a once-a-minute systemd timer,
# and /var/lib/torrent-vpn for its config and status. Run `torrent-vpn init ...` once afterwards.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
install -D -m 0755 "$here/torrent-vpn.mjs" /usr/local/lib/torrent-vpn/torrent-vpn.mjs
ln -sf /usr/local/lib/torrent-vpn/torrent-vpn.mjs /usr/local/bin/torrent-vpn
install -d -m 0755 /var/lib/torrent-vpn
cat > /etc/systemd/system/torrent-vpn-watchdog.service <<UNIT
[Unit]
Description=Torrent VPN watchdog (one pass)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=$(command -v node) /usr/local/lib/torrent-vpn/torrent-vpn.mjs watchdog --quiet
TimeoutStartSec=120
UNIT
cat > /etc/systemd/system/torrent-vpn-watchdog.timer <<UNIT
[Unit]
Description=Torrent VPN watchdog every minute

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
AccuracySec=10s

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
if [ -f /var/lib/torrent-vpn/config.json ]; then
  systemctl enable --now torrent-vpn-watchdog.timer
  echo "installed; watchdog timer on"
else
  echo "installed; now run: torrent-vpn init --windows-config FILE | server.conf ..., then systemctl enable --now torrent-vpn-watchdog.timer"
fi
