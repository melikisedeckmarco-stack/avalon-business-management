import { triggerDownloadBlob } from './receiptMedia.ts';

function psSingleQuoteEscape(val: string): string {
  return val.replace(/'/g, "''");
}

export function buildWindowsPrintWatcherPs1(params: {
  serverBaseUrl: string;
  agentToken: string;
  deviceName: string;
  printerFilter?: string;
}): string {
  const safeUrl = psSingleQuoteEscape(params.serverBaseUrl.replace(/\/+$/, ''));
  const safeToken = psSingleQuoteEscape(params.agentToken);
  const safeName = psSingleQuoteEscape(params.deviceName || 'Stationery PC');
  const safeFilter = psSingleQuoteEscape((params.printerFilter || '').trim());

  return `<#
  AVALON PRINT WATCHER AGENT (${safeName})
  Inasoma kila kazi ya Print kwenye Windows Print Spooler (Event ID 307)
  na kuituma kwenda AVALON Server moja kwa moja (pamoja na kuhifadhi offline kama mtandao ukikatika).
#>

$ErrorActionPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ServerUrl     = '${safeUrl}'
$AgentToken    = '${safeToken}'
$PrinterFilter = '${safeFilter}'
$StateDir      = Join-Path $env:LOCALAPPDATA 'AvalonPrintWatcher'
$CursorFile    = Join-Path $StateDir 'last_record_id.txt'
$QueueFile     = Join-Path $StateDir 'pending_queue.jsonl'
$LogName       = 'Microsoft-Windows-PrintService/Operational'

if (-not (Test-Path $StateDir)) {
  New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
}

# Jaribu kuwasha PrintService Operational log kama imezimwa
try {
  wevtutil sl $LogName /e:true 2>$null | Out-Null
} catch {}

function Send-AvalonRequest {
  param(
    [string]$Path,
    [object]$Payload
  )
  $headers = @{
    'Authorization' = "Bearer $AgentToken"
    'Content-Type'  = 'application/json'
  }
  $json = $Payload | ConvertTo-Json -Depth 6 -Compress
  return Invoke-RestMethod -Uri "$ServerUrl$Path" -Method Post -Headers $headers -Body $json -TimeoutSec 15
}

$lastRecordId = 0L
if (Test-Path $CursorFile) {
  $rawCursor = (Get-Content $CursorFile -Raw).Trim()
  [long]::TryParse($rawCursor, [ref]$lastRecordId) | Out-Null
} else {
  # Mara ya kwanza: anza kuanzia tukio la mwisho lililopo ili usijaze historia ya zamani
  $latest = Get-WinEvent -LogName $LogName -MaxEvents 1 2>$null
  if ($latest) {
    $lastRecordId = [long]$latest.RecordId
  }
  Set-Content -Path $CursorFile -Value $lastRecordId
}

Write-Host "AVALON Print Watcher imeanza ($env:COMPUTERNAME). Seva: $ServerUrl"
$lastHeartbeat = [DateTime]::MinValue

while ($true) {
  try {
    # 1. Tuma Heartbeat kila sekunde 90
    if (([DateTime]::UtcNow - $lastHeartbeat).TotalSeconds -ge 90) {
      try {
        Send-AvalonRequest -Path '/api/print-watcher/heartbeat' -Payload @{ hostname = $env:COMPUTERNAME } | Out-Null
        $lastHeartbeat = [DateTime]::UtcNow
      } catch {}
    }

    # 2. Soma matukio mapya ya Event ID 307 (Document Printed)
    $events = Get-WinEvent -FilterHashtable @{
      LogName = $LogName
      Id      = 307
    } -MaxEvents 50 2>$null | Where-Object { $_.RecordId -gt $lastRecordId } | Sort-Object RecordId

    if ($events) {
      $newEntries = New-Object System.Collections.ArrayList
      foreach ($ev in $events) {
        $xml = [xml]$ev.ToXml()
        $doc = $xml.Event.UserData.DocumentPrinted
        if ($doc) {
          $jobId       = [string]$doc.Param1
          $docName     = [string]$doc.Param2
          $pcUser      = [string]$doc.Param3
          $printerName = [string]$doc.Param5
          $pagesRaw    = [int]($doc.Param8 -as [int])
          if ($pagesRaw -lt 1) { $pagesRaw = 1 }

          $matchesFilter = $true
          if ($PrinterFilter -ne '') {
            $matchesFilter = $false
            foreach ($tok in ($PrinterFilter -split ',')) {
              $t = $tok.Trim()
              if ($t -ne '' -and $printerName -like "*$t*") {
                $matchesFilter = $true
                break
              }
            }
          }

          if ($matchesFilter -and ($printerName -notmatch 'Microsoft Print to PDF|XPS|OneNote|Fax|Adobe PDF|CutePDF')) {
            $isColorHint = ($printerName -match 'Color|Photo|L805|L1800') -or ($docName -match 'color|photo|picha')
            $obj = @{
              externalJobId = "$($ev.RecordId)_$jobId"
              documentName  = $docName
              printerName   = $printerName
              pcUser        = $pcUser
              pagesPrinted  = $pagesRaw
              copies        = 1
              isColor       = [bool]$isColorHint
              printedAt     = $ev.TimeCreated.ToUniversalTime().ToString('o')
            }
            $null = $newEntries.Add($obj)
          }
        }
        $lastRecordId = [long]$ev.RecordId
      }

      if ($newEntries.Count -gt 0) {
        foreach ($entry in $newEntries) {
          Add-Content -Path $QueueFile -Value ($entry | ConvertTo-Json -Compress)
        }
      }
      Set-Content -Path $CursorFile -Value $lastRecordId
    }

    # 3. Tuma foleni ya matukio yaliyo kwenye pending_queue.jsonl
    if (Test-Path $QueueFile) {
      $lines = Get-Content $QueueFile | Where-Object { $_.Trim() -ne '' }
      if ($lines -and $lines.Count -gt 0) {
        $batch = @()
        foreach ($line in $lines) {
          try { $batch += ($line | ConvertFrom-Json) } catch {}
        }
        if ($batch.Count -gt 0) {
          $res = Send-AvalonRequest -Path '/api/print-watcher/ingest' -Payload @{
            hostname = $env:COMPUTERNAME
            events   = $batch
          }
          if ($res -and $res.ok) {
            Remove-Item $QueueFile -Force
          }
        } else {
          Remove-Item $QueueFile -Force
        }
      }
    }
  } catch {
    # Kama mtandao haupo, itajaribu tena mzunguko unaofuata bila kupoteza queue.jsonl
  }

  Start-Sleep -Seconds 5
}
`;
}

export function buildWindowsPrintWatcherBat(): string {
  return `@echo off
title AVALON Print Watcher
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0avalon-print-watcher.ps1"
`;
}

export function downloadWindowsPrintWatcherBundle(params: {
  serverBaseUrl: string;
  agentToken: string;
  deviceName: string;
  printerFilter?: string;
}): void {
  const ps1 = buildWindowsPrintWatcherPs1(params);
  const ps1Blob = new Blob([ps1], { type: 'text/plain;charset=utf-8' });
  triggerDownloadBlob(ps1Blob, 'avalon-print-watcher.ps1');

  window.setTimeout(() => {
    const bat = buildWindowsPrintWatcherBat();
    const batBlob = new Blob([bat], { type: 'text/plain;charset=utf-8' });
    triggerDownloadBlob(batBlob, 'START_AVALON_PRINT_WATCHER.bat');
  }, 350);
}
