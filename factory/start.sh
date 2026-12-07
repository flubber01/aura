#!/usr/bin/env bash
# CREEDSTREETSTUDIO47 · Server-Start (setzt System-CA für Node-Netzwerk-Calls)
# Startet AURA 2.0 auf 0.0.0.0:8787 — auch hinter TLS-Proxys/Corporate-Netzen.
cd "$(dirname "$0")"
if [ -z "$NODE_EXTRA_CA_CERTS" ] && [ -f /etc/ssl/certs/ca-certificates.crt ]; then
  export NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt
fi
exec node server.js
