$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

$voice = New-Object -ComObject SAPI.SpVoice
$token = New-Object -ComObject SAPI.SpObjectToken
$token.SetId('HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens\MSTTS_V110_itIT_CosimoM', '', $false)
$voice.Voice = $token

while ($null -ne ($line = [Console]::ReadLine())) {
    try {
        $job = ConvertFrom-Json -InputObject $line
        $stream = New-Object -ComObject SAPI.SpFileStream
        $stream.Open($job.wav, 3, $false)
        try {
            $voice.AudioOutputStream = $stream
            [void]$voice.Speak($job.text, 16)
        } finally {
            $stream.Close()
            [void][Runtime.InteropServices.Marshal]::ReleaseComObject($stream)
        }
        [Console]::WriteLine('{"ready":true}')
    } catch {
        [Console]::WriteLine((@{error=$_.Exception.Message} | ConvertTo-Json -Compress))
    }
}
