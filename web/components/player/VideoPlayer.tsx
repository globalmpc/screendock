"use client";

import React, { useRef, useState, useEffect, useCallback } from "react";
import Hls from "hls.js";
import type { VideoPreviewSprite } from "@/lib/api";
import { PlaybackControls } from "./PlaybackControls";
import { ProgressBar } from "./ProgressBar";

// A broken file must not refetch forever: at most 3 tries in a burst, 30 s
// apart; real expiries are hours apart, so the count decays after 10 min
const MAX_REFRESHES = 3;
const REFRESH_GAP_MS = 30_000;
const REFRESH_DECAY_MS = 10 * 60_000;
const MEDIA_ERR_NETWORK = 2;
const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;

// Same file, possibly a re-signed URL: compare without the query string
function sameResource(a: string, b: string): boolean {
  return a.split("?")[0] === b.split("?")[0];
}

interface VideoPlayerProps {
  src: string;
  poster?: string;
  knownDuration?: number | null;
  previewSprite?: VideoPreviewSprite | null;
  onTimeUpdate?: (time: number) => void;
  // Signed media URLs expire; the parent refetches the video for fresh ones
  // and resolves once the refetch settled
  onSourceExpired?: () => Promise<unknown> | void;
}

interface QualityLevel {
  index: number;
  height: number;
  label: string;
}

export function VideoPlayer({
  src,
  poster,
  knownDuration,
  previewSprite,
  onTimeUpdate,
  onSourceExpired,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const bufferingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [videoReady, setVideoReady] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [buffered, setBuffered] = useState(0);
  const [qualities, setQualities] = useState<QualityLevel[]>([]);
  const [currentQuality, setCurrentQuality] = useState(-1);
  const [showControls, setShowControls] = useState(true);
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Signed media URLs (PR #11 review) are re-minted every hour, so a refetch
  // (e.g. on window focus) can hand over a new URL for the same file. Keep
  // playing the current one; switch only to a different file, or after the
  // current URL failed and a fresh one was asked for.
  const [activeSrc, setActiveSrc] = useState(src);
  // Bumped to re-load the same URL when a refresh handed back the identical
  // string (e.g. a network blip within the hour): a failed element is dead
  const [reloadNonce, setReloadNonce] = useState(0);
  const latestSrcRef = useRef(src);
  latestSrcRef.current = src;
  const refreshPendingRef = useRef(false);
  const activeSrcRef = useRef(activeSrc);
  activeSrcRef.current = activeSrc;

  useEffect(() => {
    if (src === activeSrc) return;
    if (sameResource(src, activeSrc) && !refreshPendingRef.current) return;
    refreshPendingRef.current = false;
    setActiveSrc(src);
  }, [src, activeSrc]);

  const isHls = activeSrc.includes(".m3u8");

  // A failed load asks the parent for fresh URLs, rate-limited (see
  // MAX_REFRESHES); a report inside the gap is postponed, not dropped, since
  // the element fires its error only once
  const onSourceExpiredRef = useRef(onSourceExpired);
  onSourceExpiredRef.current = onSourceExpired;
  const refreshBudgetRef = useRef({ attempts: 0, lastAt: 0 });
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportExpired = useCallback(() => {
    const budget = refreshBudgetRef.current;
    const now = Date.now();
    if (now - budget.lastAt > REFRESH_DECAY_MS) budget.attempts = 0;
    if (budget.attempts >= MAX_REFRESHES) return;
    const wait = budget.lastAt + REFRESH_GAP_MS - now;
    if (wait > 0) {
      if (!retryTimerRef.current) {
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          reportExpired();
        }, wait);
      }
      return;
    }
    budget.attempts += 1;
    budget.lastAt = now;
    // Already holding a newer URL for this file: use it, no refetch needed
    if (latestSrcRef.current !== activeSrcRef.current) {
      setActiveSrc(latestSrcRef.current);
      return;
    }
    refreshPendingRef.current = true;
    void Promise.resolve(onSourceExpiredRef.current?.())
      .catch(() => {})
      .then(() => {
        // Let the refetched props render first; if the sync effect didn't take
        // a new URL, the same one came back: re-load it in place
        setTimeout(() => {
          if (!refreshPendingRef.current) return;
          refreshPendingRef.current = false;
          setReloadNonce((n) => n + 1);
        }, 0);
      });
  }, []);
  useEffect(
    () => () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    },
    []
  );

  // Preload the sprite sheet so the first hover preview is instant. A failed
  // sprite refetches once per player and never touches the video's budget or
  // reload state; the hover preview reads the fresh URL from props.
  const spriteReportedRef = useRef(false);
  useEffect(() => {
    const spriteUrl = previewSprite?.url;
    if (!spriteUrl) return;
    const spriteImage = new Image();
    spriteImage.onerror = () => {
      if (spriteReportedRef.current) return;
      spriteReportedRef.current = true;
      void onSourceExpiredRef.current?.();
    };
    spriteImage.src = spriteUrl;
  }, [previewSprite?.url]);

  // Initialize HLS or direct source
  useEffect(() => {
    const video = videoRef.current;
    const src = activeSrc;
    if (!video || !src) return;

    // If the source swaps mid-session (e.g. WebM replaced by the optimized
    // MP4), resume from the same position instead of restarting
    const resumeTime =
      isFinite(video.currentTime) && video.currentTime > 0
        ? video.currentTime
        : 0;
    const wasPlaying = !video.paused && !video.ended;
    const restorePlayback = () => {
      if (resumeTime > 0) {
        video.currentTime = resumeTime;
      }
      if (wasPlaying) {
        video.play().catch(() => {});
      }
    };

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
      });
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(video);

      setVideoReady(false);
      if (knownDuration && knownDuration > 0) {
        setDuration(knownDuration);
      }

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        setVideoReady(true);
        const levels: QualityLevel[] = data.levels.map((level, index) => ({
          index,
          height: level.height,
          label: `${level.height}p`,
        }));
        setQualities([{ index: -1, height: 0, label: "Auto" }, ...levels]);
        restorePlayback();
      });

      hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
        if (data.details.totalduration > 0) {
          setDuration(data.details.totalduration);
        }
      });

      // A fatal network error (incl. 403 on an expired playlist or segment):
      // retry once in place for a blip, then ask for fresh signed URLs; the
      // new src re-runs this effect and resumes
      let retried = false;
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || data.type !== Hls.ErrorTypes.NETWORK_ERROR) return;
        if (!retried) {
          retried = true;
          hls.startLoad();
          return;
        }
        reportExpired();
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        setCurrentQuality(data.level);
      });

      return () => {
        hls.destroy();
        hlsRef.current = null;
      };
    }

    // Network or "can't load this URL" (what a 403 looks like) may be expiry;
    // a decode error is not, so it never triggers a refetch
    const onVideoError = () => {
      const code = video.error?.code;
      if (code === MEDIA_ERR_NETWORK || code === MEDIA_ERR_SRC_NOT_SUPPORTED) {
        reportExpired();
      }
    };
    video.addEventListener("error", onVideoError);
    // Every listener goes, so a swapped source never runs a stale one (e.g.
    // the WebM seek-to-end hack resetting the new source to 0)
    const listeners: Array<[string, EventListener]> = [["error", onVideoError]];
    const listen = (type: string, fn: EventListener, once = false) => {
      listeners.push([type, fn]);
      video.addEventListener(type, fn, { once });
    };
    const cleanup = () => {
      for (const [type, fn] of listeners) video.removeEventListener(type, fn);
    };

    if (isHls && video.canPlayType("application/vnd.apple.mpegurl")) {
      // Safari plays HLS natively: resume position on a swapped URL too
      video.src = src;
      listen("loadedmetadata", restorePlayback, true);
      return cleanup;
    } else {
      video.src = src;
      const hasKnownDuration = !!(knownDuration && knownDuration > 0);

      // Use known duration immediately — never overwrite with bad browser value
      if (hasKnownDuration) {
        setDuration(knownDuration);
        setVideoReady(true);
      }

      // When video data arrives, ensure ready and resume any prior position
      listen(
        "loadeddata",
        () => {
          setVideoReady(true);
          restorePlayback();
        },
        true,
      );

      // Only update duration from browser if it's a BETTER value (finite and > 0)
      // AND we don't already have a known duration
      listen("durationchange", () => {
        if (isFinite(video.duration) && video.duration > 0) {
          if (!hasKnownDuration) {
            setDuration(video.duration);
          }
          setVideoReady(true);
        }
      });

      // WebM fallback — only if NO known duration
      if (!hasKnownDuration) {
        listen("loadedmetadata", () => {
          if (isFinite(video.duration) && video.duration > 0) {
            setDuration(video.duration);
            setVideoReady(true);
          } else {
            video.currentTime = 1e10;
            const seekBack = () => {
              if (video.currentTime > 0) {
                video.removeEventListener("timeupdate", seekBack);
                setDuration(video.duration);
                video.currentTime = 0;
                setVideoReady(true);
              }
            };
            listen("timeupdate", seekBack);
          }
        }, true);
      }

      return cleanup;
    }
  }, [activeSrc, reloadNonce, isHls, reportExpired]);

  // Event handlers
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handleTimeUpdate = () => {
      setCurrentTime(video.currentTime);
      onTimeUpdate?.(video.currentTime);

      if (video.buffered.length > 0) {
        setBuffered(video.buffered.end(video.buffered.length - 1));
      }
    };

    const handleDurationChange = () => {
      // Only update if browser reports a valid duration (not Infinity/NaN from WebM)
      if (isFinite(video.duration) && video.duration > 0) {
        setDuration(video.duration);
      }
    };
    const handlePlay = () => setPlaying(true);
    const handlePause = () => setPlaying(false);
    const handleVolumeChange = () => {
      setVolume(video.volume);
      setMuted(video.muted);
    };
    // Only surface the spinner if the stall lasts a moment — brief buffer
    // dips would otherwise flash it on and off, reading as flicker
    const showBufferingSoon = () => {
      if (bufferingTimerRef.current) return;
      bufferingTimerRef.current = setTimeout(() => {
        bufferingTimerRef.current = null;
        setIsBuffering(true);
      }, 400);
    };
    const handleWaiting = () => showBufferingSoon();
    const handleSeeking = () => {
      if (video.readyState < 3) showBufferingSoon();
    };
    const handleBufferingEnd = () => {
      if (bufferingTimerRef.current) {
        clearTimeout(bufferingTimerRef.current);
        bufferingTimerRef.current = null;
      }
      setIsBuffering(false);
    };

    video.addEventListener("timeupdate", handleTimeUpdate);
    video.addEventListener("durationchange", handleDurationChange);
    video.addEventListener("play", handlePlay);
    video.addEventListener("pause", handlePause);
    video.addEventListener("volumechange", handleVolumeChange);
    video.addEventListener("waiting", handleWaiting);
    video.addEventListener("seeking", handleSeeking);
    video.addEventListener("seeked", handleBufferingEnd);
    video.addEventListener("canplay", handleBufferingEnd);
    video.addEventListener("playing", handleBufferingEnd);

    return () => {
      video.removeEventListener("timeupdate", handleTimeUpdate);
      video.removeEventListener("durationchange", handleDurationChange);
      video.removeEventListener("play", handlePlay);
      video.removeEventListener("pause", handlePause);
      video.removeEventListener("volumechange", handleVolumeChange);
      video.removeEventListener("waiting", handleWaiting);
      video.removeEventListener("seeking", handleSeeking);
      video.removeEventListener("seeked", handleBufferingEnd);
      video.removeEventListener("canplay", handleBufferingEnd);
      video.removeEventListener("playing", handleBufferingEnd);
      if (bufferingTimerRef.current) {
        clearTimeout(bufferingTimerRef.current);
        bufferingTimerRef.current = null;
      }
    };
  }, [onTimeUpdate]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeydown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;

      const video = videoRef.current;
      if (!video) return;

      switch (e.key) {
        case " ":
          e.preventDefault();
          togglePlayPause();
          break;
        case "f":
        case "F":
          toggleFullscreen();
          break;
        case "m":
        case "M":
          toggleMute();
          break;
        case "ArrowLeft":
          if (isFinite(video.currentTime)) video.currentTime = Math.max(0, video.currentTime - 5);
          break;
        case "ArrowRight":
          if (isFinite(video.currentTime) && isFinite(duration)) video.currentTime = Math.min(duration, video.currentTime + 5);
          break;
      }
    };

    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [duration]);

  // Auto-hide controls
  const resetControlsTimer = useCallback(() => {
    setShowControls(true);
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    if (playing) {
      controlsTimerRef.current = setTimeout(() => {
        setShowControls(false);
      }, 3000);
    }
  }, [playing]);

  const togglePlayPause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play();
    } else {
      video.pause();
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
  };

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      setIsFullscreen(false);
    } else {
      await containerRef.current.requestFullscreen();
      setIsFullscreen(true);
    }
  };

  const togglePiP = async () => {
    const video = videoRef.current;
    if (!video) return;
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else {
      await video.requestPictureInPicture();
    }
  };

  const handleSeek = (time: number) => {
    const video = videoRef.current;
    if (!video || !isFinite(time) || isNaN(time)) return;
    video.currentTime = time;
  };

  const handleVolumeChange = (newVolume: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = newVolume;
    video.muted = newVolume === 0;
  };

  const handlePlaybackRateChange = (rate: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = rate;
    setPlaybackRate(rate);
  };

  const handleQualityChange = (levelIndex: number) => {
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIndex;
      setCurrentQuality(levelIndex);
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative aspect-video bg-black rounded-lg overflow-hidden group"
      onMouseMove={resetControlsTimer}
      onMouseEnter={() => setShowControls(true)}
      onMouseLeave={() => {
        if (playing) setShowControls(false);
      }}
    >
      <video
        ref={videoRef}
        poster={poster}
        preload="auto"
        className={`h-full w-full cursor-pointer ${!videoReady ? "opacity-0" : "opacity-100"} transition-opacity duration-300`}
        onClick={togglePlayPause}
        playsInline
      />

      {/* Loading overlay while WebM duration is being discovered */}
      {!videoReady && activeSrc && (
        <div className="absolute inset-0 flex items-center justify-center bg-black">
          <div className="flex flex-col items-center gap-3">
            <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-violet-200 border-t-violet-600" />
            <p className="text-xs text-white/60">Loading video...</p>
          </div>
        </div>
      )}

      {/* Buffering spinner while seeking or waiting for data */}
      {videoReady && isBuffering && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30">
          <div className="flex flex-col items-center gap-2">
            <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-white/30 border-t-white" />
            <p className="text-xs font-medium text-white/80">Loading...</p>
          </div>
        </div>
      )}

      {/* Controls overlay — hidden until video is ready */}
      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent transition-opacity duration-300 ${
          !videoReady ? "opacity-0" : showControls || !playing ? "opacity-100" : "opacity-0"
        }`}
      >
        <div className="px-4 pb-3">
          <ProgressBar
            currentTime={currentTime}
            duration={duration}
            buffered={buffered}
            previewSprite={previewSprite}
            onSeek={handleSeek}
          />

          <PlaybackControls
            playing={playing}
            currentTime={currentTime}
            duration={duration}
            volume={volume}
            muted={muted}
            playbackRate={playbackRate}
            isFullscreen={isFullscreen}
            qualities={qualities}
            currentQuality={currentQuality}
            onPlayPause={togglePlayPause}
            onVolumeChange={handleVolumeChange}
            onMuteToggle={toggleMute}
            onPlaybackRateChange={handlePlaybackRateChange}
            onQualityChange={handleQualityChange}
            onFullscreen={toggleFullscreen}
            onPiP={togglePiP}
          />
        </div>
      </div>
    </div>
  );
}
