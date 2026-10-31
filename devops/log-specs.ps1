"=== CPU ==="
Get-CimInstance Win32_Processor |
    Select-Object Name, NumberOfCores, NumberOfLogicalProcessors,
        @{N="MaxClockSpeed_MHz"; E={$_.MaxClockSpeed}} |
    Format-List

"`n=== RAM ==="
$ram = Get-CimInstance Win32_ComputerSystem
$sticks = @(Get-CimInstance Win32_PhysicalMemory)

[PSCustomObject]@{
    TotalRAM_GB = [math]::Round($ram.TotalPhysicalMemory / 1GB, 2)
    Sticks = $sticks.Count
    StickDetails = ($sticks | ForEach-Object {
        "$([math]::Round($_.Capacity / 1GB, 1))GB @ $($_.Speed)MHz"
    }) -join ", "
} | Format-List

"`n=== GPU ==="
$gpus = @(Get-CimInstance Win32_VideoController)
$nvidiaSmi = Get-Command nvidia-smi -ErrorAction SilentlyContinue

foreach ($gpu in $gpus) {
    $vram = $null
    $usedVram = $null
    $freeVram = $null
    $memoryType = "Unknown"

    if ($gpu.Name -match "NVIDIA" -and $nvidiaSmi) {
        $gpuInfo = & nvidia-smi `
            --query-gpu=name,memory.total,memory.used,memory.free `
            --format=csv,noheader,nounits 2>$null

        if ($LASTEXITCODE -eq 0 -and $gpuInfo) {
            $matchingGpu = $gpuInfo |
                Where-Object {
                    ($_ -split ",")[0].Trim() -eq $gpu.Name
                } |
                Select-Object -First 1

            if ($matchingGpu) {
                $values = $matchingGpu -split ","

                $vram = [math]::Round(
                    [double]::Parse(
                        $values[1].Trim(),
                        [cultureinfo]::InvariantCulture
                    ) / 1024, 2
                )

                $usedVram = [math]::Round(
                    [double]::Parse(
                        $values[2].Trim(),
                        [cultureinfo]::InvariantCulture
                    ) / 1024, 2
                )

                $freeVram = [math]::Round(
                    [double]::Parse(
                        $values[3].Trim(),
                        [cultureinfo]::InvariantCulture
                    ) / 1024, 2
                )

                $memoryType = "Dedicated"
            }
        }
    }

    if ($null -eq $vram) {
        $memoryType = if (
            $gpu.Name -match "Intel|Radeon.*Graphics|AMD Radeon\(TM\)"
        ) {
            "Shared / Integrated"
        }
        else {
            "Unknown"
        }

        $vram = "N/A"
        $usedVram = "N/A"
        $freeVram = "N/A"
    }

    [PSCustomObject]@{
        Name = $gpu.Name
        VRAM_GB = $vram
        VRAM_Used_GB = $usedVram
        VRAM_Free_GB = $freeVram
        MemoryType = $memoryType
        DriverVersion = $gpu.DriverVersion
        VideoProcessor = $gpu.VideoProcessor
    } | Format-List
}

if ($gpus.Count -eq 0) {
    "No GPU detected."
}

"`n=== Storage ==="
Get-CimInstance Win32_DiskDrive |
    Select-Object Model, InterfaceType,
        @{N="Size_GB"; E={[math]::Round($_.Size / 1GB, 2)}} |
    Format-Table -AutoSize