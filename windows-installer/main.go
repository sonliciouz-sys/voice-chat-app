// Voicey Setup - standalone Windows installer/bootstrapper.
// Embeds Voicey's full desktop code; securely downloads the official Electron
// Windows runtime at install-time, which already contains the Node.js engine.
// No global Node.js or npm installation is necessary.
package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"strconv"
	"syscall"
	"time"
	"unicode/utf16"
)

const (
	appVersion      = "1.0.4"
	electronVersion = "45.6.1"
	distFile        = "electron-v45.6.1-win32-x64.zip"
	releaseBase     = "https://github.com/electron/electron/releases/download/v45.6.1/"
)

//go:embed payload.zip voicey-uninstaller.exe
var payload embed.FS

func homeInstallDir() (string, error) {
	local := os.Getenv("LOCALAPPDATA")
	if local == "" {
		return "", errors.New("LOCALAPPDATA is missing; install from a signed-in Windows desktop account")
	}
	return filepath.Join(local, "Programs", "Voicey"), nil
}

func say(format string, args ...any) { fmt.Printf("[Voicey] "+format+"\n", args...) }

func must(err error) {
	if err != nil {
		say("INSTALLATION FAILED: %v", err)
		say("Your existing Voicey installation has not been intentionally erased.")
		fmt.Println("Press Enter to close this window...")
		fmt.Scanln()
		os.Exit(1)
	}
}

func download(url string, limit int64, progress bool) ([]byte, error) {
	c := &http.Client{Timeout: 30 * time.Minute}
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Voicey-Desktop-Installer/1.0.4")
	resp, err := c.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("download returned HTTP %d from %s", resp.StatusCode, url)
	}
	if resp.ContentLength > limit {
		return nil, errors.New("download exceeds maximum expected size")
	}
	var out bytes.Buffer
	temp := make([]byte, 256*1024)
	var total int64
	last := time.Now()
	for {
		n, e := resp.Body.Read(temp)
		if n > 0 {
			total += int64(n)
			if total > limit {
				return nil, errors.New("download exceeded the size limit")
			}
			if _, w := out.Write(temp[:n]); w != nil {
				return nil, w
			}
			if progress && time.Since(last) > 750*time.Millisecond {
				if resp.ContentLength > 0 {
					fmt.Printf("\r[Voicey] Downloading Electron / Node runtime: %.1f / %.1f MB (%.0f%%)    ", float64(total)/1048576, float64(resp.ContentLength)/1048576, 100*float64(total)/float64(resp.ContentLength))
				} else {
					fmt.Printf("\r[Voicey] Downloading Electron / Node runtime: %.1f MB    ", float64(total)/1048576)
				}
				last = time.Now()
			}
		}
		if errors.Is(e, io.EOF) {
			break
		}
		if e != nil {
			return nil, e
		}
	}
	if progress {
		fmt.Printf("\r[Voicey] Runtime downloaded: %.1f MB.                        \n", float64(total)/1048576)
	}
	return out.Bytes(), nil
}

func verifyRelease(archive, sums []byte) error {
	sum := sha256.Sum256(archive)
	observed := hex.EncodeToString(sum[:])
	for _, line := range strings.Split(string(sums), "\n") {
		f := strings.Fields(line)
		if len(f) > 1 && strings.TrimPrefix(f[1], "*") == distFile {
			if !strings.EqualFold(observed, f[0]) {
				return errors.New("Electron download checksum mismatch; installation cancelled")
			}
			say("Official Electron SHA-256 checksum verified.")
			return nil
		}
	}
	return fmt.Errorf("official checksum for %s was not found", distFile)
}

func safeExtract(data []byte, dest string) error {
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return err
	}
	for _, z := range r.File {
		// Windows ZIP path safety: reject absolute names, drive letters and traversal.
		rel := filepath.FromSlash(z.Name)
		if z.Name == "" || filepath.IsAbs(rel) || strings.Contains(z.Name, "\\") || strings.Contains(z.Name, ":") || strings.HasPrefix(z.Name, "/") || strings.HasPrefix(z.Name, "../") {
			return fmt.Errorf("unsafe ZIP entry: %s", z.Name)
		}
		full := filepath.Join(dest, rel)
		check, err := filepath.Rel(dest, full)
		if err != nil || check == ".." || strings.HasPrefix(check, ".."+string(os.PathSeparator)) {
			return errors.New("archive tried to write outside the install folder")
		}
		if z.FileInfo().IsDir() {
			if err := os.MkdirAll(full, 0755); err != nil {
				return err
			}
			continue
		}
		if !z.Mode().IsRegular() {
			return fmt.Errorf("unsupported archive entry %s", z.Name)
		}
		if err := os.MkdirAll(filepath.Dir(full), 0755); err != nil {
			return err
		}
		src, err := z.Open()
		if err != nil {
			return err
		}
		dst, err := os.OpenFile(full, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0644)
		if err != nil {
			src.Close()
			return err
		}
		_, e := io.Copy(dst, src)
		ce := dst.Close()
		src.Close()
		if e != nil {
			return e
		}
		if ce != nil {
			return ce
		}
	}
	return nil
}

func powershell(script string) error {
	buf := make([]byte, len([]rune(script))*2)
	for i, c := range utf16.Encode([]rune(script)) {
		binary.LittleEndian.PutUint16(buf[i*2:], c)
	}
	enc := base64.StdEncoding.EncodeToString(buf)
	out, err := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", enc).CombinedOutput()
	if err != nil {
		return fmt.Errorf("Windows shortcut setup: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func psQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

// createShortcutsWithWSH uses the built-in Windows Script Host interface and
// resolves the REAL Windows Desktop folder (including OneDrive redirection).
// Its shortcut creation is independent of PowerShell execution policy.
func createShortcutsWithWSH(install string, remove bool) error {
	const vb = `Option Explicit
Dim sh, fso, desk, menu, installDir, exe, icon, p, link, mode
On Error Resume Next
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
If Err.Number <> 0 Then
  WScript.Echo "Cannot load Windows shortcut service: " & Err.Description
  WScript.Quit 10
End If
mode = WScript.Arguments(0)
installDir = WScript.Arguments(1)
exe = fso.BuildPath(installDir, "Voicey.exe")
icon = fso.BuildPath(installDir, "resources\app\assets\voicey.ico")
desk = fso.BuildPath(sh.SpecialFolders("Desktop"), "Voicey.lnk")
menu = fso.BuildPath(sh.SpecialFolders("Programs"), "Voicey.lnk")
If Err.Number <> 0 Then
  WScript.Echo "Desktop or Start Menu folder could not be found: " & Err.Description
  WScript.Quit 11
End If
If mode = "remove" Then
  For Each p In Array(desk,menu)
    If fso.FileExists(p) Then fso.DeleteFile p, True
  Next
Else
  If Not fso.FileExists(exe) Then
    WScript.Echo "Voicey.exe not found: " & exe
    WScript.Quit 12
  End If
  For Each p In Array(desk,menu)
    Set link = sh.CreateShortcut(p)
    link.TargetPath = exe
    link.WorkingDirectory = installDir
    link.Description = "Voicey - voice, games and community"
    If fso.FileExists(icon) Then
      link.IconLocation = icon & ",0"
    Else
      link.IconLocation = exe & ",0"
    End If
    link.Save
    If Err.Number <> 0 Then
      WScript.Echo "Shortcut error: " & Err.Description
      WScript.Quit 13
    End If
    If Not fso.FileExists(p) Then
      WScript.Echo "Shortcut missing: " & p
      WScript.Quit 14
    End If
    WScript.Echo "Created shortcut: " & p
  Next
End If
WScript.Quit 0
`
	temp, err := os.CreateTemp("", "voicey-shortcut-*.vbs")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if _, err = temp.WriteString(vb); err != nil {
		temp.Close()
		return err
	}
	if err = temp.Close(); err != nil {
		return err
	}
	mode := "create"
	if remove {
		mode = "remove"
	}
	out, err := exec.Command("cscript.exe", "//B", "//NoLogo", temp.Name(), mode, install).CombinedOutput()
	if err != nil {
		return fmt.Errorf("Windows Script Host shortcuts: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	say("Windows shortcuts: %s", strings.TrimSpace(string(out)))
	return nil
}

func shortcutsWithPowershell(install string, remove bool) error {
	action := "$false"
	if remove {
		action = "$true"
	}
	// PowerShell boolean literals MUST be $true/$false. The old installer used
	// bare `false`, which PowerShell treats as an unknown command. Shortcut
	// creation was skipped, while installation and app launch succeeded.
	code := `$ErrorActionPreference='Stop'
        $remove=` + action + `
        $startFolder=[Environment]::GetFolderPath([Environment+SpecialFolder]::Programs)
        $desktopFolder=[Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
        if ([string]::IsNullOrWhiteSpace($startFolder) -or [string]::IsNullOrWhiteSpace($desktopFolder)) {
            throw 'Windows Desktop or Start Menu folder could not be found.'
        }
        $menu=Join-Path $startFolder 'Voicey.lnk'
        $desk=Join-Path $desktopFolder 'Voicey.lnk'
        if ($remove) {
            Remove-Item -LiteralPath $menu,$desk -Force -ErrorAction SilentlyContinue
        } else {
            $exe=Join-Path ` + psQuote(install) + ` 'Voicey.exe'
            if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Voicey is not installed: $exe" }
            $ico=Join-Path ` + psQuote(install) + ` 'resources\app\assets\voicey.ico'
            $ws=New-Object -ComObject WScript.Shell
            foreach($file in @($menu,$desk)) {
                $dir=Split-Path -Parent $file
                if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
                $lnk=$ws.CreateShortcut($file)
                $lnk.TargetPath=$exe
                $lnk.WorkingDirectory=` + psQuote(install) + `
                $lnk.Description='Voicey - voice chat, games and community'
                if (Test-Path -LiteralPath $ico -PathType Leaf) { $lnk.IconLocation=$ico+',0' }
                else { $lnk.IconLocation=$exe+',0' }
                $lnk.Save()
                if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Shortcut was not created: $file" }
                Write-Output "Created shortcut: $file"
            }
        }`
	return powershell(code)
}

func shortcuts(install string, remove bool) error {
	first := createShortcutsWithWSH(install, remove)
	if first == nil {
		return nil
	}
	say("Windows Script Host shortcut attempt failed: %v", first)
	say("Trying a different Windows shortcut method...")
	if fallback := shortcutsWithPowershell(install, remove); fallback != nil {
		return fmt.Errorf("both shortcut methods failed: WSH: %v; PowerShell: %w", first, fallback)
	}
	return nil
}

const uninstallReg = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Voicey`

func regAdd(field, value string) error {
	out, err := exec.Command("reg.exe", "add", uninstallReg, "/v", field, "/t", "REG_SZ", "/d", value, "/f").CombinedOutput()
	if err != nil {
		return fmt.Errorf("Windows app registration: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}
func regAddDWORD(field, value string) error {
 out, err := exec.Command("reg.exe", "add", uninstallReg, "/v", field, "/t", "REG_DWORD", "/d", value, "/f").CombinedOutput()
 if err != nil {return fmt.Errorf("Windows app registration: %v (%s)",err,strings.TrimSpace(string(out)))}
 return nil
}
func installDedicatedUninstaller(install string) error {
 b,err:=payload.ReadFile("voicey-uninstaller.exe")
 if err!=nil{return fmt.Errorf("the bundled dedicated uninstaller is missing: %w",err)}
 if len(b)<100*1024{return errors.New("Voicey uninstaller is unexpectedly small")}
 dst:=filepath.Join(install,"Voicey-Uninstall.exe")
 tmp:=dst+".new"
 if err:=os.WriteFile(tmp,b,0755);err!=nil{return err}
 if err:=os.Rename(tmp,dst);err!=nil{
    // Windows cannot replace an existing file via os.Rename; the old uninstaller
    // is not running during setup, so replace it safely in-place.
    if e:=os.Remove(dst);e!=nil&&!os.IsNotExist(e){os.Remove(tmp);return fmt.Errorf("could not replace old uninstaller: %w",e)}
    if e:=os.Rename(tmp,dst);e!=nil{return e}
 }
 return nil
}
func registerUninstall(install string) error {
	if err := regAdd("DisplayName", "Voicey Desktop"); err != nil {
		return err
	}
	if err := regAdd("DisplayVersion", appVersion); err != nil {
		return err
	}
	if err := regAdd("Publisher", "Voicey"); err != nil {
		return err
	}
	if err := regAdd("InstallLocation", install); err != nil {
		return err
	}
	if err := regAdd("DisplayIcon", filepath.Join(install, "resources", "app", "assets", "voicey.ico")); err != nil {
		return err
	}
	uninstaller:=`"`+filepath.Join(install,"Voicey-Uninstall.exe")+`"`
 if err:=regAdd("UninstallString",uninstaller);err!=nil{return err}
 if err:=regAdd("QuietUninstallString",uninstaller+" /silent");err!=nil{return err}
 if err:=regAddDWORD("NoModify","1");err!=nil{return err}
 if err:=regAddDWORD("NoRepair","1");err!=nil{return err}
 return nil
}

// Existing Electron versions can stay hidden in the tray even after their X
// button is clicked. Shut down only processes running OUR installed Voicey.exe,
// otherwise an update can fail with locked resources or restart the old version.
func closePreviousVoicey(target string) {
	exe := filepath.Join(target, "Voicey.exe")
	script := `$ErrorActionPreference='Stop'
$voiceyExe=` + psQuote(exe) + `
$running=Get-CimInstance -ClassName Win32_Process -Filter "Name='Voicey.exe'" -ErrorAction Stop | Where-Object { $_.ExecutablePath -ieq $voiceyExe }
foreach($process in $running) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
}
if($running) { Start-Sleep -Milliseconds 950 }
`
	if err := powershell(script); err != nil {
		say("Could not automatically close the previous Voicey: %v", err)
		say("If the update fails, right-click the old Voicey tray icon and choose Quit completely, then run Setup again.")
	} else {
		say("Any previous Voicey windows and background processes were closed for the update.")
	}
}

func updateInstalledApp(target string) error {
	b, err := payload.ReadFile("payload.zip")
	if err != nil {
		return err
	}
	temp, err := os.MkdirTemp(filepath.Dir(target), ".voicey-upgrade-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temp)
	replacement := filepath.Join(temp, "app")
	if err := os.MkdirAll(replacement, 0755); err != nil {
		return err
	}
	if err := safeExtract(b, replacement); err != nil {
		return err
	}
	appDir := filepath.Join(target, "resources", "app")
	backup := filepath.Join(temp, "backup-app")
	if err := os.Rename(appDir, backup); err != nil {
		return fmt.Errorf("could not update Voicey; please fully close the old Voicey from its system tray and retry: %w", err)
	}
	if err := os.Rename(replacement, appDir); err != nil {
		os.Rename(backup, appDir)
		return fmt.Errorf("could not finish Voicey update; previous version restored: %w", err)
	}
	os.WriteFile(filepath.Join(target, "VOICEY_VERSION.txt"), []byte("Voicey Desktop v"+appVersion+"\nElectron "+electronVersion+" (includes Node.js)\n"), 0644)
	return nil
}
func launchVoicey(target string) error {
	exe := filepath.Join(target, "Voicey.exe")
	command := exec.Command(exe)
	command.Dir = target
	if err := command.Start(); err != nil {
		return fmt.Errorf("Voicey was installed but could not launch: %w", err)
	}
	if err := command.Process.Release(); err != nil {
		say("Warning releasing launcher process handle: %v", err)
	}
	say("Voicey launched. Your Desktop and Start Menu shortcuts are ready.")
	return nil
}

func install() error {
	target, err := homeInstallDir()
	if err != nil {
		return err
	}
	say("Installer version %s · Windows 10/11 64-bit", appVersion)
	say("Node.js is bundled inside Electron; no separate Node install is needed.")
	say("Voicey will be installed in %s", target)
	if runtime.GOARCH != "amd64" {
		return errors.New("this installer requires x64 Windows")
	}
	// Existing users get the new Voicey version, not just a repaired shortcut.
	// Keep the installed Electron runtime (and its bundled Node engine); replace
	// only our local app source, leaving the user's Electron profile untouched.
	existingExe := filepath.Join(target, "Voicey.exe")
	if _, e := os.Stat(existingExe); e == nil {
		say("Existing Voicey installation detected; updating to v%s...", appVersion)
		closePreviousVoicey(target)
		if err := updateInstalledApp(target); err != nil {
			return err
		}
		say("Refreshing Desktop and Start Menu shortcuts...")
		if err := shortcuts(target, false); err != nil {
			return err
		}
        if err:=installDedicatedUninstaller(target);err!=nil{return fmt.Errorf("Voicey updated, but the dedicated uninstaller could not be installed: %w",err)}
        if err:=registerUninstall(target);err!=nil{return err}
		say("Updated and installed Voicey v%s successfully.", appVersion)
		return launchVoicey(target)
	}
	// The runtime always comes from official Electron releases; never execute
	// arbitrary unverified downloaded content.
	say("Checking official Electron runtime integrity data...")
	sums, err := download(releaseBase+"SHASUMS256.txt", 8*1024*1024, false)
	if err != nil {
		return err
	}
	say("Downloading the desktop runtime (internet required for first install)...")
	runtimeArchive, err := download(releaseBase+distFile, 512*1024*1024, true)
	if err != nil {
		return err
	}
	if err := verifyRelease(runtimeArchive, sums); err != nil {
		return err
	}

	parent := filepath.Dir(target)
	if err := os.MkdirAll(parent, 0755); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(parent, ".voicey-install-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	say("Unpacking Windows application...")
	if err := safeExtract(runtimeArchive, stage); err != nil {
		return err
	}
	if err := os.Rename(filepath.Join(stage, "electron.exe"), filepath.Join(stage, "Voicey.exe")); err != nil {
		return fmt.Errorf("cannot prepare Voicey.exe: %w", err)
	}
	appDir := filepath.Join(stage, "resources", "app")
	if err := os.MkdirAll(appDir, 0755); err != nil {
		return err
	}
	b, err := payload.ReadFile("payload.zip")
	if err != nil {
		return err
	}
	if err := safeExtract(b, appDir); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(stage, "VOICEY_VERSION.txt"), []byte("Voicey Desktop v"+appVersion+"\nElectron "+electronVersion+" (bundles Node.js)\n"), 0644); err != nil {
		return err
	}

	// Install atomically; do not destroy an earlier install on failed download.
	backup := target + ".previous"
	os.RemoveAll(backup)
	hadOld := false
	if _, e := os.Stat(target); e == nil {
		hadOld = true
		say("An earlier installation was found; saving it during the update...")
		if err := os.Rename(target, backup); err != nil {
			return fmt.Errorf("close any running Voicey windows (including tray) and retry: %w", err)
		}
	}
	if err := os.Rename(stage, target); err != nil {
		if hadOld {
			os.Rename(backup, target)
		}
		return fmt.Errorf("could not finish install: %w", err)
	}
	if hadOld {
		os.RemoveAll(backup)
	}
	say("Installed Voicey to %s", target)
    // Dedicated native uninstaller: never a copy of Setup and cannot install or
    // launch Voicey. Windows Installed Apps will launch this exact executable.
    if err:=installDedicatedUninstaller(target);err!=nil{return fmt.Errorf("could not install Windows uninstaller: %w",err)}
    if err := shortcuts(target, false); err != nil {
		return fmt.Errorf("Voicey installed successfully, but shortcut creation failed: %w", err)
	}
    if err:=registerUninstall(target);err!=nil{return fmt.Errorf("failed to register Voicey in Windows Installed Apps: %w",err)}
	say("Launching Voicey now...")
	return launchVoicey(target)
}

func copyFile(from, to string) error {
	src, e := os.Open(from)
	if e != nil {
		return e
	}
	defer src.Close()
	dst, e := os.OpenFile(to, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0755)
	if e != nil {
		return e
	}
	_, e = io.Copy(dst, src)
	ce := dst.Close()
	if e != nil {
		return e
	}
	return ce
}

// Compatibility for older uninstall links: forward to the dedicated
// uninstaller. Do not fall back to installing the application.
func uninstall() error {
 target,err:=homeInstallDir();if err!=nil{return err}
 executable:=filepath.Join(target,"Voicey-Uninstall.exe")
 if _,err:=os.Stat(executable);err!=nil{return fmt.Errorf("dedicated Voicey uninstaller missing: %w",err)}
 cmd:=exec.Command(executable)
 cmd.SysProcAttr=&syscall.SysProcAttr{HideWindow:true}
 if err:=cmd.Start();err!=nil{return err}
 return cmd.Process.Release()
}

// Ask a detached PowerShell helper to delete setup AFTER this installer exits.
// Windows keeps currently-running EXE files locked, so immediate deletion fails.
func removeSelfAfterExit() {
    self, err := os.Executable();if err!=nil{return}
    pid:=os.Getpid()
    code := "Wait-Process -Id " + strconv.Itoa(pid) + " -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 700; "
    folder:=filepath.Dir(self)
    if strings.HasPrefix(strings.ToLower(filepath.Base(folder)),"voicey-verified-update-") {
        code += "Remove-Item -LiteralPath " + psQuote(folder) + " -Recurse -Force -ErrorAction SilentlyContinue"
    } else {
        code += "Remove-Item -LiteralPath " + psQuote(self) + " -Force -ErrorAction SilentlyContinue"
    }
    cmd:=exec.Command("powershell.exe","-NoProfile","-NonInteractive","-WindowStyle","Hidden","-Command",code)
    cmd.SysProcAttr=&syscall.SysProcAttr{HideWindow:true}
    if err:=cmd.Start();err!=nil {say("Setup file cleanup unavailable: %v",err)} else {cmd.Process.Release();say("Setup file scheduled for removal after installation.")}
}

func main() {
	fmt.Println("============================================================")
	fmt.Println("   VOICEY DESKTOP  |  WINDOWS INSTALLER  |  VERSION 1.0.4")
	fmt.Println("============================================================")
	var err error
	if len(os.Args) > 1 && strings.EqualFold(os.Args[1], "/uninstall") {
		err = uninstall()
	} else {
		err = install()
	}
	must(err)
    if len(os.Args)<=1 || !strings.EqualFold(os.Args[1],"/uninstall") {
        // Only on SUCCESS. Never remove setup after failed installations.
        removeSelfAfterExit()
    }
}
