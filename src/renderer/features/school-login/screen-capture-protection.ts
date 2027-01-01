import { useEffect } from "react";

/** Protects the window from screenshots and recordings while the calling screen is shown, like MacLoginView. */
export function useScreenCaptureProtection() {
  useEffect(() => {
    void window.tigerDuck.setScreenCaptureProtected(true);
    return () => void window.tigerDuck.setScreenCaptureProtected(false);
  }, []);
}
