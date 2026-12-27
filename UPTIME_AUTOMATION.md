# WiseRavenShare Uptime Automation Guide

This guide explains how to set up automated monitoring and recovery to keep WiseRavenShare running 24/7.

## 🎯 Overview

The uptime automation system includes:

1. **GitHub Actions Workflows** - Cloud-based monitoring with auto-recovery
2. **Local Service Monitor** - Development environment health checks
3. **Slack Integration** - Real-time alerts and status updates
4. **Auto-Recovery** - Automatic service restart and redeployment

---

## 🚀 Quick Start

### For Production (Cloud)

1. **Add GitHub Secrets**
   ```
   Go to Repository Settings → Secrets and Variables → Actions
   ```
   Add these secrets:
   - `DIGITALOCEAN_ACCESS_TOKEN` - Your DigitalOcean API token
   - `DIGITALOCEAN_APP_ID` - Your app ID from DigitalOcean console
   - `SLACK_WEBHOOK_URL` (optional) - Slack incoming webhook

2. **Verify Workflows Are Enabled**
   ```
   Go to Actions tab → Check all three workflows are listed
   ```

3. **Test the Setup**
   ```
   Actions → Uptime Monitor & Auto-Recovery → Run workflow
   ```

### For Development (Local)

```powershell
# Start the monitoring service with auto-restart
.\scripts\Monitor-Services.ps1

# With custom check interval and Slack notifications
.\scripts\Monitor-Services.ps1 -Interval 30 -SlackWebhook "https://hooks.slack.com/services/YOUR/WEBHOOK/URL"
```

---

## 📋 Configuration Steps

### Step 1: Get DigitalOcean Access Token

1. Log in to DigitalOcean Console
2. Go to **Account → API → Tokens Tab**
3. Click **Generate New**
4. Create a **Personal Access Token** with these scopes:
   - ✅ read (for getting app status)
   - ✅ write (for triggering deployments)
5. Copy the token (40 characters)
6. Add to GitHub as secret `DIGITALOCEAN_ACCESS_TOKEN`

### Step 2: Get Your DigitalOcean App ID

1. Go to DigitalOcean Console → **Apps**
2. Click your **WiseRavenShare** app
3. The URL will show: `https://cloud.digitalocean.com/apps/ABC123XYZ`
4. Copy `ABC123XYZ` (the app ID)
5. Add to GitHub as secret `DIGITALOCEAN_APP_ID`

### Step 3: (Optional) Configure Slack Notifications

1. Go to your Slack workspace
2. Install **Incoming Webhooks** app
3. Create a new webhook pointing to #deployments or #alerts
4. Copy the webhook URL: `https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXX`
5. Add to GitHub as secret `SLACK_WEBHOOK_URL`

### Step 4: Verify Secrets in GitHub

```bash
Go to Settings → Secrets and Variables → Actions
Verify all three secrets are set
```

---

## 📊 Automation Details

### Production Automation (GitHub Actions)

#### **Uptime Monitor** (Runs every 5 minutes)
- Checks `https://api.wiseravenshare.com/api/health`
- Checks `https://wiseravenshare.com` (website)
- If either fails, automatically triggers recovery
- Sends Slack notification

#### **API Recovery** (On-demand + triggered automatically)
- Redeploys your app on DigitalOcean
- Waits 30 seconds for stabilization
- Verifies health check passes
- Reports success/failure to Slack

#### **Deployment Validation** (Runs every hour)
- Verifies DigitalOcean app is in ACTIVE phase
- Performs full health checks
- Creates GitHub issue if problems detected
- Sends hourly report to Slack

### Local Automation (PowerShell)

#### **Monitor-Services.ps1**
- Checks `.NET backend` (port 5242)
- Checks `python-matrix` (port 8005)
- Checks `NuRavenCorpLLM` (port 5011)
- Auto-restarts failed services (up to 3 attempts)
- Sends Slack notifications
- Runs continuously with configurable interval

---

## 🔔 Notifications

### Slack Message Examples

**Service Down Alert:**
```
🚨 WiseRavenShare API Down
Service: api.wiseravenshare.com
Status: Unhealthy
Action: Auto-recovery triggered
```

**Recovery Success:**
```
✅ WiseRavenShare API Successfully Recovered
Service: api.wiseravenshare.com
Status: Healthy
```

**Hourly Report:**
```
📊 Hourly Deployment Validation Report
App Phase: ACTIVE
Health Status: healthy
```

### GitHub Issues

When hourly validation fails:
- **Title**: 🚨 Deployment Health Check Failed
- **Labels**: 🚨 critical, deployment, automated
- **Updates**: Commented hourly if still failing
- **Action**: Creates alert for manual investigation

---

## 🧪 Testing

### Test Uptime Monitor

```bash
# Option 1: GitHub UI
1. Go to Actions tab
2. Select "Uptime Monitor & Auto-Recovery"
3. Click "Run workflow"
4. Wait for completion and check logs

# Option 2: Command line (if you have gh CLI)
gh workflow run uptime-monitor.yml --ref main
```

### Test API Recovery

```bash
# Manually trigger recovery
# GitHub UI → Actions → API Recovery & Auto-Restart → Run workflow

# Then check:
# 1. DigitalOcean console for new deployment
# 2. Slack for notifications
# 3. Health endpoint: curl https://api.wiseravenshare.com/api/health
```

### Test Local Monitor

```powershell
# Start monitoring with 30-second intervals
.\scripts\Monitor-Services.ps1 -Interval 30

# In another terminal, stop a service to test auto-restart
Stop-Job -Name wiseravenshare-dotnet

# Monitor should detect failure and restart it within 30 seconds
```

---

## 🔧 Customization

### Change Check Frequency

**Production (GitHub Actions):**
```yaml
# Edit .github/workflows/uptime-monitor.yml
# Line 6: - cron: '*/5 * * * *'  # Every 5 minutes
# Change to: - cron: '*/2 * * * *'  # Every 2 minutes
```

**Local:**
```powershell
# Change interval parameter
.\scripts\Monitor-Services.ps1 -Interval 30  # Check every 30 seconds
```

### Add More Health Checks

Edit `.github/workflows/uptime-monitor.yml`:
```yaml
- name: Check Custom Endpoint
  run: |
    curl -s https://api.wiseravenshare.com/api/custom-check
```

### Adjust Recovery Timeout

Edit `.github/workflows/api-recovery.yml`:
```yaml
- name: Verify Recovery
  run: |
    sleep 60  # Increase from 30 to 60 seconds
    curl https://api.wiseravenshare.com/api/health
```

---

## 🚨 Troubleshooting

### Workflows Not Running

**Problem:** Scheduled workflows aren't triggering
**Solution:**
1. Ensure repo has recent commits to `main`
2. GitHub requires activity in past 60 days
3. Manually test: Actions → Run workflow button
4. Check workflow syntax: `.github/workflows/*.yml`

### No Slack Notifications

**Problem:** Slack messages not appearing
**Solution:**
1. Verify webhook URL is correct: `https://hooks.slack.com/services/...`
2. Check webhook permissions (channel is public)
3. Test webhook manually:
   ```bash
   curl -X POST -H 'Content-type: application/json' \
     --data '{"text":"Test"}' \
     YOUR_WEBHOOK_URL
   ```
4. Ensure `SLACK_WEBHOOK_URL` secret is set in GitHub

### Recovery Keeps Failing

**Problem:** API recovery triggered repeatedly
**Solution:**
1. Check DigitalOcean app logs for startup errors
2. Verify all required environment variables are set
3. Check database connectivity
4. Review recent code changes for breaking errors
5. Increase recovery timeout if startup is slow

### Local Monitor Won't Start Services

**Problem:** Services fail to restart
**Solution:**
1. Verify paths in `Monitor-Services.ps1` are correct
2. Ensure WSL is installed for python-matrix
3. Run with admin privileges: `Start-Process powershell -ArgumentList ".\scripts\Monitor-Services.ps1" -Verb RunAs`
4. Check if ports are already in use: `netstat -ano | Select-String ":5242|:8005|:5011"`

---

## 📈 Monitoring

### Check Workflow Status

```bash
# GitHub Actions tab
1. Go to Actions
2. See all workflows and their status
3. Click workflow for detailed logs

# Command line (with gh CLI)
gh workflow list
gh run list --workflow=uptime-monitor.yml
```

### View Recent Issues

```bash
# GitHub Issues tab
1. Filter by label: 🚨 critical
2. See deployment problems
3. Click issue for detailed logs
```

### Monitor Slack Channel

Set up a dedicated #deployments channel:
1. Create channel in Slack
2. Add webhook pointing to that channel
3. All notifications appear there
4. Set channel notifications to important/mentions only

---

## 💰 Cost Implications

| Service | Cost | Usage |
|---------|------|-------|
| GitHub Actions | Free | ~100 min/month (this setup) |
| DigitalOcean API | Free | <100 calls/month |
| Slack Webhooks | Free | Unlimited messages |
| **Total** | **Free** | ✅ No additional costs |

---

## 🎓 Next Steps

1. **Commit these files**
   ```bash
   git add .github/workflows/ scripts/Monitor-Services.ps1 UPTIME_AUTOMATION.md
   git commit -m "Add uptime monitoring and auto-recovery automation"
   git push origin main
   ```

2. **Configure secrets** (see Step 1-3 above)

3. **Test all workflows** (see Testing section)

4. **Monitor** via:
   - GitHub Actions tab
   - GitHub Issues (search "🚨 critical")
   - Slack channel

5. **Tune** based on your needs:
   - Adjust check frequency
   - Add more health checks
   - Modify notification channels

---

## 📞 Support

### Common Questions

**Q: How often are services checked?**
A: Every 5 minutes in production, configurable for local (default 60s)

**Q: What happens if recovery fails?**
A: GitHub issue created, Slack alert sent, manual investigation required

**Q: Can I disable auto-recovery?**
A: Yes - remove the trigger from `api-recovery.yml` or run local monitor with `-NoAutoRestart`

**Q: How do I test without affecting production?**
A: Use `-Interval 10` for faster local testing, or use workflow's Run button for one-time tests

### Getting Help

1. Check workflow logs: Actions tab → Workflow run → Logs
2. Check GitHub issues: Issues tab → Filter "🚨 critical"
3. Review this guide's troubleshooting section
4. Check DigitalOcean app logs and status

---

## 📝 Workflow Files

- `.github/workflows/uptime-monitor.yml` - 5-minute health checks
- `.github/workflows/api-recovery.yml` - Recovery orchestration
- `.github/workflows/deployment-validation.yml` - Hourly validation
- `.github/workflows/AUTOMATION_GUIDE.md` - Detailed workflow documentation
- `scripts/Monitor-Services.ps1` - Local development monitor
- `UPTIME_AUTOMATION.md` - This file

---

## ✅ Checklist

Before going live with automations:

- [ ] Add `DIGITALOCEAN_ACCESS_TOKEN` to GitHub secrets
- [ ] Add `DIGITALOCEAN_APP_ID` to GitHub secrets
- [ ] (Optional) Add `SLACK_WEBHOOK_URL` to GitHub secrets
- [ ] Verify all workflows appear in Actions tab
- [ ] Test uptime-monitor manually
- [ ] Test api-recovery manually
- [ ] Check Slack notifications work
- [ ] Verify health endpoints respond correctly
- [ ] Review workflow logs for any errors
- [ ] Document team alert response procedures
- [ ] Set up on-call rotation in Slack

---

**Last Updated:** 2026-12-27
**Status:** Production Ready ✅
