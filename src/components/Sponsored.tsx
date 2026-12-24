// The only ad pieces on the site: a sponsored card, a sponsored video card and the Shorts ad slide.
// Each one draws nothing and takes no space until the ad network has really delivered an ad,
// and disappears again if that ad then fails to play.
import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { NATIVE_CLASS, NATIVE_SCRIPT } from "@/lib/ad-config";
import { loadVideoAd, ping, type VideoAdT } from "@/lib/video-ad";

/** Out of the page flow and clipped to nothing: no space on screen and no sideways scrolling. */
const WAITING = "pointer-events-none absolute left-0 top-0 h-0 w-0 overflow-hidden opacity-0";
/** An ad that has not started playing this long after it should is treated as broken. */
const START_WITHIN_MS = 8000;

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
      {/* While waiting, the ad still gets a real width to build itself in. */}
      <div ref={host} className={filled ? "overflow-hidden rounded-xl" : "w-72"} />
    </div>
  );
}

/** Plays one video ad and reports to the ad network what the viewer really saw. */
function AdVideo({
  ad,
  playing,
  muted,
  className,
  onProgress,
  onEnded,
  onFail,
}: {
  ad: VideoAdT;
  playing: boolean;
  muted: boolean;
  className: string;
  /** Seconds played, and the share of the ad played (0 to 1). */
  onProgress?: (seconds: number, part: number) => void;
  onEnded?: () => void;
  /** The ad file is broken or never started. */
  onFail?: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const sent = useRef(new Set<string>());
  const started = useRef(false);
  const fail = useRef(onFail);
  fail.current = onFail;
  const once = (name: string, urls: string[] | undefined) => {
    if (sent.current.has(name)) return;
    sent.current.add(name);
    ping(urls);
  };
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (!playing) {
      v.pause();
      return;
    }
    v.play().catch(() => {});
    if (started.current) return;
    const t = window.setTimeout(() => {
      if (!started.current) fail.current?.();
    }, START_WITHIN_MS);
    return () => window.clearTimeout(t);
  }, [playing]);
  return (
    <video
      ref={ref}
      src={ad.src}
      muted={muted}
      playsInline
      preload="metadata"
      className={className}
      onError={() => fail.current?.()}
      onPlaying={() => {
        started.current = true;
        once("impression", ad.impressions);
        once("start", ad.events["start"]);
      }}
      onTimeUpdate={(e) => {
        const v = e.currentTarget;
        const part = v.duration ? Math.min(1, v.currentTime / v.duration) : 0;
        onProgress?.(v.currentTime, part);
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

/** The thin line along the bottom of a video ad that fills as it plays. */
function AdProgress({ part }: { part: number }) {
  return (
    <div aria-hidden data-ad-progress className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/25">
      <div className="h-full bg-primary" style={{ width: `${Math.round(part * 1000) / 10}%` }} />
    </div>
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
  const [dead, setDead] = useState(false);
  const [seen, setSeen] = useState(false);
  const [muted, setMuted] = useState(true);
  const [part, setPart] = useState(0);
  useEffect(() => {
    const el = mark.current;
    if (!el || ad || dead) return;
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
  }, [zone, ad, dead]);
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => setSeen(es.some((e) => e.intersectionRatio >= 0.5)), {
      threshold: [0, 0.5, 1],
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ad, dead]);
  // A broken ad leaves nothing behind: the videos around it close the gap.
  if (dead) return null;
  if (!ad) return <span ref={mark} data-ad="video-wait" aria-hidden className="pointer-events-none absolute h-px w-px" />;
  return (
    <div ref={card} data-ad="video" className={className}>
      <div className="relative aspect-video w-full overflow-hidden bg-secondary sm:rounded-xl">
        <AdVideo
          ad={ad}
          playing={seen}
          muted={muted}
          className="h-full w-full object-cover"
          onProgress={(_, p) => setPart(p)}
          onFail={() => setDead(true)}
        />
        <button
          type="button"
          onClick={() => openAd(ad)}
          aria-label="Sponsored video, opens the advertiser's page"
          className="absolute inset-0"
        />
        <span className="pointer-events-none absolute left-2 top-2 rounded bg-background/80 px-1.5 py-0.5 text-[11px] font-bold text-foreground">
          Sponsored
        </span>
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          aria-label={muted ? "Turn ad sound on" : "Turn ad sound off"}
          className="absolute bottom-3 right-2 grid h-11 w-11 place-items-center rounded-full bg-black/60 text-white"
        >
          {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
        <AdProgress part={part} />
      </div>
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
  onFail,
}: {
  ad: VideoAdT;
  active: boolean;
  muted: boolean;
  onDone: () => void;
  /** The ad could not play: the feed takes it out and carries on. */
  onFail: () => void;
}) {
  const [at, setAt] = useState(0);
  const [part, setPart] = useState(0);
  const left = Math.ceil(ad.skipAfter - at);
  return (
    <div data-ad="shorts" className="relative h-full w-full">
      <AdVideo
        ad={ad}
        playing={active}
        muted={muted}
        className="h-full w-full object-contain"
        onProgress={(s, p) => {
          setAt(s);
          setPart(p);
        }}
        onEnded={onDone}
        onFail={onFail}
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
      <AdProgress part={part} />
    </div>
  );
}
