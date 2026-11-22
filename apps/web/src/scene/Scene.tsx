"use client";

import type { Finding } from "@graveyard/engine";
import { Application, Container, Graphics, Rectangle, Sprite, Text, Texture } from "pixi.js";
import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import { findingTitle } from "../lib/findings";
import { BRANCH_PLOT, type GraveyardLayout, type PlacedFinding, hashString } from "./layout";
import {
  COLORS,
  DEAD_TREE,
  FILE_GHOST,
  GHOST,
  GRAVE,
  HOUSE,
  HOUSE_LIGHTS,
  SELECTION,
  type SpriteDef,
  TOMBSTONE,
  drawDisc,
  drawSprite,
  spriteSize,
} from "./sprites";

export interface SceneHandle {
  zoomBy(factor: number): void;
  fit(): void;
}

interface SceneProps {
  layout: GraveyardLayout;
  selectedId: string | undefined;
  hiddenKinds: ReadonlySet<Finding["kind"]>;
  reducedMotion: boolean;
  onSelect: (id: string | undefined) => void;
  onHover: (hover: { id: string; x: number; y: number } | undefined) => void;
  ref?: Ref<SceneHandle>;
}

const MIN_ZOOM = 0.6;
const MAX_ZOOM = 10;
const MARGIN = 40;
/** Height of the band of sky kept above the graveyard when it is fitted to the screen. */
const SKY_BAND = 150;
/** World y of the horizon: the ground starts just above the first row of plots. */
const HORIZON = -22;

interface Actor {
  item: PlacedFinding;
  root: Container;
  body: Sprite;
  lights?: Sprite;
  aura?: Sprite;
  phase: number;
  baseY: number;
}

function hex(color: string): number {
  return Number.parseInt(color.slice(1), 16);
}

function spriteFor(finding: Finding): SpriteDef {
  if (finding.kind === "ghost") return finding.subtype === "file" ? FILE_GHOST : GHOST;
  if (finding.kind === "haunted") return HOUSE;
  if (finding.kind === "cursed") return TOMBSTONE;
  return GRAVE;
}

/**
 * The graveyard itself: a PixiJS canvas with one sprite per finding (Requirement 6.1), plots per
 * directory (6.2), fainter uncertain ghosts (6.4) and no ambient motion when the user asks for
 * reduced motion (6.7). Keyboard and screen-reader access live in the HTML list beside it.
 */
export function GraveyardScene({ layout, selectedId, hiddenKinds, reducedMotion, onSelect, onHover, ref }: SceneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<{
    app: Application;
    world: Container;
    actors: Map<string, Actor>;
    selection: Sprite;
    fit: () => void;
    zoomAt: (factor: number, x: number, y: number) => void;
    reveal: (id: string) => void;
  } | null>(null);
  const callbacks = useRef({ onSelect, onHover });
  callbacks.current = { onSelect, onHover };
  const motionRef = useRef(reducedMotion);
  motionRef.current = reducedMotion;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const hiddenRef = useRef(hiddenKinds);
  hiddenRef.current = hiddenKinds;

  useImperativeHandle(ref, () => ({
    zoomBy: (factor) => {
      const state = stateRef.current;
      if (state) state.zoomAt(factor, state.app.screen.width / 2, state.app.screen.height / 2);
    },
    fit: () => stateRef.current?.fit(),
  }));

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let cleanup = (): void => {};

    void (async () => {
      const app = new Application();
      await app.init({
        resizeTo: host,
        backgroundAlpha: 0,
        antialias: false,
        autoDensity: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
      });
      if (cancelled) {
        app.destroy(true, { children: true, texture: true });
        return;
      }
      host.appendChild(app.canvas);
      app.canvas.style.display = "block";

      const textures = new Map<SpriteDef | string, Texture>();
      const textureOf = (def: SpriteDef): Texture => {
        let texture = textures.get(def);
        if (!texture) {
          const canvas = document.createElement("canvas");
          drawSprite(def, canvas);
          texture = Texture.from(canvas);
          texture.source.scaleMode = "nearest";
          textures.set(def, texture);
        }
        return texture;
      };
      const discTexture = (key: string, radius: number, color: string, shade?: string): Texture => {
        let texture = textures.get(key);
        if (!texture) {
          const canvas = document.createElement("canvas");
          drawDisc(canvas, radius, color, shade);
          texture = Texture.from(canvas);
          texture.source.scaleMode = "nearest";
          textures.set(key, texture);
        }
        return texture;
      };

      // Sky: stars and a moon that stay put while the ground pans.
      const sky = new Container();
      const stars = new Graphics();
      for (let i = 0; i < 140; i++) {
        const seed = hashString(`star${i}`);
        stars
          .rect(seed % 2400, (seed >>> 12) % 900, 1 + (i % 7 === 0 ? 1 : 0), 1 + (i % 7 === 0 ? 1 : 0))
          .fill({ color: 0xffffff, alpha: 0.25 + ((seed >>> 4) % 50) / 100 });
      }
      const moon = new Sprite(discTexture("moon", 22, COLORS.moon, COLORS.moonShade));
      moon.scale.set(2.5);
      sky.addChild(stars, moon);
      app.stage.addChild(sky);

      const world = new Container();
      app.stage.addChild(world);
      const ground = new Graphics();
      const decor = new Container();
      const actorLayer = new Container();
      const labels = new Container();
      const selection = new Sprite(textureOf(SELECTION));
      selection.anchor.set(0.5, 1);
      selection.visible = false;
      world.addChild(ground, decor, actorLayer, labels, selection);

      const fontFamily = getComputedStyle(document.documentElement).getPropertyValue("--font-pixel").trim() || "monospace";
      try {
        await document.fonts.load(`16px ${fontFamily}`);
      } catch {
        // The fallback font is fine.
      }
      if (cancelled) {
        app.destroy(true, { children: true, texture: true });
        return;
      }

      // The ground runs from the horizon down; trees stand along the skyline.
      ground.rect(-6000, HORIZON, layout.width + 12000, layout.height + 12000).fill(hex(COLORS.ground));
      ground.rect(-6000, HORIZON, layout.width + 12000, 1).fill(hex(COLORS.fence));
      for (let i = 0, x = -260; x < layout.width + 260; i++) {
        const seed = hashString(`skyline${i}`);
        const tree = new Sprite(textureOf(DEAD_TREE));
        tree.anchor.set(0.5, 1);
        tree.position.set(x, HORIZON + 1);
        tree.scale.set(seed % 5 === 0 ? -1.4 : 1 + (seed % 3) * 0.2, 1 + (seed % 4) * 0.15);
        decor.addChild(tree);
        x += 34 + (seed % 70);
      }

      // Plots: grass, a fence and a sign with the directory name.
      for (const plot of layout.plots) {
        const isBranches = plot.name === BRANCH_PLOT;
        ground.rect(plot.x, plot.y, plot.width, plot.height).fill(hex(isBranches ? COLORS.dirtDark : COLORS.grass));
        for (let i = 0; i < plot.width * plot.height * 0.02; i++) {
          const seed = hashString(`${plot.name}:${i}`);
          ground
            .rect(plot.x + 2 + (seed % (plot.width - 4)), plot.y + 14 + ((seed >>> 10) % Math.max(1, plot.height - 16)), 1, 1)
            .fill(hex(isBranches ? COLORS.dirt : COLORS.grassLight));
        }
        for (let fx = plot.x; fx < plot.x + plot.width; fx += 6) {
          ground.rect(fx, plot.y - 4, 1, 6).fill(hex(COLORS.fenceLight));
          ground.rect(fx, plot.y + plot.height - 2, 1, 6).fill(hex(COLORS.fenceLight));
        }
        ground.rect(plot.x, plot.y - 2, plot.width, 1).fill(hex(COLORS.fence));
        ground.rect(plot.x, plot.y + plot.height, plot.width, 1).fill(hex(COLORS.fence));
        ground.rect(plot.x - 1, plot.y - 4, 1, plot.height + 8).fill(hex(COLORS.fence));
        ground.rect(plot.x + plot.width, plot.y - 4, 1, plot.height + 8).fill(hex(COLORS.fence));

        const label = new Text({
          text: `${plot.name}  ${plot.count}`,
          style: { fontFamily, fontSize: 40, fill: hex(COLORS.mist), letterSpacing: 2 },
        });
        label.scale.set(0.2);
        label.position.set(plot.x + 6, plot.y + 5);
        const plank = new Graphics()
          .rect(plot.x + 3, plot.y + 3, Math.min(plot.width - 6, label.width + 6), 12)
          .fill({ color: hex(COLORS.ink), alpha: 0.7 });
        labels.addChild(plank, label);

        const treeSeed = hashString(`tree:${plot.name}`);
        if (plot.width > 70 && treeSeed % 3 !== 0) {
          const tree = new Sprite(textureOf(DEAD_TREE));
          tree.anchor.set(0.5, 1);
          tree.position.set(plot.x + plot.width + 8, plot.y + 10 + (treeSeed % Math.max(1, plot.height - 12)));
          tree.alpha = 0.9;
          decor.addChild(tree);
        }
      }

      const shadowTexture = discTexture("shadow", 5, COLORS.ink);
      const auraTexture = discTexture("aura", 11, COLORS.curse);
      const actors = new Map<string, Actor>();
      let pressed: { x: number; y: number; moved: boolean; worldX: number; worldY: number } | undefined;

      for (const item of [...layout.items].sort((a, b) => a.y - b.y)) {
        const finding = item.finding;
        const def = spriteFor(finding);
        const size = spriteSize(def);
        const root = new Container();
        root.position.set(item.x, item.y);
        const body = new Sprite(textureOf(def));
        body.anchor.set(0.5, 1);
        const actor: Actor = { item, root, body, phase: (hashString(item.id) % 628) / 100, baseY: 0 };

        if (finding.kind === "ghost") {
          const shadow = new Sprite(shadowTexture);
          shadow.anchor.set(0.5, 0.5);
          shadow.scale.set(1, 0.35);
          shadow.alpha = 0.35;
          root.addChild(shadow);
          actor.baseY = -5;
          body.y = actor.baseY;
          body.alpha = finding.confidence === "certain" ? 0.96 : 0.34;
        } else if (finding.kind === "cursed") {
          const aura = new Sprite(auraTexture);
          aura.anchor.set(0.5, 0.5);
          aura.position.set(0, -size.height / 2);
          aura.alpha = 0.28;
          aura.blendMode = "add";
          root.addChild(aura);
          actor.aura = aura;
        }
        root.addChild(body);
        if (finding.kind === "haunted") {
          const lights = new Sprite(textureOf(HOUSE_LIGHTS));
          lights.anchor.set(0.5, 1);
          root.addChild(lights);
          actor.lights = lights;
        }

        root.eventMode = "static";
        root.cursor = "pointer";
        root.hitArea = new Rectangle(-size.width / 2 - 2, -size.height - 6, size.width + 4, size.height + 8);
        root.on("pointertap", () => {
          if (pressed?.moved) return;
          callbacks.current.onSelect(item.id);
        });
        root.on("pointerover", (event) => {
          body.tint = 0xfff2c4;
          callbacks.current.onHover({ id: item.id, x: event.global.x, y: event.global.y });
        });
        root.on("pointermove", (event) => callbacks.current.onHover({ id: item.id, x: event.global.x, y: event.global.y }));
        root.on("pointerout", () => {
          body.tint = 0xffffff;
          callbacks.current.onHover(undefined);
        });
        root.label = findingTitle(finding);
        actorLayer.addChild(root);
        actors.set(item.id, actor);
      }

      // Camera.
      const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
      const fit = (): void => {
        const { width, height } = app.screen;
        const zoom = clampZoom(
          Math.min((width - MARGIN * 2) / Math.max(layout.width, 1), (height - SKY_BAND - MARGIN - 40) / Math.max(layout.height, 1), 5),
        );
        world.scale.set(zoom);
        world.position.set(Math.round((width - layout.width * zoom) / 2), Math.round(SKY_BAND - HORIZON * zoom * 0.2));
        moon.position.set(width - 170, 18);
      };
      const zoomAt = (factor: number, x: number, y: number): void => {
        const before = world.scale.x;
        const after = clampZoom(before * factor);
        if (after === before) return;
        world.position.set(x - ((x - world.x) / before) * after, y - ((y - world.y) / before) * after);
        world.scale.set(after);
      };
      const reveal = (id: string): void => {
        const actor = actors.get(id);
        if (!actor) return;
        const zoom = world.scale.x;
        const sx = world.x + actor.item.x * zoom;
        const sy = world.y + actor.item.y * zoom;
        const { width, height } = app.screen;
        const pad = 90;
        if (sx < pad) world.x += pad - sx;
        else if (sx > width - pad) world.x -= sx - (width - pad);
        if (sy < pad + 40) world.y += pad + 40 - sy;
        else if (sy > height - pad) world.y -= sy - (height - pad);
      };
      fit();

      app.stage.eventMode = "static";
      app.stage.hitArea = app.screen;
      app.stage.on("pointerdown", (event) => {
        pressed = { x: event.global.x, y: event.global.y, moved: false, worldX: world.x, worldY: world.y };
      });
      app.stage.on("pointermove", (event) => {
        if (!pressed) return;
        const dx = event.global.x - pressed.x;
        const dy = event.global.y - pressed.y;
        if (!pressed.moved && Math.hypot(dx, dy) < 5) return;
        pressed.moved = true;
        world.position.set(pressed.worldX + dx, pressed.worldY + dy);
        app.canvas.style.cursor = "grabbing";
      });
      const release = (): void => {
        // Keep `moved` readable for the tap handler that fires right after pointerup.
        const was = pressed;
        setTimeout(() => {
          if (pressed === was) pressed = undefined;
        }, 0);
        app.canvas.style.cursor = "";
      };
      app.stage.on("pointerup", release);
      app.stage.on("pointerupoutside", release);
      app.stage.on("pointertap", (event) => {
        if (event.target === app.stage && !pressed?.moved) callbacks.current.onSelect(undefined);
      });
      const onWheel = (event: WheelEvent): void => {
        event.preventDefault();
        const rect = app.canvas.getBoundingClientRect();
        if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) > Math.abs(event.deltaX) * 2) {
          zoomAt(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), event.clientX - rect.left, event.clientY - rect.top);
        } else {
          world.x -= event.deltaX;
          world.y -= event.deltaY;
        }
      };
      app.canvas.addEventListener("wheel", onWheel, { passive: false });
      const onResize = (): void => {
        app.stage.hitArea = app.screen;
        moon.position.set(app.screen.width - 170, 18);
      };
      app.renderer.on("resize", onResize);

      let time = 0;
      app.ticker.add((ticker) => {
        const still = motionRef.current;
        if (!still) time += ticker.deltaMS / 1000;
        for (const actor of actors.values()) {
          const kind = actor.item.finding.kind;
          actor.root.visible = !hiddenRef.current.has(kind);
          if (!actor.root.visible) continue;
          if (kind === "ghost") {
            actor.body.y = actor.baseY + (still ? 0 : Math.round(Math.sin(time * 1.6 + actor.phase) * 1.5));
          } else if (actor.lights) {
            const flicker = Math.sin(time * 7 + actor.phase * 3) + Math.sin(time * 2.3 + actor.phase);
            actor.lights.alpha = still ? 0.9 : flicker > 1.5 ? 0.35 : 0.95;
          } else if (actor.aura) {
            actor.aura.alpha = still ? 0.28 : 0.2 + (Math.sin(time * 2 + actor.phase) + 1) * 0.1;
          }
        }
        const selected = selectedRef.current === undefined ? undefined : actors.get(selectedRef.current);
        if (selected?.root.visible) {
          const size = spriteSize(spriteFor(selected.item.finding));
          selection.visible = true;
          selection.position.set(selected.item.x, selected.item.y + 3);
          selection.scale.set((size.width + 8) / 20, (size.height + 10) / 24);
          selection.alpha = still ? 1 : 0.7 + Math.sin(time * 5) * 0.3;
        } else {
          selection.visible = false;
        }
      });

      stateRef.current = { app, world, actors, selection, fit, zoomAt, reveal };
      cleanup = () => {
        app.canvas.removeEventListener("wheel", onWheel);
        app.renderer.off("resize", onResize);
        stateRef.current = null;
        app.destroy(true, { children: true, texture: true });
      };
      if (cancelled) cleanup();
    })();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [layout]);

  useEffect(() => {
    if (selectedId !== undefined) stateRef.current?.reveal(selectedId);
  }, [selectedId]);

  return <div ref={hostRef} className="scene" aria-hidden="true" />;
}
