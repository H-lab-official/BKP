$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if (-not (Test-Path -LiteralPath '.env')) {
        Copy-Item -LiteralPath '.env.example' -Destination '.env'
        throw 'Created .env. Set PostgreSQL connection values before starting.'
    }
    if (-not (Test-Path -LiteralPath 'dist/index.html')) {
        npm ci
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
        npm run build
        if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed' }
    }
    cargo run --manifest-path backend/Cargo.toml
    if ($LASTEXITCODE -ne 0) { throw 'Rust server failed' }
} finally { Pop-Location }
