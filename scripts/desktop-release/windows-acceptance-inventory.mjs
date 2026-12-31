const inventoryLoad = 'load system Windows Management assembly';
const processInventoryPhases = ['query Windows process inventory', 'Windows process inventory verified'];
const serviceInventoryPhases = ['query Windows service inventory', 'Windows service inventory verified'];
export const inventoryPhases = [inventoryLoad, ...processInventoryPhases, ...serviceInventoryPhases];
export const inventoryObservations = ['process uses acceptance scope', 'service uses acceptance scope'];

// Use the same local WMI classes and properties as Get-CimInstance without
// depending on the CimCmdlets module in the restricted PowerShell environment.
export const inventoryFunctions = String.raw`
[Console]::WriteLine('${inventoryLoad}')
$null = [Reflection.Assembly]::Load('System.Management, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')
$namespace = [System.Management.ManagementScope]::new('\\.\root\cimv2')
$options = [System.Management.EnumerationOptions]::new()
$options.Timeout = [TimeSpan]::FromSeconds(10)
$options.Rewindable = $false

function Scoped([string]$value) {
  return $value.IndexOf($scope.root, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
    ($scope.daemon -ne '' -and $value.IndexOf($scope.daemon, [StringComparison]::OrdinalIgnoreCase) -ge 0) -or
    ($scope.launcher -ne '' -and $value.Contains($scope.launcher))
}

function Assert-ProcessInventory {
  [Console]::WriteLine('${processInventoryPhases[0]}')
  $query = [System.Management.ObjectQuery]::new('SELECT ProcessId, ExecutablePath, CommandLine FROM Win32_Process')
  $searcher = [System.Management.ManagementObjectSearcher]::new($namespace, $query, $options)
  $rows = $null
  $foundSelf = $false
  try {
    $rows = $searcher.Get()
    foreach ($process in $rows) {
      $executable = $process.GetPropertyValue('ExecutablePath')
      $commandLine = $process.GetPropertyValue('CommandLine')
      if ($process.GetPropertyValue('ProcessId') -eq $PID) {
        $foundSelf = $true
        if (-not $executable -or -not $commandLine) { throw 'Incomplete Windows process inventory' }
      } elseif ((Scoped $executable) -or (Scoped $commandLine)) {
        [Console]::WriteLine('${inventoryObservations[0]}')
        throw 'A process still uses the Windows acceptance scope'
      }
    }
    if (-not $foundSelf) { throw 'Incomplete Windows process inventory' }
  } finally {
    if ($null -ne $rows) { $rows.Dispose() }
    $searcher.Dispose()
  }
  [Console]::WriteLine('${processInventoryPhases[1]}')
}

function Assert-ServiceInventory {
  [Console]::WriteLine('${serviceInventoryPhases[0]}')
  $query = [System.Management.ObjectQuery]::new('SELECT PathName FROM Win32_Service')
  $searcher = [System.Management.ManagementObjectSearcher]::new($namespace, $query, $options)
  $rows = $null
  $count = 0
  try {
    $rows = $searcher.Get()
    foreach ($service in $rows) {
      $count += 1
      if (Scoped ($service.GetPropertyValue('PathName'))) {
        [Console]::WriteLine('${inventoryObservations[1]}')
        throw 'Unexpected service registration'
      }
    }
    if ($count -eq 0) { throw 'Empty Windows service inventory' }
  } finally {
    if ($null -ne $rows) { $rows.Dispose() }
    $searcher.Dispose()
  }
  [Console]::WriteLine('${serviceInventoryPhases[1]}')
}
`;

export const inventoryInspection = inventoryFunctions + '\nAssert-ProcessInventory\nAssert-ServiceInventory\n';
