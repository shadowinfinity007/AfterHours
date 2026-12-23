#!/bin/sh
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
binary="$here/afterhours-online"
if [ ! -x "$binary" ]; then binary="$here/target/release/afterhours-online"; fi
if [ ! -x "$binary" ]; then echo 'Build with cargo build --release --locked first.' >&2; exit 1; fi
folder=${1:-}
if [ -z "$folder" ]; then
    default="$HOME/Movies"
    if [ ! -d "$default" ]; then default="$here/web/Movies"; fi
    printf 'Movies folder (press Enter for %s) ' "$default"
    read -r folder || exit 1
    folder=${folder:-$default}
fi
case "$folder" in '~/'*) folder="$HOME/${folder#??}";; esac
if [ ! -d "$folder" ]; then echo 'Folder not found. Paste the full folder path without quotes.' >&2; exit 1; fi
if ! command -v ffmpeg >/dev/null || ! command -v ffprobe >/dev/null; then
    echo 'Limited mode. Install FFmpeg with ffprobe to enable frame previews, track extraction and conversion.'
fi
umask 077
exec "$binary" --movies "$folder"
