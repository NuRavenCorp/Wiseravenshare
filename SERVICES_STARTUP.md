# Starting WiseRavenShare Services

This guide explains how to run all backend services needed for WiseRavenShare development.

## Quick Start (Windows)

### Option A: One-Click Batch File
Double-click `Start-Services.bat` in the repo root. It will:
1. Request admin privileges
2. Start all services in background
3. Test connectivity
4. Keep the terminal open

### Option B: PowerShell
```powershell
cd E:\NuRavenCorp\wiseravenshare
powershell -ExecutionPolicy Bypass -File scripts/Start-Services.ps1
```

### Option C: Manual (All Foreground - for debugging)
In 3 separate terminals:

**Terminal 1 (.NET Backend):**
```powershell
cd E:\NuRavenCorp\wiseravenshare\wiseravenshare.Server
dotnet run --urls "http://localhost:5242"
```

**Terminal 2 (python-matrix via WSL):**
```powershell
wsl -e bash -c "cd /mnt/e/NuRavenCorp/wiseravenshare/wiseravenshare.Server/python-matrix && source .venv/bin/activate && uvicorn main:app --host 0.0.0.0 --port 8005"
```

**Terminal 3 (NuRavenCorpLLM via WSL):**
```powershell
wsl -e bash -c "cd /mnt/g/NuRavenCorpLLM && source .venv311/bin/activate && python serve_openai.py --port 5011 --model-id Qwen/Qwen2.5-0.5B-Instruct"
```

---

## Service Ports

| Service | Port | URL | Purpose |
|---------|------|-----|---------|
| .NET Backend | 5242 | http://localhost:5242 | Main API server |
| python-matrix | 8005 | http://localhost:8005 | ML/engagement/karaoke |
| NuRavenCorpLLM | 5011 | http://localhost:5011 | LLM for RavenChat/Civic Assistant |

---

## Health Check

After starting, verify all services are running:

```powershell
# python-matrix
curl http://localhost:8005/health

# NuRavenCorpLLM
curl http://localhost:5011/health

# .NET Backend
curl http://localhost:5242/api/health
```

---

## Testing RavenChat & Civic Assistant

1. Open http://localhost:5242 in your browser
2. Navigate to RavenChat or Civic Assistant features
3. Services should respond with AI-generated text

**First load**: NuRavenCorpLLM downloads and loads the Qwen model (~5-10 minutes depending on internet speed)

---

## Stopping Services

If using `Start-Services.ps1` (background jobs):
```powershell
# Stop individual services
Stop-Job -Name wiseravenshare-dotnet
Stop-Job -Name python-matrix
Stop-Job -Name nuravencorpllm

# Stop all jobs
Stop-Job -Name *

# Remove completed jobs
Remove-Job -Name *
```

---

## Prerequisites

- **Windows 10/11** with WSL2 enabled
- **Ubuntu** installed in WSL (default distro)
  - Check: `wsl -l -v`
  - Install if missing: `wsl --install -d Ubuntu`
- **Python 3.10+** in Ubuntu (should already be installed)
- **.NET 8 SDK** on Windows (for C# backend)
- **Node.js 18+** on Windows (for React client build)

---

## Troubleshooting

### "WSL not found"
- Install WSL: `wsl --install -d Ubuntu`
- Restart PowerShell/terminal
- Try again

### "Port already in use"
- Check what's using the port:
  ```powershell
  netstat -ano | Select-String ":8005|:5011|:5242"
  ```
- Kill the process:
  ```powershell
  taskkill /PID <PID> /F
  ```

### NuRavenCorpLLM "CUDA not found"
- It falls back to CPU automatically (slower but works)
- If you have an NVIDIA GPU and want to use it:
  - Install NVIDIA CUDA Toolkit
  - GPU will be detected automatically

### "Module not found" in WSL
- Ubuntu venv needs dependencies:
  ```bash
  cd /mnt/e/NuRavenCorp/wiseravenshare/wiseravenshare.Server/python-matrix
  source .venv/bin/activate
  pip install -r requirements.txt
  ```

---

## Architecture

```
Browser (http://localhost:5242)
  ↓
.NET Backend (port 5242)
  ├─ /api/python-matrix/* → python-matrix (port 8005)
  ├─ /api/raven-assistant/* → NuRavenCorpLLM (port 5011)
  ├─ /api/live/* → SignalR hub
  └─ /api/appointments/* → Database
```

All Python services run in WSL Ubuntu to avoid Windows compatibility issues (gunicorn, fcntl, etc.).

---

## Production Deployment

For production on Linux/Docker:
- Remove WSL usage
- Use native Linux Python services
- Deploy all services as Docker containers or systemd units
- See `docker-compose.yml` and `Dockerfile` in each service root

