; Assistant d'installation du tracker Les Ailes Tricolores
Unicode true
!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef VERSION4
  !define VERSION4 "0.0.0.0"
!endif
!define APP "Air France Virtuel Tracker"
!define EXE "Air France Virtuel Tracker.exe" ; nom de fichier gardé pour les mises à jour
!define SHORT "Les Ailes Tricolores - Tracker"
!define MENU "Les Ailes Tricolores"
!define ICOFILE "logo-lat.ico"
!define UNINST "Désinstaller Air France Virtuel Tracker.exe"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\fr.airfrancevirtuel.tracker"
!define REGKEY "Software\Air France Virtuel\Tracker"

Name "${APP}"
Caption "Installation – Les Ailes Tricolores · Tracker ${VERSION}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "${REGKEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "Les Ailes Tricolores · Tracker de vol ${VERSION}"
ShowInstDetails nevershow
ShowUninstDetails nevershow

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "WinMessages.nsh"
!include "LogicLib.nsh"

!define MUI_ICON "${RES}\icon.ico"
!define MUI_UNICON "${RES}\icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${RES}\sidebar.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${RES}\sidebar.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "${RES}\header.bmp"
!define MUI_HEADERIMAGE_UNBITMAP "${RES}\header.bmp"
!define MUI_CUSTOMFUNCTION_GUIINIT LATGuiInit
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_TEXT "Veux-tu vraiment annuler l'installation du tracker Les Ailes Tricolores ?"

!define MUI_WELCOMEPAGE_TITLE "Bienvenue dans l'installation du tracker Les Ailes Tricolores"
!define MUI_WELCOMEPAGE_TEXT "Cet assistant va installer le tracker de vol Les Ailes Tricolores ${VERSION} (bêta) sur ton ordinateur.$\r$\n$\r$\nLe tracker suit tes vols dans Microsoft Flight Simulator 2020 et 2024 : phases du vol, Max ton copilote, annonces à bord, hangar et rapport de vol.$\r$\n$\r$\nLes prochaines versions s'installeront automatiquement.$\r$\n$\r$\nClique sur Suivant pour continuer."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW LATWelcomeShow
!insertmacro MUI_PAGE_WELCOME
!define MUI_LICENSEPAGE_TEXT_TOP "Lis les conditions d'utilisation du tracker."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW LATLicenseShow
!insertmacro MUI_PAGE_LICENSE "${RES}\licence.txt"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW LATDirectoryShow
!insertmacro MUI_PAGE_DIRECTORY
!define MUI_PAGE_CUSTOMFUNCTION_SHOW InstShow
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Le tracker est installé"
!define MUI_FINISHPAGE_TEXT "Le tracker Les Ailes Tricolores est prêt.$\r$\n$\r$\nTu le retrouves sur ton bureau et dans le menu Démarrer.$\r$\n$\r$\nBons vols !"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Lancer le tracker maintenant"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW LATFinishShow
!insertmacro MUI_PAGE_FINISH

!define MUI_WELCOMEPAGE_TITLE "Désinstallation du tracker Les Ailes Tricolores"
!define MUI_WELCOMEPAGE_TEXT "Cet assistant va retirer le tracker de ton ordinateur.$\r$\n$\r$\nTes réglages, ta flotte, tes sons et tes rapports de vol sont conservés : tu les retrouveras si tu réinstalles le tracker."
!insertmacro MUI_UNPAGE_WELCOME
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "French"

VIProductVersion "${VERSION4}"
VIAddVersionKey /LANG=${LANG_FRENCH} "ProductName" "${APP}"
VIAddVersionKey /LANG=${LANG_FRENCH} "CompanyName" "Les Ailes Tricolores"
VIAddVersionKey /LANG=${LANG_FRENCH} "FileDescription" "Installation du tracker Les Ailes Tricolores"
VIAddVersionKey /LANG=${LANG_FRENCH} "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_FRENCH} "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_FRENCH} "LegalCopyright" "Les Ailes Tricolores - projet de loisir non officiel, sans lien avec Air France"

!include "${RES}\installer-theme.nsh"

; Met à jour une étape : 0 = en cours, 1 = terminée ; et le pourcentage
!macro AFV_STEP VAR STATE TEXT PCT
  ${If} ${VAR} != ""
    ${If} ${STATE} == 1
      SendMessage ${VAR} ${WM_SETTEXT} 0 "STR:✓   ${TEXT}"
      SetCtlColors ${VAR} 0x3DDC84 0x10243E
    ${Else}
      SendMessage ${VAR} ${WM_SETTEXT} 0 "STR:●   ${TEXT}"
      SetCtlColors ${VAR} 0xFFFFFF 0x10243E
    ${EndIf}
    System::Call "user32::InvalidateRect(p ${VAR}, p 0, i 1)"
  ${EndIf}
  ${If} $LPct != ""
    SendMessage $LPct ${WM_SETTEXT} 0 "STR:${PCT} %"
    System::Call "user32::InvalidateRect(p $LPct, p 0, i 1)"
  ${EndIf}
!macroend
!macro AFV_ETA TEXT
  ${If} $LEta != ""
    SendMessage $LEta ${WM_SETTEXT} 0 "STR:${TEXT}"
    System::Call "user32::InvalidateRect(p $LEta, p 0, i 1)"
  ${EndIf}
!macroend

Section "Tracker" SecMain
  SectionIn RO
  !insertmacro AFV_STEP $S1 0 "Vérification de l’ordinateur" 2
  !insertmacro AFV_ETA "Fermeture du tracker s’il est ouvert…"
  DetailPrint "Fermeture du tracker s'il est ouvert…"
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Sleep 800
  !insertmacro AFV_STEP $S1 1 "Vérification de l’ordinateur" 8
  !insertmacro AFV_STEP $S2 0 "Copie des fichiers" 10
  !insertmacro AFV_ETA "Copie des fichiers…"
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "${SRC}\*"
  !insertmacro AFV_STEP $S2 1 "Copie des fichiers" 85
  !insertmacro AFV_STEP $S3 0 "Raccourcis bureau et menu Démarrer" 88
  !insertmacro AFV_ETA "Presque terminé…"

  ; icône des raccourcis dans un fichier à part : Windows garde en cache l'icône de l'ancien
  ; logo pour le même .exe ; un nouveau fichier d'icône force l'affichage du logo actuel.
  File "/oname=${ICOFILE}" "${RES}\icon.ico"
  ; anciens raccourcis (nom d'avant 0.6.0)
  Delete "$SMPROGRAMS\Air France Virtuel\${APP}.lnk"
  RMDir "$SMPROGRAMS\Air France Virtuel"
  StrCpy $R9 "0"
  IfFileExists "$DESKTOP\${APP}.lnk" 0 +2
    StrCpy $R9 "1"
  IfFileExists "$DESKTOP\${SHORT}.lnk" 0 +2
    StrCpy $R9 "1"
  IfSilent +2
    StrCpy $R9 "1"
  Delete "$DESKTOP\${APP}.lnk"
  Delete "$DESKTOP\${SHORT}.lnk"
  Delete "$SMPROGRAMS\${MENU}\${SHORT}.lnk"
  CreateDirectory "$SMPROGRAMS\${MENU}"
  CreateShortcut "$SMPROGRAMS\${MENU}\${SHORT}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${ICOFILE}" 0
  StrCmp $R9 "1" 0 +2
    CreateShortcut "$DESKTOP\${SHORT}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${ICOFILE}" 0
  ; demande à Windows de rafraîchir ses icônes
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  !insertmacro AFV_STEP $S3 1 "Raccourcis bureau et menu Démarrer" 92
  !insertmacro AFV_STEP $S4 0 "Inscription dans Windows" 94
  WriteUninstaller "$INSTDIR\${UNINST}"

  WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${SHORT}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "Les Ailes Tricolores"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\${UNINST}"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\${UNINST}" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" "$0"
  !insertmacro AFV_STEP $S4 1 "Inscription dans Windows" 98
  !insertmacro AFV_STEP $S5 1 "Mises à jour automatiques" 100
  !insertmacro AFV_ETA "Installation terminée !"
  Sleep 700
SectionEnd

; Mise à jour silencieuse lancée par le tracker : relance l'appli à la fin.
Function .onInstSuccess
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--force-run" $R1
  IfErrors done
    Exec '"$INSTDIR\${EXE}" --updated'
  done:
FunctionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Sleep 800
  Delete "$DESKTOP\${APP}.lnk"
  Delete "$DESKTOP\${SHORT}.lnk"
  Delete "$SMPROGRAMS\Air France Virtuel\${APP}.lnk"
  RMDir "$SMPROGRAMS\Air France Virtuel"
  Delete "$SMPROGRAMS\${MENU}\${SHORT}.lnk"
  RMDir "$SMPROGRAMS\${MENU}"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "${REGKEY}"
SectionEnd
