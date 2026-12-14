; Reelix Pro installer theme (NSIS Modern UI 2), deep blue to match the app.
; electron-builder includes this file before the installer pages are created.

!define MUI_BGCOLOR "061633"
!define MUI_TEXTCOLOR "F2F8FF"
!define MUI_HEADER_TRANSPARENT_TEXT
!define MUI_INSTFILESPAGE_COLORS "E3F0FF 0B1F40"
!define MUI_INSTFILESPAGE_PROGRESSBAR "smooth"
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_TEXT "Are you sure you want to cancel the Reelix Pro setup?"
!define MUI_FINISHPAGE_TITLE "Reelix Pro is installed"
!define MUI_FINISHPAGE_TEXT "Start Reelix Pro and enter your installation key (RLX-…) to activate it.$\r$\n$\r$\nTip: press F9 anywhere to record and F8 for a screenshot."
!define MUI_FINISHPAGE_RUN_TEXT "Start Reelix Pro now"
!define MUI_FINISHPAGE_NOREBOOTSUPPORT

!define RX_TEXT "E3F0FF"
!define RX_DIM "8FA6CC"
!define RX_BG "0B1F40"
!define RX_FIELD "143163"

; colour a control of the current inner page
!macro rxColor ID FG BG
  GetDlgItem $1 $0 ${ID}
  SetCtlColors $1 ${FG} ${BG}
!macroend

!macro rxFrame
  ; outer window + inner page background
  SetCtlColors $HWNDPARENT ${RX_TEXT} ${RX_BG}
  ; "Reelix Pro x.y.z" in the lower left: Windows draws it twice (a grey engraved copy, 1028, under the text, 1256),
  ; which looks blurry on a dark background. Hide the shadow copy and draw the text on a solid dark box so the
  ; separator line above the buttons can't bleed through the letters (it looked like the text was cut off).
  GetDlgItem $1 $HWNDPARENT 1028
  ShowWindow $1 0
  GetDlgItem $1 $HWNDPARENT 1256
  SetCtlColors $1 FFFFFF ${RX_BG}
  FindWindow $0 "#32770" "" $HWNDPARENT
  SetCtlColors $0 ${RX_TEXT} ${RX_BG}
!macroend

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to Reelix Pro"
  !define MUI_WELCOMEPAGE_TEXT "Screen recording up to 5.1K, screenshots in 10 formats, automatic watermarks and instant replay.$\r$\n$\r$\nReelix Pro installs into Program Files on your Windows drive. You can choose another folder on the next page.$\r$\n$\r$\nHave your installation key ready. You'll need it the first time you start the app."
  !insertmacro MUI_PAGE_WELCOME

  ; the next page is the folder page -> theme it when it's shown
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW rxDirShow
  Function rxDirShow
    !insertmacro rxFrame
    !insertmacro rxColor 1006 ${RX_TEXT} ${RX_BG}
    !insertmacro rxColor 1020 ${RX_TEXT} ${RX_BG}
    !insertmacro rxColor 1019 FFFFFF ${RX_FIELD}
    !insertmacro rxColor 1023 ${RX_DIM} ${RX_BG}
    !insertmacro rxColor 1024 ${RX_DIM} ${RX_BG}
  FunctionEnd
!macroend

!macro customPageAfterChangeDir
  ; Whatever drive and folder the user picks, Reelix Pro always gets its own "Reelix Pro" folder inside it
  ; (D:\Games -> D:\Games\Reelix Pro, D:\ -> D:\Reelix Pro). Not shown as a page: it only fixes the path.
  ; Updates keep the folder the app is already installed in.
  Page custom rxDirFix
  Function rxDirFix
    ${IfNot} ${isUpdated}
      ; drop trailing backslashes
      rxTrim:
        StrCpy $1 $INSTDIR 1 -1
        StrCmp $1 "\" 0 rxTrimmed
        StrCpy $INSTDIR $INSTDIR -1
        Goto rxTrim
      rxTrimmed:
      StrCpy $1 $INSTDIR "" -11
      StrCmp $1 "\Reelix Pro" rxDirOk 0
        StrCpy $INSTDIR "$INSTDIR\Reelix Pro"
      rxDirOk:
    ${EndIf}
    Abort   ; skip: nothing to show
  FunctionEnd
  ; the next page is the progress page -> theme it too
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW rxInstShow
  Function rxInstShow
    !insertmacro rxFrame
    !insertmacro rxColor 1006 ${RX_TEXT} ${RX_BG}
    !insertmacro rxColor 1016 ${RX_TEXT} ${RX_BG}
  FunctionEnd
!macroend

; ======================================================================
; Uninstall: remove everything that belongs to Reelix Pro, nothing else.
; - Always: program folder + shortcuts + uninstall entry (electron-builder), our own "start with Windows"
;   entries, update downloads, caches and leftover temp files named reelix_*.
; - Optional (kept by default): settings, live stream projects, gallery favourites/albums, history,
;   activation and widget/Facebook logins in %APPDATA%\Reelix Pro. A later reinstall picks them up again.
; - Never: recordings, screenshots or any other file the user chose to save, or anything of Windows.
; Updates run the old uninstaller silently with --updated: then nothing of the user's is touched.
; ======================================================================
!ifdef BUILD_UNINSTALLER   ; uninstaller-only code (the installer pass would warn about unused functions)
!include nsDialogs.nsh
!include LogicLib.nsh

Var rxKeep
Var rxKeepBox

!macro customUnInit
  StrCpy $rxKeep 1
!macroend

!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Uninstall Reelix Pro"
  !define MUI_WELCOMEPAGE_TEXT "This removes Reelix Pro from this PC.$\r$\n$\r$\nYour recordings and screenshots are never deleted. They stay in the folders you saved them to.$\r$\n$\r$\nOn the next page you can choose to keep your settings and projects for a later reinstall."
  !insertmacro MUI_UNPAGE_WELCOME
  UninstPage custom un.rxKeepPage un.rxKeepLeave
!macroend

Function un.rxKeepPage
  ; page header (set directly: the MUI header macro isn't available where this file is included)
  GetDlgItem $1 $HWNDPARENT 1037
  SendMessage $1 0x000C 0 "STR:Your settings and projects"
  GetDlgItem $1 $HWNDPARENT 1038
  SendMessage $1 0x000C 0 "STR:Choose what happens to your personal Reelix Pro data."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  SetCtlColors $0 ${RX_TEXT} ${RX_BG}
  !insertmacro rxFrame
  ${NSD_CreateLabel} 0 0 100% 46u "Reelix Pro keeps your settings, hotkeys, looks, live stream projects (scenes, layers, widgets, destinations), gallery favourites and albums, search history and activation in its own folder.$\r$\n$\r$\nKeep them, and reinstalling Reelix Pro later brings everything back, already activated."
  Pop $1
  SetCtlColors $1 ${RX_TEXT} ${RX_BG}
  ; Windows' themed checkbox ignores text colours (black on blue), so the box has no text of its own
  ; and a white label next to it does the talking; clicking the label ticks the box too.
  ${NSD_CreateCheckbox} 0 56u 12u 14u ""
  Pop $rxKeepBox
  SetCtlColors $rxKeepBox ${RX_TEXT} ${RX_BG}
  ${If} $rxKeep == 1
    ${NSD_Check} $rxKeepBox
  ${EndIf}
  ${NSD_CreateLabel} 14u 58u 95% 12u "Keep my settings, projects and activation for a later reinstall"
  Pop $1
  ${NSD_AddStyle} $1 ${SS_NOTIFY}
  SetCtlColors $1 FFFFFF ${RX_BG}
  ${NSD_OnClick} $1 un.rxKeepLabelClick
  ${NSD_CreateLabel} 0 80u 100% 40u "Untick it to remove everything that belongs to Reelix Pro. You would then need your installation key again if you reinstall.$\r$\n$\r$\nYour recordings and screenshots are not affected either way."
  Pop $1
  SetCtlColors $1 ${RX_DIM} ${RX_BG}
  nsDialogs::Show
FunctionEnd

Function un.rxKeepLabelClick
  Pop $0
  ${NSD_GetState} $rxKeepBox $0
  ${If} $0 == ${BST_CHECKED}
    ${NSD_Uncheck} $rxKeepBox
  ${Else}
    ${NSD_Check} $rxKeepBox
  ${EndIf}
FunctionEnd

Function un.rxKeepLeave
  ${NSD_GetState} $rxKeepBox $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $rxKeep 1
  ${Else}
    StrCpy $rxKeep 0
  ${EndIf}
FunctionEnd

; delete leftover temp files/folders that Reelix Pro itself names reelix_* (only in the user's temp folder)
!macro rxCleanTemp
  FindFirst $R0 $R1 "$TEMP\reelix_*"
  ${DoWhile} $R1 != ""
    ${If} ${FileExists} "$TEMP\$R1\*.*"
      RMDir /r "$TEMP\$R1"
    ${Else}
      Delete "$TEMP\$R1"
    ${EndIf}
    FindNext $R0 $R1
  ${Loop}
  FindClose $R0
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    ; our own "start with Windows" values only (Run + the matching Task Manager on/off entry)
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "fo.dronedirector.reelixpro"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Reelix Pro"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "fo.dronedirector.reelixpro"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Reelix Pro"

    SetShellVarContext current
    ; downloaded updates + temp files: never needed again
    RMDir /r "$LOCALAPPDATA\reelix-pro-updater"
    !insertmacro rxCleanTemp

    ${If} $rxKeep == 1
      ; keep the user's data, remove only caches that are rebuilt automatically
      RMDir /r "$APPDATA\Reelix Pro\Cache"
      RMDir /r "$APPDATA\Reelix Pro\Code Cache"
      RMDir /r "$APPDATA\Reelix Pro\GPUCache"
      RMDir /r "$APPDATA\Reelix Pro\DawnCache"
      RMDir /r "$APPDATA\Reelix Pro\DawnGraphiteCache"
      RMDir /r "$APPDATA\Reelix Pro\DawnWebGPUCache"
      RMDir /r "$APPDATA\Reelix Pro\ShaderCache"
      RMDir /r "$APPDATA\Reelix Pro\GrShaderCache"
      RMDir /r "$APPDATA\Reelix Pro\Crashpad"
      RMDir /r "$APPDATA\Reelix Pro\blob_storage"
      RMDir /r "$APPDATA\Reelix Pro\thumbs"
      Delete "$APPDATA\Reelix Pro\running.flag"
    ${Else}
      ; remove everything Reelix Pro stored for this Windows user
      RMDir /r "$APPDATA\Reelix Pro"
      RMDir /r "$LOCALAPPDATA\Reelix Pro"
      ; Windows' notification settings for Reelix Pro (this app's own key only)
      DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\fo.dronedirector.reelixpro"
    ${EndIf}
    SetShellVarContext all
  ${EndIf}
!macroend
!endif
