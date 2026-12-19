import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

// Arguments travel through an environment variable, never interpolated shell code.
// Applies only to the dedicated CA directory and its known private-key file.
export function protectKeyStorage(directory: string): void {
  const target = path.resolve(directory);
  if (fs.lstatSync(target).isSymbolicLink()) throw new Error('CA directory must not be a symbolic link.');
  const key = path.join(target, 'rootCA.key');
  if (fs.existsSync(key) && fs.lstatSync(key).isSymbolicLink()) throw new Error('CA key must not be a symbolic link.');
  if (process.platform !== 'win32') {
    fs.chmodSync(target, 0o700);
    if (fs.existsSync(key)) fs.chmodSync(key, 0o600);
    return;
  }
  const script = `
$ErrorActionPreference = 'Stop'
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$directory = Get-Item -LiteralPath $env:CAMBRIDGE_CA_DIRECTORY -Force
if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'CA directory is a reparse point' }
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true, $false)
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
$acl.AddAccessRule($rule)
[IO.Directory]::SetAccessControl($directory.FullName, $acl)
$keyPath = Join-Path $directory.FullName 'rootCA.key'
if (Test-Path -LiteralPath $keyPath) {
  $key = Get-Item -LiteralPath $keyPath -Force
  if ($key.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'CA key is a reparse point' }
  $keyAcl = New-Object System.Security.AccessControl.FileSecurity
  $keyAcl.SetAccessRuleProtection($true, $false)
  $keyAcl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'Allow')))
  [IO.File]::SetAccessControl($keyPath, $keyAcl)
}
foreach ($item in @($directory.FullName, $keyPath)) {
  if (Test-Path -LiteralPath $item) {
    $check = if ($item -eq $directory.FullName) { [IO.Directory]::GetAccessControl($item) } else { [IO.File]::GetAccessControl($item) }
    $rules = $check.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
    if (-not $check.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid -or $rules[0].AccessControlType -ne 'Allow') { throw 'CA permissions verification failed' }
  }
}`;
  try {
    execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...process.env, CAMBRIDGE_CA_DIRECTORY: target }, windowsHide: true,
        stdio: 'pipe', timeout: 15_000
      });
  } catch {
    throw new Error('Cannot protect the Cambridge CA key. Check permissions on the application CA directory; startup stopped.');
  }
}
