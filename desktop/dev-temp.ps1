function Remove-RiichiDevDirectory($Root, [string]$Path) {
    $directory = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if ($directory -and $directory.PSIsContainer -and $directory.FullName -eq $Path -and
        $directory.Parent.FullName -eq $Root.FullName -and $directory.Name -match '^work-[0-9a-f]{32}$' -and
        !($Root.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
        !($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $directory.FullName -Recurse -Force -ErrorAction Stop
    }
}

function New-RiichiDevWork([string]$RepositoryRoot) {
    $repository = Get-Item -LiteralPath $RepositoryRoot -Force
    $tempPath = Join-Path $repository.FullName '.dev-tmp'
    [IO.Directory]::CreateDirectory($tempPath) | Out-Null
    $root = Get-Item -LiteralPath $tempPath -Force
    if ($root.Parent.FullName -ne $repository.FullName -or
        (($repository.Attributes -bor $root.Attributes) -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'The development temporary directory must be directly inside the project.'
    }

    $cutoff = [DateTime]::UtcNow.AddDays(-1)
    Get-ChildItem -LiteralPath $root.FullName -Directory -Force | Where-Object {
        $_.Name -match '^work-[0-9a-f]{32}$' -and $_.LastWriteTimeUtc -lt $cutoff -and
        !($_.Attributes -band [IO.FileAttributes]::ReparsePoint)
    } | ForEach-Object {
        $leasePath = Join-Path $_.FullName '.lease'
        $marker = Get-Item -LiteralPath $leasePath -Force -ErrorAction SilentlyContinue
        if (!$marker -or ($marker.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
        try {
            $staleLease = [IO.File]::Open($leasePath, 'Open', 'ReadWrite', 'None')
        } catch [IO.IOException] {
            return
        }
        $staleLease.Dispose()
        try { Remove-RiichiDevDirectory $root $_.FullName }
        catch { Write-Warning "Could not remove an abandoned build directory: $($_.Exception.Message)" }
    }

    $work = New-Item -ItemType Directory -Path (Join-Path $root.FullName ('work-' + [Guid]::NewGuid().ToString('N')))
    $lease = [IO.File]::Open((Join-Path $work.FullName '.lease'), 'CreateNew', 'ReadWrite', 'None')
    return [pscustomobject]@{ Root = $root; Directory = $work; Lease = $lease }
}

function Close-RiichiDevWork($Work) {
    $Work.Lease.Dispose()
    try { Remove-RiichiDevDirectory $Work.Root $Work.Directory.FullName }
    catch { Write-Warning "Could not remove the build directory: $($_.Exception.Message)" }
}
