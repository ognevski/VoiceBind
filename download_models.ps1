<#
.SYNOPSIS
    Автоматически скачивает и распаковывает потоковые квантованные int8-модели Sherpa-ONNX
    для русского (ru) и английского (en) языков в src-tauri\models\ru и src-tauri\models\en.
    С флагом -IncludeTone (или -ToneOnly) дополнительно загружает русскую потоковую модель T-one
    в src-tauri\models\t_one\ru\fp32.
#>

param(
    [switch]$IncludeTone,
    [switch]$ToneOnly
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ModelsRoot = Join-Path $RootDir "src-tauri\models"
$TempDir = Join-Path $env:TEMP "voicebind_models_dl"

$Models = @()
if (-not $ToneOnly) {
    $Models += @(
        @{
            Lang      = "ru"
            TargetRel = "ru"
            Kind      = "transducer"
            Name      = "sherpa-onnx-streaming-zipformer-small-ru-vosk-int8-2025-08-16"
            Url       = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-small-ru-vosk-int8-2025-08-16.tar.bz2"
        },
        @{
            Lang      = "en"
            TargetRel = "en"
            Kind      = "transducer"
            Name      = "sherpa-onnx-streaming-zipformer-en-2023-06-26"
            Url       = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-en-2023-06-26.tar.bz2"
        }
    )
}
if ($IncludeTone -or $ToneOnly) {
    $Models += @(
        @{
            Lang      = "ru (T-one)"
            TargetRel = "t_one\ru\fp32"
            Kind      = "tone"
            Name      = "sherpa-onnx-streaming-t-one-russian-2025-09-08"
            Url       = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-t-one-russian-2025-09-08.tar.bz2"
        }
    )
}

if (-not (Get-Command tar.exe -ErrorAction SilentlyContinue)) {
    throw "Не найдена встроенная утилита tar.exe (требуется Windows 10 1803+ или Windows 11)."
}

New-Item -ItemType Directory -Force -Path $ModelsRoot | Out-Null
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

# Ускорение Invoke-WebRequest в PowerShell 5.1 за счёт отключения progress bar
$prevProgress = $ProgressPreference
$ProgressPreference = 'SilentlyContinue'

try {
    foreach ($m in $Models) {
        $lang = $m.Lang
        $targetDir = Join-Path $ModelsRoot $m.TargetRel
        $archivePath = Join-Path $TempDir "$($m.Name).tar.bz2"

        Write-Host ""
        Write-Host "==> [$($lang.ToUpper())] Загрузка модели $($m.Name)..." -ForegroundColor Cyan

        if (Test-Path $targetDir) {
            Remove-Item -Recurse -Force $targetDir
        }
        New-Item -ItemType Directory -Force -Path $targetDir | Out-Null

        if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
            & curl.exe -L --fail --retry 3 -o $archivePath $m.Url
            if ($LASTEXITCODE -ne 0) {
                throw "Ошибка скачивания $($m.Url) через curl.exe (код $LASTEXITCODE)"
            }
        } else {
            Invoke-WebRequest -Uri $m.Url -OutFile $archivePath -UseBasicParsing
        }

        Write-Host "==> [$($lang.ToUpper())] Распаковка в $targetDir..." -ForegroundColor Cyan
        & tar.exe -xjf $archivePath -C $targetDir --strip-components=1
        if ($LASTEXITCODE -ne 0) {
            throw "Ошибка распаковки архива $archivePath (код $LASTEXITCODE)"
        }

        if ($m.Kind -eq "tone") {
            # Для T-one оставляем только обязательные model.onnx и tokens.txt
            $tokensOk = Test-Path (Join-Path $targetDir "tokens.txt")
            $modelOk = Test-Path (Join-Path $targetDir "model.onnx")
            if (-not ($tokensOk -and $modelOk)) {
                throw "После распаковки в $targetDir отсутствуют обязательные файлы (tokens.txt / model.onnx)."
            }
            Get-ChildItem -Path $targetDir -File | Where-Object {
                $_.Name -ne "tokens.txt" -and $_.Name -ne "model.onnx"
            } | Remove-Item -Force -ErrorAction SilentlyContinue
        } else {
            # Удаляем дублирующие fp32 .onnx файлы, если рядом есть их квантованная int8-версия
            $int8Files = Get-ChildItem -Path $targetDir -Filter "*.int8.onnx" -File
            foreach ($f in $int8Files) {
                $fp32Name = $f.Name -replace '\.int8\.onnx$', '.onnx'
                $fp32Path = Join-Path $targetDir $fp32Name
                if (Test-Path $fp32Path) {
                    Remove-Item -Force $fp32Path
                }
            }

            $tokensOk = Test-Path (Join-Path $targetDir "tokens.txt")
            $encOk = (Get-ChildItem -Path $targetDir -Filter "encoder*.onnx").Count -gt 0
            $decOk = (Get-ChildItem -Path $targetDir -Filter "decoder*.onnx").Count -gt 0
            $joinOk = (Get-ChildItem -Path $targetDir -Filter "joiner*.onnx").Count -gt 0

            if (-not ($tokensOk -and $encOk -and $decOk -and $joinOk)) {
                throw "После распаковки в $targetDir отсутствуют обязательные файлы (tokens.txt / encoder / decoder / joiner)."
            }
        }

        Write-Host "==> [$($lang.ToUpper())] Готово!" -ForegroundColor Green
    }
}
finally {
    $ProgressPreference = $prevProgress
    if (Test-Path $TempDir) {
        Remove-Item -Recurse -Force $TempDir -ErrorAction SilentlyContinue
    }
}

Write-Host ""
Write-Host "Выбранные модели успешно установлены:" -ForegroundColor Green
foreach ($m in $Models) {
    Write-Host "  - $(Join-Path $ModelsRoot $m.TargetRel)"
}
