# Monitor-Services.ps1
# Local development service monitoring and auto-restart
# 
# Usage:
#   .\scripts\Monitor-Services.ps1
#   OR
#   .\scripts\Monitor-Services.ps1 -Interval 30 -SlackWebhook "https://hooks.slack.com/..."

param(
    [int]$Interval = 60,  # Check interval in seconds
    [string]$SlackWebhook = $null,
    [switch]$NoAutoRestart = $false
)

$ErrorActionPreference = "Continue"

Write-Host "🔍 WiseRavenShare Service Monitor" -ForegroundColor Cyan
Write-Host "Interval: ${Interval}s | Auto-Restart: $(if($NoAutoRestart) { 'OFF' } else { 'ON' })" -ForegroundColor Gray
Write-Host "---" -ForegroundColor Gray

# Configuration
$Services = @(
    @{
        Name = ".NET Backend"
        Port = 5242
        HealthUrl = "http://localhost:5242/api/health"
        JobName = "wiseravenshare-dotnet"
    },
    @{
        Name = "python-matrix"
        Port = 8005
        HealthUrl = "http://localhost:8005/health"
        JobName = "python-matrix"
    },
    @{
        Name = "NuRavenCorpLLM"
        Port = 5011
        HealthUrl = "http://localhost:5011/api/health"
        JobName = "nuravencorpllm"
    }
)

function Test-ServiceHealth {
    param([hashtable]$Service)
    
    try {
        $response = Invoke-WebRequest -Uri $Service.HealthUrl -TimeoutSec 5 -ErrorAction Stop
        return @{ Healthy = $response.StatusCode -eq 200; LastCheck = Get-Date }
    }
    catch {
        return @{ Healthy = $false; Error = $_.Exception.Message; LastCheck = Get-Date }
    }
}

function Restart-Service {
    param([hashtable]$Service)
    
    Write-Host "🔄 Restarting $($Service.Name)..." -ForegroundColor Yellow
    
    # Stop existing job
    $job = Get-Job -Name $Service.JobName -ErrorAction SilentlyContinue
    if ($job) {
        Stop-Job -Job $job -ErrorAction SilentlyContinue
        Remove-Job -Job $job -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    }
    
    # Restart based on service type
    if ($Service.Name -eq ".NET Backend") {
        $scriptBlock = {
            cd E:\NuRavenCorp\wiseravenshare\wiseravenshare.Server
            dotnet run --urls "http://localhost:5242" 2>&1
        }
    }
    elseif ($Service.Name -eq "python-matrix") {
        $scriptBlock = {
            wsl -e bash -c "cd /mnt/e/NuRavenCorp/wiseravenshare/wiseravenshare.Server/python-matrix && source .venv/bin/activate && uvicorn main:app --host 0.0.0.0 --port 8005 2>&1"
        }
    }
    elseif ($Service.Name -eq "NuRavenCorpLLM") {
        $scriptBlock = {
            cd G:\nuravencorpllm
            dotnet run --project NuRavenCorpLLM.Server\NuRavenCorpLLM.Server.csproj --urls "http://localhost:5011" 2>&1
        }
    }
    
    Start-Job -ScriptBlock $scriptBlock -Name $Service.JobName | Out-Null
    Write-Host "✓ $($Service.Name) restart initiated" -ForegroundColor Green
    Start-Sleep -Seconds 3
}

function Send-SlackNotification {
    param(
        [string]$Title,
        [string]$Message,
        [string]$Color = "warning"
    )
    
    if (-not $SlackWebhook) { return }
    
    try {
        $payload = @{
            text = $Title
            attachments = @(
                @{
                    color = $Color
                    text = $Message
                    footer = "WiseRavenShare Monitor"
                    ts = [int](Get-Date -UFormat %s)
                }
            )
        } | ConvertTo-Json
        
        Invoke-RestMethod -Uri $SlackWebhook -Method Post -Body $payload -ContentType "application/json" -ErrorAction SilentlyContinue | Out-Null
    }
    catch { }
}

# Monitor loop
$statusCache = @{}
$restartAttempts = @{}

while ($true) {
    $timestamp = Get-Date -Format "HH:mm:ss"
    Write-Host ""
    Write-Host "[$timestamp] Checking services..." -ForegroundColor Cyan
    
    $allHealthy = $true
    
    foreach ($service in $Services) {
        $health = Test-ServiceHealth $service
        $isHealthy = $health.Healthy
        
        # Determine status display
        if ($isHealthy) {
            Write-Host "✅ $($service.Name) (port $($service.Port)): Healthy" -ForegroundColor Green
        }
        else {
            Write-Host "❌ $($service.Name) (port $($service.Port)): Unhealthy" -ForegroundColor Red
            if ($health.Error) {
                Write-Host "   Error: $($health.Error)" -ForegroundColor Gray
            }
            $allHealthy = $false
            
            # Send notification on status change
            if ($statusCache[$service.JobName] -ne $false) {
                Send-SlackNotification -Title "🚨 $($service.Name) Down" -Message "Port: $($service.Port)`nTime: $timestamp" -Color "danger"
            }
            
            # Auto-restart if enabled
            if (-not $NoAutoRestart) {
                $attempts = $restartAttempts[$service.JobName] ?? 0
                if ($attempts -lt 3) {
                    Restart-Service $service
                    $restartAttempts[$service.JobName] = $attempts + 1
                    
                    # Wait and check again
                    Start-Sleep -Seconds 5
                    $health = Test-ServiceHealth $service
                    if ($health.Healthy) {
                        Write-Host "✓ $($service.Name) recovered successfully" -ForegroundColor Green
                        $restartAttempts[$service.JobName] = 0
                        Send-SlackNotification -Title "✅ $($service.Name) Recovered" -Message "Auto-restart successful" -Color "good"
                    }
                    else {
                        Write-Host "⚠ $($service.Name) still unhealthy after restart (attempt $($attempts + 1)/3)" -ForegroundColor Yellow
                    }
                }
                else {
                    Write-Host "❌ Max restart attempts reached for $($service.Name)" -ForegroundColor Red
                    Send-SlackNotification -Title "🚨 $($service.Name) Failed" -Message "Max restart attempts exceeded. Manual intervention required." -Color "danger"
                }
            }
        }
        
        $statusCache[$service.JobName] = $isHealthy
    }
    
    # Overall status
    if ($allHealthy) {
        Write-Host "✓ All services healthy" -ForegroundColor Green
    }
    else {
        Write-Host "⚠ Some services unhealthy" -ForegroundColor Yellow
    }
    
    Write-Host "Next check in ${Interval}s... (Ctrl+C to stop)" -ForegroundColor Gray
    Start-Sleep -Seconds $Interval
}
