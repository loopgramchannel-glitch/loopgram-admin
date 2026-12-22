import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

/** A thin bar shown only while this device has no connection. */
export function OfflineBanner() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  if (!offline) return null;
  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 bg-secondary px-4 py-2 text-center text-xs text-secondary-foreground"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden />
      You're offline. Showing videos saved on this device.
    </p>
  );
}
