// Which ads this visitor may see in one place (Home, Shorts or Explore), or null for none.
// Reads only the small ad file on the media address; never the site's server or database.
import { useQuery } from "@tanstack/react-query";
import { adsFor, isOwnerBrowser, parseAdFile, takeOwnerKey, type Place, type PlaceAds } from "@/lib/ad-config";
import { fetchAdFile } from "@/lib/api";
import { USE_MOCK } from "@/lib/env";
import { savingData } from "@/lib/net";

async function readAds() {
  takeOwnerKey();
  if (USE_MOCK) return null;
  try {
    const file = parseAdFile(await fetchAdFile());
    if (!file.on) return null;
    return { file, owner: await isOwnerBrowser(file.ownerHash) };
  } catch {
    return null;
  }
}

export function useAds(place: Place): PlaceAds | null {
  const q = useQuery({ queryKey: ["ads"], queryFn: readAds, staleTime: 60_000, retry: false });
  return q.data ? adsFor(place, q.data.file, q.data.owner, savingData()) : null;
}
