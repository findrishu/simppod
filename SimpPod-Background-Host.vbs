Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
pyw = appDir & "\.venv\Scripts\pythonw.exe"
If fso.FileExists(pyw) Then
  sh.CurrentDirectory = appDir
  sh.Run """" & pyw & """ """ & appDir & "\public_host.py"" --background", 0, False
Else
  sh.Run "cmd /c cd /d """ & appDir & """ && SimpPod-Public-Host.bat", 1, False
End If
