#!/usr/bin/env bash
set -euo pipefail

if [[ -z ${WSL_DISTRO_NAME:-} ]] || ! command -v powershell.exe >/dev/null; then
    printf '%s\n' 'Запустите скрипт из Ubuntu в WSL на Windows.' >&2
    exit 1
fi

project_path=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
script_path=$(wslpath -w "$project_path/start-funnel.ps1")

exec powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$script_path" \
    -Distro "$WSL_DISTRO_NAME" -LinuxUser "$(id -un)" -ProjectPath "$project_path" "$@"
