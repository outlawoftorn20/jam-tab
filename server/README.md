# Jam Tab server (optional helper)

The Android/web app never needs this. It adds: library backup (versioned), audio->tab transcription, stem separation,
text->alphaTex conversion (LLM), and an optional LAN web player. Pure Python stdlib, no dependencies.

## Run (no Docker, for a quick test)
    python jamtab_server.py token add mark --role admin     # prints the token once
    python jamtab_server.py serve --bind 192.168.1.10 --port 8443 --cert server.crt --key server.key
    JAMTAB_WEB=../web python jamtab_server.py serve ...      # also serve the web player at /app/?token=...

In the app: Settings -> Admin: server settings -> URL + token. Family members get their own token and never see the
address or token (settings are behind an admin PIN).

## Security model (see CLAUDE.md "Chimera service security")
1. Deny by default: every request needs a bearer token (stored hashed); unknown/revoked => bare 403, no detail.
2. Failed-auth lockout (8 failures -> 5 min), per-IP rate limit, per-user job and storage quotas, upload size caps.
3. Narrow API only: no shell, no file browsing. Per-user folders. Backups must be zips. Audio extension allow-list.
4. Engines run as subprocesses with a timeout and a minimal environment. Run the whole service in the container in
   docker-compose.yml (non-root, read-only rootfs, no caps, internal network, resource limits). For real isolation run
   the engine workers on a separate machine/VM that holds nothing private.
5. Mutual TLS: `--client-ca ca.crt` requires a client certificate signed by your private CA. Android WebView cannot
   present Keystore client certs to fetch(), so for phones use per-device tokens + TLS (install your CA on the phone);
   use mTLS at the reverse proxy for browsers/PCs.
6. Logs: data/access.log (JSON lines) with every request and every unknown-credential attempt. Alert on
   `unknown-credential` events (e.g. a cron job tailing the log).
7. Firewall: allow the port only from the family devices' reserved IPs; keep it off router port-forwarding/UPnP; consider a VLAN.

## Not included
- The AI engines themselves. Set TRANSCRIBE_CMD / STEMS_CMD / TEXT2TEX_CMD to commands taking `{in}` and `{out}`.
  Own audio only; never feed YouTube audio to them.
- Reverse proxy config: publish only this one route, separate from the Gateway; do not reuse the Gateway's credentials.
