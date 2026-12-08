// Voicey Windows uninstaller. This is a dedicated application, not a renamed
// copy of the installer. Windows Installed Apps launches this program directly.
// It never installs or starts Voicey.
package main

import (
 "fmt"
 "io"
 "os"
 "os/exec"
 "path/filepath"
 "strings"
 "syscall"
 "time"
 "unsafe"
)

const uninstallReg = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Voicey`
const (
 th32csSnapProcess = 0x00000002
 processTerminate = 0x0001
 processQueryLimitedInformation = 0x1000
 synchronize = 0x00100000
 waitObject0 = 0
 waitTimeout = 0x102
 invalidHandle = ^uintptr(0)
)
var (
 kernel32 = syscall.NewLazyDLL("kernel32.dll")
 user32 = syscall.NewLazyDLL("user32.dll")
 procSnap = kernel32.NewProc("CreateToolhelp32Snapshot")
 procFirst = kernel32.NewProc("Process32FirstW")
 procNext = kernel32.NewProc("Process32NextW")
 procOpen = kernel32.NewProc("OpenProcess")
 procQuery = kernel32.NewProc("QueryFullProcessImageNameW")
 procTerminate = kernel32.NewProc("TerminateProcess")
 procClose = kernel32.NewProc("CloseHandle")
 procWait = kernel32.NewProc("WaitForSingleObject")
 procMessage = user32.NewProc("MessageBoxW")
)

type processEntry32 struct {
 Size uint32
 Usage uint32
 PID uint32
 Heap uintptr
 Module uint32
 Threads uint32
 ParentPID uint32
 Priority int32
 Flags uint32
 Name [260]uint16
}

func message(title, msg string, flags uint32) int {
 t, _ := syscall.UTF16PtrFromString(title)
 m, _ := syscall.UTF16PtrFromString(msg)
 r, _, _ := procMessage.Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), uintptr(flags))
 return int(r)
}
func closeHandle(h uintptr) { if h != 0 && h != invalidHandle { procClose.Call(h) } }
func installDir() (string, error) {
 local := os.Getenv("LOCALAPPDATA")
 if local == "" { return "", fmt.Errorf("LOCALAPPDATA is not available") }
 return filepath.Join(local,"Programs","Voicey"), nil
}
func exePath(pid uint32) (string,error) {
 h,_,_ := procOpen.Call(processQueryLimitedInformation|processTerminate|synchronize,0,uintptr(pid))
 if h==0 {return "",fmt.Errorf("unable to open running Voicey process %d",pid)}
 defer closeHandle(h)
 buffer:=make([]uint16,32768);size:=uint32(len(buffer))
 ok,_,_:=procQuery.Call(h,0,uintptr(unsafe.Pointer(&buffer[0])),uintptr(unsafe.Pointer(&size)))
 if ok==0 {return "",fmt.Errorf("unable to inspect process %d",pid)}
 return syscall.UTF16ToString(buffer[:size]),nil
}
func listVoiceyProcesses(target string) ([]uint32,error) {
 expected:=filepath.Clean(filepath.Join(target,"Voicey.exe"))
 h,_,e:=procSnap.Call(th32csSnapProcess,0)
 if h==invalidHandle || h==0 {return nil,fmt.Errorf("cannot enumerate processes: %v",e)}
 defer closeHandle(h)
 entry:=processEntry32{Size:uint32(unsafe.Sizeof(processEntry32{}))}
 ok,_,_:=procFirst.Call(h,uintptr(unsafe.Pointer(&entry)))
 if ok==0 {return nil,nil}
 var ids []uint32
 for ok!=0 {
  if strings.EqualFold(syscall.UTF16ToString(entry.Name[:]),"Voicey.exe") {
   path,err:=exePath(entry.PID)
   if err!=nil {return nil,err}
   if strings.EqualFold(filepath.Clean(path),expected) {ids=append(ids,entry.PID)}
  }
  ok,_,_ = procNext.Call(h,uintptr(unsafe.Pointer(&entry)))
 }
 return ids,nil
}
func stopVoicey(target string) error {
 for tries:=0;tries<24;tries++ {
  running,err:=listVoiceyProcesses(target)
  if err!=nil {return err}
  if len(running)==0 {return nil}
  for _,pid:=range running {
   h,_,_:=procOpen.Call(processTerminate|synchronize,0,uintptr(pid))
   if h==0 {return fmt.Errorf("cannot close Voicey process %d; close it in Task Manager and retry",pid)}
   result,_,_:=procTerminate.Call(h,0)
   if result==0 {closeHandle(h);return fmt.Errorf("cannot terminate Voicey process %d; close it in Task Manager and retry",pid)}
   procWait.Call(h,1500)
   closeHandle(h)
  }
  time.Sleep(250*time.Millisecond)
 }
 return fmt.Errorf("Voicey is still running. Close it from Task Manager and retry")
}
func waitForParent(pid int) {
 h,_,_:=procOpen.Call(synchronize,0,uintptr(pid))
 if h!=0 {
  procWait.Call(h,20000)
  closeHandle(h)
 } else {time.Sleep(800*time.Millisecond)}
}
func removeShortcuts() {
 profile:=os.Getenv("USERPROFILE")
 roaming:=os.Getenv("APPDATA")
 onedrive:=os.Getenv("OneDrive")
 paths:=[]string{}
 if profile!="" {paths=append(paths,
  filepath.Join(profile,"Desktop","Voicey.lnk"),
  filepath.Join(profile,"OneDrive","Desktop","Voicey.lnk"))}
 if onedrive!="" {paths=append(paths,filepath.Join(onedrive,"Desktop","Voicey.lnk"))}
 if roaming!="" {paths=append(paths,filepath.Join(roaming,"Microsoft","Windows","Start Menu","Programs","Voicey.lnk"))}
 for _,p:=range paths {os.Remove(p)}
 // Also handle Desktop redirection to custom locations using Windows' own
 // SpecialFolders resolution (same mechanism used by Voicey setup).
 script:=`On Error Resume Next
Set sh=CreateObject("WScript.Shell")
Set fso=CreateObject("Scripting.FileSystemObject")
For Each folder In Array("Desktop", "Programs")
 path=fso.BuildPath(sh.SpecialFolders(folder),"Voicey.lnk")
 If fso.FileExists(path) Then fso.DeleteFile path,True
Next`
 tmp,err:=os.CreateTemp("","voicey-clean-*.vbs")
 if err==nil {
  tmp.WriteString(script);tmp.Close()
  cmd:=exec.Command("cscript.exe","//B","//NoLogo",tmp.Name())
  cmd.SysProcAttr=&syscall.SysProcAttr{HideWindow:true}
  cmd.Run();os.Remove(tmp.Name())
 }
}
func removeReg() error {
 cmd:=exec.Command("reg.exe","delete",uninstallReg,"/f")
 cmd.SysProcAttr=&syscall.SysProcAttr{HideWindow:true}
 out,err:=cmd.CombinedOutput()
 if err!=nil {
  // Already absent is acceptable.
  q:=exec.Command("reg.exe","query",uninstallReg)
  q.SysProcAttr=&syscall.SysProcAttr{HideWindow:true}
  if q.Run()==nil {return fmt.Errorf("could not remove Windows Installed Apps entry: %s",strings.TrimSpace(string(out)))}
 }
 return nil
}
func cleanAll(target string) error {
 // The parent process has exited. It is safe to delete the installed
 // Voicey-Uninstall.exe (the helper is executing from TEMP, not this folder).
 var err error
 for tries:=0;tries<45;tries++ {
  err=os.RemoveAll(target)
  if err==nil {break}
  time.Sleep(300*time.Millisecond)
 }
 if err!=nil {return fmt.Errorf("could not delete %s: %w",target,err)}
 if appdata:=os.Getenv("APPDATA"); appdata!="" {
  for _,name:=range []string{"Voicey","voicey-desktop","voicey"} {
   if e:=os.RemoveAll(filepath.Join(appdata,name));e!=nil {return fmt.Errorf("Voicey app settings cleanup failed: %w",e)}
  }
 }
 removeShortcuts()
 if err:=removeReg();err!=nil {return err}
 return nil
}
func copySelf(from,to string) error {
 src,err:=os.Open(from);if err!=nil{return err};defer src.Close()
 dst,err:=os.OpenFile(to,os.O_CREATE|os.O_WRONLY|os.O_EXCL,0700);if err!=nil{return err}
 _,err=io.Copy(dst,src);other:=dst.Close();if err!=nil{return err};return other
}
func startHelper() error {
 me,err:=os.Executable();if err!=nil{return err}
 helper:=filepath.Join(os.TempDir(),fmt.Sprintf("voicey-uninstall-helper-%d.exe",time.Now().UnixNano()))
 if err:=copySelf(me,helper);err!=nil{return err}
 cmd:=exec.Command(helper,"--cleanup",fmt.Sprint(os.Getpid()))
 cmd.SysProcAttr=&syscall.SysProcAttr{HideWindow:true}
 if err:=cmd.Start();err!=nil {os.Remove(helper);return err}
 return cmd.Process.Release()
}
func main() {
 target,err:=installDir()
 if err!=nil {message("Voicey Uninstaller",err.Error(),0x10);return}
 if len(os.Args)>=3 && os.Args[1]=="--cleanup" {
  var parent int
  fmt.Sscanf(os.Args[2],"%d",&parent)
  if parent>0 {waitForParent(parent)}
  if err:=cleanAll(target);err!=nil {message("Voicey uninstall failed",err.Error()+"\n\nClose any running Voicey windows and try uninstalling again.",0x10)}
  // A small helper EXE in TEMP remains until Windows clears temporary files.
  return
 }
 quiet:=len(os.Args)>1&&(strings.EqualFold(os.Args[1],"/silent")||strings.EqualFold(os.Args[1],"/quiet"))
 if !quiet {
  if message("Uninstall Voicey", "Uninstall Voicey and its bundled Electron/Node.js runtime?\n\nThis also removes local saved sign-in information. Your online account and credits on Render are not deleted.",0x04|0x30|0x100)!=6 {return}
 }
 if err:=stopVoicey(target);err!=nil {message("Voicey uninstall failed",err.Error(),0x10);return}
 if err:=startHelper();err!=nil {message("Voicey uninstall failed","Could not start cleanup: "+err.Error(),0x10);return}
 // Exiting allows the helper to remove this dedicated uninstaller file.
}
