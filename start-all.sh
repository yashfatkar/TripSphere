#!/bin/bash
# Runs both services in one container. If either one stops, the container stops and the host restarts it.
(cd /srv/pricing && exec /srv/venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001 --no-access-log) &
(cd /app/apps/api && exec node dist/server.js) &
trap 'kill $(jobs -p) 2>/dev/null; wait' TERM INT
wait -n
status=$?
kill $(jobs -p) 2>/dev/null
wait
exit $status
