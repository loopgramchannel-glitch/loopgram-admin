// Owner side of the ads: writes the small file visitors read, and makes the owner's private key.
import { ADS_CACHE, ADS_FILE, publicAdFile, sha256Hex, type AdSettingsT } from "./ad-config";
import { readEnv } from "./worker-env";

/** A key only the owner can get (from Studio). It never leaves the server except to the owner. */
export async function ownerAdKey(): Promise<string> {
  const secret = readEnv("R2_SECRET_ACCESS_KEY").trim();
  if (!secret) return "";
  return (await sha256Hex(`lg-ad-owner:${readEnv("OWNER_UID").trim()}:${secret}`)).slice(0, 32);
}

/** true = visitors now get these switches (within about a minute). */
export async function publishAdFile(ads: AdSettingsT): Promise<boolean> {
  const { bucketStore } = await import("./static-publisher.server");
  const store = await bucketStore();
  if (!store) return false;
  const key = await ownerAdKey();
  const file = publicAdFile(ads, key ? await sha256Hex(key) : "");
  await store.put(ADS_FILE, JSON.stringify(file), ADS_CACHE);
  const { purgeMediaKeys } = await import("./cf-purge.server");
  await purgeMediaKeys([ADS_FILE]).catch(() => {});
  return true;
}
