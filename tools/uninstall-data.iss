// uninstall-data.iss — what an uninstall removes from the app's per-user root, and what it leaves.
// Included in the [Code] section of installer.iss, and of uninstall-data-test.iss, which runs this
// same code on a scratch folder (tools\uninstall-data-test.ps1).
//
// The rule: what the app builds or downloads again by itself goes, the player's own things go only
// when the uninstall form's boxes are cleared, and anything this script does not know stays. It
// stays because it may be the player's: up to 0.2.11 everything but the films and the sign-in went,
// the favorites included. So a new folder the app can make again is added to IsRebuilt, and a new
// file of the player's to IsFilms or IsSetting. Only when both boxes are cleared does all of data\ go.
//
// The including script defines VariantSuffix, and in a test TestDataRoot, TestKeepFilms and
// TestKeepSignIn (installer.iss, "Test seams").

// The two answers the uninstall form collects. Both start out kept; a silent uninstall
// keeps both without showing the form.
var
  KeepFilms: Boolean;
  KeepSignIn: Boolean;
  // Whether another build of the app is on the PC, decided at usUninstall (before any
  // file goes) and acted on at usPostUninstall. See CleanAppDataRoot.
  OtherBuildPresent: Boolean;

const
  LinkAttribute = $400; // FILE_ATTRIBUTE_REPARSE_POINT: a junction or a symbolic link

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

// Whether name is one of the names in list, which are separated by single spaces.
function InList(const list, name: string): Boolean;
begin
  Result := (Pos(' ', name) = 0) and (Pos(' ' + Lowercase(name) + ' ', ' ' + list + ' ') > 0);
end;

function StartsWith(const name, start: string): Boolean;
begin
  Result := Pos(start, Lowercase(name)) = 1;
end;

// What the app builds from the game or downloads again by itself, by its name in data\.
// The .stale folders are libraries set aside for a rebuild, ekur.previous and ekur.setup-*
// a coatings export being replaced.
function IsRebuilt(const name: string): Boolean;
begin
  Result :=
    InList('assets cache ekur ekur.previous first-person first-person-high first-person.stale gamecms locks maps medals poses', name) or
    InList('spartan-pieces spartan-pieces.stale static tools variant-cache vehicles weapons weapons-high weapons.stale', name) or
    StartsWith(name, 'ekur.setup-') or
    InList('logs server.lock server.addr', name) or StartsWith(name, 'logs-') or
    StartsWith(name, 'server.lock-') or StartsWith(name, 'server.addr-');
end;

// The downloaded films, with the clips and camera scripts in the match folders.
function IsFilms(const name: string): Boolean;
begin
  Result := InList('matches', name);
end;

// The sign-in and what the player chose: the favorites, the match folder, the record of the
// originals a library move kept, the diagnostics switch.
function IsSetting(const name: string): Boolean;
begin
  Result := InList('auth saved.json settings.json held-originals.json diagnostics.json', name);
end;

// Deletes what findRec found in dir. A folder that is a link loses the link, never what it
// leads to.
procedure DeleteFound(const dir: string; const findRec: TFindRec);
var
  path: string;
begin
  path := dir + '\' + findRec.Name;
  if findRec.Attributes and FILE_ATTRIBUTE_DIRECTORY = 0 then
    DeleteFile(path)
  else if findRec.Attributes and LinkAttribute <> 0 then
    RemoveDir(path)
  else
    DelTree(path, True, True, True);
end;

// Deletes what found is in dir, but not the folder keep when that lies in it. A link on the way to
// keep stays: the uninstaller is not allowed to look behind one (Inno Setup's RedirectionGuard),
// so it cannot tell whether keep is there.
procedure DeleteAllBut(const dir: string; const found: TFindRec; const keep: string);
var
  findRec: TFindRec;
  path: string;
begin
  path := dir + '\' + found.Name;
  if Pos(Lowercase(path) + '\', Lowercase(keep) + '\') <> 1 then begin
    DeleteFound(dir, found);
    Exit;
  end;
  if (CompareText(path, keep) = 0) or (found.Attributes and LinkAttribute <> 0) then
    Exit;
  if FindFirst(path + '\*', findRec) then begin
    try
      repeat
        if (findRec.Name <> '.') and (findRec.Name <> '..') then
          DeleteAllBut(path, findRec, keep);
      until not FindNext(findRec);
    finally
      FindClose(findRec);
    end;
  end;
  RemoveDir(path); // goes only when nothing in it was kept
end;

// Deletes one child of dataDir by name: a directory as a tree, anything else as a file.
procedure DeleteDataChild(const dataDir, name: string);
var
  path: string;
begin
  path := dataDir + '\' + name;
  if DirExists(path) then
    DelTree(path, True, True, True)
  else
    DeleteFile(path);
end;

// Whether another build of the app is on the PC. Each build keeps its logs in
// data\logs<suffix> (its own suffix: cmd\infinite-theater-3d\variant.go), and every
// uninstall removes its own logs folder, so a logs folder under data\ that is not this
// build's names a build that is still installed.
function OtherBuildInRoot: Boolean;
var
  root, dataDir: string;
  findRec: TFindRec;
  entry: string;
begin
  Result := False;
  root := AppDataRoot;
  if root = '' then
    Exit;
  dataDir := root + '\data';
  if not DirExists(dataDir) then
    Exit;
  if FindFirst(dataDir + '\*', findRec) then begin
    try
      repeat
        entry := findRec.Name;
        if ((entry = 'logs') or (Copy(entry, 1, 5) = 'logs-')) and
           (entry <> 'logs' + '{#VariantSuffix}') then begin
          Result := True;
          Break;
        end;
      until not FindNext(findRec);
    finally
      FindClose(findRec);
    end;
  end;
end;

// The test seams (/DTestKeepFilms=0|1, /DTestKeepSignIn=0|1, next to /DTestDataRoot):
// a silent uninstall keeps both answers without asking; with the seams defined they set
// KeepFilms / KeepSignIn instead of True, so the not-kept branches can be walked
// silently on a scratch root. Release builds never define them.
procedure ApplySilentKeepSeams;
begin
#ifdef TestKeepFilms
  KeepFilms := {#TestKeepFilms} = 1;
#endif
#ifdef TestKeepSignIn
  KeepSignIn := {#TestKeepSignIn} = 1;
#endif
end;

// Cleans data\ by the rule at the top of this file. The sounds the player imported lie inside
// a folder the app builds, so they are kept apart, with the settings.
procedure CleanData(const dataDir: string);
var
  findRec: TFindRec;
  goes: Boolean;
begin
  if not FindFirst(dataDir + '\*', findRec) then
    Exit;
  try
    repeat
      if (findRec.Name = '.') or (findRec.Name = '..') then
        Continue;
      if IsFilms(findRec.Name) then
        goes := not KeepFilms
      else if IsSetting(findRec.Name) then
        goes := not KeepSignIn
      else
        goes := IsRebuilt(findRec.Name) or not (KeepFilms or KeepSignIn);
      if not goes then
        Continue;
      if KeepSignIn and (CompareText(findRec.Name, 'assets') = 0) then
        DeleteAllBut(dataDir, findRec, dataDir + '\assets\sounds\halo_infinite\imported')
      else
        DeleteFound(dataDir, findRec);
    until not FindNext(findRec);
  finally
    FindClose(findRec);
  end;
end;

// On uninstall: clean the app's per-user root. Never recursive on the root itself: only the
// named items go, then data\ and the root are removed while empty. When another build is on
// the PC nothing shared goes (the form is not shown); this build's own items always go, and
// its browser profile goes unless the sign-in is kept. Best effort: a locked file never
// aborts the uninstall, it just stays.
procedure CleanAppDataRoot;
var
  root, dataDir: string;
begin
  root := AppDataRoot;
  if root = '' then
    Exit;
  dataDir := root + '\data';
  try
    if OtherBuildPresent then begin
      { Another build on this PC uses the same films, maps and sign-in, so they stay.
        This build's own items always go: its logs, server lock and address record.
        Its browser profile goes only when the sign-in is not kept. }
      DeleteDataChild(dataDir, 'logs' + '{#VariantSuffix}');
      DeleteFile(dataDir + '\server.lock' + '{#VariantSuffix}');
      DeleteFile(dataDir + '\server.addr' + '{#VariantSuffix}');
      if not KeepSignIn then
        DelTree(root + '\webview2' + '{#VariantSuffix}', True, True, True);
    end
    else begin
      CleanData(dataDir);
      if not KeepSignIn then begin
        DelTree(root + '\webview2' + '{#VariantSuffix}', True, True, True);
        DeleteFile(root + '\window.json');
      end;
#if VariantSuffix == ""
      DelTree(root + '\bin', True, True, True);
#endif
    end;
    RemoveDir(dataDir);
    RemoveDir(root);
  except
    { A locked file or folder must not abort the uninstall; whatever could not go stays. }
    Log('Hindsight uninstall: the data cleanup stopped early; some files may remain.');
  end;
end;
