"use client";

import { useEffect, useRef } from "react";
import { type SpriteDef, drawSprite, spriteSize } from "@/scene/sprites";

/** A sprite drawn into a small canvas and scaled up with crisp pixels. Decorative. */
export function SpriteIcon({ sprite, scale = 3, className }: { sprite: SpriteDef; scale?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { width, height } = spriteSize(sprite);
  useEffect(() => {
    if (ref.current) drawSprite(sprite, ref.current);
  }, [sprite]);
  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      aria-hidden="true"
      className={className ? `sprite-icon ${className}` : "sprite-icon"}
      style={{ width: width * scale, height: height * scale }}
    />
  );
}
