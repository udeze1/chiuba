# Day 36: starts PostgREST for the FRESH disposable database opfund_verify_d36 only (port 54368; the config file with the local-only credentials lives OUTSIDE the evidence folder and is passed in). Prints the PID so the caller stops exactly this process.
param([string]$Conf, [string]$LogDir)
$t = "$HOME\chiuba-tools"; $env:PATH = "$t\pgsql\bin;$env:PATH"
$p = Start-Process -FilePath "$t\postgrest\artifacts\postgrest-windows-x64\postgrest.exe" -ArgumentList @($Conf) -PassThru -WindowStyle Hidden -RedirectStandardError "$LogDir\postgrest_d36.err" -RedirectStandardOutput "$LogDir\postgrest_d36.out"
Start-Sleep 7
if ($p.HasExited) { "POSTGREST_EXITED" } else { "POSTGREST_PID=$($p.Id)" }
