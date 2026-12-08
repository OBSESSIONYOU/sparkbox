param(
    [Parameter(Mandatory = $true)][string]$ProtectedKeyFile,
    [string]$TaskName = 'SparkBox Encrypted D1 Backup',
    [switch]$RunNow
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $PSScriptRoot 'backup-windows.mjs'
$keyPath = (Resolve-Path -LiteralPath $ProtectedKeyFile).Path
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$userId = [Security.Principal.WindowsIdentity]::GetCurrent().Name

& $nodePath --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; if (typeof DatabaseSync.prototype.setAuthorizer !== 'function') process.exit(1);" 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Node.js 24.19 or newer with node:sqlite setAuthorizer is required.' }
if (!(Test-Path -LiteralPath $runner -PathType Leaf)) { throw 'Backup runner was not found.' }
if ($keyPath.Contains('"') -or $runner.Contains('"')) { throw 'Paths must not contain double quotes.' }

$existing = Get-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction SilentlyContinue
if ($existing -and !($existing.Actions | Where-Object { $_.Arguments.Contains($runner) })) {
    throw 'An unrelated task has the same name. Choose a different TaskName.'
}

$action = New-ScheduledTaskAction -Execute $nodePath -WorkingDirectory $projectRoot -Argument ('--disable-warning=ExperimentalWarning "{0}" --key-file "{1}"' -f $runner, $keyPath)
# Matches the repository's Sunday 20:00 UTC schedule on an Asia/Shanghai PC.
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At '04:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited
$task = New-ScheduledTask -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Weekly encrypted D1 export and isolated in-memory restore check. Requires this Windows user to be logged on, network and Wrangler OAuth. No plaintext SQL or password in arguments/logs.'
Register-ScheduledTask -TaskName $TaskName -TaskPath '\' -InputObject $task -Force | Out-Null
if ($RunNow) { Start-ScheduledTask -TaskName $TaskName -TaskPath '\' }

$registered = Get-ScheduledTask -TaskName $TaskName -TaskPath '\'
$info = Get-ScheduledTaskInfo -TaskName $TaskName -TaskPath '\'
[pscustomobject]@{ TaskName = $registered.TaskName; State = [string]$registered.State; User = $registered.Principal.UserId; LogonType = [string]$registered.Principal.LogonType; Schedule = 'Monday 04:00 local time'; StartWhenAvailable = $registered.Settings.StartWhenAvailable; NextRunTime = $info.NextRunTime.ToString('o'); RunNowRequested = [bool]$RunNow; Log = (Join-Path $projectRoot 'backups\task-status\runs.jsonl') } | ConvertTo-Json
