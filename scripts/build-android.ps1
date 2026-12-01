# Run from Windows PowerShell or PowerShell 7 with an Android SDK and a full JDK.
param([string]$OutputDirectory = 'artifacts')
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $project
try {
    if (-not $env:JAVA_HOME -or -not (Test-Path "$env:JAVA_HOME/bin/jlink.exe")) { throw 'Set JAVA_HOME to a full JDK 17.' }
    if (-not $env:ANDROID_HOME) { throw 'Set ANDROID_HOME to the Android SDK directory.' }
    $env:NODE_ENV = 'production'
    $env:EXPO_NO_TELEMETRY = '1'
    $app = (Get-Content -Raw -Encoding utf8 app.json | ConvertFrom-Json).expo
    $nativeGradle = if (Test-Path 'android/app/build.gradle') { Get-Content -Raw 'android/app/build.gradle' } else { '' }
    $codePattern = '(?m)^\s*versionCode\s+' + [regex]::Escape([string]$app.android.versionCode) + '\s*$'
    $namePattern = '(?m)^\s*versionName\s+"' + [regex]::Escape($app.version) + '"\s*$'
    if (-not (Test-Path 'android/gradlew.bat') -or $nativeGradle -notmatch $codePattern -or $nativeGradle -notmatch $namePattern) {
        & npx.cmd expo prebuild --platform android --no-install
        if ($LASTEXITCODE) { throw 'Android prebuild failed.' }
    }
    & ./android/gradlew.bat -p android :app:assembleRelease --console=plain --max-workers=4
    if ($LASTEXITCODE) { throw 'Release compilation failed.' }

    $signingDirectory = Join-Path $env:LOCALAPPDATA 'SignalBuild/signing'
    New-Item -ItemType Directory -Path $signingDirectory -Force | Out-Null
    $storeFile = Join-Path $signingDirectory 'signal-personal.p12'
    $passwordFile = Join-Path $signingDirectory 'password.dpapi'
    if ((Test-Path $storeFile) -and -not (Test-Path $passwordFile)) { throw 'Missing signing password. Recover the original credentials before updating the app.' }
    if (-not (Test-Path $passwordFile)) {
        $bytes = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $protected = ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
        $protected | ConvertFrom-SecureString | Set-Content -LiteralPath $passwordFile
    }
    $protected = (Get-Content -Raw -LiteralPath $passwordFile).Trim() | ConvertTo-SecureString
    $credential = New-Object System.Net.NetworkCredential('signal', $protected)
    $env:SIGNAL_SIGNING_PASS = $credential.Password
    if (-not (Test-Path $storeFile)) {
        & "$env:JAVA_HOME/bin/keytool.exe" -genkeypair -keystore $storeFile -storetype PKCS12 -storepass:env SIGNAL_SIGNING_PASS -alias signal -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Signal.ai'
        if ($LASTEXITCODE) { throw 'Signing key creation failed.' }
    }
    New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
    $apk = Join-Path (Resolve-Path $OutputDirectory) 'Signal.ai.apk'
    $signer = Join-Path $env:ANDROID_HOME 'build-tools/36.0.0/apksigner.bat'
    & $signer sign --ks $storeFile --ks-key-alias signal --ks-pass env:SIGNAL_SIGNING_PASS --v4-signing-enabled false --out $apk 'android/app/build/outputs/apk/release/app-release.apk'
    if ($LASTEXITCODE) { throw 'APK signing failed.' }
    & $signer verify --verbose --print-certs $apk
    if ($LASTEXITCODE) { throw 'APK verification failed.' }
    $badging = & (Join-Path $env:ANDROID_HOME 'build-tools/36.0.0/aapt.exe') dump badging $apk
    $identity = "package: name='$($app.android.package)' versionCode='$($app.android.versionCode)' versionName='$($app.version)'"
    if ($LASTEXITCODE -or -not ($badging -like "$identity*")) { throw 'Signed APK package or version differs from app.json.' }
    Get-FileHash -Algorithm SHA256 -LiteralPath $apk
} finally {
    Remove-Item Env:SIGNAL_SIGNING_PASS -ErrorAction SilentlyContinue
    Pop-Location
}
