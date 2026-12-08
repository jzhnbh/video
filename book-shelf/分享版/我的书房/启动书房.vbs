' 双击启动「我的书房」：用自带的 Python 后台启动服务并打开浏览器
Option Explicit

Dim fso, shell, appDir, pyw, port, url, i

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
port = 8780
url = "http://127.0.0.1:" & port & "/"

pyw = fso.BuildPath(appDir, "runtime\pythonw.exe")
If Not fso.FileExists(pyw) Then
  MsgBox "缺少 runtime\pythonw.exe。" & vbCrLf & vbCrLf & _
         "请把整个「我的书房」文件夹完整复制，不要单独拷文件。", 16, "我的书房"
  WScript.Quit 1
End If

' 服务已在运行：只打开浏览器
If ServerAlive(url & "api/books") Then
  shell.Run url, 1, False
  WScript.Quit 0
End If

shell.CurrentDirectory = appDir
On Error Resume Next
shell.Run """" & pyw & """ """ & fso.BuildPath(appDir, "serve.py") & """", 0, False
If Err.Number <> 0 Then
  MsgBox "启动失败：" & Err.Description, 16, "我的书房"
  WScript.Quit 1
End If
On Error GoTo 0

For i = 1 To 60
  WScript.Sleep 200
  If ServerAlive(url & "api/books") Then WScript.Quit 0
Next

MsgBox "服务没有启动成功。" & vbCrLf & vbCrLf & _
       "可能是端口 " & port & " 被其他程序占用，或有的文件被杀毒软件拦截。", 16, "我的书房"
WScript.Quit 1

Function ServerAlive(u)
  Dim http
  ServerAlive = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 400, 400, 800, 800
  http.open "GET", u, False
  http.send
  If Err.Number = 0 Then
    If http.Status = 200 Then ServerAlive = True
  End If
  Err.Clear
End Function
