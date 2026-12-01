#!/bin/bash
# Run the app in this terminal (Ctrl-C to stop).
# Usage:  ./start.sh            -> prompts for a password
#         TS_PASSWORD=... ./start.sh
cd "$(dirname "$0")"
if [ -z "$TS_PASSWORD" ]; then
  read -r -s -p "Choose a password for the web app (blank = no password): " TS_PASSWORD
  echo
fi
export TS_PASSWORD
exec /usr/bin/env python3 server.py
