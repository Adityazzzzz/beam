[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$Interactive, # Press Enter to accept, type to override, or 's' to skip
    [switch]$NoVerify     # Pass --no-verify to git commit
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Get-SymbolFromLine {
    param([string]$Code, [string]$Ext)

    $t = $Code.Trim()
    if (-not $t) { return $null }

    switch ($Ext) {
        { $_ -in '.md', '.mdx' } {
            if ($t -match '^#{1,4}\s+(.+)$') { return $Matches[1].Trim() }
        }
        { $_ -in '.json', '.jsonc' } {
            if ($t -match '^"([^"]{1,35})"\s*:') { return $Matches[1] }
        }
        { $_ -in '.yml', '.yaml', '.toml', '.ini' } {
            if ($t -match '^([A-Za-z0-9_.-]{1,35})\s*[:=]') { return $Matches[1] }
        }
        { $_ -in '.env', '.example' } {
            if ($t -match '^([A-Z0-9_]{2,40})\s*=') { return $Matches[1] }
        }
        { $_ -in '.css', '.scss', '.less' } {
            if ($t -match '^([.#@][A-Za-z0-9_-]+|--[A-Za-z0-9_-]+)') { return $Matches[1] }
        }
        '.sql' {
            if ($t -match '(?i)^(?:CREATE|ALTER|DROP)\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|INDEX|FUNCTION|PROCEDURE)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?([A-Za-z0-9_."`]+)') {
                return $Matches[1].Trim('"', '`')
            }
        }
    }

    # General code patterns (JS/TS, Python, PS, Go, Rust, C#, Java, PHP)
    if ($t -match '^(?:export\s+)?(?:default\s+)?(?:public|private|protected|internal|static|async|override|\s)*?(?:function|def|class|interface|struct|enum|type|func|fn|sub)\s+([A-Za-z_][A-Za-z0-9_-]*)') {
        return $Matches[1]
    }
    if ($t -match '^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?(?:\(|function\b)') {
        return $Matches[1]
    }
    if ($t -match '^(?:def|function)\s+([A-Za-z_][A-Za-z0-9_:-]*)') {
        return $Matches[1]
    }

    return $null
}

function Join-ShortList {
    param([System.Collections.Generic.IEnumerable[string]]$Items, [int]$Max = 3)
    $arr = @($Items | Select-Object -Unique)
    if ($arr.Count -eq 0) { return '' }
    if ($arr.Count -le $Max) { return ($arr -join ', ') }
    return (($arr | Select-Object -First $Max) -join ', ') + " (+$($arr.Count - $Max) more)"
}

function Get-HumanCommitMessage {
    param(
        [Parameter(Mandatory)][string]$Status, # A, M, D
        [Parameter(Mandatory)][string]$Path
    )

    $name = Split-Path $Path -Leaf
    $ext  = ([System.IO.Path]::GetExtension($Path)).ToLowerInvariant()
    $verb = switch ($Status[0]) {
        'A' { 'Add' }
        'M' { 'Update' }
        'D' { 'Delete' }
        default { 'Change' }
    }

    # Check binary via numstat (- - <path>)
    $numstat = (git -c core.quotepath=false diff --cached --numstat -- "$Path") -join ''
    if ($numstat -match '^-\s+-\s+') {
        if (Test-Path -LiteralPath $Path) {
            $kb = [math]::Round((Get-Item -LiteralPath $Path).Length / 1KB, 1)
            return "$verb $name (binary, $kb KB)"
        }
        return "$verb $name (binary)"
    }

    $diff = @(git -c core.quotepath=false diff --cached -U0 -- "$Path")

    # Whitespace-only check for modified files
    if ($Status[0] -eq 'M' -and $diff.Count -gt 0) {
        $nonWs = @(git -c core.quotepath=false diff --cached -w -- "$Path")
        if ($nonWs.Count -eq 0) {
            return "Update ${name}: formatting / whitespace only"
        }
    }

    $addedSyms   = [System.Collections.Generic.List[string]]::new()
    $removedSyms = [System.Collections.Generic.List[string]]::new()
    $contextSyms = [System.Collections.Generic.List[string]]::new()

    $addedLines = 0
    $removedLines = 0
    $nonImportChanges = 0

    foreach ($line in $diff) {
        # Hunk enclosing context (e.g. @@ -12,3 +12,6 @@ function verifyToken)
        if ($line -match '^@@ [^@]+ @@\s+(.+)$') {
            $ctx = $Matches[1].Trim()
            # Clean signature noise down to identifier/heading
            $ctx = ($ctx -replace '^.*?\b(?:function|def|class|func|fn)\s+', '')
            $ctx = ($ctx -replace '[\(\{\:\;].*$', '').Trim()
            if ($ctx.Length -ge 2 -and $ctx.Length -le 35) {
                $contextSyms.Add($ctx)
            }
            continue
        }

        if ($line -match '^(\+\+\+|---) ') { continue }

        if ($line.StartsWith('+')) {
            $addedLines++
            $code = $line.Substring(1)
            if ($code.Trim() -and $code.Trim() -notmatch '^(?:import|from|using|require)\b') {
                $nonImportChanges++
            }
            $sym = Get-SymbolFromLine -Code $code -Ext $ext
            if ($sym) { $addedSyms.Add($sym) }
        }
        elseif ($line.StartsWith('-')) {
            $removedLines++
            $code = $line.Substring(1)
            if ($code.Trim() -and $code.Trim() -notmatch '^(?:import|from|using|require)\b') {
                $nonImportChanges++
            }
            $sym = Get-SymbolFromLine -Code $code -Ext $ext
            if ($sym) { $removedSyms.Add($sym) }
        }
    }

    # Import-only edits
    if ($Status[0] -eq 'M' -and ($addedLines + $removedLines) -gt 0 -and $nonImportChanges -eq 0) {
        return "Update ${name}: imports (+$addedLines/-$removedLines)"
    }

    if ($Status[0] -eq 'A') {
        $list = Join-ShortList $addedSyms
        if ($list) { return "Add $name ($list)" }
        return "Add $name ($addedLines lines)"
    }

    if ($Status[0] -eq 'D') {
        $list = Join-ShortList $removedSyms
        if ($list) { return "Delete $name ($list)" }
        return "Delete $name ($removedLines lines)"
    }

    # Modified: classify symbols into add / update / remove
    $addedSet   = [System.Collections.Generic.HashSet[string]]::new([string[]]$addedSyms)
    $removedSet = [System.Collections.Generic.HashSet[string]]::new([string[]]$removedSyms)

    $updatedList = [System.Collections.Generic.List[string]]::new()
    $onlyAdded   = [System.Collections.Generic.List[string]]::new()
    $onlyRemoved = [System.Collections.Generic.List[string]]::new()

    foreach ($s in $addedSyms) {
        if ($removedSet.Contains($s)) { $updatedList.Add($s) }
        else { $onlyAdded.Add($s) }
    }
    foreach ($s in $removedSyms) {
        if (-not $addedSet.Contains($s)) { $onlyRemoved.Add($s) }
    }
    foreach ($s in $contextSyms) {
        if (-not $addedSet.Contains($s) -and -not $removedSet.Contains($s)) {
            $updatedList.Add($s)
        }
    }

    $parts = @()
    $aText = Join-ShortList $onlyAdded 2
    $uText = Join-ShortList $updatedList 2
    $rText = Join-ShortList $onlyRemoved 2

    if ($aText) { $parts += "add $aText" }
    if ($uText) { $parts += "update $uText" }
    if ($rText) { $parts += "remove $rText" }

    if ($parts.Count -gt 0) {
        return "Update ${name}: $($parts -join ', ')"
    }

    return "Update ${name} (+$addedLines/-$removedLines)"
}

$repoRoot = git rev-parse --show-toplevel 2>$null
if ($LASTEXITCODE -ne 0 -or -not $repoRoot) {
    Write-Host "Not inside a Git repository." -ForegroundColor Red
    exit 1
}

Push-Location $repoRoot
try {
    $entries = @(git -c core.quotepath=false diff --cached --name-status --no-renames)
    if ($entries.Count -eq 0) {
        Write-Host "No staged files found!" -ForegroundColor Red
        exit 1
    }

    $items = foreach ($line in $entries) {
        $status, $path = $line -split "`t", 2
        [PSCustomObject]@{ Status = $status[0]; Path = $path }
    }

    Write-Host "Found $($items.Count) staged file(s)."

    # Unstage all first (supports initial commit with no HEAD)
    git rev-parse --verify HEAD *> $null
    if ($LASTEXITCODE -eq 0) { git reset -q } else { git rm -r --cached -q . }
    if ($LASTEXITCODE -ne 0) { exit 1 }

    $count = 0
    $skipped = @()

    for ($i = 0; $i -lt $items.Count; $i++) {
        $item = $items[$i]

        git add -A -- "$($item.Path)"
        if ($LASTEXITCODE -ne 0) {
            Write-Host "Failed staging: $($item.Path)" -ForegroundColor Red
            break
        }

        $staged = @(git -c core.quotepath=false diff --cached --name-only)
        if ($staged.Count -ne 1) {
            Write-Host "Unexpected staged files ($($staged.Count)). Aborting." -ForegroundColor Red
            break
        }

        $msg = Get-HumanCommitMessage -Status $item.Status -Path $item.Path

        if ($WhatIfPreference) {
            Write-Host "[WhatIf $($i + 1)/$($items.Count)] $msg" -ForegroundColor Yellow
            git reset -q -- "$($item.Path)"
            $skipped += $item
            continue
        }

        if ($Interactive) {
            Write-Host "`n[$($i + 1)/$($items.Count)] $($item.Path)" -ForegroundColor Cyan
            $reply = Read-Host "Message [$msg] (Enter = ok, s = skip, or type custom)"
            if ($reply -eq 's') {
                git reset -q -- "$($item.Path)"
                $skipped += $item
                continue
            }
            if (-not [string]::IsNullOrWhiteSpace($reply)) { $msg = $reply.Trim() }
        }

        $commitArgs = @('commit', '-q', '-m', $msg)
        if ($NoVerify) { $commitArgs += '--no-verify' }

        & git @commitArgs
        if ($LASTEXITCODE -ne 0) {
            Write-Host "Commit failed: $($item.Path)" -ForegroundColor Red
            break
        }

        $count++
        Write-Host "[$count/$($items.Count)] $msg" -ForegroundColor Green
    }

    # Re-stage skipped or remaining files on WhatIf / abort
    $remaining = @($skipped)
    if ($i -lt $items.Count) {
        $remaining += $items[$i..($items.Count - 1)]
    }
    if ($remaining.Count -gt 0) {
        foreach ($r in $remaining) { git add -A -- "$($r.Path)" 2>$null }
    }

    if ($WhatIfPreference) {
        Write-Host "`nDry run finished. All files remain staged." -ForegroundColor Cyan
    } else {
        Write-Host "`nCompleted: $count individual commits! (Undo with: git reset --soft HEAD~$count)" -ForegroundColor Cyan
    }
}
finally {
    Pop-Location
}