# Voz local e offline (Piper TTS), opcional.
#
# Uso, na pasta do projeto:
#   .\voz.ps1 -Instalar   instala o Piper e baixa a voz "Faber" (masculina, pt-BR, cerca de 60 MB)
#   .\voz.ps1 -Status     mostra se a voz local está pronta
#   .\voz.ps1 -Remover    apaga a voz baixada (o painel volta às vozes do navegador)
#
# Com a voz local instalada, o texto falado é gerado no seu computador (nada é
# enviado a nenhum serviço), e o núcleo do painel reage ao som de verdade.
# Depois de instalar, reinicie o servidor e escolha a voz no botão de voz do painel.

param(
    [switch]$Instalar,
    [switch]$Status,
    [switch]$Remover
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$pasta = Join-Path $PSScriptRoot 'data\vozes'
$modelo = Join-Path $pasta 'pt_BR-faber-medium.onnx'

function Escrever($texto, $cor = 'Cyan') { Write-Host $texto -ForegroundColor $cor }

if ($Instalar) {
    & (Join-Path $PSScriptRoot 'iniciar.ps1') -SomentePreparar
    if ($LASTEXITCODE -ne 0) { exit 1 }

    Escrever 'Instalando o Piper (voz local)...'
    & $python -m pip install --disable-pip-version-check -q -r requirements-voz.txt
    if ($LASTEXITCODE -ne 0) { Write-Host 'A instalação do Piper falhou. Confira a internet e rode de novo.' -ForegroundColor Red; exit 1 }

    if (-not (Test-Path -LiteralPath $modelo)) {
        Escrever 'Baixando a voz "Faber" (cerca de 60 MB)...'
    }
    & $python -m app.tts --baixar
    if ($LASTEXITCODE -ne 0) { Write-Host 'Não foi possível baixar a voz. Confira a internet e rode de novo.' -ForegroundColor Red; exit 1 }

    Escrever 'Voz local pronta. Reinicie o servidor e escolha a voz no botão de voz do painel.' 'Green'
    exit 0
}

if ($Status) {
    & $python -m app.tts
    exit 0
}

if ($Remover) {
    if (Test-Path -LiteralPath $pasta) { Remove-Item -LiteralPath $pasta -Recurse -Force }
    Escrever 'Voz local removida. O painel usa as vozes do navegador.' 'Green'
    Escrever 'Para desinstalar também o Piper: .\.venv\Scripts\python.exe -m pip uninstall piper-tts' 'DarkGray'
    exit 0
}

Get-Content -LiteralPath $PSCommandPath -TotalCount 9 -Encoding UTF8 | Select-Object -Skip 2 | ForEach-Object { $_ -replace '^# ?', '' }
