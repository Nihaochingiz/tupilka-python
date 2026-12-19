param(
    [string]$Distro = 'Ubuntu',
    [string]$LinuxUser = 'gaijin',
    [string]$ProjectPath = '/home/gaijin/projects/tupilka',
    [ValidateSet('443', '8443', '10000')]
    [string]$FunnelPort = '443'
)

$ErrorActionPreference = 'Stop'
$tailscale = Get-Command tailscale.exe -CommandType Application -ErrorAction SilentlyContinue
if ($tailscale) {
    $tailscalePath = $tailscale.Source
} else {
    $tailscalePath = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
    if (-not (Test-Path -LiteralPath $tailscalePath)) {
        throw 'Установите Tailscale для Windows, войдите в аккаунт и запустите скрипт снова.'
    }
}

$wslArgs = @('-d', $Distro, '-u', $LinuxUser, '--cd', $ProjectPath, '--')
& wsl.exe @wslArgs docker compose --profile online build api web public-web
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать Tupilka.' }
& wsl.exe @wslArgs docker compose --profile online up --no-build -d --wait api web public-web
if ($LASTEXITCODE -ne 0) { throw 'Не удалось запустить Tupilka. Проверьте Docker Desktop и интеграцию с WSL.' }

function Get-LocalPort([string]$Service) {
    $binding = & wsl.exe @wslArgs docker compose port $Service 80
    if ($LASTEXITCODE -ne 0) { throw "Не удалось определить локальный порт сервиса $Service." }
    $match = [regex]::Match(($binding -join [char]10).Trim(), '^127\.0\.0\.1:(\d+)$')
    if (-not $match.Success) { throw "Сервис $Service должен слушать на 127.0.0.1." }
    return $match.Groups[1].Value
}

$hostPort = Get-LocalPort 'web'
$guestPort = Get-LocalPort 'public-web'

Write-Host 'Запускаем Tailscale Funnel. При первом запуске подтвердите включение Funnel по ссылке из Tailscale.'
& $tailscalePath funnel --bg "--https=$FunnelPort" $guestPort | Tee-Object -Variable funnelOutput | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Funnel не запустился. Проверьте вход в Tailscale и разрешение Funnel.' }

$publicUrl = [regex]::Match(($funnelOutput -join [char]10), 'https://(?:[a-z0-9-]+\.)+ts\.net(?::(?:443|8443|10000))?(?=/|\s|$)', 'IgnoreCase').Value
if (-not $publicUrl) { throw 'Tailscale не вывел публичный адрес. Проверьте tailscale funnel status и повторите запуск.' }

$hostUrl = "http://127.0.0.1:$hostPort/online"
$launchUrl = $hostUrl + '?tunnel=' + [uri]::EscapeDataString($publicUrl)
$guestUrl = "$publicUrl/join"

Write-Host ''
Write-Host 'Адрес ведущего'
Write-Host "  $launchUrl"
Write-Host ''
Write-Host 'Что куда вставить'
Write-Host '  Адрес уже подставлен. Если поле «Публичный HTTPS-адрес» пустое, вставьте туда:'
Write-Host "  $publicUrl"
Write-Host ''
Write-Host 'Адрес для друзей'
Write-Host "  Создайте комнату и нажмите «Скопировать приглашение». Ссылка будет начинаться с $guestUrl"
Write-Host '  Чтобы вывести полную ссылку здесь, вставьте адрес ведущего из браузера после создания комнаты.'
Write-Host ''
Write-Host "Остановить Funnel: & '$tailscalePath' funnel --https=$FunnelPort off"

while ($roomUrlText = Read-Host 'Адрес созданной комнаты (Enter — пропустить)') {
    $roomUri = $null
    if ([uri]::TryCreate($roomUrlText.Trim(), [UriKind]::Absolute, [ref]$roomUri) -and
        $roomUri.Scheme -eq 'http' -and $roomUri.IsLoopback -and $roomUri.Port -eq [int]$hostPort -and
        $roomUri.AbsolutePath -eq '/online' -and
        $roomUri.Query -match '(?:^\?|&)room=([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:&|$)') {
        Write-Host ''
        Write-Host 'Ссылка для друзей'
        Write-Host ('  {0}?room={1}' -f $guestUrl, $Matches[1])
        break
    }
    Write-Host 'Откройте ссылку ведущего, создайте комнату и скопируйте адрес открытой вкладки.'
}
