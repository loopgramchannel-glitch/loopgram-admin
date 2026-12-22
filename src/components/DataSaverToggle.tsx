// Top-bar Data Saver switch. On: videos play in the smallest size and the next video loads only
// its header. The choice is kept on this device and sent nowhere.
import { useEffect, useState } from "react";
import { Gauge } from "lucide-react";
import { dataSaverOn, onDataSaverChange, setDataSaver } from "@/lib/net";

export function useDataSaver(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(dataSaverOn());
    sync();
    return onDataSaverChange(sync);
  }, []);
  return on;
}

export function DataSaverToggle() {
  const on = useDataSaver();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Data Saver"
      title={on ? "Data Saver is on" : "Data Saver is off"}
      onClick={() => setDataSaver(!on)}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full p-1.5 text-sm font-medium sm:px-3 ${on ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}
    >
      <Gauge className="h-5 w-5 shrink-0" />
      <span className="hidden lg:inline">Data Saver</span>
    </button>
  );
}
