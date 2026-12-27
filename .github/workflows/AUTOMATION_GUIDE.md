# WiseRavenShare Uptime Automation Setup

This directory contains automated workflows to keep WiseRavenShare up and running 24/7.

## Workflows Overview

### 1. **uptime-monitor.yml** (Runs every 5 minutes)
- Checks API health (`api.wiseravenshare.com/api/health`)
- Checks website health (`wiseravenshare.com`)
- Automatically triggers recovery if unhealthy
- Sends Slack notifications for status changes

### 2. **api-recovery.yml** (On-demand + triggered by uptime-monitor)
- Triggered when API health check fails
- Redeploys the app on DigitalOcean
- Verifies recovery with health checks
- Sends detailed recovery status to Slack
- Can be manually triggered via GitHub Actions

### 3. **deployment-validation.yml** (Runs hourly)
- Validates DigitalOcean app deployment phase
- Checks component health
- Creates GitHub issues if problems detected
- Sends hourly validation reports to Slack

## Setup Instructions

### 1. Configure GitHub Secrets

Add these secrets to your repository (`Settings > Secrets and variables > Actions`):

```
DIGITALOCEAN_ACCESS_TOKEN      # DigitalOcean API token (get from DO console)
DIGITALOCEAN_APP_ID            # Your DigitalOcean App Platform ID
SLACK_WEBHOOK_URL              # Slack incoming webhook URL (optional but recommended)
```

#### Getting DigitalOcean Token:
1. Go to DigitalOcean Console → Account → API → Tokens
2. Create a new Personal Access Token (read + write)
3. Add to GitHub Secrets as `DIGITALOCEAN_ACCESS_TOKEN`

#### Getting DigitalOcean App ID:
1. Go to DigitalOcean Console → Apps
2. Click your WiseRavenShare app
3. The App ID is in the URL: `https://cloud.digitalocean.com/apps/<APP_ID>`
4. Add to GitHub Secrets as `DIGITALOCEAN_APP_ID`

#### Getting Slack Webhook URL (Optional):
1. Go to Slack → Your Workspace → Apps → Incoming Webhooks
2. Create a new webhook pointing to your #deployments or #alerts channel
3. Copy the webhook URL
4. Add to GitHub Secrets as `SLACK_WEBHOOK_URL`

### 2. Verify Workflows Are Enabled

1. Go to your repository → **Actions**
2. Confirm all three workflows appear:
   - `Uptime Monitor & Auto-Recovery`
   - `API Recovery & Auto-Restart`
   - `Hourly Deployment Validation`
3. Click each workflow and confirm it's enabled

### 3. Test the Setup

#### Test Uptime Monitor:
```bash
# Go to Actions tab → Uptime Monitor & Auto-Recovery → Run workflow
# This will manually run the health check
```

#### Test API Recovery:
```bash
# Go to Actions tab → API Recovery & Auto-Restart → Run workflow
# This will manually trigger a redeployment
```

#### Test Slack Integration:
1. Run any workflow manually
2. Check your Slack channel for notifications

## Automation Details

### Health Check Frequency
- **Every 5 minutes** - Uptime monitoring with auto-recovery
- **Every hour** - Full deployment validation

### What Happens When API Goes Down

1. **5-minute check detects issue** (uptime-monitor.yml)
2. **Immediately triggers recovery** (api-recovery.yml)
3. **Recovery workflow**:
   - Redeploys app on DigitalOcean
   - Waits 30 seconds for stabilization
   - Verifies health check passes
   - Reports success/failure to Slack
4. **If recovery fails**:
   - Creates GitHub issue for manual investigation
   - Sends critical alert to Slack
   - Workflow fails to alert team

### Notifications

#### Slack Messages Include:
- Status emoji (✅ healthy, 🚨 down, ⏳ recovering)
- Service name and status
- Timestamp
- Quick action buttons (View Workflow, DigitalOcean Console)

#### GitHub Issues Created For:
- Deployment health check failures
- Auto-tagged with 🚨 critical label
- Updated hourly if still failing

## Monitoring Dashboard

To monitor uptime, check:

1. **GitHub Actions tab**
   - See all workflow runs and their status
   - Click individual runs for detailed logs

2. **GitHub Issues**
   - Filter by label `🚨 critical`
   - See all recent deployment issues

3. **Slack Channel**
   - Real-time notifications
   - Status updates and alerts

## Manual Recovery Steps

If automated recovery fails:

1. **Check GitHub Issue**
   - Open the most recent 🚨 critical issue
   - Review logs and error messages

2. **Review DigitalOcean Logs**
   - Go to DigitalOcean Console → Apps → Your App
   - Check deployment logs and app runtime logs
   - Look for errors or resource constraints

3. **Manual Redeployment**
   ```bash
   # Option A: Trigger recovery workflow manually
   # GitHub Actions → API Recovery & Auto-Restart → Run workflow
   
   # Option B: Manual DigitalOcean redeployment
   # DigitalOcean Console → Apps → Your App → Trigger Deployment
   ```

4. **Check Component Services**
   - Verify .NET backend is responding: `https://api.wiseravenshare.com/api/health`
   - Verify website loads: `https://wiseravenshare.com`
   - Check Python services if used: check logs in DigitalOcean

## Troubleshooting

### Workflow Not Triggering
- **Issue**: Scheduled workflows not running
- **Fix**: 
  1. Ensure repo has pushed commits to `main` branch
  2. GitHub requires at least one commit in past 60 days
  3. Manually trigger via Actions tab to test
  4. Check workflow syntax: `git push` triggers validation

### Slack Notifications Not Working
- **Issue**: Webhook invalid or missing
- **Fix**:
  1. Verify webhook URL in GitHub Secrets
  2. Test webhook: `curl -X POST -H 'Content-type: application/json' --data '{"text":"test"}' YOUR_WEBHOOK_URL`
  3. Check Slack workspace permissions
  4. Ensure channel is set to public

### Recovery Takes Too Long
- **Issue**: App takes >30 seconds to stabilize
- **Fix**:
  1. Increase wait time in `api-recovery.yml` (line ~60: `sleep 30`)
  2. Check DigitalOcean app size/resources
  3. Review startup scripts and dependencies

### False Alarms (Down But Actually Up)
- **Issue**: Health checks failing but service responding
- **Fix**:
  1. Verify health check endpoint exists: `curl https://api.wiseravenshare.com/api/health`
  2. Update endpoint in `uptime-monitor.yml` if needed
  3. Increase timeout if endpoint is slow

## Scaling Up

### Add More Health Checks
Edit `uptime-monitor.yml` to add more endpoints:
```yaml
- name: Check Custom Endpoint
  run: |
    curl -s https://api.wiseravenshare.com/api/custom-endpoint
```

### Add More Services
Duplicate workflow and modify for different services (e.g., separate Python service monitoring)

### Add More Alert Channels
- Add PagerDuty notifications for critical alerts
- Add email notifications via GitHub
- Integrate with status page (e.g., statuspage.io)

## Cost Implications

- **GitHub Actions**: Free for public repos, 2000 minutes/month for private (this setup uses ~100 minutes/month)
- **DigitalOcean API calls**: Free tier includes ample calls
- **Slack**: Free tier works fine, messages sent only on status changes

## Support & Next Steps

1. **Commit these workflows**:
   ```bash
   git add .github/workflows/
   git commit -m "Add uptime monitoring and auto-recovery workflows"
   git push origin main
   ```

2. **Configure secrets** (see Setup Instructions above)

3. **Test workflows** (see Testing section)

4. **Monitor** via GitHub Actions, Issues, and Slack

5. **Iterate** - adjust check frequency, timeout values, and notifications based on your needs

---

For more info on GitHub Actions workflows: https://docs.github.com/en/actions
For DigitalOcean App Platform docs: https://docs.digitalocean.com/products/app-platform/
