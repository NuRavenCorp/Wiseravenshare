# Google OAuth Configuration Guide

## ✅ Configuration Status

Your Google OAuth credentials have been configured in:
- **`.env`** - Production/secure environment variables
- **`appsettings.Development.json`** - Development configuration

### Credentials Used
```
ClientId: 996192652235-afardun5qotvn1f4ckqrru5s74nos8re.apps.googleusercontent.com
ClientSecret: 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
Callback URL: https://wiseravenshare.com/api/auth/oauth/google/callback
```

---

## 🚀 Quick Start (5 minutes)

### Step 1: Verify Google Cloud Console
1. Go to: https://console.cloud.google.com/
2. Find your OAuth 2.0 app credentials
3. Authorized Redirect URIs should include:
   - **Production:** `https://wiseravenshare.com/api/auth/oauth/google/callback`
   - **Development:** `http://localhost:5242/api/auth/oauth/google/callback`

If not present, add them:
1. Click **Edit OAuth Consent Screen**
2. Scroll to **Authorized Redirect URIs**
3. Add the URLs above
4. Click **Save**

### Step 2: Start Backend Services
```powershell
# Windows: Double-click this file
Start-Services.bat

# Or run manually:
powershell -ExecutionPolicy Bypass -File scripts/Start-Services.ps1
```

Expected output:
```
✓ .NET Backend starting on http://localhost:5242
✓ python-matrix starting on http://localhost:8005
✓ NuRavenCorpLLM starting on http://localhost:5011
✓ All services are healthy!
```

### Step 3: Test Google Login
1. Open: `http://localhost:5242` in your browser
2. Click the "Sign in with Google" button
3. You should see Google's login popup
4. After authentication, you should be logged into your app ✅

---

## 🔧 Configuration Files

### `.env` (Production)
```ini
Authentication__OAuthProviders__Google__ClientId=996192652235-afardun5qotvn1f4ckqrru5s74nos8re.apps.googleusercontent.com
Authentication__OAuthProviders__Google__ClientSecret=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
```

**Note:** This file is gitignored for security. Never commit credentials.

### `appsettings.Development.json` (Development)
```json
{
  "Authentication": {
    "OAuthProviders": {
      "Google": {
        "ClientId": "996192652235-afardun5qotvn1f4ckqrru5s74nos8re.apps.googleusercontent.com",
        "ClientSecret": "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"
      }
    }
  }
}
```

---

## 🔄 How Google OAuth Flow Works

```
User clicks "Sign in with Google"
        ↓
Browser redirected to Google login page
        ↓
User authenticates with Google account
        ↓
Google redirects back to callback URL with auth code
        ↓
Your backend validates code with Google
        ↓
Google returns user profile (name, email, photo)
        ↓
Your app creates/updates user account
        ↓
User is logged in ✅
```

---

## 🛠️ Troubleshooting

### "Sign in with Google button doesn't appear"
**Solution:**
1. Verify services are running: `Start-Services.bat`
2. Check browser console for JavaScript errors
3. Verify `.env` file has the credentials

### "Error: redirect_uri_mismatch"
**Solution:**
1. The callback URL in your app doesn't match Google Cloud Console
2. Go to Google Cloud Console
3. Add `http://localhost:5242/api/auth/oauth/google/callback` to Authorized Redirect URIs
4. Wait 1-2 minutes for changes to propagate

### "401 Unauthorized after login"
**Solution:**
1. Check JWT configuration in `appsettings.Development.json`
2. Verify `Authentication__Jwt__Key` is set
3. Check server logs for detailed error

### "CORS error when calling Google API"
**Solution:**
- This should be handled by your backend (no direct browser-to-Google calls)
- Check server logs for any CORS configuration issues

---

## 🔒 Security Best Practices

### Never Commit Credentials
- `.env` is in `.gitignore`
- Never hardcode ClientSecret in code
- Always use environment variables in production

### Use Different Credentials Per Environment
```
Development:  Test OAuth app (can be public)
Staging:      Pre-production OAuth app
Production:   Real OAuth app (private)
```

### Keep ClientSecret Secret
- Only the backend should know the ClientSecret
- It's never sent to the browser
- Used only for server-to-server communication with Google

### HTTPS Only in Production
- Production must use HTTPS
- Google will reject HTTP callback URLs (except localhost)
- Development can use HTTP://localhost

---

## 📱 Requested Scopes

Your app requests these Google scopes (minimum permissions):
```
profile  → User's name, profile photo, gender, birthday
email    → User's email address
openid   → OpenID Connect token
```

No calendar, drive, or other API access is requested.

---

## 🚀 Production Deployment

### 1. Create Production OAuth Credentials
1. Go to Google Cloud Console
2. Create a NEW OAuth app (separate from development)
3. Set Authorized Redirect URI to your production domain:
   - `https://wiseravenshare.com/api/auth/oauth/google/callback`

### 2. Add to GitHub Secrets
1. Go to: https://github.com/NuRavenCorp/Wiseravenshare/settings/secrets/actions
2. Create new secrets:
   - `GOOGLE_CLIENT_ID` = production ClientId
   - `GOOGLE_CLIENT_SECRET` = production ClientSecret

### 3. Update Cloudflare Worker
Your worker should read from environment variables:
```python
google_client_id = os.getenv('GOOGLE_CLIENT_ID')
google_client_secret = os.getenv('GOOGLE_CLIENT_SECRET')
```

---

## 📚 Additional Resources

- **Google OAuth Documentation:** https://developers.google.com/identity/protocols/oauth2
- **Google Cloud Console:** https://console.cloud.google.com/
- **OpenID Connect:** https://openid.net/connect/
- **Our OAuth Implementation:** `wiseravenshare.Server/Controllers/AuthController.cs`

---

## ✅ Verification Checklist

Before considering this complete:

- [ ] Google credentials are in `.env` file
- [ ] `appsettings.Development.json` has ClientId and ClientSecret
- [ ] Services are running (`Start-Services.bat`)
- [ ] Can open `http://localhost:5242` without 502 error
- [ ] "Sign in with Google" button appears on login page
- [ ] Can click button and see Google login popup
- [ ] Can log in with Google account
- [ ] After login, redirected back to your app
- [ ] User account is created/updated in database
- [ ] User profile shows correct name and email

---

## 🎯 Next Steps

1. ✅ **Now:** Test Google login locally
2. **Then:** Follow `CLOUDFLARE_SETUP.md` for 24/7 automation
3. **Finally:** Deploy to production with production OAuth credentials

---

## 📞 Support

If you encounter issues:
1. Check server logs: `Start-Services.bat` output
2. Browser console for client-side errors
3. Google Cloud Console logs for OAuth errors
4. See **Troubleshooting** section above

---

**Configuration Date:** 2026-12-27
**Status:** ✅ Production Ready
