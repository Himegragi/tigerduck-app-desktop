import { useEffect } from "react";
import { App } from "./App";
import { TlsPinPromptDialog } from "./features/tls-pins/TlsPinPromptDialog";
import { UpdateRequiredAlert } from "./features/updates/UpdateRequiredAlert";
import { useMessages } from "./localization";

export function MainWindow() {
  const messages = useMessages();

  useEffect(() => {
    document.title = messages.app_name;
  }, [messages.app_name]);

  // Ctrl+, opens Settings, as ⌘, does on the Mac. The desktop app has no menu bar to hold the shortcut.
  useEffect(() => {
    function openSettings(event: KeyboardEvent) {
      if (event.key !== "," || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
      event.preventDefault();
      void window.tigerDuck.openSettingsWindow().catch(() => {});
    }
    window.addEventListener("keydown", openSettings);
    return () => window.removeEventListener("keydown", openSettings);
  }, []);

  return (
    <>
      <App />
      {/* The update alert belongs to the main window only, as on the Mac app. */}
      <UpdateRequiredAlert />
      {/* So is the changed-certificate prompt, like the Mac app's sheet on the main window. */}
      <TlsPinPromptDialog />
    </>
  );
}
