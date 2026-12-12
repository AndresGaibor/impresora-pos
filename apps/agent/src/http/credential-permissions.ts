import { chmodSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// Windows chmod does not enforce NTFS access control. Replace the DACL with
// a protected rule for the current Windows identity; never interpolate a path
// in PowerShell source. Fail closed if ACL application cannot be verified.
const SECURE_WINDOWS_FILE = [
  "$ErrorActionPreference = 'Stop'",
  '$p = $env:IMPRESORA_POS_ACL_PATH',
  '$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User',
  '$acl = [System.IO.File]::GetAccessControl($p)',
  '$acl.SetAccessRuleProtection($true, $false)',
  'foreach ($rule in @($acl.Access)) { $acl.RemoveAccessRuleSpecific($rule) }',
  "$rule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid, [System.Security.AccessControl.FileSystemRights]::FullControl, [System.Security.AccessControl.AccessControlType]::Allow)",
  '$acl.AddAccessRule($rule)',
  '[System.IO.File]::SetAccessControl($p, $acl)',
  '$actual = [System.IO.File]::GetAccessControl($p)',
  '$rules = @($actual.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))',
  "if (-not $actual.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $sid.Value -or $rules[0].AccessControlType -ne 'Allow') { throw 'Credential ACL verification failed' }",
].join('; ');

export function secureCredentialFile(path: string): void {
  if (process.platform !== 'win32') {
    if ((statSync(path).mode & 0o777) !== 0o600) chmodSync(path, 0o600);
    return;
  }
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SECURE_WINDOWS_FILE, 'utf16le').toString('base64')], {
    env: { ...process.env, IMPRESORA_POS_ACL_PATH: resolve(path) },
    windowsHide: true,
    timeout: 10000,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  });
  if (result.error || result.status !== 0) throw new Error('ADMIN_CREDENTIAL_ACL_FAILED: ' + (result.error?.message ?? result.stderr?.trim().slice(0, 500) ?? 'Windows ACL command failed'));
}
