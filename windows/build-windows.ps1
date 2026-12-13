param(
  [switch]$SkipInstaller,
  [switch]$UseLocalTools,
  [string]$NodeVersion = '26.13.0',
  [string]$IsccPath = ''
)

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pkgPath = Join-Path $repoRoot 'package.json'
$pkg = Get-Content -Raw -Path $pkgPath | ConvertFrom-Json
$version = [string]$pkg.version

$iconPath = Join-Path $PSScriptRoot 'assets\icon.ico'
if (-not (Test-Path $iconPath)) {
  Write-Host 'Generating Windows icon...'
  & node (Join-Path $repoRoot 'scripts\generate-win-icon.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Icon generation failed.' }
}

function Resolve-HostTool([string]$exeName, [string]$wingetHint) {
  $cmd = Get-Command $exeName -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd -and (Test-Path $cmd.Source)) {
    return $cmd.Source
  }
  $wingetDir = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
  if ($wingetHint -and (Test-Path $wingetDir)) {
    $pkgDirs = Get-ChildItem -Path $wingetDir -Directory | Where-Object { $_.Name -like "*$wingetHint*" }
    foreach ($dir in $pkgDirs) {
      $found = Get-ChildItem -Path $dir.FullName -Recurse -Filter $exeName -File -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($found) { return $found.FullName }
    }
  }
  throw "Could not find local $exeName on PATH or in WinGet Packages."
}

$distDir = Join-Path $repoRoot 'dist'
$cacheDir = Join-Path $distDir 'cache'
$stageDir = Join-Path $distDir 'windows-stage'

New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
if (Test-Path $stageDir) {
  Remove-Item -Recurse -Force $stageDir
}
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

# 1. Stage Windows icon, packaged marker, desktop entry, and minimal tray launcher (no /win32icon:)
Copy-Item -Path $iconPath -Destination (Join-Path $stageDir 'icon.ico') -Force
Copy-Item -Path (Join-Path $PSScriptRoot 'desktop.mjs') -Destination (Join-Path $stageDir 'desktop.mjs') -Force
$packagedJson = @{ packaged = $true; version = $version } | ConvertTo-Json -Compress
Set-Content -Path (Join-Path $stageDir 'packaged.json') -Value $packagedJson -Encoding ascii

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
  throw "Could not find .NET Framework csc.exe at $csc"
}
$launcherCs = Join-Path $PSScriptRoot 'Launcher.cs'
$stageExe = Join-Path $stageDir 'FoundryHockeyStudio.exe'
Write-Host "Compiling tray launcher -> $stageExe"
& $csc /nologo /target:winexe "/out:$stageExe" $launcherCs
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed with exit code $LASTEXITCODE"
}
$sizeKb = [math]::Round((Get-Item $stageExe).Length / 1KB, 1)
Write-Host "Built $stageExe ($sizeKb KB)"

$stageNodeDir = Join-Path $stageDir 'node'
$stageBinDir = Join-Path $stageDir 'bin'
New-Item -ItemType Directory -Force -Path $stageNodeDir | Out-Null
New-Item -ItemType Directory -Force -Path $stageBinDir | Out-Null

if ($UseLocalTools) {
  Write-Host 'Copying local node.exe, ffmpeg.exe, ffprobe.exe, and yt-dlp.exe...'
  $localNode = Resolve-HostTool 'node.exe' 'OpenJS.NodeJS'
  $localFfmpeg = Resolve-HostTool 'ffmpeg.exe' 'ffmpeg'
  $localFfprobe = Resolve-HostTool 'ffprobe.exe' 'ffmpeg'
  $localYtDlp = Resolve-HostTool 'yt-dlp.exe' 'yt-dlp'

  Copy-Item -Path $localNode -Destination (Join-Path $stageNodeDir 'node.exe') -Force
  Copy-Item -Path $localFfmpeg -Destination (Join-Path $stageBinDir 'ffmpeg.exe') -Force
  Copy-Item -Path $localFfprobe -Destination (Join-Path $stageBinDir 'ffprobe.exe') -Force
  Copy-Item -Path $localYtDlp -Destination (Join-Path $stageBinDir 'yt-dlp.exe') -Force
} else {
  # 2. Download & stage portable Node.js
  $nodeZipName = "node-v$NodeVersion-win-x64.zip"
  $nodeZipPath = Join-Path $cacheDir $nodeZipName
  if (-not (Test-Path $nodeZipPath)) {
    $nodeUrl = "https://nodejs.org/dist/v$NodeVersion/$nodeZipName"
    Write-Host "Downloading Node.js v$NodeVersion ($nodeUrl)..."
    Invoke-WebRequest -Uri $nodeUrl -OutFile $nodeZipPath -UseBasicParsing
  }
  $nodeExtractDir = Join-Path $cacheDir "node-v$NodeVersion-win-x64"
  if (-not (Test-Path (Join-Path $nodeExtractDir 'node.exe'))) {
    Expand-Archive -Path $nodeZipPath -DestinationPath $cacheDir -Force
  }
  Copy-Item -Path (Join-Path $nodeExtractDir 'node.exe') -Destination (Join-Path $stageNodeDir 'node.exe') -Force

  # 3. Download & stage FFmpeg + FFprobe + yt-dlp in bin\
  $ffmpegZipPath = Join-Path $cacheDir 'ffmpeg-release-essentials.zip'
  if (-not (Test-Path $ffmpegZipPath)) {
    $ffmpegUrl = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
    Write-Host "Downloading FFmpeg essentials ($ffmpegUrl)..."
    Invoke-WebRequest -Uri $ffmpegUrl -OutFile $ffmpegZipPath -UseBasicParsing
  }
  $ffmpegExtractDir = Join-Path $cacheDir 'ffmpeg-extracted'
  if (-not (Test-Path $ffmpegExtractDir)) {
    Expand-Archive -Path $ffmpegZipPath -DestinationPath $ffmpegExtractDir -Force
  }
  $ffmpegExeFound = Get-ChildItem -Path $ffmpegExtractDir -Recurse -Filter 'ffmpeg.exe' | Select-Object -First 1
  $ffprobeExeFound = Get-ChildItem -Path $ffmpegExtractDir -Recurse -Filter 'ffprobe.exe' | Select-Object -First 1
  if (-not $ffmpegExeFound -or -not $ffprobeExeFound) {
    throw 'Could not locate ffmpeg.exe / ffprobe.exe inside downloaded archive.'
  }
  Copy-Item -Path $ffmpegExeFound.FullName -Destination (Join-Path $stageBinDir 'ffmpeg.exe') -Force
  Copy-Item -Path $ffprobeExeFound.FullName -Destination (Join-Path $stageBinDir 'ffprobe.exe') -Force

  $ytDlpPath = Join-Path $cacheDir 'yt-dlp.exe'
  if (-not (Test-Path $ytDlpPath)) {
    $ytDlpUrl = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
    Write-Host "Downloading yt-dlp.exe ($ytDlpUrl)..."
    Invoke-WebRequest -Uri $ytDlpUrl -OutFile $ytDlpPath -UseBasicParsing
  }
  Copy-Item -Path $ytDlpPath -Destination (Join-Path $stageBinDir 'yt-dlp.exe') -Force
}

$filtersOut = & (Join-Path $stageBinDir 'ffmpeg.exe') -v error -hide_banner -filters
if ($LASTEXITCODE -ne 0 -or ($filtersOut -join "`n") -notmatch '\bdrawtext\b') {
  throw 'Staged ffmpeg.exe does not support the drawtext filter!'
}

# 4. Stage application source, docs, traineddata, and production node_modules
Copy-Item -Path (Join-Path $repoRoot 'src') -Destination (Join-Path $stageDir 'src') -Recurse -Force
Copy-Item -Path (Join-Path $repoRoot 'docs') -Destination (Join-Path $stageDir 'docs') -Recurse -Force
Copy-Item -Path (Join-Path $repoRoot 'package.json') -Destination (Join-Path $stageDir 'package.json') -Force
Copy-Item -Path (Join-Path $repoRoot 'package-lock.json') -Destination (Join-Path $stageDir 'package-lock.json') -Force

$localTrainedData = Join-Path $repoRoot 'eng.traineddata'
$stageTrainedData = Join-Path $stageDir 'eng.traineddata'
if (Test-Path $localTrainedData) {
  Copy-Item -Path $localTrainedData -Destination $stageTrainedData -Force
} else {
  $trainedGz = Join-Path $cacheDir 'eng.traineddata.gz'
  if (-not (Test-Path $trainedGz)) {
    $trainedUrl = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'
    Write-Host "Downloading eng.traineddata.gz ($trainedUrl)..."
    Invoke-WebRequest -Uri $trainedUrl -OutFile $trainedGz -UseBasicParsing
  }
  Write-Host 'Decompressing eng.traineddata...'
  $inStream = [System.IO.File]::OpenRead($trainedGz)
  $gzipStream = New-Object System.IO.Compression.GZipStream($inStream, [System.IO.Compression.CompressionMode]::Decompress)
  $outStream = [System.IO.File]::Create($stageTrainedData)
  try {
    $gzipStream.CopyTo($outStream)
  } finally {
    $outStream.Dispose()
    $gzipStream.Dispose()
    $inStream.Dispose()
  }
}

Write-Host 'Installing production npm dependencies into stage...'
Push-Location $stageDir
try {
  $prevSkipPw = $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD
  $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1'
  & npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund --prefer-offline
  if ($LASTEXITCODE -ne 0) {
    throw "npm ci --omit=dev failed with exit code $LASTEXITCODE"
  }
} finally {
  $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = $prevSkipPw
  Pop-Location
}

if ($SkipInstaller) {
  Write-Host "Stage ready at $stageDir (skipping Inno Setup installer)."
  exit 0
}

# 5. Build Inno Setup installer
function Resolve-Iscc([string]$explicitPath, [string]$cacheRoot) {
  if ($explicitPath -and (Test-Path $explicitPath)) {
    return (Resolve-Path $explicitPath).Path
  }
  $onPath = (Get-Command 'ISCC.exe' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1)
  if ($onPath -and (Test-Path $onPath)) {
    return $onPath
  }
  foreach ($cand in @(
    'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
    'C:\Program Files\Inno Setup 6\ISCC.exe',
    (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe')
  )) {
    if ($cand -and (Test-Path $cand)) {
      return $cand
    }
  }
  $wingetDir = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
  if (Test-Path $wingetDir) {
    $pkgDirs = Get-ChildItem -Path $wingetDir -Directory | Where-Object { $_.Name -like '*InnoSetup*' }
    foreach ($dir in $pkgDirs) {
      $found = Get-ChildItem -Path $dir.FullName -Recurse -Filter 'ISCC.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($found) { return $found.FullName }
    }
  }
  $innoCacheDir = Join-Path $cacheRoot 'innosetup'
  if (Test-Path $innoCacheDir) {
    $cachedIscc = Get-ChildItem -Path $innoCacheDir -Recurse -Filter 'ISCC.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cachedIscc) { return $cachedIscc.FullName }
  }
  $innoZip = Join-Path $cacheRoot 'Tools.InnoSetup.zip'
  if (-not (Test-Path $innoZip)) {
    $innoUrl = 'https://www.nuget.org/api/v2/package/Tools.InnoSetup'
    Write-Host "ISCC.exe not found locally; downloading portable Inno Setup ($innoUrl)..."
    Invoke-WebRequest -Uri $innoUrl -OutFile $innoZip -UseBasicParsing
  }
  Expand-Archive -Path $innoZip -DestinationPath $innoCacheDir -Force
  $fetchedIscc = Get-ChildItem -Path $innoCacheDir -Recurse -Filter 'ISCC.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($fetchedIscc) {
    return $fetchedIscc.FullName
  }
  return $null
}

$iscc = Resolve-Iscc $IsccPath $cacheDir
if (-not $iscc) {
  throw 'Could not find or download Inno Setup 6 (ISCC.exe). Pass -IsccPath <path> or -SkipInstaller.'
}

$issPath = Join-Path $PSScriptRoot 'installer.iss'
Write-Host "Running Inno Setup ($iscc)..."
& $iscc "/DAppVersion=$version" "/DStageDir=$stageDir" "/DOutDir=$distDir" $issPath
if ($LASTEXITCODE -ne 0) {
  throw "ISCC.exe failed with exit code $LASTEXITCODE"
}

$installerName = "FoundryHockeyStudio-Setup-$version.exe"
$installerPath = Join-Path $distDir $installerName
if (-not (Test-Path $installerPath)) {
  throw "Expected installer not found at $installerPath"
}

$hash = (Get-FileHash -Path $installerPath -Algorithm SHA256).Hash.ToLowerInvariant()
$sumsPath = Join-Path $distDir 'SHA256SUMS.txt'
"$hash  $installerName" | Set-Content -Path $sumsPath -Encoding ascii
Write-Host "Created $installerPath"
Write-Host "SHA-256: $hash -> $sumsPath"
