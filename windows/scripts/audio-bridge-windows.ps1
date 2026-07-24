function Get-DreamSkinAudioBridgeUri {
  param([int]$Port = 17861)
  Assert-DreamSkinPort -Port $Port
  return "http://127.0.0.1:$Port"
}

function Get-DreamSkinPythonRuntime {
  foreach ($name in @('python.exe', 'python3.exe')) {
    $command = Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -ne $command -and $command.Source) { return $command.Source }
  }
  throw 'Python 3 is required for system-audio visualization but was not found.'
}

function Test-DreamSkinAudioBridge {
  param([int]$Port = 17861)
  try {
    $health = Invoke-RestMethod -Uri ((Get-DreamSkinAudioBridgeUri -Port $Port) + '/health') `
      -Method Get -TimeoutSec 1 -ErrorAction Stop
    return $null -ne $health -and $health.service -ceq 'codex-dream-skin-audio'
  } catch {
    return $false
  }
}

function Start-DreamSkinAudioBridge {
  param(
    [string]$StateRoot = (Join-Path $env:LOCALAPPDATA 'CodexDreamSkin'),
    [int]$Port = 17861,
    [switch]$AutoSpotify
  )
  Assert-DreamSkinPort -Port $Port
  if (Test-DreamSkinAudioBridge -Port $Port) {
    if ($AutoSpotify) {
      try {
        $null = Invoke-RestMethod -Uri ((Get-DreamSkinAudioBridgeUri -Port $Port) + '/spotify/start') `
          -Method Post -TimeoutSec 2 -ErrorAction Stop
      } catch {
        Write-Warning "Audio bridge is ready, but Spotify could not be started: $($_.Exception.Message)"
      }
    }
    return [pscustomobject]@{ Started = $false; Ready = $true; Port = $Port; Process = $null }
  }

  $python = Get-DreamSkinPythonRuntime
  $script = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'audio-bridge.py'))
  if (-not (Test-Path -LiteralPath $script -PathType Leaf)) {
    throw "Audio bridge script is missing: $script"
  }
  $dependencyCheck = Invoke-DreamSkinNative -FilePath $python -ArgumentList @($script, '--check')
  if ($dependencyCheck.ExitCode -ne 0) {
    throw "Audio bridge dependencies are unavailable: $($dependencyCheck.Output -join ' ')"
  }

  Ensure-DreamSkinManagedDirectory -Path $StateRoot -Root $StateRoot
  $stdoutPath = Join-Path $StateRoot 'audio-bridge.log'
  $stderrPath = Join-Path $StateRoot 'audio-bridge-error.log'
  $arguments = @(
    (ConvertTo-DreamSkinProcessArgument -Value $script), '--port', "$Port"
  )
  if ($AutoSpotify) { $arguments += '--auto-spotify' }
  $process = Start-Process -FilePath $python -ArgumentList $arguments -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $stdoutPath -RedirectStandardError $stderrPath

  $deadline = (Get-Date).AddSeconds(10)
  while (-not (Test-DreamSkinAudioBridge -Port $Port)) {
    if ($process.HasExited) {
      $detail = if (Test-Path -LiteralPath $stderrPath) {
        (Read-DreamSkinUtf8File -Path $stderrPath).Trim()
      } else { '' }
      throw "Audio bridge exited during startup. $detail"
    }
    if ((Get-Date) -ge $deadline) {
      Stop-Process -InputObject $process -Force -ErrorAction SilentlyContinue
      throw "Audio bridge did not become ready on loopback port $Port."
    }
    Start-Sleep -Milliseconds 180
  }
  return [pscustomobject]@{ Started = $true; Ready = $true; Port = $Port; Process = $process }
}

function Stop-DreamSkinAudioBridge {
  param([int]$Port = 17861)
  Assert-DreamSkinPort -Port $Port
  $script = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'audio-bridge.py'))
  $stopped = $false
  try {
    $processes = Get-CimInstance Win32_Process -Filter "Name = 'python.exe' OR Name = 'pythonw.exe'" `
      -ErrorAction Stop
    foreach ($process in $processes) {
      if (-not $process.CommandLine) { continue }
      if ($process.CommandLine.IndexOf($script, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -and
        $process.CommandLine -match "(?:--port\s+|--port=)$Port(?:\s|$)") {
        Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
        $stopped = $true
      }
    }
  } catch {
    Write-Warning "Could not stop the Dream Skin audio bridge: $($_.Exception.Message)"
  }
  return $stopped
}

function Invoke-DreamSkinMediaCommand {
  param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('previous', 'play-pause', 'next', 'stop')]
    [string]$Command,
    [int]$Port = 17861
  )
  $uri = (Get-DreamSkinAudioBridgeUri -Port $Port) + '/media/' + $Command
  $result = Invoke-RestMethod -Uri $uri -Method Post -TimeoutSec 2 -ErrorAction Stop
  if ($null -eq $result -or -not $result.ok) { throw "Media command failed: $Command" }
  return $result
}
