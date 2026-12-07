# Start-WiseRavenShare-Api-Prod.ps1
#
# Starts (or recreates) wiseravenshare-api-prod with the correct production env.
# Run this if the container is missing (e.g. after docker system prune).
# If the container already exists and is running, this is a no-op.
#
# Prerequisites:
#   - Image wiseravenshare-api:local must be built:
#       docker build -f wiseravenshare.Server/Dockerfile.api -t wiseravenshare-api:local .
#   - R2 blob storage access key/secret should be replaced below before rebuilding.
#
# Usage:
#   .\scripts\Start-WiseRavenShare-Api-Prod.ps1

$ErrorActionPreference = "Stop"
$ContainerName = "wiseravenshare-api-prod"
$Image         = "wiseravenshare-api:local"

$state = docker inspect --format '{{.State.Status}}' $ContainerName 2>&1
if ($LASTEXITCODE -eq 0 -and $state -eq "running") {
    Write-Host "$ContainerName is already running."
    exit 0
}

if ($LASTEXITCODE -eq 0 -and $state -ne "running") {
    Write-Host "$ContainerName exists but is stopped — starting..."
    docker start $ContainerName
    exit 0
}

Write-Host "Container $ContainerName not found — creating from image $Image ..."

# ── Credentials — keep in sync with .env ──────────────────────────────────────
# DB password source: .env.txt  (PGPASSWORD=<DB_PASSWORD_FROM_DO>)
# R2 keys:           replace <R2_...> placeholders once you have the 32-char token
$dbConn = "Host=<DB_HOST>;Port=25060;Database=defaultdb;Username=doadmin;Password=<DB_PASSWORD_FROM_DO>;SSL Mode=Require;Trust Server Certificate=true"

$envArgs = @(
    "App__PublicBaseUrl=https://wiseravenshare.com"
    "ASPNETCORE_ENVIRONMENT=Production"
    "ASPNETCORE_URLS=http://0.0.0.0:10000"
    "Authentication__AllowSelfRegistration=true"
    "Authentication__Jwt__Key=WRS-Production-JWT-Secret-Key-2026-WiseravenShare-Platform-Secure"
    "Authentication__OAuthProviders__Google__ClientId=996192652235-afardun5qotvn1f4ckqrru5s74nos8re.apps.googleusercontent.com"
    "Authentication__OAuthProviders__Google__RedirectUri=https://wiseravenshare.com/api/auth/oauth/google/callback"
    "Authentication__Users__0__Email=admin@wiseravenshare.com"
    "Authentication__Users__0__Name=Wiseraven Admin"
    "Authentication__Users__0__Password=1@Chinchin234"
    "CLIENT_ORIGIN=https://wiseravenshare.com"
    "ConnectionStrings__DefaultConnection=$dbConn"
    "Persistence__RequireDatabase=true"
    "PythonServices__Enabled=false"
    # R2 blob storage — replace with 32-char Cloudflare R2 API token
    "Storage__Blob__AccessKey=<R2_ACCESS_KEY_32_CHARS>"
    "Storage__Blob__SecretKey=<R2_SECRET_KEY>"
    "Storage__Blob__BucketName=wrs-007-1space"
    "Storage__Blob__CdnPublicBaseUrl=https://pub-959e394b8abc4dd0aa38200a8bf2fb7f.r2.dev"
    "Storage__Blob__Endpoint=https://bd21cb9d2d9da09ed6e8f9337c01c9c9.r2.cloudflarestorage.com"
    "Storage__Blob__ProjectFolder=wiseravenshare/"
    "Storage__Blob__PublicBaseUrl=https://pub-959e394b8abc4dd0aa38200a8bf2fb7f.r2.dev"
    "Storage__Blob__Region=auto"
    # RavenChat AI assistant — routes to NuRavenCorpLLM via wise-ravens.com
    "RavenAssistant__Llm__BaseUrl=https://wise-ravens.com"
    "RavenAssistant__Llm__ChatCompletionsPath=/v1/generate"
)

$envFlags = ($envArgs | ForEach-Object { "-e `"$_`"" }) -join ' '
Invoke-Expression "docker run -d --name $ContainerName --restart unless-stopped -p 10000:10000 $envFlags $Image"
Write-Host "Container $ContainerName created. Waiting for health check..."
Start-Sleep 20
docker ps --format "table {{.Names}}`t{{.Status}}" | Select-String $ContainerName
