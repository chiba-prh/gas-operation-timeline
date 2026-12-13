# gas-timeline-toast を使えるようにする（1回だけ。やり直しても同じ結果）。
#  1) gas-timeline: プロトコル（トーストのクリック → open.pyw → Chrome）を登録
#  2) Windows サインイン時に watch.pyw を自動起動するショートカットをスタートアップに作成
#  3) 見張りを今すぐ起動（二重起動はしない）
$root = $PSScriptRoot
$pythonw = (Get-Command pythonw.exe -ErrorAction Stop).Source
$key = 'HKCU:\Software\Classes\gas-timeline'
New-Item -Path $key -Force | Out-Null
Set-Item -Path $key -Value 'URL:GAS Operation Timeline'
New-ItemProperty -Path $key -Name 'URL Protocol' -Value '' -PropertyType String -Force | Out-Null
New-Item -Path (Join-Path $key 'shell\open\command') -Force | Out-Null
Set-Item -Path (Join-Path $key 'shell\open\command') -Value ('"' + $pythonw + '" "' + (Join-Path $root 'open.pyw') + '" "%1"')
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'GAS操作トースト.lnk'
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
$s.TargetPath = $pythonw; $s.Arguments = '"' + (Join-Path $root 'watch.pyw') + '"'; $s.WorkingDirectory = $root; $s.Save()
Start-Process $pythonw -ArgumentList ('"' + (Join-Path $root 'watch.pyw') + '"') -WorkingDirectory $root
Write-Output ('installed: ' + $lnk)
