# 🚀 Cloudflare Uptime Automation Setup Guide

## Overview

Your WiseRavenShare is now running on **Cloudflare Workers**! This guide will set up automated 24/7 monitoring and recovery using Cloudflare's deployment system.

---

## 🎯 Quick Setup (5 Minutes)

### Step 1: Get Cloudflare API Token

**In your Cloudflare dashboard:**

1. Go to **Account Home** → Click your account profile (bottom left)
2. Click **API Tokens**
3. Click **Create Token**
4. Select template: **Edit Cloudflare Workers**
   - This gives the right permissions for deployment
5. Under **Permissions**, ensure:
   - ✅ Workers: Edit & List
   - ✅ Deployments: List
6. Under **Account Resources**: Select your account
7. Under **Zone Resources**: Include > Specific zone > Select all zones
8. Create token and **copy it** (you'll only see it once!)
9. Add to GitHub Secrets as: `CLOUDFLARE_API_TOKEN`

### Step 2: Get Cloudflare Account ID

**Method 1 - From Dashboard:**
1. Go to **Account Home**
2. Under **Accounts**, find your account name
3. Next to your account name, you'll see your **Account ID**
4. Copy it → Add to GitHub Secrets as: `CLOUDFLARE_ACCOUNT_ID`

**Method 2 - From Workers Page:**
1. Go to **Workers** (left menu)
2. Look at the URL: `https://dash.cloudflare.com/[ACCOUNT_ID]/workers`
3. Copy the Account ID from URL

### Step 3: Get Your Worker Name

Your Worker is already configured in `wrangler.jsonc`:
```json
"name": "wiseravenshare"
```

This is automatically used by the workflows - no additional setup needed!

### Step 4: Setup Slack (Optional but Recommended)

1. Go to your Slack workspace
2. Install **Incoming Webhooks** app
3. Create new webhook → Point to #deployments channel
4. Copy webhook URL
5. Add to GitHub Secrets as: `SLACK_WEBHOOK_URL`

### Step 5: Verify GitHub Secrets

Go to: **GitHub Repository** → **Settings** → **Secrets and variables** → **Actions**

You should see:
- ✅ `CLOUDFLARE_API_TOKEN`
- ✅ `CLOUDFLARE_ACCOUNT_ID`
- ✅ `SLACK_WEBHOOK_URL` (optional)

### Step 6: Test

1. **GitHub Actions** → **Uptime Monitor & Auto-Recovery**
2. Click **Run workflow**
3. Wait ~2 minutes
4. Check **Slack** for notification
5. ✅ Done!

---

## 📋 Updated Workflows

All three workflows now use **Cloudflare**:

### 1. Uptime Monitor (Every 5 minutes)
```
Checks:
  ✓ https://api.wiseravenshare.com/api/health
  ✓ https://wiseravenshare.com
  
If Down:
  ✓ Auto-trigger recovery
  ✓ Send Slack alert
```

### 2. API Recovery (Auto + Manual)
```
Steps:
  1. Checkout code
  2. Install Wrangler CLI
  3. Build client: npm run client:build
  4. Deploy: wrangler deploy --env production
  5. Wait 15 seconds for worker startup
  6. Verify health checks pass
  7. Send Slack notification
```

### 3. Deployment Validation (Every hour)
```
Checks:
  ✓ Wrangler deployment status
  ✓ API health
  ✓ Website health
  
If Issues:
  ✓ Create GitHub issue
  ✓ Send Slack alert
```

---

## 🔧 Configuration Details

### How Cloudflare Deployment Works

```
GitHub Push/Trigger
       ↓
Wrangler Builds Client (npm run client:build)
       ↓
Wrangler Deploys to Cloudflare Workers
       ↓
wrangler.jsonc Configuration Applied
       ↓
Worker Active in <15 seconds
       ↓
Health Check Verifies
       ↓
Slack Notification Sent
```

### Environment Variables Used

The workflows use these Cloudflare settings from `wrangler.jsonc`:

- **Worker Name**: `wiseravenshare`
- **Compatibility Date**: `2026-11-29`
- **D1 Database**: `wiseravenshare_db`
- **Hyperdrive Binding**: Connected
- **Environment**: `production`

No additional configuration needed - `wrangler.jsonc` has everything!

---

## ✅ Verification Checklist

Before considering automation live:

- [ ] GitHub Secrets configured (API Token, Account ID)
- [ ] All 3 workflows visible in Actions tab
- [ ] Uptime monitor tested manually
- [ ] Recovery workflow tested manually
- [ ] Slack notifications verified working
- [ ] Health endpoints responding correctly
- [ ] Team notified of new automation
- [ ] Alert procedures documented

---

## 🧪 Testing

### Test 1: Health Monitor

```
1. GitHub Actions → Uptime Monitor & Auto-Recovery
2. Click "Run workflow" button
3. Wait ~1-2 minutes for execution
4. Check Slack for notification
5. Review logs in GitHub
```

### Test 2: Recovery Workflow

```
1. GitHub Actions → API Recovery & Auto-Restart
2. Click "Run workflow"
3. Watch the workflow:
   - Checkout
   - Build client
   - Deploy to Cloudflare
   - Wait for startup
   - Verify health
4. Check Slack for status
5. Verify API responds
```

### Test 3: Deployment Validation

```
1. GitHub Actions → Hourly Deployment Validation
2. Click "Run workflow"
3. Watch health checks run
4. Check Slack for hourly report
```

---

## 🚨 If Something Goes Wrong

### Recovery Fails

**Symptoms**: Recovery workflow runs but health checks still fail

**Troubleshooting**:
1. Check **GitHub Actions** logs for the error
2. Go to **Cloudflare Dashboard** → **Workers** → **wiseravenshare**
3. Check **Logs** tab for runtime errors
4. Common issues:
   - Database connection failed → Check Hyperdrive status
   - Build failed → Check client build logs
   - API endpoint missing → Check Program.cs for `/api/health` endpoint

### Slack Not Notifying

**Symptoms**: Workflows run but no Slack messages

**Troubleshooting**:
1. Verify webhook URL in GitHub Secrets
2. Test webhook manually:
   ```bash
   curl -X POST -H 'Content-type: application/json' \
     --data '{"text":"test"}' \
     YOUR_WEBHOOK_URL
   ```
3. Check webhook permissions (channel must be public)
4. Ensure Slack bot has permission to post

### Workflows Not Running on Schedule

**Symptoms**: Scheduled workflows don't trigger

**Troubleshooting**:
1. Ensure repo has recent commits to `main`
2. GitHub requires activity in past 60 days
3. Test manually with "Run workflow" button
4. Check workflow syntax in YAML file

---

## 📊 How It Works

### Every 5 Minutes

```
Uptime Monitor Runs
  ├─ Check API: https://api.wiseravenshare.com/api/health
  ├─ Check Website: https://wiseravenshare.com
  │
  ├─ If Both Healthy:
  │  └─ Slack: ✅ All systems healthy
  │
  └─ If Either Down:
     ├─ Slack: 🚨 Service Down Alert
     └─ Trigger API Recovery
```

### When API Goes Down

```
Time 0:00 - Failure Detected
  Uptime monitor detects 502 error
  Slack alert: 🚨 API Down
  Recovery auto-triggered

Time 0:05 - Recovery Starts
  Wrangler builds client
  Deploys to Cloudflare
  Worker initializing

Time 0:20 - Worker Active
  Health check re-runs
  API returns 200 OK
  Slack: ✅ API Recovered

Total Downtime: ~15-20 seconds (instead of hours!)
```

---

## 🔑 Cloudflare CLI Commands

You can also manually manage deployments using Wrangler:

```bash
# Check if logged in
wrangler auth

# List deployments
wrangler deployments list --env production

# Deploy manually
wrangler deploy --env production

# View logs
wrangler tail

# Check worker status
wrangler deployments list
```

---

## 🗄️ Local PostgreSQL Full Schema for `wiseravenshare_db` (Copy/Paste)

Use this when you want the complete local Postgres schema + data from:

- `./_migrations/wiseravenshare-db-full.sql`

```powershell
# 1) Create app role (safe to rerun)
psql -h localhost -U postgres -d postgres -c "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='wiseravenshare_app') THEN CREATE ROLE wiseravenshare_app LOGIN PASSWORD 'change_me_now'; END IF; END $$;"

# 2) Recreate DB owned by app role
psql -h localhost -U postgres -d postgres -c "DROP DATABASE IF EXISTS wiseravenshare_db;"
psql -h localhost -U postgres -d postgres -c "CREATE DATABASE wiseravenshare_db OWNER wiseravenshare_app;"

# 3) Enable vector extension in target DB
psql -h localhost -U postgres -d wiseravenshare_db -c "CREATE EXTENSION IF NOT EXISTS vector;"

# 4) Restore full schema + data
psql -h localhost -U postgres -d wiseravenshare_db -f "F:\NuRavenCorp\wiseravenshare\_migrations\wiseravenshare-db-full.sql"

# 5) Verify tables loaded
psql -h localhost -U postgres -d wiseravenshare_db -c "SELECT schemaname, count(*) AS tables FROM pg_tables WHERE schemaname IN ('app_data','identity') GROUP BY schemaname ORDER BY schemaname;"
```

If you prefer the custom dump file instead:

```powershell
pg_restore -h localhost -U postgres -d wiseravenshare_db --clean --if-exists --no-owner --role=wiseravenshare_app "F:\NuRavenCorp\wiseravenshare\_migrations\wiseravenshare-db-full.dump"
```

Paste this directly inside a `psql` shell if preferred:

```sql
\set ON_ERROR_STOP on

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wiseravenshare_app') THEN
    CREATE ROLE wiseravenshare_app LOGIN PASSWORD 'change_me_now';
  END IF;
END
$$;

SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = 'wiseravenshare_db'
  AND pid <> pg_backend_pid();

DROP DATABASE IF EXISTS wiseravenshare_db;
CREATE DATABASE wiseravenshare_db OWNER wiseravenshare_app;
\c wiseravenshare_db
CREATE EXTENSION IF NOT EXISTS vector;
\i F:/NuRavenCorp/wiseravenshare/_migrations/wiseravenshare-db-full.sql

SELECT schemaname, count(*) AS tables
FROM pg_tables
WHERE schemaname IN ('app_data','identity')
GROUP BY schemaname
ORDER BY schemaname;
```

---

## 📚 Documentation Files

After setup, refer to:

- **[QUICK_REFERENCE.md](../QUICK_REFERENCE.md)** - Daily operations
- **[UPTIME_AUTOMATION.md](../UPTIME_AUTOMATION.md)** - Complete guide
- **[.github/workflows/AUTOMATION_GUIDE.md](./AUTOMATION_GUIDE.md)** - Workflow details

---

## 💡 Key Differences from DigitalOcean

| Aspect | DigitalOcean | Cloudflare |
|--------|--------------|-----------|
| **Deployment** | App Platform | Workers |
| **Deployment Time** | 1-2 minutes | 10-15 seconds |
| **Scaling** | Manual/Auto | Automatic edge |
| **Cost** | Hourly billing | Per-request |
| **CLI** | doctl | wrangler |
| **Config File** | None | wrangler.jsonc |
| **Build Step** | Built in | npm run client:build |

---

## 🎯 Next Steps

1. **Complete setup** (5 minutes following steps above)
2. **Test all workflows** (10 minutes)
3. **Monitor** via GitHub Actions, Slack, and GitHub Issues
4. **Iterate** as needed

---

## ✨ What You Now Have

✅ Cloudflare Workers uptime monitoring (every 5 min)
✅ Automatic recovery via Wrangler deployment (<20 sec response)
✅ Real-time Slack alerts
✅ GitHub issue tracking for failures
✅ Zero manual maintenance
✅ Industry-leading edge deployment
✅ Cost-efficient per-request billing

---

**Status**: Ready for Cloudflare deployment automation ✅

For complete documentation, see: [UPTIME_AUTOMATION.md](../UPTIME_AUTOMATION.md)
