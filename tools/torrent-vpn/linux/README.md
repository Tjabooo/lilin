# Torrent VPN (Linux)

The Linux side of [tools/torrent-vpn](../README.md): qBittorrent, and only qBittorrent (plus Lilin's
Play now helper, playhead, which copies qBittorrent's binding), goes out through a WireGuard tunnel.
Everything else on the machine keeps the normal connection.

## How it works

| Layer | What it does |
| --- | --- |
| Split tunnel | A `wg-quick` interface with its own routing table (`Table = 51820`) and a rule that sends only the tunnel address's traffic there (`PostUp = ip rule add from <tunnel address> table 51820 priority 100`). Allowed IPs `0.0.0.0/1, 128.0.0.0/1`. |
| Kill switch | qBittorrent is bound to the tunnel interface (Advanced → Network interface). Its sockets carry `SO_BINDTODEVICE`, so with the tunnel down nothing can leave. The qBittorrent unit has `BindsTo=wg-quick@<name>.service`, so it stops with the tunnel. |
| Watchdog | `torrent-vpn-watchdog.timer`, root, every minute. Starts the tunnel (and qBittorrent) when they're down and puts the routing rule back. When the handshake goes stale it re-sends the endpoint; after two tries it moves to another server. It checks qBittorrent's binding and public address and every socket qBittorrent and playhead own: a connection outside the tunnel stops every torrent and kills playhead. Every 10 minutes it checks the exit IP through the tunnel. |
| Server choice | Every 10 minutes it reads AirVPN's status API (`loadUrl`). It moves off a crowded server (under `minFreeMbit`, default 3000, free, with a server in the list that has `moveMarginMbit`, default 2000, more) to the first server in list order with room, else the freest. The list is in order of preference: when the tunnel is on a later server (after a failover, or a move by hand) and an earlier one has room again (`minFreeMbit` + `moveMarginMbit` free, and it hasn't stopped answering in the last six hours), it goes back to that one. The move has to be wanted on two checks in a row, at least 30 minutes after the last switch. It waits up to 20 minutes while a Play now download has connections. |

Server switches rewrite the `[Peer]` of `/etc/wireguard/<name>.conf` and apply it live with
`wg syncconf`: the interface stays up and qBittorrent keeps its binding. The old peer is removed
first. AirVPN servers share one public key, so a peer that is only updated keeps its session and
roams back to the old server.

## Install

```sh
sudo ./install.sh
# servers: the Windows watchdog's config.json, or WireGuard .conf files from the provider
sudo torrent-vpn init --windows-config /path/to/TorrentVpn/config.json \
  --env /path/to/lilin/.env --qbit-unit qbittorrent-nox@USER.service
sudo systemctl enable --now torrent-vpn-watchdog.timer
```

`init` reads the tunnel address, table and current server from `/etc/wireguard/wg-torrent.conf`
(`--name` for another interface). qBittorrent's WebUI login comes from Lilin's `.env` (`QBIT_URL`,
`QBIT_USER`, `QBIT_PASS`). Config and state live in `/var/lib/torrent-vpn` (root only). `status.json`
is readable by everyone: point Lilin at it with
`TORRENT_VPN_STATUS=/var/lib/torrent-vpn/status.json`.

## Use

```sh
sudo torrent-vpn servers          # every server, * = current, free bandwidth and load
sudo torrent-vpn switch Segin     # move by name (regex, must match one)
sudo torrent-vpn watchdog         # one pass, prints the status
journalctl -u torrent-vpn-watchdog   # what it did (switches, drops, leaks)
```

## After a leak alarm

A connection outside the tunnel stops every torrent. Once two passes in a row are fine again (tunnel, sockets and
exit IP), the watchdog starts the ones it stopped; torrents that were already stopped stay that way. After three
restarts in six hours it leaves them stopped and says so in the status, since an alarm that keeps coming back
needs a look.
