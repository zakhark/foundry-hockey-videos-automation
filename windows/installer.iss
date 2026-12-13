#ifndef AppVersion
  #define AppVersion "0.2.0"
#endif
#ifndef StageDir
  #define StageDir "..\dist\windows-stage"
#endif
#ifndef OutDir
  #define OutDir "..\dist"
#endif

[Setup]
AppId={{8E9B4F2A-7C31-4D56-9A2E-6F1C8B3D4E90}
AppName=Foundry Hockey Studio
AppVersion={#AppVersion}
AppVerName=Foundry Hockey Studio {#AppVersion}
AppPublisher=Foundry Hockey
AppPublisherURL=https://github.com/zakhark/foundry-hockey-videos-automation
AppSupportURL=https://github.com/zakhark/foundry-hockey-videos-automation/issues
AppUpdatesURL=https://github.com/zakhark/foundry-hockey-videos-automation/releases
DefaultDirName={localappdata}\FoundryHockeyStudio\app
AppendDefaultDirName=no
UsePreviousAppDir=yes
DefaultGroupName=Foundry Hockey Studio
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
AppMutex=FoundryHockeyStudioRunning
CloseApplications=force
RestartApplications=no
OutputDir={#OutDir}
OutputBaseFilename=FoundryHockeyStudio-Setup-{#AppVersion}
SetupIconFile=assets\icon.ico
UninstallDisplayIcon={app}\icon.ico
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Dirs]
Name: "{localappdata}\FoundryHockeyStudio\data\downloads"

[Icons]
Name: "{group}\Foundry Hockey Studio"; Filename: "{app}\FoundryHockeyStudio.exe"; WorkingDir: "{app}"; IconFilename: "{app}\icon.ico"
Name: "{group}\Videos Folder"; Filename: "{localappdata}\FoundryHockeyStudio\data\downloads"
Name: "{group}\{cm:UninstallProgram,Foundry Hockey Studio}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Foundry Hockey Studio"; Filename: "{app}\FoundryHockeyStudio.exe"; WorkingDir: "{app}"; IconFilename: "{app}\icon.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\FoundryHockeyStudio.exe"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,Foundry Hockey Studio}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\FoundryHockeyStudio.exe"; WorkingDir: "{app}"; Flags: nowait postinstall skipifnotsilent
