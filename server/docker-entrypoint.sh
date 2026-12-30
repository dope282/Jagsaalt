#!/bin/sh
# NAS-ийн хавтас өөр UID-тай байж болох тул /data-г node хэрэглэгчид өгөөд эрхээ бууруулж ажиллуулна
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p /data/uploads
  chown -R node:node /data
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
