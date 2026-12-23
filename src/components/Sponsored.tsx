// The only ad pieces on the site: a sponsored card, a sponsored video card and the Shorts ad slide.
// Each one draws nothing and takes no space until the ad network has really delivered an ad.
import { useEffect, useRef, useState } from "react";
import { NATIVE_CLASS, NATIVE_SCRIPT } from "@/lib/ad-config";
import { loadVideoAd, ping, type VideoAdT } from "@/lib/video-ad";

/** Out of the page flow: holds a place in the code but not on the screen. */
const WAITING = "pointer-events-none absolute w-72 opacity-0";

function loadNativeScript() {
  if (document.querySelector(`script[src="${NATIVE_SCRIPT}"]`)) return;
  const s = document.createElement("script");
  s.async = true;
  s.src = NATIVE_SCRIPT;
  document.head.appendChild(s);
}

/** A sponsored card filled by ExoClick. `zone` is the owner's native zone. */
export function SponsoredCard({ zone, className = "" }: { zone: string; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    const el = host.current;
    if (!el || !/^\d{1,12}$/.test(zone)) return;
    // Built by hand so the ad script may rewrite it freely without confusing the page.
    const ins = document.createElement("ins");
    ins.className = NATIVE_CLASS;
    ins.dataset["zoneid"] = zone;
    el.replaceChildren(ins);
    const check = () => {
      if (el.querySelector("iframe, img, a[href]")) setFilled(true);
    };
    const watch = new MutationObserver(check);
    watch.observe(el, { childList: true, subtree: true });
    loadNativeScript();
    const w = window as unknown as { AdProvider?: unknown[] };
    (w.AdProvider = w.AdProvider || []).push({ serve: {} });
    return () => {
      watch.disconnect();
      el.replaceChildren();
    };
  }, [zone]);
  return (
    <div data-ad="native" data-filled={filled} className={filled ? className : WAITING}>
      {filled && (
        <p className="pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Sponsored
        </p>
      )}
      <div ref={host} className="overflow-hidden rounded-xl" />
    </div>
  );
}

/** Plays one video ad and reports to the ad network what the viewer really saw. */
function AdVideo({
  ad,
  playing,
  muted,
  className,
  onTime,
  onEnded,
}: {
  ad: VideoAdT;
  playing: boolean;
  muted: boolean;
  className: string;
  onTime?: (seconds: number) => void;
  onEnded?: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const sent = useRef(new Set<string>());
  const once = (name: string, urls: string[] | undefined) => {
    if (sent.current.has(name)) return;
    sent.current.add(name);
    ping(urls);
  };
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (playing) v.play().catch(() => {});
    else v.pause();
  }, [playing]);
  return (
    <video
      ref={ref}
      src={ad.src}
      muted={muted}
      playsInline
      preload="metadata"
      className={className}
      onPlaying={() => {
        once("impression", ad.impressions);
        once("start", ad.events["start"]);
      }}
      onTimeUpdate={(e) => {
        const v = e.currentTarget;
        onTime?.(v.currentTime);
        const part = v.duration ? v.currentTime / v.duration : 0;
        if (part >= 0.25) once("firstQuartile", ad.events["firstQuartile"]);
        if (part >= 0.5) once("midpoint", ad.events["midpoint"]);
        if (part >= 0.75) once("thirdQuartile", ad.events["thirdQuartile"]);
      }}
      onEnded={() => {
        once("complete", ad.events["complete"]);
        onEnded?.();
      }}
    />
  );
}

function openAd(ad: VideoAdT) {
  if (!ad.click) return;
  ping(ad.clicks);
  window.open(ad.click, "_blank", "noopener,noreferrer");
}

/** A sponsored video card: asks for an ad only when it is about to scroll into view. */
export function SponsoredVideo({ zone, className = "" }: { zone: string; className?: string }) {
  const mark = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [ad, setAd] = useState<VideoAdT | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = mark.current;
    if (!el || ad) return;
    let alive = true;
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return;
        io.disconnect();
        void loadVideoAd(zone).then((found) => alive && found && setAd(found));
      },
      { rootMargin: "400px 0px" },
    );
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [zone, ad]);
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => setSeen(es.some((e) => e.intersectionRatio >= 0.5)), {
      threshold: [0, 0.5, 1],
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ad]);
  if (!ad) return <span ref={mark} data-ad="video-wait" aria-hidden className="pointer-events-none absolute h-px w-px" />;
  return (
    <div ref={card} data-ad="video" className={className}>
      <button
        type="button"
        onClick={() => openAd(ad)}
        aria-label="Sponsored video, opens the advertiser's page"
        className="relative block aspect-video w-full overflow-hidden bg-secondary sm:rounded-xl"
      >
        <AdVideo ad={ad} playing={seen} muted className="h-full w-full object-cover" />
        <span className="absolute left-2 top-2 rounded bg-background/80 px-1.5 py-0.5 text-[11px] font-bold text-foreground">
          Sponsored
        </span>
      </button>
      <p className="px-3 pt-2 text-sm font-semibold sm:px-0">Sponsored</p>
      <p className="px-3 text-xs text-muted-foreground sm:px-0">Ad · Tap to learn more</p>
    </div>
  );
}

/** Full-screen ad between Shorts: swipe past any time, "Skip ad" after a few seconds. */
export function ShortsAdSlide({
  ad,
  active,
  muted,
  onDone,
}: {
  ad: VideoAdT;
  active: boolean;
  muted: boolean;
  onDone: () => void;
}) {
  const [at, setAt] = useState(0);
  const left = Math.ceil(ad.skipAfter - at);
  return (
    <div data-ad="shorts" className="relative h-full w-full">
      <AdVideo
        ad={ad}
        playing={active}
        muted={muted}
        className="h-full w-full object-contain"
        onTime={setAt}
        onEnded={onDone}
      />
      <span className="absolute left-3 top-16 rounded bg-black/60 px-2 py-1 text-xs font-bold text-white">
        Sponsored
      </span>
      <div className="absolute inset-x-3 bottom-6 flex items-center justify-between gap-3">
        {ad.click ? (
          <button
            type="button"
            onClick={() => openAd(ad)}
            className="h-11 rounded-full bg-white px-5 text-sm font-bold text-black"
          >
            Learn more
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          disabled={left > 0}
          onClick={() => {
            ping(ad.events["skip"]);
            onDone();
          }}
          className="h-11 rounded-full bg-black/70 px-5 text-sm font-bold text-white disabled:opacity-70"
        >
          {left > 0 ? `Skip in ${left}` : "Skip ad"}
        </button>
      </div>
    </div>
  );
}
