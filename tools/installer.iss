; installer.iss — the Windows installer for Hindsight (Inno Setup 6).
;
; Compiled by tools\package.ps1 -Installer with two defines:
;
;   /DVersion=<version>      the release version (the AppVersion)
;   /DPackageDir=<folder>    the release folder to install (the exe, LICENSE,
;                            NOTICE.md, README.md, tools, third_party)
;
; The install is per-user (no administrator prompt) into
; {localappdata}\Programs\Hindsight (an upgrade keeps the folder of the earlier install,
; Programs\Installation 08 for installs made before the rename). The uninstaller removes the
; installed files only; the user's data folder
; (%LOCALAPPDATA%\infinite-theater-3d) is never touched.

#define MyAppName "Hindsight"
#define MyAppPublisher "llampwall"
#define MyAppURL "https://github.com/llampwall/installation-08"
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
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\dist
OutputBaseFilename=hindsight-{#Version}-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\{#MyAppExeName}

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

[Files]
Source: "{#PackageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{app}\unins000.exe"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
