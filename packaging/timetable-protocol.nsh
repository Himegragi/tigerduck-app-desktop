!macro customInstall
  WriteRegStr SHCTX "Software\Classes\tigerduck" "" "URL:TigerDuck timetable share"
  WriteRegStr SHCTX "Software\Classes\tigerduck" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\tigerduck\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
!macroend

!macro customUnInstall
  ReadRegStr $0 SHCTX "Software\Classes\tigerduck\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
    DeleteRegKey SHCTX "Software\Classes\tigerduck"
  ${EndIf}
!macroend
