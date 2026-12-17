<#
.SYNOPSIS
  Catlas Launcher for Windows - themed front-end for launcher\cli.mjs.

.DESCRIPTION
  Double-click (or run from PowerShell) to check for the latest Catlas
  release and download + open the installer. The window follows the Windows
  light/dark app theme and uses the Catlas teal accent (#2AD1C5 dark /
  #149E93 light). Channel (stable/beta) is read from
  %USERPROFILE%\.catlas\launcher.json and passed through to cli.mjs.

  Requires Node.js 18+ on PATH only to run the shared engine; if Node is
  missing the launcher opens the GitHub releases page instead.
#>
[CmdletBinding()]
param(
  [ValidateSet("check", "download", "open")]
  [string]$Action = "open",
  [switch]$NoGui
)

$ErrorActionPreference = "Stop"
$Cli = Join-Path $PSScriptRoot "cli.mjs"
$ReleasesUrl = "https://github.com/sourabh00809/Catlas/releases"

function Test-DarkTheme {
  $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"
  try {
    $appsUseLight = Get-ItemProperty -Path $key -Name AppsUseLightTheme -ErrorAction Stop
    return ($appsUseLight.AppsUseLightTheme -eq 0)
  } catch {
    return $true
  }
}

function Invoke-Cli([string]$Command) {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Start-Process $ReleasesUrl
    return "Node.js 18+ was not found, so the releases page was opened instead.`nInstall Node.js from https://nodejs.org/ to use the launcher engine."
  }
  $output = & node $Cli $Command --json 2>&1
  if ($LASTEXITCODE -ne 0) { throw ($output -join "`n") }
  $info = $output | ConvertFrom-Json
  if ($Command -eq "check") {
    return "Catlas $($info.version) ($($info.channel))`n$($info.asset)"
  }
  & node $Cli $Command
  return "Done - see the installer that was opened."
}

if ($NoGui -or -not [Environment]::UserInteractive) {
  Invoke-Cli $Action | Write-Host
  return
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$dark = Test-DarkTheme
$bg = if ($dark) { [System.Drawing.Color]::FromArgb(12, 12, 12) } else { [System.Drawing.Color]::FromArgb(251, 251, 251) }
$fg = if ($dark) { [System.Drawing.Color]::FromArgb(219, 219, 219) } else { [System.Drawing.Color]::FromArgb(58, 58, 58) }
$accent = if ($dark) { [System.Drawing.Color]::FromArgb(42, 209, 197) } else { [System.Drawing.Color]::FromArgb(20, 158, 147) }

$form = New-Object System.Windows.Forms.Form
$form.Text = "Catlas Launcher"
$form.Size = New-Object System.Drawing.Size(520, 300)
$form.BackColor = $bg
$form.ForeColor = $fg
$form.StartPosition = "CenterScreen"

$title = New-Object System.Windows.Forms.Label
$title.Text = "Catlas - pick up the latest map of your code"
$title.Font = New-Object System.Drawing.Font("Segoe UI", 13, [System.Drawing.FontStyle]::Bold)
$title.AutoSize = $false
$title.Size = New-Object System.Drawing.Size(480, 32)
$title.Location = New-Object System.Drawing.Point(16, 14)
$form.Controls.Add($title)

$status = New-Object System.Windows.Forms.Label
$status.Text = "Checks GitHub releases, verifies SHA-256, then opens the installer."
$status.AutoSize = $false
$status.Size = New-Object System.Drawing.Size(480, 44)
$status.Location = New-Object System.Drawing.Point(16, 48)
$form.Controls.Add($status)

$result = New-Object System.Windows.Forms.Label
$result.AutoSize = $false
$result.Size = New-Object System.Drawing.Size(480, 90)
$result.Location = New-Object System.Drawing.Point(16, 100)
$form.Controls.Add($result)

function New-Button([string]$Text, [int]$X, [string]$Cmd) {
  $button = New-Object System.Windows.Forms.Button
  $button.Text = $Text
  $button.Size = New-Object System.Drawing.Size(150, 34)
  $button.Location = New-Object System.Drawing.Point($X, 210)
  $button.BackColor = $accent
  $button.ForeColor = [System.Drawing.Color]::Black
  $button.Add_Click({
    $script:result.Text = "Working..."
    $form.Refresh()
    try { $script:result.Text = Invoke-Cli $Cmd } catch { $script:result.Text = $_.Exception.Message }
  }.GetNewClosure())
  $form.Controls.Add($button)
  return $button
}

[void](New-Button "Check version" 16 "check")
[void](New-Button "Download" 176 "download")
[void](New-Button "Download + install" 336 "open")

[void]$form.ShowDialog()
