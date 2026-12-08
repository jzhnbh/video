' 双击关闭「我的书房」（停止后台服务）
Option Explicit

Dim wmi, procs, p, killed

killed = 0
On Error Resume Next
Set wmi = GetObject("winmgmts:\\.\root\cimv2")
Set procs = wmi.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='pythonw.exe' OR Name='python.exe'")
For Each p In procs
  If InStr(LCase("" & p.CommandLine), "serve.py") > 0 Then
    p.Terminate
    If Err.Number = 0 Then killed = killed + 1
    Err.Clear
  End If
Next
On Error GoTo 0

If killed > 0 Then
  CreateObject("WScript.Shell").Popup "已关闭「我的书房」。", 3, "我的书房", 64
Else
  CreateObject("WScript.Shell").Popup "没有发现正在运行的书房。", 3, "我的书房", 64
End If
