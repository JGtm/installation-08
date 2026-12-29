; uninstall-data-test.iss — a tiny installer that runs uninstall-data.iss on a scratch folder.
; Compiled by uninstall-data-test.ps1, which passes /DTestDataRoot and the two answers. It writes
; no registry entry and no shortcut, and installs one file.
#ifndef TestDataRoot
  #error Pass /DTestDataRoot=<a scratch folder>
#endif
#ifndef VariantSuffix
  #define VariantSuffix ""
#endif

[Setup]
AppId=hindsight-uninstall-data-test
AppName=Uninstall data test
AppVersion=1
DefaultDirName={#TestDataRoot}-app
CreateUninstallRegKey=no
UsePreviousAppDir=no
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
CloseApplications=no

[Files]
Source: "uninstall-data-test.iss"; DestDir: "{app}"; Flags: ignoreversion

[Code]
#include "uninstall-data.iss"

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then begin
    OtherBuildPresent := OtherBuildInRoot;
    KeepFilms := True;
    KeepSignIn := True;
    ApplySilentKeepSeams;
  end
  else if CurUninstallStep = usPostUninstall then
    CleanAppDataRoot
  else if CurUninstallStep = usDone then
    SaveStringToFile('{#TestDataRoot}-done.txt', 'done', False); // the test waits for this
end;
