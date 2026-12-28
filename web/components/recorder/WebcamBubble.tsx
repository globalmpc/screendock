"use client";

import React, { useCallback, useState, useRef, useEffect } from "react";

interface WebcamBubbleProps {
  stream: MediaStream;
}

export function WebcamBubble({ stream }: WebcamBubbleProps) {
  const videoRef = useCallback(
    (node: HTMLVideoElement | null) => {
      if (node && stream) {
        node.srcObject = stream;
      }
    },
    [stream],
  );

  const size = 150;
  const [pos, setPos] = useState({ x: 20, y: -1 });
  const posRef = useRef(pos);
  const draggingRef = useRef(false);
  const dragOffsetRef = useRef({ x: 0, y: 0 });

  // Keep posRef in sync
  useEffect(() => {
    posRef.current = pos;
  }, [pos]);

  // Initialize position to bottom-left
  useEffect(() => {
    setPos({ x: 20, y: window.innerHeight - size - 100 });
  }, []);

  const snapToCorner = useCallback((currentX: number, currentY: number) => {
    const centerX = currentX + size / 2;
    const centerY = currentY + size / 2;
    const midX = window.innerWidth / 2;
    const midY = window.innerHeight / 2;
    const pad = 20;
    const bottomPad = 100;

    const snapX = centerX < midX ? pad : window.innerWidth - size - pad;
    const snapY = centerY < midY ? pad : window.innerHeight - size - bottomPad;

    setPos({ x: snapX, y: snapY });
  }, []);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    draggingRef.current = true;
    dragOffsetRef.current = {
      x: e.clientX - posRef.current.x,
      y: e.clientY - posRef.current.y,
    };

    const handleMouseMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      const newX = Math.max(0, Math.min(window.innerWidth - size, ev.clientX - dragOffsetRef.current.x));
      const newY = Math.max(0, Math.min(window.innerHeight - size, ev.clientY - dragOffsetRef.current.y));
      posRef.current = { x: newX, y: newY };
      setPos({ x: newX, y: newY });
    };

    const handleMouseUp = () => {
      draggingRef.current = false;
      snapToCorner(posRef.current.x, posRef.current.y);
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  }, [snapToCorner]);

  if (pos.y === -1) return null;

  return (
    <div
      className="fixed z-50 select-none"
      style={{
        left: pos.x,
        top: pos.y,
        width: size,
        height: size,
        cursor: draggingRef.current ? "grabbing" : "grab",
        transition: draggingRef.current ? "none" : "left 0.3s ease, top 0.3s ease",
      }}
      onMouseDown={handleMouseDown}
    >
      <div
        className="relative overflow-hidden rounded-full shadow-2xl ring-4 ring-white/90"
        style={{ width: size, height: size }}
      >
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className="h-full w-full object-cover"
          style={{ transform: "scaleX(-1)" }}
        />
      </div>
    </div>
  );
}
