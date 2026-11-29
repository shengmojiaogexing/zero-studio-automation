param([int]$Seconds = 8)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$culture = [Globalization.CultureInfo]::GetCultureInfo('zh-CN')
$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine($culture)
$rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$rec.SetInputToDefaultAudioDevice()
$rec.InitialSilenceTimeout = [TimeSpan]::FromSeconds(3)
$rec.BabbleTimeout = [TimeSpan]::FromSeconds(1)
$texts = New-Object System.Collections.ArrayList
$end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  try {
    $r = $rec.Recognize([TimeSpan]::FromSeconds(2))
    if ($r -and $r.Text) { [void]$texts.Add($r.Text) }
  } catch { }
}
$rec.Dispose()
[pscustomobject]@{ text = ($texts -join '') } | ConvertTo-Json -Compress
