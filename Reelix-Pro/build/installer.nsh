; Reelix Pro installer theme (NSIS Modern UI 2), dark/purple to match the app.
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
  GetDlgItem $1 $HWNDPARENT 1256
  SetCtlColors $1 /BRANDING ${RX_DIM} ${RX_BG}
  GetDlgItem $1 $HWNDPARENT 1028
  SetCtlColors $1 /BRANDING ${RX_DIM} ${RX_BG}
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
  ; the next page is the progress page -> theme it too
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW rxInstShow
  Function rxInstShow
    !insertmacro rxFrame
    !insertmacro rxColor 1006 ${RX_TEXT} ${RX_BG}
    !insertmacro rxColor 1016 ${RX_TEXT} ${RX_BG}
  FunctionEnd
!macroend
