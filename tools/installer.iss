; installer.iss — the Windows installer for Hindsight (Inno Setup 6).
;
; Compiled by tools\package.ps1 -Installer with two defines:
;
;   /DVersion=<version>      the release version (the AppVersion)
;   /DPackageDir=<folder>    the release folder to install (the exe, LICENSE,
;                            NOTICE.md, README.md, tools, third_party)
;
; The install is per-user only (PrivilegesRequired=lowest, no elevation choice): an
; all-users install into Program Files would break the app's self-update, which swaps
; the exe in place. It installs into {localappdata}\Programs\Hindsight (an upgrade keeps
; the folder of the earlier install; Programs\Installation 08 is the folder of installs
; made before the rename). The output is always hindsight-setup.exe, a fixed name, so
; the release's stable download link
; https://github.com/llampwall/hindsight/releases/latest/download/hindsight-setup.exe
; serves every version. CloseApplications=yes closes a running installed copy through the
; Restart Manager, on install and on uninstall.
;
; On install, the copies the old npx launcher (packaging\npm) left in
; %LOCALAPPDATA%\infinite-theater-3d\bin are removed ([InstallDelete] below), and that
; folder is removed when it ends up empty ([Code] CurStepChanged).
;
; On uninstall, besides the installed files, the app's per-user root
; %LOCALAPPDATA%\infinite-theater-3d is cleaned: the same folder the Go app reads with
; os.Getenv("LOCALAPPDATA") (cmd/infinite-theater-3d/datadir.go). Before anything is
; removed, one form asks the two things worth asking: keep the downloaded films
; (data\matches), and keep the Xbox sign-in and app settings (data\auth, webview2\,
; window.json). Both are kept by default; a silent uninstall keeps both without asking.
; The root is never deleted recursively: [Code] deletes only the named items — every
; child of data\ except the kept ones, webview2\ and window.json when the settings are
; not kept, and bin\ — then removes data\ and the root themselves only while they are
; empty. Signing keys and other private files a developer machine keeps in the root are
; never touched, and a locked file never aborts the uninstall. The self-update's leftover
; copies inside {app} (hindsight.exe~, hindsight.exe.new) go with [UninstallDelete].

#define MyAppName "Hindsight"
#define MyAppPublisher "llampwall"
#define MyAppURL "https://github.com/llampwall/hindsight"
#define MyAppExeName "hindsight.exe"
; Fixed for all versions of this installer: updates are detected by this id, not by the
; folder name.
#define MyAppId "{{9B6C1F2E-4D7A-4E3B-9C58-2A0D6E7F4C11}"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#Version}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={localappdata}\Programs\Hindsight
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
LicenseFile={#PackageDir}\LICENSE
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=hindsight-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\{#MyAppExeName}
CloseApplications=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[InstallDelete]
; The exe was infinite-theater-3d.exe, then installation-08.exe, before the renames; an upgrade
; removes them, and the Installation 08 shortcuts that pointed at the second.
Type: files; Name: "{app}\infinite-theater-3d.exe"
Type: files; Name: "{app}\installation-08.exe"
Type: files; Name: "{group}\Installation 08.lnk"
Type: files; Name: "{group}\Uninstall Installation 08.lnk"
Type: files; Name: "{autodesktop}\Installation 08.lnk"
; The npx launcher (packaging\npm) installed the exe in a bin folder beside the app's data
; folder; this install replaces those copies (the folder itself goes with [Code] below).
Type: files; Name: "{localappdata}\infinite-theater-3d\bin\hindsight.exe"
Type: files; Name: "{localappdata}\infinite-theater-3d\bin\hindsight.exe~"
Type: files; Name: "{localappdata}\infinite-theater-3d\bin\hindsight.exe.new"

[Files]
Source: "{#PackageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{app}\unins000.exe"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[UninstallDelete]
; The self-update keeps the exe it replaced as hindsight.exe~ and stages downloads as
; hindsight.exe.new beside it; both go when the app is uninstalled.
Type: files; Name: "{app}\hindsight.exe~"
Type: files; Name: "{app}\hindsight.exe.new"

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[Code]
// The two answers the uninstall form collects. Both start out kept; a silent uninstall
// keeps both without showing the form.
var
  KeepFilms: Boolean;
  KeepSignIn: Boolean;

// The app's per-user root: the same folder the Go app reads
// (os.Getenv("LOCALAPPDATA"), cmd/infinite-theater-3d/datadir.go). Read from the
// environment rather than {localappdata} so it matches the app even when LOCALAPPDATA
// points somewhere else.
// A test compile (/DTestDataRoot=<scratch folder>) fixes the root there instead, so an
// install and uninstall can be walked through without touching the real app data; release
// builds never define it.
function AppDataRoot: string;
begin
#ifdef TestDataRoot
  Result := '{#TestDataRoot}';
#else
  if GetEnv('LOCALAPPDATA') = '' then
    Result := ''
  else
    Result := GetEnv('LOCALAPPDATA') + '\infinite-theater-3d';
#endif
end;

// On install: [InstallDelete] removed the old npx launcher's exe copies from the bin
// folder; remove the folder itself, and only when it ended up empty.
procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssPostInstall) and (AppDataRoot <> '') then
    RemoveDir(AppDataRoot + '\bin');
end;

// Deletes one child of dataDir: a directory as a tree, anything else as a file.
procedure DeleteDataChild(dataDir, name: string);
var
  path: string;
begin
  path := dataDir + '\' + name;
  if DirExists(path) then
    DelTree(path, True, True, True)
  else
    DeleteFile(path);
end;

// The uninstall form: one label, the two keep-choices (both checked), an OK button.
// Shown at usUninstall, before any file is removed; the answers land in KeepFilms and
// KeepSignIn, which CleanAppDataRoot acts on at usPostUninstall. A silent uninstall
// shows nothing and keeps both. Closing the form without pressing OK keeps both too.
procedure AskUninstallChoices;
var
  Form: TSetupForm;
  InfoLabel: TNewStaticText;
  FilmsCheck, SignInCheck: TNewCheckBox;
  OKButton: TNewButton;
begin
  KeepFilms := True;
  KeepSignIn := True;
  if UninstallSilent then
    Exit;
  Form := CreateCustomForm(ScaleX(400), ScaleY(190), False, True);
  try
    Form.Caption := 'Uninstall Hindsight';
    InfoLabel := TNewStaticText.Create(Form);
    InfoLabel.AutoSize := False;
    InfoLabel.Left := ScaleX(14);
    InfoLabel.Top := ScaleY(14);
    InfoLabel.WordWrap := True;
    InfoLabel.Caption := 'Hindsight is being removed. Maps, weapons and sounds built from your game are always deleted; your exports in Documents\Hindsight are never touched.';
    InfoLabel.Width := ScaleX(372);
    InfoLabel.Parent := Form;
    InfoLabel.AdjustHeight;
    FilmsCheck := TNewCheckBox.Create(Form);
    FilmsCheck.Top := InfoLabel.Top + InfoLabel.Height + ScaleY(14);
    FilmsCheck.Width := ScaleX(372);
    FilmsCheck.Height := ScaleY(17);
    FilmsCheck.Caption := 'Keep my downloaded films';
    FilmsCheck.Checked := True;
    FilmsCheck.Parent := Form;
    SignInCheck := TNewCheckBox.Create(Form);
    SignInCheck.Top := FilmsCheck.Top + FilmsCheck.Height + ScaleY(9);
    SignInCheck.Width := ScaleX(372);
    SignInCheck.Height := ScaleY(17);
    SignInCheck.Caption := 'Keep my Xbox sign-in and app settings';
    SignInCheck.Checked := True;
    SignInCheck.Parent := Form;
    OKButton := TNewButton.Create(Form);
    OKButton.Parent := Form;
    OKButton.Caption := 'OK';
    OKButton.Width := ScaleX(75);
    OKButton.Height := ScaleY(23);
    OKButton.Left := Form.ClientWidth - ScaleX(75 + 10);
    OKButton.Top := Form.ClientHeight - ScaleY(23 + 10);
    OKButton.ModalResult := mrOk;
    OKButton.Default := True;
    if Form.ShowModal() = mrOk then begin
      KeepFilms := FilmsCheck.Checked;
      KeepSignIn := SignInCheck.Checked;
    end;
  finally
    Form.Free();
  end;
end;

// On uninstall: clean the app's per-user root (see the header comment). Never recursive
// on the root itself: only the named items go, then data\ and the root are removed while
// empty. What the form kept stays: data\matches with KeepFilms; data\auth, webview2\ and
// window.json with KeepSignIn. Best effort: a locked file never aborts the uninstall, it
// just stays.
procedure CleanAppDataRoot;
var
  root, dataDir: string;
  findRec: TFindRec;
  entry: string;
begin
  root := AppDataRoot;
  if root = '' then
    Exit;
  dataDir := root + '\data';
  try
    if DirExists(dataDir) then begin
      if FindFirst(dataDir + '\*', findRec) then begin
        try
          repeat
            entry := findRec.Name;
            if (entry <> '.') and (entry <> '..') then begin
              { Everything goes except what the user kept: the films (data\matches) and
                the sign-in and settings (data\auth). }
              if not ((KeepFilms and (entry = 'matches')) or (KeepSignIn and (entry = 'auth'))) then
                DeleteDataChild(dataDir, entry);
            end;
          until not FindNext(findRec);
        finally
          FindClose(findRec);
        end;
      end;
    end;
    if not KeepSignIn then begin
      DelTree(root + '\webview2', True, True, True);
      DeleteFile(root + '\window.json');
    end;
    DelTree(root + '\bin', True, True, True);
    RemoveDir(dataDir);
    RemoveDir(root);
  except
    { A locked file or folder must not abort the uninstall; whatever could not go stays. }
    Log('Hindsight uninstall: the data cleanup stopped early; some files may remain.');
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then begin
    AskUninstallChoices;
  end
  else if CurUninstallStep = usPostUninstall then begin
    CleanAppDataRoot;
  end;
end;
