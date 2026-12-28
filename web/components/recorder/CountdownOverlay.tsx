"use client";

import React, { useState, useEffect } from "react";

interface CountdownOverlayProps {
  onComplete: () => void;
}

export function CountdownOverlay({ onComplete }: CountdownOverlayProps) {
  const [count, setCount] = useState(3);

  useEffect(() => {
    if (count === 0) {
      onComplete();
      return;
    }

    const timer = setTimeout(() => {
      setCount((prev) => prev - 1);
    }, 1000);

    return () => clearTimeout(timer);
  }, [count, onComplete]);

  if (count === 0) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div
        key={count}
        className="flex h-40 w-40 items-center justify-center rounded-full bg-white/20 backdrop-blur-md"
        style={{
          animation: "countdown-pulse 1s ease-in-out",
        }}
      >
        <span className="text-8xl font-bold text-white drop-shadow-2xl">
          {count}
        </span>
      </div>

      <style jsx>{`
        @keyframes countdown-pulse {
          0% {
            transform: scale(0.5);
            opacity: 0;
          }
          30% {
            transform: scale(1.15);
            opacity: 1;
          }
          100% {
            transform: scale(1);
            opacity: 0.8;
          }
        }
      `}</style>
    </div>
  );
}
