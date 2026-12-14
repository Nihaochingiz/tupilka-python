#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")"
docker compose --profile online up --build -d --wait

ready() {
    curl -fsS --max-time 4 "$1/join" >/dev/null 2>&1 ||
        curl -fsS --max-time 5 --doh-url https://cloudflare-dns.com/dns-query "$1/join" >/dev/null 2>&1
}

for ((attempt=0; attempt<30; attempt++)); do
    tunnel=$(docker compose logs --no-color tunnel |
        sed -nE 's|.*(https://[a-z0-9-]+\.trycloudflare\.com).*|\1|p' | tail -n 1)
    if [[ -n $tunnel ]] && ready "$tunnel"; then
        local_address=$(docker compose port web 80)
        printf '\nВедущий: http://%s/online?tunnel=%s\n' "$local_address" "$tunnel"
        printf 'Создайте комнату и скопируйте приглашение для друзей.\n'
        printf 'Остановить туннель: docker compose stop tunnel\n'
        exit 0
    fi
    sleep 2
done

printf 'Публичный адрес недоступен. Проверьте docker compose logs tunnel.\n' >&2
exit 1
