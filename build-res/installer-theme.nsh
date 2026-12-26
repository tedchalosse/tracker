!ifndef LAT_CHANNEL
  !define LAT_CHANNEL "STABLE"
!endif
; Native Windows UI only. Existing MUI pages preserve licensing, directory validation,
; installer/uninstaller identity, keyboard navigation and unattended update semantics.
!define LAT_BG 0x10243E
!define LAT_FG 0xEEF4FC
!define LAT_MUTED 0xB5C8DE
!define LAT_ACCENT 0xE82145
Var LATEnabled
Var BodyW
Var BodyH
Var HeroW
Var HeroImage
Var LATHero
Var LATTitle
Var LATText
Var LATNotice
Var LATMainFont
Var LATTextFont
Var LATSmallFont
Var LATBigFont
Var LATControl
Var LATStage
Var LATStep1
Var LATStep2
Var LATStep3
Var LATStep4
Var Inner
Var LPct
Var LEta
Var S1
Var S2
Var S3
Var S4
Var S5

; Positions use a 920x508 reference grid, scaled to the current work area.
!macro LAT_COORD X Y W H
  IntOp $R0 ${X} * $BodyW
  IntOp $R0 $R0 / 920
  IntOp $R1 ${Y} * $BodyH
  IntOp $R1 $R1 / 508
  IntOp $R2 ${W} * $BodyW
  IntOp $R2 $R2 / 920
  IntOp $R3 ${H} * $BodyH
  IntOp $R3 $R3 / 508
!macroend
!macro LAT_MOVE HANDLE X Y W H
  !insertmacro LAT_COORD ${X} ${Y} ${W} ${H}
  System::Call 'user32::SetWindowPos(p ${HANDLE}, p 0, i $R0, i $R1, i $R2, i $R3, i 0x14)'
!macroend
!macro LAT_LABEL HANDLE X Y W H LABEL FONT COLOR
  !insertmacro LAT_COORD ${X} ${Y} ${W} ${H}
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "${LABEL}", i 0x50000000, i $R0, i $R1, i $R2, i $R3, p $Inner, p 0, p 0, p 0) p.s'
  Pop ${HANDLE}
  SendMessage ${HANDLE} ${WM_SETFONT} ${FONT} 1
  SetCtlColors ${HANDLE} ${COLOR} ${LAT_BG}
!macroend
!macro LAT_COLOR_MOVE HANDLE X Y W H FONT
  !insertmacro LAT_MOVE ${HANDLE} ${X} ${Y} ${W} ${H}
  SendMessage ${HANDLE} ${WM_SETFONT} ${FONT} 1
  SetCtlColors ${HANDLE} ${LAT_FG} ${LAT_BG}
!macroend

Function LATGuiInit
  StrCpy $LATEnabled 0
  ; Use physical client dimensions within the Windows work area. Small displays
  ; retain the standard, fully functional MUI layout rather than clipping controls.
  System::Call '* (i 0, i 0, i 0, i 0) p.r0'
  System::Call 'user32::SystemParametersInfoW(i 0x30, i 0, p r0, i 0) i.r1'
  ${If} $1 == 0
    System::Free $0
    Return
  ${EndIf}
  System::Call '*$0(i .r1, i .r2, i .r3, i .r4)'
  System::Free $0
  IntOp $5 $3 - $1
  IntOp $6 $4 - $2
  ${If} $5 < 780
  ${OrIf} $6 < 550
    Return
  ${EndIf}
  StrCpy $7 930
  StrCpy $8 625
  IntOp $5 $5 - 24
  IntOp $6 $6 - 24
  ${If} $7 > $5
    StrCpy $7 $5
  ${EndIf}
  ${If} $8 > $6
    StrCpy $8 $6
  ${EndIf}
  IntOp $5 $3 - $1
  IntOp $5 $5 - $7
  IntOp $5 $5 / 2
  IntOp $5 $5 + $1
  IntOp $6 $4 - $2
  IntOp $6 $6 - $8
  IntOp $6 $6 / 2
  IntOp $6 $6 + $2
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r5, i r6, i r7, i r8, i 0x14)'
  System::Call '*(i 0, i 0, i 0, i 0) p.r0'
  System::Call 'user32::GetClientRect(p $HWNDPARENT, p r0)'
  System::Call '*$0(i .r1, i .r2, i .r3, i .r4)'
  System::Free $0
  StrCpy $BodyW $3
  IntOp $BodyH $4 - 63
  IntOp $HeroW $BodyW * 340
  IntOp $HeroW $HeroW / 920
  ; Main window grows; the actual native Next, Back and Cancel buttons retain
  ; keyboard navigation and Windows accessible control semantics.
  SetCtlColors $HWNDPARENT ${LAT_FG} 0x0D1E34
  IntOp $5 $BodyW - 164
  IntOp $6 $BodyH + 12
  GetDlgItem $0 $HWNDPARENT 1
  System::Call 'user32::SetWindowPos(p r0, p 0, i r5, i r6, i 144, i 38, i 0x14)'
  IntOp $5 $5 - 90
  GetDlgItem $0 $HWNDPARENT 3
  System::Call 'user32::SetWindowPos(p r0, p 0, i r5, i r6, i 82, i 38, i 0x14)'
  IntOp $5 $5 - 100
  GetDlgItem $0 $HWNDPARENT 2
  System::Call 'user32::SetWindowPos(p r0, p 0, i r5, i r6, i 92, i 38, i 0x14)'
  ; Built-in MUI full-window and standard placeholders.
  GetDlgItem $0 $HWNDPARENT 1044
  System::Call 'user32::SetWindowPos(p r0, p 0, i 0, i 0, i $BodyW, i $BodyH, i 0x14)'
  GetDlgItem $0 $HWNDPARENT 1018
  System::Call 'user32::SetWindowPos(p r0, p 0, i 0, i 0, i $BodyW, i $BodyH, i 0x14)'
  GetDlgItem $0 $HWNDPARENT 1045
  System::Call 'user32::SetWindowPos(p r0, p 0, i 0, i $BodyH, i $BodyW, i 1, i 0x14)'
  GetDlgItem $0 $HWNDPARENT 1035
  System::Call 'user32::SetWindowPos(p r0, p 0, i 0, i $BodyH, i $BodyW, i 1, i 0x14)'
  ; DPI-aware fonts from reference dimensions; cap sizes on tight work areas.
  IntOp $0 $BodyH * 22
  IntOp $0 $0 / 508
  ${If} $0 < 16
    StrCpy $0 16
  ${EndIf}
  CreateFont $LATMainFont "Segoe UI" $0 700
  CreateFont $LATTextFont "Segoe UI" 10 400
  CreateFont $LATSmallFont "Segoe UI" 9 700
  CreateFont $LATBigFont "Segoe UI" 30 700
  InitPluginsDir
  File "/oname=$PLUGINSDIR\hero-lat.bmp" "${RES}\hero-lat.bmp"
  System::Call 'user32::LoadImageW(p 0, w "$PLUGINSDIR\hero-lat.bmp", i 0, i $HeroW, i $BodyH, i 0x10) p.s'
  Pop $HeroImage
  ${If} $HeroImage == 0
    ; Keep default MUI text/pages in case the image does not load.
    ; The page still occupies the enlarged placeholder.
    Return
  ${EndIf}
  StrCpy $LATEnabled 1
FunctionEnd

Function LATCommon
  ; Real page, not overlay over another window. Keep native controls in the
  ; same dialog for input/accessibility and use the exact approved LAT crop.
  ${If} $LATEnabled != 1
    Return
  ${EndIf}
  System::Call 'user32::SetWindowPos(p $Inner, p 0, i 0, i 0, i $BodyW, i $BodyH, i 0x14)'
  SetCtlColors $Inner ${LAT_FG} ${LAT_BG}
  ${ForEach} $0 1034 1039 + 1
    GetDlgItem $1 $HWNDPARENT $0
    ShowWindow $1 ${SW_HIDE}
  ${Next}
  GetDlgItem $0 $HWNDPARENT 1028
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1256
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1046
  ShowWindow $0 ${SW_HIDE}
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i 0x5000000E, i 0, i 0, i $HeroW, i $BodyH, p $Inner, p 0, p 0, p 0) p.s'
  Pop $LATHero
  SendMessage $LATHero 0x172 0 $HeroImage
  !insertmacro LAT_LABEL $LATStep1 375 29 119 25 "01  ACCUEIL" $LATSmallFont 0x91A6BF
  !insertmacro LAT_LABEL $LATStep2 507 29 119 25 "02  OPTIONS" $LATSmallFont 0x91A6BF
  !insertmacro LAT_LABEL $LATStep3 637 29 143 25 "03  INSTALLATION" $LATSmallFont 0x91A6BF
  !insertmacro LAT_LABEL $LATStep4 790 29 120 25 "04  TERMINÉ" $LATSmallFont 0x91A6BF
  ${If} $LATStage == 1
    SetCtlColors $LATStep1 0xFF657D ${LAT_BG}
  ${ElseIf} $LATStage == 2
    SetCtlColors $LATStep1 0x9DE8B0 ${LAT_BG}
    SetCtlColors $LATStep2 0xFF657D ${LAT_BG}
  ${ElseIf} $LATStage == 3
    SetCtlColors $LATStep1 0x9DE8B0 ${LAT_BG}
    SetCtlColors $LATStep2 0x9DE8B0 ${LAT_BG}
    SetCtlColors $LATStep3 0xFF657D ${LAT_BG}
  ${ElseIf} $LATStage == 4
    SetCtlColors $LATStep1 0x9DE8B0 ${LAT_BG}
    SetCtlColors $LATStep2 0x9DE8B0 ${LAT_BG}
    SetCtlColors $LATStep3 0x9DE8B0 ${LAT_BG}
    SetCtlColors $LATStep4 0xFF657D ${LAT_BG}
  ${EndIf}
FunctionEnd

Function LATWelcomeShow
  ${If} $LATEnabled != 1
    Return
  ${EndIf}
  StrCpy $Inner $mui.WelcomePage
  ShowWindow $mui.WelcomePage.Image ${SW_HIDE}
  ShowWindow $mui.WelcomePage.Title ${SW_HIDE}
  ShowWindow $mui.WelcomePage.Text ${SW_HIDE}
  StrCpy $LATStage 1
  Call LATCommon
  !insertmacro LAT_LABEL $LATControl 375 75 510 24 "ASSISTANT D’INSTALLATION" $LATSmallFont 0x80ABDB
  !insertmacro LAT_LABEL $LATTitle 375 110 510 52 "Bienvenue à bord." $LATMainFont ${LAT_FG}
  !insertmacro LAT_LABEL $LATText 375 167 510 64 "Installe ou mets à jour LAT Tracker sur ton ordinateur. Retrouve ta compagnie, tes vols et ton espace pilote." $LATTextFont ${LAT_MUTED}
  !insertmacro LAT_LABEL $LATControl 375 239 510 28 "VERSION À INSTALLER" $LATSmallFont 0x9DB6D2
  !insertmacro LAT_LABEL $LATControl 375 268 510 40 "${VERSION}  ·  CANAL ${LAT_CHANNEL}" $LATMainFont ${LAT_FG}
  !insertmacro LAT_LABEL $LATControl 375 324 510 30 "✓  Microsoft Flight Simulator 2020 / 2024" $LATTextFont ${LAT_FG}
  !insertmacro LAT_LABEL $LATControl 375 359 510 30 "✓  Mise à jour de ton installation existante" $LATTextFont ${LAT_FG}
  !insertmacro LAT_LABEL $LATControl 375 394 510 30 "✓  Réglages et historiques personnels conservés" $LATTextFont ${LAT_FG}
  !insertmacro LAT_LABEL $LATNotice 375 460 510 32 "ⓘ  Ferme le Tracker et MSFS avant de poursuivre." $LATTextFont ${LAT_MUTED}
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Commencer →"
FunctionEnd

Function LATLicenseShow
  ; Change only the presentation, including the small-display fallback.
  SendMessage $mui.LicensePage.Text ${WM_SETTEXT} 0 "STR:Si tu acceptes les conditions, clique sur J’accepte pour poursuivre l’installation de LAT Tracker."
  ${If} $LATEnabled != 1
    Return
  ${EndIf}
  StrCpy $Inner $mui.LicensePage
  StrCpy $LATStage 2
  Call LATCommon
  !insertmacro LAT_LABEL $LATControl 375 75 510 24 "CONDITIONS D’UTILISATION" $LATSmallFont 0x80ABDB
  !insertmacro LAT_LABEL $LATTitle 375 110 510 48 "Prépare l’installation." $LATMainFont ${LAT_FG}
  !insertmacro LAT_COLOR_MOVE $mui.LicensePage.TopText 375 167 510 32 $LATTextFont
  !insertmacro LAT_MOVE $mui.LicensePage.LicenseText 375 210 510 208
  !insertmacro LAT_COLOR_MOVE $mui.LicensePage.Text 375 435 510 58 $LATTextFont
FunctionEnd

Function LATDirectoryShow
  ; Keep the existing installation path and native validation.
  SendMessage $mui.DirectoryPage.Text ${WM_SETTEXT} 0 "STR:LAT Tracker sera installé dans le dossier ci-dessous. Clique sur Parcourir pour choisir un autre dossier, puis sur Installer."
  ${If} $LATEnabled != 1
    Return
  ${EndIf}
  StrCpy $Inner $mui.DirectoryPage
  StrCpy $LATStage 2
  Call LATCommon
  !insertmacro LAT_LABEL $LATControl 375 75 510 24 "DOSSIER D’INSTALLATION" $LATSmallFont 0x80ABDB
  !insertmacro LAT_LABEL $LATTitle 375 110 510 48 "Choisis ton dossier." $LATMainFont ${LAT_FG}
  !insertmacro LAT_COLOR_MOVE $mui.DirectoryPage.Text 375 167 510 64 $LATTextFont
  System::Call 'uxtheme::SetWindowTheme(p $mui.DirectoryPage.DirectoryBox, w " ", w " ")'
  !insertmacro LAT_COLOR_MOVE $mui.DirectoryPage.DirectoryBox 375 244 510 81 $LATTextFont
  !insertmacro LAT_MOVE $mui.DirectoryPage.Directory 389 273 350 34
  !insertmacro LAT_MOVE $mui.DirectoryPage.BrowseButton 749 273 121 34
  !insertmacro LAT_COLOR_MOVE $mui.DirectoryPage.SpaceRequired 375 365 510 27 $LATTextFont
  !insertmacro LAT_COLOR_MOVE $mui.DirectoryPage.SpaceAvailable 375 400 510 27 $LATTextFont
  !insertmacro LAT_LABEL $LATNotice 375 460 510 32 "ⓘ  Le dossier actuel est conservé lors d’une mise à jour." $LATTextFont ${LAT_MUTED}
FunctionEnd

Function InstShow
  ${If} $LATEnabled != 1
    Return
  ${EndIf}
  FindWindow $Inner "#32770" "" $HWNDPARENT
  ${If} $Inner == 0
    Return
  ${EndIf}
  StrCpy $LATStage 3
  Call LATCommon
  !insertmacro LAT_LABEL $LATControl 375 75 510 24 "INSTALLATION EN COURS" $LATSmallFont 0x80ABDB
  !insertmacro LAT_LABEL $LATTitle 375 110 510 48 "Préparation au départ." $LATMainFont ${LAT_FG}
  !insertmacro LAT_LABEL $LPct 375 166 230 58 "0 %" $LATBigFont ${LAT_FG}
  !insertmacro LAT_LABEL $LEta 605 183 280 40 "Préparation…" $LATTextFont ${LAT_MUTED}
  GetDlgItem $0 $Inner 1004
  !insertmacro LAT_MOVE $0 375 236 510 12
  System::Call 'uxtheme::SetWindowTheme(p r0, w " ", w " ")'
  SendMessage $0 0x409 0 0x4521E8
  SendMessage $0 0x2001 0 0x593F29
  GetDlgItem $0 $Inner 1006
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $Inner 1016
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $Inner 1027
  ShowWindow $0 ${SW_HIDE}
  !insertmacro LAT_LABEL $S1 375 275 510 28 "○   Vérification de l’ordinateur" $LATTextFont 0x98AFC9
  !insertmacro LAT_LABEL $S2 375 312 510 28 "○   Copie des fichiers" $LATTextFont 0x98AFC9
  !insertmacro LAT_LABEL $S3 375 349 510 28 "○   Raccourcis bureau et menu Démarrer" $LATTextFont 0x98AFC9
  !insertmacro LAT_LABEL $S4 375 386 510 28 "○   Inscription dans Windows" $LATTextFont 0x98AFC9
  !insertmacro LAT_LABEL $S5 375 423 510 28 "○   Mises à jour automatiques" $LATTextFont 0x98AFC9
  !insertmacro LAT_LABEL $LATNotice 375 460 510 32 "ⓘ  Les fichiers personnels ne sont pas supprimés." $LATTextFont ${LAT_MUTED}
FunctionEnd

Function LATFinishShow
  ${If} $LATEnabled != 1
    Return
  ${EndIf}
  StrCpy $Inner $mui.FinishPage
  ShowWindow $mui.FinishPage.Image ${SW_HIDE}
  ShowWindow $mui.FinishPage.Title ${SW_HIDE}
  ShowWindow $mui.FinishPage.Text ${SW_HIDE}
  StrCpy $LATStage 4
  Call LATCommon
  !insertmacro LAT_LABEL $LATControl 375 75 510 25 "INSTALLATION TERMINÉE" $LATSmallFont 0x80ABDB
  !insertmacro LAT_LABEL $LATControl 375 115 510 50 "✓" $LATBigFont 0x9DE8B0
  !insertmacro LAT_LABEL $LATTitle 375 190 510 52 "Prêt pour le décollage." $LATMainFont ${LAT_FG}
  !insertmacro LAT_LABEL $LATText 375 250 510 50 "LAT Tracker est prêt. Retrouve-le sur ton bureau et dans le menu Démarrer." $LATTextFont ${LAT_MUTED}
  !insertmacro LAT_LABEL $LATControl 375 323 510 32 "${VERSION}  ·  CANAL ${LAT_CHANNEL}" $LATMainFont ${LAT_FG}
  ; Classic native checkbox respects the dialog text colors; keep its caption,
  ; keyboard focus, checked state and existing launch action.
  System::Call 'uxtheme::SetWindowTheme(p $mui.FinishPage.Run, w " ", w " ")'
  !insertmacro LAT_COLOR_MOVE $mui.FinishPage.Run 375 393 510 38 $LATTextFont
  !insertmacro LAT_LABEL $LATNotice 375 460 510 32 "Bons vols avec Les Ailes Tricolores !" $LATTextFont ${LAT_MUTED}
FunctionEnd
