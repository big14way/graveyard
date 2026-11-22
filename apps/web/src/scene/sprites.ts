/**
 * Every sprite in the graveyard, drawn by hand as character maps so the art ships with the code
 * and no image assets are needed. Each character is one art pixel; "." is transparent.
 */
export interface SpriteDef {
  rows: readonly string[];
  palette: Readonly<Record<string, string>>;
}

export const COLORS = {
  ink: "#17132b",
  white: "#f3f5ff",
  mist: "#c3caf2",
  glow: "#8fa6ff",
  wall: "#3d3150",
  wallDark: "#2c233c",
  roof: "#1f1730",
  roofLight: "#352a4a",
  window: "#ffd56a",
  windowDim: "#b0843a",
  door: "#150f1f",
  stone: "#8f95ab",
  stoneLight: "#b3b8ca",
  stoneDark: "#5c6177",
  crack: "#242636",
  moss: "#4f9a62",
  curse: "#b65cff",
  wood: "#8a6848",
  woodDark: "#5a4230",
  dirt: "#4b3a3a",
  dirtDark: "#30262b",
  grass: "#1f3330",
  grassLight: "#2b4a40",
  ground: "#131022",
  fence: "#4b3d57",
  fenceLight: "#6d5b7c",
  moon: "#f3efcc",
  moonShade: "#d5cf9f",
  tree: "#0e0b1a",
} as const;

const ghostPalette = { w: COLORS.white, s: COLORS.mist, k: COLORS.ink };

/** A dead export: a small sheet ghost. */
export const GHOST: SpriteDef = {
  palette: ghostPalette,
  rows: [
    "....wwwwww....",
    "..wwwwwwwwww..",
    ".wwwwwwwwwwww.",
    ".wwkkwwwwkkww.",
    "wwwkkwwwwkkwww",
    "wwwkkwwwwkkwww",
    "wwwwwwwwwwwwww",
    "wwwwwwkkwwwwww",
    "wwwwwwkkwwwwss",
    "wwwwwwwwwwwwss",
    "wwwwwwwwwwwsss",
    "wwwwwwwwwwwsss",
    "wwwswwwwswwwss",
    ".ws.swws.swws.",
    "..s..ss...ss..",
  ],
};

/** An unused file: a ghost shaped like a page with a folded corner. */
export const FILE_GHOST: SpriteDef = {
  palette: { ...ghostPalette, l: COLORS.mist },
  rows: [
    "wwwwwwwwww....",
    "wwwwwwwwwws...",
    "wwwwwwwwwwss..",
    "wwwwwwwwwwsss.",
    "wwwwwwwwwwwwww",
    "wwkkwwwwkkwwww",
    "wwkkwwwwkkwwww",
    "wwkkwwwwkkwwww",
    "wwwwwwwwwwwwww",
    "wwwwwkkkkwwwww",
    "wwwwwwwwwwwwss",
    "wwllllllllwwss",
    "wwwwwwwwwwwsss",
    "wwllllllwwwsss",
    "wwwwwwwwwwwwss",
    "wws.wwws.wwws.",
    ".s...ss...ss..",
  ],
};

/** A haunted house: one author, long gone. The windows are drawn separately so they can flicker. */
export const HOUSE: SpriteDef = {
  palette: {
    r: COLORS.roof,
    R: COLORS.roofLight,
    w: COLORS.wall,
    W: COLORS.wallDark,
    d: COLORS.door,
    y: COLORS.windowDim,
    b: COLORS.woodDark,
    f: COLORS.dirtDark,
    c: COLORS.wallDark,
  },
  rows: [
    "...............cc.....",
    "..........R....cc.....",
    ".........RRr...cc.....",
    "........RRrrr..cc.....",
    ".......RRrrrrr.cc.....",
    "......RRrrrrrrrcc.....",
    ".....RRrrrrrrrrrr.....",
    "....RRrrrrrrrrrrrr....",
    "...RRrrrrrrrrrrrrrr...",
    "..RRrrrrrrrrrrrrrrrr..",
    ".RRrrrrrrrrrrrrrrrrrr.",
    "....wwwwwwwwwwwwWW....",
    "....wwyywwwwwwyyWW....",
    "....wwyywwwwwwyyWW....",
    "....wwyywwwwwwyyWW....",
    "....wwwwwwwwwwwwWW....",
    "....wwwwwwwwwwwwWW....",
    "....wwbbbwddddwwWW....",
    "....wwyybwddddwwWW....",
    "....wwbyywddddwwWW....",
    "....wwbbbwddddwwWW....",
    "....wwwwwwddddwwWW....",
    "...ffffffffffffffff...",
  ],
};

/** The lit panes of {@link HOUSE}, aligned to the same grid. */
export const HOUSE_LIGHTS: SpriteDef = {
  palette: { y: COLORS.window },
  rows: [
    "......................",
    "......................",
    "......................",
    "......................",
    "......................",
    "......................",
    "......................",
    "......................",
    "......................",
    "......................",
    "......................",
    "......................",
    "......yy......yy......",
    "......yy......yy......",
    "......yy......yy......",
    "......................",
    "......................",
    "......................",
    "......yy..............",
    ".......yy.............",
    "......................",
    "......................",
    "......................",
  ],
};

/** A cursed file: a cracked tombstone. Its purple aura is a separate sprite. */
export const TOMBSTONE: SpriteDef = {
  palette: {
    o: COLORS.stoneDark,
    g: COLORS.stone,
    l: COLORS.stoneLight,
    d: COLORS.stoneDark,
    k: COLORS.crack,
    m: COLORS.moss,
    p: COLORS.curse,
  },
  rows: [
    "....oooooo....",
    "..oolllllloo..",
    ".olgggggggggo.",
    ".olggggkggggd.",
    "olgggggkkgggdo",
    "olggpgggkgggdo",
    "olggppgkkgggdo",
    "olgggpkkggggdo",
    "olggggkgggggdo",
    "olgggggkgpggdo",
    "olggggggkppgdo",
    "olggggggggpgdo",
    "olggggggggggdo",
    "omgggggggggmdo",
    "mmmgggggggmmmo",
    "mmmmmmmmmmmmmm",
  ],
};

/** An abandoned branch: a wooden cross on a mound of earth. */
export const GRAVE: SpriteDef = {
  palette: { h: COLORS.wood, b: COLORS.woodDark, d: COLORS.dirt, D: COLORS.dirtDark },
  rows: [
    "......hb........",
    "......hb........",
    "......hb........",
    "..hhhhhhhhhb....",
    "..bbbbhbbbbb....",
    "......hb........",
    "......hb........",
    "......hb........",
    "......hb........",
    "......hb........",
    "....ddhbdddd....",
    "..dddddddddddd..",
    ".ddddddddddddDD.",
    "DDDDDDDDDDDDDDDD",
  ],
};

export const DEAD_TREE: SpriteDef = {
  palette: { t: COLORS.tree },
  rows: [
    "......t....t...",
    ".t....t...t....",
    "..t...tt.t.....",
    "...t...ttt..t..",
    "....tt.tt..t...",
    ".....tttt.t....",
    "......ttttt....",
    ".......ttt.....",
    "......ttt......",
    "......ttt......",
    "......ttt......",
    "......tttt.....",
    ".....tttt......",
    ".....tttt......",
    ".....ttttt.....",
    "....tttttt.....",
    "...tttttttt....",
  ],
};

/** Corner brackets drawn around the selected sprite. */
export const SELECTION: SpriteDef = {
  palette: { x: COLORS.window },
  rows: [
    "xxxx............xxxx",
    "x..................x",
    "x..................x",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "x..................x",
    "x..................x",
    "xxxx............xxxx",
  ],
};

export const ALL_SPRITES = { GHOST, FILE_GHOST, HOUSE, HOUSE_LIGHTS, TOMBSTONE, GRAVE, DEAD_TREE, SELECTION } as const;

export function spriteSize(def: SpriteDef): { width: number; height: number } {
  return { width: def.rows[0]?.length ?? 0, height: def.rows.length };
}

/** Paint a sprite onto a canvas at one canvas pixel per art pixel. */
export function drawSprite(def: SpriteDef, canvas: HTMLCanvasElement): void {
  const { width, height } = spriteSize(def);
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, width, height);
  def.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const color = def.palette[row[x] ?? "."];
      if (color === undefined) continue;
      context.fillStyle = color;
      context.fillRect(x, y, 1, 1);
    }
  });
}

/** A soft round blob with hard pixel edges, used for the moon, auras and shadows. */
export function drawDisc(canvas: HTMLCanvasElement, radius: number, color: string, shade?: string): void {
  const size = radius * 2;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - radius;
      const dy = y + 0.5 - radius;
      if (dx * dx + dy * dy > radius * radius) continue;
      const shaded = shade !== undefined && (dx + radius * 0.35) ** 2 + (dy - radius * 0.2) ** 2 > radius * radius * 0.9;
      context.fillStyle = shaded ? shade : color;
      context.fillRect(x, y, 1, 1);
    }
  }
}
