#!/bin/sh
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
if ! command -v ssh >/dev/null 2>&1; then
  echo 'OpenSSH client missing. On Void Linux install openssh, then retry.' >&2
  exit 1
fi
echo 'Online mode opens a temporary guest-only link via localhost.run.'
echo 'The provider terminates HTTPS and can see relayed traffic. Share invites privately.'
echo 'Ctrl+C closes the tunnel and ends all rooms.'
export AFTERHOURS_ONLINE=1
exec sh "$here/start.sh" "$@"
