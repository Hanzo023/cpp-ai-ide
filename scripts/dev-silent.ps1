<#
.SYNOPSIS
    Silent background lifecycle manager (start | stop | status) for C++ AI Studio dev servers on Windows.
#>
[CmdletBinding()]
param(
    [ValidateSet('start', 'stop', 'status')]
    [string]$Action = 'start',

    [string]$WorkspaceRoot,

    [int]$ClientPort = 5173,

    [int]$ServerPort = 3001,

    [int]$StartupTimeoutSeconds = 20,

    [switch]$Json
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($WorkspaceRoot)) {
    $WorkspaceRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
} else {
    $WorkspaceRoot = (Resolve-Path $WorkspaceRoot).Path
}

$LogsDir = Join-Path $WorkspaceRoot 'logs'
$LogFile = Join-Path $LogsDir 'dev-server.log'
$RotatedLogFile = Join-Path $LogsDir 'dev-server.prev.log'
$StateFile = Join-Path $LogsDir 'dev-server.json'
$MaxLogBytes = 2MB

function Get-StateProp {
    param(
        [object]$State,
        [string]$Name
    )
    if ($null -eq $State) {
        return $null
    }
    $prop = $State.PSObject.Properties[$Name]
    if ($null -eq $prop) {
        return $null
    }
    return $prop.Value
}

function Test-TcpPort {
    param(
        [string]$HostName = '127.0.0.1',
        [int]$Port,
        [int]$TimeoutMs = 350
    )

    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect($HostName, $Port, $null, $null)
        $connected = $iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)
        if (-not $connected) {
            return $false
        }
        $client.EndConnect($iar)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
        $client.Dispose()
    }
}

function Test-ServerHealth {
    param([int]$Port = 3001)
    try {
        $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 2 -ErrorAction Stop
        return ($null -ne $resp -and ($resp.ok -eq $true -or $resp.status -eq 'ok'))
    } catch {
        return $false
    }
}

function Get-TrackedState {
    if (-not (Test-Path $StateFile)) {
        return $null
    }
    try {
        $raw = Get-Content -Path $StateFile -Raw -Encoding UTF8
        if ([string]::IsNullOrWhiteSpace($raw)) {
            return $null
        }
        return ($raw | ConvertFrom-Json)
    } catch {
        return $null
    }
}

function Save-TrackedState {
    param([hashtable]$State)
    if (-not (Test-Path $LogsDir)) {
        New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
    }
    $State | ConvertTo-Json -Depth 4 | Set-Content -Path $StateFile -Encoding UTF8
}

function Remove-TrackedState {
    if (Test-Path $StateFile) {
        Remove-Item -Path $StateFile -Force -ErrorAction SilentlyContinue
    }
}

function Test-ProcessAlive {
    param([int]$ProcessId)
    if ($ProcessId -le 0) {
        return $false
    }
    $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    return ($null -ne $proc -and -not $proc.HasExited)
}

function Test-TrackedProcessAlive {
    param([object]$State)
    if ($null -eq $State) {
        return $false
    }
    $rawPid = Get-StateProp -State $State -Name 'pid'
    if ($null -eq $rawPid) {
        return $false
    }
    $processId = [int]$rawPid
    if ($processId -le 0) {
        return $false
    }

    $proc = Get-Process -Id $processId -ErrorAction SilentlyContinue
    if ($null -eq $proc -or $proc.HasExited) {
        return $false
    }

    # Guard against Windows PID reuse across reboots (e.g. svchost.exe reusing an old launcher PID).
    $expectedName = [string](Get-StateProp -State $State -Name 'processName')
    if ([string]::IsNullOrWhiteSpace($expectedName)) {
        $expectedName = 'cmd'
    }
    if ($proc.ProcessName -ine $expectedName) {
        return $false
    }

    $actualStartUtc = $null
    try {
        $actualStartUtc = $proc.StartTime.ToUniversalTime()
    } catch {
        # Protected system processes deny StartTime access; never treat them as our launcher.
        return $false
    }

    $recordedStartRaw = [string](Get-StateProp -State $State -Name 'processStartTime')
    if (-not [string]::IsNullOrWhiteSpace($recordedStartRaw)) {
        try {
            $recordedStartUtc = ([datetimeOffset]::Parse($recordedStartRaw)).UtcDateTime
            return ([Math]::Abs(($actualStartUtc - $recordedStartUtc).TotalSeconds) -le 5)
        } catch {
            return $false
        }
    }

    $startedAtRaw = [string](Get-StateProp -State $State -Name 'startedAt')
    if (-not [string]::IsNullOrWhiteSpace($startedAtRaw)) {
        try {
            $startedAtUtc = ([datetimeOffset]::Parse($startedAtRaw)).UtcDateTime
            return ([Math]::Abs(($actualStartUtc - $startedAtUtc).TotalSeconds) -le 60)
        } catch {
            return $false
        }
    }

    return $true
}

function Get-DescendantPids {
    param([int]$RootPid)
    if ($RootPid -le 0) {
        return @()
    }
    $allProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
    if (-not $allProcs) {
        return @()
    }
    $childrenByParent = @{}
    foreach ($p in $allProcs) {
        $ppid = [int]$p.ParentProcessId
        if (-not $childrenByParent.ContainsKey($ppid)) {
            $childrenByParent[$ppid] = New-Object System.Collections.Generic.List[int]
        }
        $childrenByParent[$ppid].Add([int]$p.ProcessId)
    }

    $result = New-Object System.Collections.Generic.List[int]
    $queue = New-Object System.Collections.Generic.Queue[int]
    $visited = New-Object System.Collections.Generic.HashSet[int]
    $queue.Enqueue($RootPid)
    [void]$visited.Add($RootPid)

    while ($queue.Count -gt 0) {
        $current = $queue.Dequeue()
        if ($childrenByParent.ContainsKey($current)) {
            foreach ($childPid in $childrenByParent[$current]) {
                if ($visited.Add($childPid)) {
                    $result.Add($childPid)
                    $queue.Enqueue($childPid)
                }
            }
        }
    }
    return $result.ToArray()
}

function Get-WorkspaceDevPidsSince {
    param([datetime]$NotBefore)

    $normalizedRoot = $WorkspaceRoot.TrimEnd('\', '/').ToLowerInvariant()
    $slashRoot = $normalizedRoot.Replace('\', '/')
    $allProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
    if (-not $allProcs) {
        return @()
    }

    $matched = New-Object System.Collections.Generic.List[int]
    foreach ($p in $allProcs) {
        $cmdLine = [string]$p.CommandLine
        if ([string]::IsNullOrWhiteSpace($cmdLine)) {
            continue
        }
        if ($null -ne $p.CreationDate -and ([datetime]$p.CreationDate) -lt $NotBefore) {
            continue
        }
        $lower = $cmdLine.ToLowerInvariant()
        $belongsToRepo = $lower.Contains($normalizedRoot) -or $lower.Contains($slashRoot)
        if (-not $belongsToRepo) {
            continue
        }
        $isDevProcess = (
            $lower.Contains('concurrently') -or
            $lower.Contains('tsx') -or
            $lower.Contains('vite') -or
            $lower.Contains('server/index.ts') -or
            $lower.Contains('server\index.ts')
        )
        if ($isDevProcess) {
            $matched.Add([int]$p.ProcessId)
        }
    }
    return $matched.ToArray()
}

function Get-LogTailLines {
    param([int]$LineCount = 12)
    if (-not (Test-Path $LogFile)) {
        return @()
    }
    $fs = $null
    $sr = $null
    try {
        $fs = [System.IO.File]::Open($LogFile, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8, $true)
        $lines = New-Object System.Collections.Generic.List[string]
        while (-not $sr.EndOfStream) {
            $lines.Add($sr.ReadLine())
        }
        if ($lines.Count -le $LineCount) {
            return $lines.ToArray()
        }
        $startIdx = $lines.Count - $LineCount
        return $lines.GetRange($startIdx, $LineCount).ToArray()
    } catch {
        return @()
    } finally {
        if ($null -ne $sr) { $sr.Dispose() }
        if ($null -ne $fs) { $fs.Dispose() }
    }
}

function Invoke-RotateLogIfNeeded {
    if (-not (Test-Path $LogsDir)) {
        New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
    }
    if (Test-Path $LogFile) {
        $info = Get-Item $LogFile
        if ($info.Length -ge $MaxLogBytes) {
            if (Test-Path $RotatedLogFile) {
                Remove-Item -Path $RotatedLogFile -Force -ErrorAction SilentlyContinue
            }
            Move-Item -Path $LogFile -Destination $RotatedLogFile -Force -ErrorAction SilentlyContinue
        }
    }
    $stamp = (Get-Date).ToString('o')
    Add-Content -Path $LogFile -Value "=== [$stamp] Starting C++ AI Studio dev servers (silent) ===" -Encoding UTF8
}

function Emit-Output {
    param(
        [hashtable]$Payload,
        [string[]]$HumanLines
    )
    if ($Json) {
        $Payload | ConvertTo-Json -Depth 5
    } else {
        foreach ($line in $HumanLines) {
            Write-Output $line
        }
    }
}

function Invoke-StatusAction {
    $state = Get-TrackedState
    $rawPid = Get-StateProp -State $state -Name 'pid'
    $trackedPid = if ($null -ne $rawPid) { [int]$rawPid } else { 0 }
    $pidAlive = Test-TrackedProcessAlive -State $state
    $staleCleaned = $false

    $effectiveClientPort = $ClientPort
    $effectiveServerPort = $ServerPort
    if ($pidAlive) {
        $stateClientPort = Get-StateProp -State $state -Name 'clientPort'
        $stateServerPort = Get-StateProp -State $state -Name 'serverPort'
        if ($null -ne $stateClientPort) { $effectiveClientPort = [int]$stateClientPort }
        if ($null -ne $stateServerPort) { $effectiveServerPort = [int]$stateServerPort }
    } elseif ($null -ne $state) {
        Remove-TrackedState
        $staleCleaned = $true
        $trackedPid = 0
    }

    $effectiveClientUrl = "http://127.0.0.1:$effectiveClientPort"
    $effectiveServerUrl = "http://127.0.0.1:$effectiveServerPort"
    $descendants = @(if ($pidAlive) { Get-DescendantPids -RootPid $trackedPid })
    $clientListening = Test-TcpPort -Port $effectiveClientPort
    $serverListening = Test-TcpPort -Port $effectiveServerPort
    $serverHealthy = if ($serverListening) { Test-ServerHealth -Port $effectiveServerPort } else { $false }
    $logExists = Test-Path $LogFile
    $logTail = @(if ($logExists) { Get-LogTailLines -LineCount 10 })
    $startedAtVal = Get-StateProp -State $state -Name 'startedAt'

    $statusLabel = if ($pidAlive) { 'running' } else { 'stopped' }
    $payload = @{
        action          = 'status'
        status          = $statusLabel
        running         = $pidAlive
        pid             = if ($pidAlive) { $trackedPid } else { $null }
        childCount      = $descendants.Count
        startedAt       = if ($pidAlive -and $startedAtVal) { [string]$startedAtVal } else { $null }
        clientUrl       = $effectiveClientUrl
        serverUrl       = $effectiveServerUrl
        clientListening = $clientListening
        serverListening = $serverListening
        serverHealthy   = $serverHealthy
        logFile         = $LogFile
        logExists       = $logExists
        staleCleaned    = $staleCleaned
        logTail         = $logTail
    }

    $lines = New-Object System.Collections.Generic.List[string]
    if ($pidAlive) {
        $lines.Add("Dev server status: RUNNING (launcher PID $trackedPid, $($descendants.Count) child processes)")
        $lines.Add("  Client ($effectiveClientUrl): $(if ($clientListening) { 'listening' } else { 'starting/unreachable' })")
        $lines.Add("  Server ($effectiveServerUrl): $(if ($serverHealthy) { 'healthy' } elseif ($serverListening) { 'listening' } else { 'starting/unreachable' })")
    } else {
        $msg = 'Dev server status: STOPPED'
        if ($staleCleaned) {
            $msg += ' (cleaned stale PID metadata)'
        }
        $lines.Add($msg)
        if ($clientListening -or $serverListening) {
            $lines.Add("  Note: external process listening (client:$effectiveClientPort=$clientListening, server:$effectiveServerPort=$serverListening)")
        }
    }
    $lines.Add("  Log file: $LogFile$(if (-not $logExists) { ' (not created yet)' })")
    if ($logTail.Count -gt 0) {
        $lines.Add('  Recent log tail:')
        foreach ($entry in $logTail) {
            $lines.Add("    $entry")
        }
    }

    Emit-Output -Payload $payload -HumanLines $lines.ToArray()
    exit 0
}

function Invoke-StopAction {
    $state = Get-TrackedState
    $rawPid = Get-StateProp -State $state -Name 'pid'
    $trackedPid = if ($null -ne $rawPid) { [int]$rawPid } else { 0 }
    $pidAlive = Test-TrackedProcessAlive -State $state

    $targets = New-Object System.Collections.Generic.HashSet[int]
    if ($trackedPid -gt 0 -and $pidAlive) {
        [void]$targets.Add($trackedPid)
        foreach ($desc in (Get-DescendantPids -RootPid $trackedPid)) {
            [void]$targets.Add($desc)
        }
    }

    $startedAtRaw = Get-StateProp -State $state -Name 'startedAt'
    $startedAtBound = $null
    if ($null -ne $startedAtRaw) {
        try {
            $startedAtBound = ([datetime]$startedAtRaw).AddSeconds(-2)
        } catch {
            $startedAtBound = $null
        }
    }

    if ($targets.Count -eq 0) {
        $cleaned = ($null -ne $state)
        Remove-TrackedState
        $payload = @{
            action       = 'stop'
            stopped      = $true
            wasRunning   = $false
            killedPids   = @()
            staleCleaned = $cleaned
            stateFile    = $StateFile
        }
        $msg = if ($cleaned) {
            'Dev server is not running (cleaned stale PID metadata).'
        } else {
            'Dev server is not running.'
        }
        Emit-Output -Payload $payload -HumanLines @($msg)
        exit 0
    }

    $killedList = New-Object System.Collections.Generic.List[int]
    if ($trackedPid -gt 0 -and $pidAlive) {
        & taskkill.exe /PID $trackedPid /T /F 2>$null | Out-Null
        $killedList.Add($trackedPid)
    }

    foreach ($targetPid in $targets) {
        if (Test-ProcessAlive -ProcessId $targetPid) {
            & taskkill.exe /PID $targetPid /T /F 2>$null | Out-Null
            if (Test-ProcessAlive -ProcessId $targetPid) {
                Stop-Process -Id $targetPid -Force -ErrorAction SilentlyContinue
            }
            if (-not $killedList.Contains($targetPid)) {
                $killedList.Add($targetPid)
            }
        }
    }

    $deadline = (Get-Date).AddSeconds(4)
    while ((Get-Date) -lt $deadline) {
        $stillAlive = $false
        foreach ($targetPid in $targets) {
            if (Test-ProcessAlive -ProcessId $targetPid) {
                $stillAlive = $true
                break
            }
        }
        if (-not $stillAlive) {
            break
        }
        Start-Sleep -Milliseconds 150
    }

    # Check if any tracked descendants or processes spawned at/after this session's start survived
    $remainingList = New-Object System.Collections.Generic.List[int]
    foreach ($targetPid in $targets) {
        if (Test-ProcessAlive -ProcessId $targetPid) {
            $remainingList.Add($targetPid)
        }
    }
    if ($null -ne $startedAtBound) {
        foreach ($recentPid in (Get-WorkspaceDevPidsSince -NotBefore $startedAtBound)) {
            if ($targets.Contains($recentPid) -and -not $remainingList.Contains($recentPid)) {
                $remainingList.Add($recentPid)
            }
        }
    }

    Remove-TrackedState

    $remaining = $remainingList.ToArray()
    $payload = @{
        action        = 'stop'
        stopped       = ($remaining.Count -eq 0)
        wasRunning    = $true
        killedPids    = $killedList.ToArray()
        remainingPids = $remaining
        stateFile     = $StateFile
    }
    $lines = @(
        "Stopped dev server process tree (targeted $($targets.Count) PID(s), remaining tracked PIDs: $($remaining.Count))."
    )
    Emit-Output -Payload $payload -HumanLines $lines
    if ($remaining.Count -gt 0) {
        exit 1
    }
    exit 0
}

function Invoke-StartAction {
    $pkgJson = Join-Path $WorkspaceRoot 'package.json'
    if (-not (Test-Path $pkgJson)) {
        Write-Error "package.json not found in $WorkspaceRoot"
        exit 1
    }

    $clientUrl = "http://127.0.0.1:$ClientPort"
    $serverUrl = "http://127.0.0.1:$ServerPort"

    $state = Get-TrackedState
    if ($null -ne $state) {
        if (Test-TrackedProcessAlive -State $state) {
            $existingPid = [int](Get-StateProp -State $state -Name 'pid')
            $existingClientUrl = Get-StateProp -State $state -Name 'clientUrl'
            $existingServerUrl = Get-StateProp -State $state -Name 'serverUrl'
            $payload = @{
                action         = 'start'
                started        = $false
                alreadyRunning = $true
                pid            = $existingPid
                clientUrl      = if ($existingClientUrl) { [string]$existingClientUrl } else { $clientUrl }
                serverUrl      = if ($existingServerUrl) { [string]$existingServerUrl } else { $serverUrl }
                logFile        = $LogFile
            }
            Emit-Output -Payload $payload -HumanLines @(
                "Dev server is already running (PID $existingPid).",
                "  Client: $($payload.clientUrl)",
                "  Server: $($payload.serverUrl)",
                "  Log:    $LogFile"
            )
            exit 0
        }
        Remove-TrackedState
    }

    $clientBusy = Test-TcpPort -Port $ClientPort
    $serverBusy = Test-TcpPort -Port $ServerPort
    if ($clientBusy -or $serverBusy) {
        $busyMsg = "Cannot start: port already in use (client:$ClientPort=$clientBusy, server:$ServerPort=$serverBusy). Stop the existing process first."
        Invoke-RotateLogIfNeeded
        Add-Content -Path $LogFile -Value "[launcher] $busyMsg" -Encoding UTF8
        $payload = @{
            action         = 'start'
            started        = $false
            alreadyRunning = $false
            portConflict   = $true
            clientBusy     = $clientBusy
            serverBusy     = $serverBusy
            logFile        = $LogFile
        }
        Emit-Output -Payload $payload -HumanLines @($busyMsg)
        exit 1
    }

    Invoke-RotateLogIfNeeded

    $devCommand = if ($ClientPort -eq 5173 -and $ServerPort -eq 3001) {
        'npm run dev'
    } else {
        "npx concurrently -k -n `"server,client`" `"npm run server:dev`" `"npx vite --port $ClientPort`""
    }

    $comspec = if ($env:ComSpec) { $env:ComSpec } else { 'cmd.exe' }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $comspec
    # Using relative log path inside WorkingDirectory avoids cmd.exe quoting issues with spaces.
    $psi.Arguments = "/d /s /c `"$devCommand >> `"logs\dev-server.log`" 2>&1`""
    $psi.WorkingDirectory = $WorkspaceRoot
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $psi.EnvironmentVariables['NO_COLOR'] = '1'
    $psi.EnvironmentVariables['FORCE_COLOR'] = '0'
    if ($ServerPort -ne 3001) {
        $psi.EnvironmentVariables['PORT'] = "$ServerPort"
    }

    $proc = [System.Diagnostics.Process]::Start($psi)
    if ($null -eq $proc) {
        Write-Error 'Failed to launch background dev process.'
        exit 1
    }

    $procName = 'cmd'
    $procStartIso = (Get-Date).ToUniversalTime().ToString('o')
    try {
        $procName = $proc.ProcessName
        $procStartIso = $proc.StartTime.ToUniversalTime().ToString('o')
    } catch {
        # Fallback if the child exited immediately before StartTime was read.
    }

    $newState = @{
        pid              = $proc.Id
        processName      = $procName
        processStartTime = $procStartIso
        startedAt        = (Get-Date).ToString('o')
        workspaceRoot    = $WorkspaceRoot
        logFile          = $LogFile
        stateFile        = $StateFile
        clientPort       = $ClientPort
        serverPort       = $ServerPort
        clientUrl        = $clientUrl
        serverUrl        = $serverUrl
    }
    Save-TrackedState -State $newState

    $deadline = (Get-Date).AddSeconds([Math]::Max(1, $StartupTimeoutSeconds))
    $clientReady = $false
    $serverReady = $false
    $exitedEarly = $false

    while ((Get-Date) -lt $deadline) {
        if ($proc.HasExited) {
            $exitedEarly = $true
            break
        }
        $serverReady = Test-TcpPort -Port $ServerPort
        $clientReady = Test-TcpPort -Port $ClientPort
        if ($serverReady -and $clientReady) {
            break
        }
        Start-Sleep -Milliseconds 400
    }

    if ($exitedEarly) {
        Remove-TrackedState
        $tail = @(Get-LogTailLines -LineCount 15)
        $payload = @{
            action      = 'start'
            started     = $false
            exitedEarly = $true
            exitCode    = $proc.ExitCode
            logFile     = $LogFile
            logTail     = $tail
        }
        $lines = New-Object System.Collections.Generic.List[string]
        $lines.Add("Dev server exited prematurely (code $($proc.ExitCode)). Check $LogFile.")
        foreach ($line in $tail) {
            $lines.Add("  $line")
        }
        Emit-Output -Payload $payload -HumanLines $lines.ToArray()
        exit 1
    }

    $payload = @{
        action      = 'start'
        started     = $true
        pid         = $proc.Id
        clientReady = $clientReady
        serverReady = $serverReady
        clientUrl   = $clientUrl
        serverUrl   = $serverUrl
        logFile     = $LogFile
        stateFile   = $StateFile
    }
    $readyNote = if ($clientReady -and $serverReady) {
        'both client and server are listening'
    } else {
        "still warming up (client=$clientReady, server=$serverReady)"
    }
    Emit-Output -Payload $payload -HumanLines @(
        "Started dev server silently (PID $($proc.Id), $readyNote).",
        "  Client: $clientUrl",
        "  Server: $serverUrl",
        "  Log:    $LogFile"
    )
    exit 0
}

switch ($Action) {
    'start'  { Invoke-StartAction }
    'stop'   { Invoke-StopAction }
    'status' { Invoke-StatusAction }
}
