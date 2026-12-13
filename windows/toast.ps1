# Windows のトーストを1件出す。中身は UTF-8 の JSON ファイル（title, body, launch）で受け取る。
param([Parameter(Mandatory)][string]$JsonPath)
$ErrorActionPreference = 'Stop'
$data = Get-Content -LiteralPath $JsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
$e = { param($s) [Security.SecurityElement]::Escape([string]$s) }
$launch = & $e $data.launch
$xml = "<toast activationType='protocol' launch='$launch'><visual><binding template='ToastGeneric'>" +
  "<text>$(& $e $data.title)</text><text>$(& $e $data.body)</text></binding></visual>" +
  "<actions><action content='流れを開く' activationType='protocol' arguments='$launch'/></actions></toast>"
$doc = New-Object Windows.Data.Xml.Dom.XmlDocument
$doc.LoadXml($xml)
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show([Windows.UI.Notifications.ToastNotification]::new($doc))
