param(
    [string]$Edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
)

$ErrorActionPreference = 'Stop'
$temp = Get-Item -LiteralPath ([IO.Path]::GetTempPath())
$work = New-Item -ItemType Directory -Path (Join-Path $temp.FullName ('wangwang-blue-' + [guid]::NewGuid().ToString('N')))
try {
    $svg = Join-Path $work.FullName 'faces.svg'
    $png = Join-Path $work.FullName 'faces.png'
    $atlas = Join-Path $work.FullName 'faces-blue.png'
    $raw = Join-Path $work.FullName 'faces.bgra'
    $model = Join-Path $work.FullName 'tiles.glb.gz'
    $profile = Join-Path $work.FullName 'edge'
    node (Join-Path $PSScriptRoot 'build-blue-faces.cjs') $svg
    if ($LASTEXITCODE -ne 0) { throw 'Could not generate the blue tile face artwork.' }
    $flags = @('--headless=new','--disable-gpu','--no-first-run','--hide-scrollbars',
        '--force-device-scale-factor=1','--window-size=1728,1320',
        ('--user-data-dir="' + $profile + '"'), ('--screenshot="' + $png + '"'), ([uri]$svg).AbsoluteUri)
    $browser = Start-Process -FilePath $Edge -ArgumentList $flags -PassThru -Wait -WindowStyle Hidden
    if ($browser.ExitCode -ne 0) { throw 'Could not rasterize the blue tile face artwork.' }

    Add-Type -AssemblyName System.Drawing
    $image = [Drawing.Bitmap]::new($png)
    $classic = [Drawing.Bitmap]::new((Join-Path $PSScriptRoot 'faces.png'))
    $sample = [Drawing.Bitmap]::new(648, 500, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
        if ($image.Width -ne 1728 -or $image.Height -ne 1320 -or
            $classic.Width -ne $image.Width -or $classic.Height -ne $image.Height) { throw 'Invalid tile atlas size.' }
        # Both styles use the same artwork for characters, honors, and red five characters.
        $shared = @(
            [Drawing.Rectangle]::new(0, 0, 9 * 192, 264)
            [Drawing.Rectangle]::new(0, 3 * 264, 7 * 192, 264)
            [Drawing.Rectangle]::new(0, 4 * 264, 192, 264)
        )
        $compose = [Drawing.Graphics]::FromImage($image)
        try {
            $compose.CompositingMode = [Drawing.Drawing2D.CompositingMode]::SourceCopy
            $compose.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
            $compose.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::Half
            foreach ($rect in $shared) {
                $compose.DrawImage($classic, $rect, $rect, [Drawing.GraphicsUnit]::Pixel)
            }
        } finally { $compose.Dispose() }
        $image.Save($atlas, [Drawing.Imaging.ImageFormat]::Png)
        $graphics = [Drawing.Graphics]::FromImage($sample)
        try {
            $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.DrawImage($image, 0, 0, $sample.Width, $sample.Height)
        } finally { $graphics.Dispose() }
        $bounds = [Drawing.Rectangle]::new(0, 0, $sample.Width, $sample.Height)
        $bits = $sample.LockBits($bounds, [Drawing.Imaging.ImageLockMode]::ReadOnly, $sample.PixelFormat)
        try {
            $pixels = [byte[]]::new($sample.Width * $sample.Height * 4)
            [Runtime.InteropServices.Marshal]::Copy($bits.Scan0, $pixels, 0, $pixels.Length)
            [IO.File]::WriteAllBytes($raw, $pixels)
        } finally { $sample.UnlockBits($bits) }
    } finally {
        $sample.Dispose()
        $classic.Dispose()
        $image.Dispose()
    }

    node (Join-Path $PSScriptRoot 'build-models.cjs') $raw blue $model
    if ($LASTEXITCODE -ne 0) { throw 'Could not build the blue tile solids.' }
    Copy-Item -LiteralPath $atlas -Destination (Join-Path $PSScriptRoot 'faces-blue.png')
    Copy-Item -LiteralPath $model -Destination (Join-Path $PSScriptRoot 'tiles-blue.glb.gz')
} finally {
    $created = Get-Item -LiteralPath $work.FullName -ErrorAction SilentlyContinue
    if ($created -and $created.FullName -eq $work.FullName -and $created.Parent.FullName -eq $temp.FullName -and
        -not ($created.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $created.FullName -Recurse -Force
    }
}
