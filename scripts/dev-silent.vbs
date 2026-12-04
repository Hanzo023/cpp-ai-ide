' Silent Windows background launcher for C++ AI Studio dev servers.
' Uses WScript.Shell.Run(..., 0, False) so no console window flashes or stays open.

Option Explicit

Dim fso, shell, scriptDir, psScript, action, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
psScript = fso.BuildPath(scriptDir, "dev-silent.ps1")

If Not fso.FileExists(psScript) Then
    WScript.Quit 1
End If

action = "start"
If WScript.Arguments.Count > 0 Then
    Dim arg
    arg = LCase(Trim(WScript.Arguments(0)))
    If arg = "start" Or arg = "stop" Or arg = "status" Then
        action = arg
    Else
        WScript.Quit 1
    End If
End If

cmd = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & psScript & """ -Action " & action

' 0 = SW_HIDE (completely hidden, zero window flash), False = asynchronous (non-blocking)
shell.Run cmd, 0, False
WScript.Quit 0
