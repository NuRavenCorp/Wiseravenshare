# Start-Services.ps1
# Starts all WiseRavenShare backend services in Windows + WSL
# 
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts/Start-Services.ps1
#   OR
#   ./scripts/Start-Services.ps1
#
# This will:
#   1. Start .NET backend on port 5242
#   2. Start python-matrix on port 8005 (via WSL)
#   3. Start NuRavenCorpLLM on port 5011 (via WSL)

param(
    [switch]$Foreground = $false,
    [switch]$SkipDotnet = $false,
    [switch]$SkipPythonServices = $false
)

Write-Host "Starting WiseRavenShare Services..." -ForegroundColor Cyan

# ─────────────────────────────────────────────────────────────
# 1. Start .NET Backend
# ─────────────────────────────────────────────────────────────

if (-not $SkipDotnet) {
    Write-Host "Starting .NET Backend (port 5242)..." -ForegroundColor Green
    $dotnetCmd = {
        cd E:\NuRavenCorp\wiseravenshare\wiseravenshare.Server
        dotnet run --urls "http://localhost:5242"
    }
    
    if ($Foreground) {
        & $dotnetCmd
    } else {
        Start-Job -ScriptBlock $dotnetCmd -Name "wiseravenshare-dotnet"
        Write-Host "✓ .NET backend started in background (Job: wiseravenshare-dotnet)" -ForegroundColor Green
        Start-Sleep -Seconds 3
    }
}

# ─────────────────────────────────────────────────────────────
# 2. Start Python Services in WSL
# ─────────────────────────────────────────────────────────────

if (-not $SkipPythonServices) {
    # Check if WSL is available
    $wslExists = $null -ne (Get-Command wsl -ErrorAction SilentlyContinue)
    if (-not $wslExists) {
        Write-Host "⚠ WSL not found. Install WSL2 (Ubuntu) to run Python services." -ForegroundColor Yellow
        Write-Host "To install: wsl --install -d Ubuntu" -ForegroundColor Yellow
        exit 1
    }

    Write-Host "Starting python-matrix (port 8005) in WSL..." -ForegroundColor Green
    $pythonMatrixCmd = {
        wsl -e bash -c "cd /mnt/e/NuRavenCorp/wiseravenshare/wiseravenshare.Server/python-matrix && source .venv/bin/activate && uvicorn main:app --host 0.0.0.0 --port 8005 2>&1"
    }
    Start-Job -ScriptBlock $pythonMatrixCmd -Name "python-matrix"
    Write-Host "✓ python-matrix started in background (Job: python-matrix)" -ForegroundColor Green

    Write-Host "Starting NuRavenCorpLLM (port 5011) from G:\\nuravencorpllm..." -ForegroundColor Green
    $llmCmd = {
        cd G:\nuravencorpllm
        dotnet run --project NuRavenCorpLLM.Server\NuRavenCorpLLM.Server.csproj --urls "http://localhost:5011"
    }
    Start-Job -ScriptBlock $llmCmd -Name "nuravencorpllm"
    Write-Host "✓ NuRavenCorpLLM started in background (Job: nuravencorpllm)" -ForegroundColor Green
    Write-Host "  ⏳ Note: First load takes 1-2 minutes while model loads..." -ForegroundColor Yellow

    # Wait for services to start
    Write-Host "Waiting for services to start..." -ForegroundColor Cyan
    Start-Sleep -Seconds 5
    
    # Test services
    Write-Host ""
    Write-Host "Testing services..." -ForegroundColor Cyan
    
    $attempts = 0
    $maxAttempts = 12
    $allHealthy = $false
    
    while ($attempts -lt $maxAttempts -and -not $allHealthy) {
        $attempts++
        
        $pythonMatrixOk = $false
        $llmOk = $false
        $dotnetOk = $false
        
        try {
            $pythonMatrixResponse = curl -s http://localhost:8005/health -ErrorAction SilentlyContinue | ConvertFrom-Json -ErrorAction SilentlyContinue
            $pythonMatrixOk = $pythonMatrixResponse.status -eq "ok"
        } catch { }
        
        try {
            $llmResponse = curl -s http://localhost:5011/api/health -ErrorAction SilentlyContinue | ConvertFrom-Json -ErrorAction SilentlyContinue
            $llmOk = $llmResponse.status -eq "ok"
        } catch {
            try {
                $llmResponse = curl -s http://localhost:5011/health -ErrorAction SilentlyContinue | ConvertFrom-Json -ErrorAction SilentlyContinue
                $llmOk = $llmResponse.status -eq "ok"
            } catch { }
        }
        
        try {
            $dotnetResponse = curl -s -w "`n%{http_code}" http://localhost:5242/api/health -ErrorAction SilentlyContinue
            $dotnetOk = $dotnetResponse -match "200"
        } catch { }
        
        if ($pythonMatrixOk) { Write-Host "  ✓ python-matrix (8005): OK" -ForegroundColor Green }
        else { Write-Host "  ⏳ python-matrix (8005): Starting..." -ForegroundColor Yellow }
        
        if ($llmOk) { Write-Host "  ✓ NuRavenCorpLLM (5011): OK" -ForegroundColor Green }
        else { Write-Host "  ⏳ NuRavenCorpLLM (5011): Loading model..." -ForegroundColor Yellow }
        
        if ($dotnetOk) { Write-Host "  ✓ .NET Backend (5242): OK" -ForegroundColor Green }
        else { Write-Host "  ⏳ .NET Backend (5242): Starting..." -ForegroundColor Yellow }
        
        $allHealthy = $pythonMatrixOk -and $llmOk -and $dotnetOk
        
        if ($allHealthy) {
            Write-Host ""
            Write-Host "✓ All services healthy!" -ForegroundColor Green
            break
        }
        
        if ($attempts -lt $maxAttempts) {
            Start-Sleep -Seconds 5
        }
    }
    
    if (-not $allHealthy) {
        Write-Host ""
        Write-Host "⚠ Some services still warming up. You can test manually:" -ForegroundColor Yellow
        Write-Host "  curl http://localhost:8005/health" -ForegroundColor Gray
        Write-Host "  curl http://localhost:5011/api/health" -ForegroundColor Gray
        Write-Host "  curl http://localhost:5242/api/health" -ForegroundColor Gray
    }
}

Write-Host ""
Write-Host "Services running! Open http://localhost:5242 in your browser." -ForegroundColor Cyan
Write-Host ""
Write-Host "Active jobs:" -ForegroundColor Cyan
Get-Job | Select-Object Id, Name, State

Write-Host ""
Write-Host "To stop services, use:" -ForegroundColor Cyan
Write-Host "  Stop-Job -Name wiseravenshare-dotnet" -ForegroundColor Gray
Write-Host "  Stop-Job -Name python-matrix" -ForegroundColor Gray
Write-Host "  Stop-Job -Name nuravencorpllm" -ForegroundColor Gray
