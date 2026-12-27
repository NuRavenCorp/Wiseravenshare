# 🚀 Quick Reference - Uptime Automation

## Setup Checklist (5 minutes)

```
1. Add GitHub Secrets:
   ✓ DIGITALOCEAN_ACCESS_TOKEN
   ✓ DIGITALOCEAN_APP_ID
   ✓ SLACK_WEBHOOK_URL (optional)

2. Verify Workflows Enabled:
   ✓ Uptime Monitor & Auto-Recovery
   ✓ API Recovery & Auto-Restart
   ✓ Hourly Deployment Validation

3. Test:
   ✓ Run uptime-monitor manually
   ✓ Check Slack notifications
   ✓ View GitHub Actions logs
```

## Get Your Secrets

### DigitalOcean Access Token
```
Console → Account → API → Tokens → Generate New
(personal access token with read + write)
```

### DigitalOcean App ID
```
Console → Apps → Your App → URL contains app ID
https://cloud.digitalocean.com/apps/[APP_ID]
```

### Slack Webhook URL
```
Slack → Apps → Incoming Webhooks → Create New
https://hooks.slack.com/services/T.../B.../X...
```

## Daily Operations

### Monitor Health
```
GitHub Actions tab → See all workflow runs
GitHub Issues → Filter "🚨 critical" for problems
Slack → #deployments channel for alerts
```

### Manual Recovery
```
GitHub Actions → API Recovery & Auto-Restart → Run workflow
```

### View Logs
```
GitHub Actions → Click workflow run → Expand job
DigitalOcean → Apps → Your App → Logs tab
```

## Local Development Monitoring

```powershell
# Start monitor (checks every 60 seconds)
.\scripts\Monitor-Services.ps1

# With faster checks and Slack
.\scripts\Monitor-Services.ps1 -Interval 30 -SlackWebhook "URL"

# Without auto-restart (manual only)
.\scripts\Monitor-Services.ps1 -NoAutoRestart
```

## Status Endpoints

| Service | Endpoint | Local |
|---------|----------|-------|
| API | `https://api.wiseravenshare.com/api/health` | `http://localhost:5242/api/health` |
| Website | `https://wiseravenshare.com` | `http://localhost:5242` |
| Matrix | `http://localhost:8005/health` | `http://localhost:8005/health` |

Test locally:
```powershell
curl http://localhost:5242/api/health
curl http://localhost:8005/health
```

## Automation Runs

| Workflow | Frequency | Action |
|----------|-----------|--------|
| **Uptime Monitor** | Every 5 min | Check health, trigger recovery |
| **API Recovery** | On-demand + auto | Redeploy, verify, notify |
| **Deployment Validation** | Every hour | Full validation, create issues |

## Notification Types

### 🚨 Critical Alert
- Service down
- Recovery failed
- Max restart attempts exceeded
- **Action**: Immediate manual intervention

### ⏳ Recovery in Progress
- Recovery started automatically
- Waiting for stabilization
- **Action**: Monitor progress

### ✅ All Healthy
- Routine health check passed
- Recovery successful
- **Action**: No action needed

### 📊 Hourly Report
- Routine validation
- Deployment status
- Component health
- **Action**: Review if any issues

## Troubleshooting Quick Links

| Problem | Solution |
|---------|----------|
| Workflow not running | Check repo has recent commits |
| No Slack messages | Verify webhook URL in secrets |
| Auto-restart not working | Check port availability, admin rights |
| Recovery keeps failing | Check DigitalOcean app logs |
| Health endpoint 404 | Verify app is deployed and running |

## Emergency Procedures

### If Website is Down

1. **Check GitHub Actions** → View latest uptime-monitor run
2. **Check Slack** → Look for recent alerts
3. **Manual trigger** → Actions → API Recovery → Run workflow
4. **If still down** → Check DigitalOcean console for errors
5. **Last resort** → DigitalOcean → Apps → Restart

### If Automated Recovery Fails

1. **Don't panic** → GitHub issue was created with details
2. **Read the issue** → Find the error message
3. **Check DigitalOcean logs** → Look for startup errors
4. **Fix the issue** → Update code, re-push to main
5. **Manual redeploy** → Trigger recovery workflow again

### If You Miss Alerts

1. **Check GitHub Issues** → Filter by "🚨 critical"
2. **Review Actions logs** → See what happened
3. **Check Slack history** → Find when it went down
4. **Assess impact** → How long was it down?

## Configuration Files

```
.github/workflows/uptime-monitor.yml          # Health checks (5 min)
.github/workflows/api-recovery.yml            # Recovery logic
.github/workflows/deployment-validation.yml   # Hourly validation
.github/workflows/AUTOMATION_GUIDE.md         # Detailed docs
scripts/Monitor-Services.ps1                  # Local monitoring
UPTIME_AUTOMATION.md                          # Full guide
QUICK_REFERENCE.md                            # This file
```

## Commands

### Test Local Services
```powershell
# Check if services are running
netstat -ano | Select-String ":5242|:8005|:5011"

# Kill hung process
taskkill /PID 12345 /F

# Restart services
.\scripts\Start-Services.ps1
```

### Git Operations
```bash
# Commit automation setup
git add .github/workflows/ scripts/ *.md
git commit -m "Add uptime monitoring automation"
git push origin main

# Check workflow status
gh workflow list
gh run list --workflow=uptime-monitor.yml
```

## Key Concepts

**Health Check**: HTTP request to verify service is running
**Recovery**: Automated redeployment and restart
**Webhook**: Slack notification endpoint
**DigitalOcean App ID**: Unique identifier for your deployed app
**GitHub Secret**: Encrypted credential stored safely

## Learning Resources

- 📖 [GitHub Actions Docs](https://docs.github.com/en/actions)
- 📖 [DigitalOcean App Platform](https://docs.digitalocean.com/products/app-platform/)
- 📖 [Slack Webhooks](https://api.slack.com/messaging/webhooks)
- 📖 [PowerShell Remoting](https://learn.microsoft.com/en-us/powershell/scripting/learn/remoting/running-remote-commands)

## Support

Need help? Check:
1. `UPTIME_AUTOMATION.md` - Full documentation
2. `.github/workflows/AUTOMATION_GUIDE.md` - Workflow details
3. GitHub Actions logs - Workflow execution details
4. DigitalOcean console - App and deployment status

---

**Setup Time**: ~5 minutes ⏱️
**Maintenance**: ~0 hours/month (fully automated) 🤖
**Cost**: Free ✅

Made with ❤️ for WiseRavenShare uptime
