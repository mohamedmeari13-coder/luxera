/*
 * Draws the demo catalogue's product pictures into public/demo/: clearly drawings, never passed off as
 * photographs. They follow the photo rules in docs/design-system.md (one piece, warm ground, light from
 * the top left, soft shadow, 4:5). Run with `npx tsx scripts/demo-art.ts`; the output is committed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type MetalTone = "gold" | "silver" | "rose";
export type Leather = "black" | "ivory" | "champagne" | "tan";
export type Frame = "black" | "tortoise";

const metals: Record<MetalTone, [string, string, string, string, string]> = {
  gold: ["#f3e6c6", "#c9a86a", "#8e6b35", "#d9bf8a", "#9a7640"],
  silver: ["#fbfbfb", "#cfd1d4", "#8b8f94", "#e4e6e8", "#9fa3a8"],
  rose: ["#f7e0d6", "#d8a796", "#9a6656", "#e8c3b4", "#aa7868"],
};

const leathers: Record<Leather, { light: string; dark: string; edge: string }> =
  {
    black: { light: "#3a342e", dark: "#141210", edge: "#000000" },
    ivory: { light: "#fbf6ec", dark: "#ddcfb6", edge: "#b9a789" },
    champagne: { light: "#ecd9b1", dark: "#c2a473", edge: "#9c7f4f" },
    tan: { light: "#c48e5f", dark: "#8a5a35", edge: "#5e3b20" },
  };

const frames: Record<Frame, string> = { black: "#1c1a17", tortoise: "#6b4a2e" };

type Drawing = {
  body: string;
  focus: [number, number];
  ground?: "sand" | "ivory";
  /** Enlarges the piece around its focus. */ scale?: number;
};

const shadow = (
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  opacity = 0.13,
) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#16130f" opacity="${opacity}" filter="url(#b)"/>`;

const round = (n: number) => Math.round(n * 10) / 10;

function svg(
  drawing: Drawing,
  metal: MetalTone,
  viewBox = "0 0 400 500",
): string {
  const [m0, m1, m2, m3, m4] = metals[metal];
  const ground =
    drawing.ground === "ivory"
      ? ["#fdfaf4", "#e8dcc8"]
      : ["#f1e8d9", "#ddcdb3"];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="800" height="1000">
<defs>
<radialGradient id="g" cx="0.3" cy="0.2" r="1"><stop offset="0" stop-color="${ground[0]}"/><stop offset="1" stop-color="${ground[1]}"/></radialGradient>
<linearGradient id="m" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${m0}"/><stop offset="0.35" stop-color="${m1}"/><stop offset="0.6" stop-color="${m2}"/><stop offset="0.85" stop-color="${m3}"/><stop offset="1" stop-color="${m4}"/></linearGradient>
<linearGradient id="md" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${m2}"/><stop offset="1" stop-color="${m4}"/></linearGradient>
<radialGradient id="p" cx="0.35" cy="0.3" r="0.75"><stop offset="0" stop-color="#ffffff"/><stop offset="0.45" stop-color="#f2ece2"/><stop offset="1" stop-color="#c9bca8"/></radialGradient>
<filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9"/></filter>
</defs>
<rect x="-400" y="-500" width="1200" height="1500" fill="url(#g)"/>
<g transform="translate(${drawing.focus[0]} ${drawing.focus[1]}) scale(${drawing.scale ?? 1}) translate(${-drawing.focus[0]} ${-drawing.focus[1]})">
${drawing.body}
</g>
</svg>
`;
}

/** The same drawing, closer: a 1.6× crop around the piece. */
function detailViewBox({ focus: [x, y], scale = 1 }: Drawing): string {
  const w = Math.min(360, 250 * scale);
  const h = w * 1.25;
  return `${round(x - w / 2)} ${round(y - h / 2)} ${w} ${h}`;
}

const pearl = (cx: number, cy: number, r: number) =>
  `<circle cx="${round(cx)}" cy="${round(cy)}" r="${r}" fill="url(#p)"/><ellipse cx="${round(cx - r * 0.3)}" cy="${round(cy - r * 0.38)}" rx="${round(r * 0.26)}" ry="${round(r * 0.16)}" fill="#fff" opacity="0.75" transform="rotate(-30 ${round(cx - r * 0.3)} ${round(cy - r * 0.38)})"/>`;

const stone = (cx: number, cy: number, r: number) =>
  `<circle cx="${round(cx)}" cy="${round(cy)}" r="${r}" fill="#fbf8f2" stroke="#c9bca8" stroke-width="0.8"/><circle cx="${round(cx - r * 0.3)}" cy="${round(cy - r * 0.3)}" r="${round(r * 0.35)}" fill="#fff"/>`;

const drawings = {
  ringSolitaire: (): Drawing => ({
    focus: [200, 265],
    scale: 1.3,
    body: `${shadow(205, 372, 112, 16)}
<ellipse cx="200" cy="285" rx="92" ry="78" fill="none" stroke="url(#m)" stroke-width="15"/>
<ellipse cx="200" cy="285" rx="82" ry="68" fill="none" stroke="#000" stroke-opacity="0.12" stroke-width="1"/>
<path d="M184 212h32l-4-14h-24z" fill="url(#m)"/>
<path d="M200 150l26 30-26 28-26-28z" fill="#fbf8f2" stroke="#c9bca8" stroke-width="1"/>
<path d="M200 150v58M174 180h52M187 165l13 15 13-15" fill="none" stroke="#d7cdbd" stroke-width="0.8"/>`,
  }),

  ringTwin: (): Drawing => ({
    focus: [205, 290],
    scale: 1.25,
    body: `${shadow(208, 382, 128, 16)}
<ellipse cx="178" cy="292" rx="80" ry="68" fill="none" stroke="url(#m)" stroke-width="10" transform="rotate(-12 178 292)"/>
<ellipse cx="178" cy="292" rx="73" ry="61" fill="none" stroke="#000" stroke-opacity="0.1" stroke-width="1" transform="rotate(-12 178 292)"/>
<ellipse cx="232" cy="298" rx="80" ry="68" fill="none" stroke="url(#m)" stroke-width="10" transform="rotate(10 232 298)"/>
<ellipse cx="232" cy="298" rx="73" ry="61" fill="none" stroke="#000" stroke-opacity="0.1" stroke-width="1" transform="rotate(10 232 298)"/>`,
  }),

  ringPave: (): Drawing => {
    const stones: string[] = [];
    for (let angle = 196; angle <= 344; angle += 9.25) {
      const t = (angle * Math.PI) / 180;
      stones.push(stone(200 + 92 * Math.cos(t), 285 + 78 * Math.sin(t), 4.6));
    }
    return {
      focus: [200, 262],
      scale: 1.3,
      body: `${shadow(205, 372, 112, 16)}
<ellipse cx="200" cy="285" rx="92" ry="78" fill="none" stroke="url(#m)" stroke-width="13"/>
<ellipse cx="200" cy="285" rx="84" ry="70" fill="none" stroke="#000" stroke-opacity="0.12" stroke-width="1"/>
${stones.join("\n")}`,
    };
  },

  earringsPearl: (): Drawing => {
    const drop = (
      x: number,
      y: number,
      s: number,
    ) => `<g transform="translate(${x} ${y}) scale(${s})">
<path d="M0 0C0-42 42-50 44-16" fill="none" stroke="url(#m)" stroke-width="3" stroke-linecap="round"/>
<circle cx="0" cy="2" r="6" fill="url(#m)"/>
<path d="M-12 10h24l-4 10h-16z" fill="url(#m)"/>
${pearl(0, 66, 48)}
</g>`;
    return {
      focus: [205, 250],
      scale: 1.2,
      body: `${shadow(165, 372, 52, 10)}${shadow(258, 356, 44, 9)}
${drop(255, 170, 0.86)}
${drop(160, 185, 1)}`,
    };
  },

  earringsHoops: (): Drawing => {
    const hoop = (
      cx: number,
      cy: number,
      s: number,
      rotate: number,
    ) => `<g transform="translate(${cx} ${cy}) rotate(${rotate}) scale(${s})">
<path d="M-60 0a60 66 0 1 0 120 0a60 66 0 1 0-120 0zM-49-7a49 54 0 1 0 98 0a49 54 0 1 0-98 0z" fill="url(#m)" fill-rule="evenodd"/>
<path d="M-49-7a49 54 0 0 0 98 0" fill="none" stroke="#000" stroke-opacity="0.12" stroke-width="1"/>
<path d="M0-66v-14" stroke="url(#md)" stroke-width="3" stroke-linecap="round"/>
</g>`;
    return {
      focus: [205, 270],
      scale: 1.2,
      body: `${shadow(150, 372, 70, 12)}${shadow(262, 362, 62, 11)}
${hoop(260, 270, 0.88, 8)}
${hoop(150, 280, 1, -6)}`,
    };
  },

  necklacePendant: (): Drawing => ({
    focus: [200, 290],
    body: `${shadow(206, 418, 70, 12)}
<path d="M60 -10Q118 170 200 231M340 -10Q282 170 200 231" fill="none" stroke="url(#m)" stroke-width="2.6" stroke-dasharray="7 4" stroke-linecap="round"/>
<g transform="translate(200 300) scale(1.45) translate(-200 -300)">
<circle cx="200" cy="256" r="5" fill="none" stroke="url(#m)" stroke-width="2.2"/>
<path d="M184 262h32l18 18v40l-18 18h-32l-18-18v-40z" fill="url(#m)"/>
<path d="M188 271h24l12 12v34l-12 12h-24l-12-12v-34z" fill="none" stroke="#fff" stroke-opacity="0.45" stroke-width="1"/>
<path d="M200 289l9 11-9 11-9-11z" fill="#fbf8f2"/>
</g>`,
  }),

  necklacePearls: (): Drawing => {
    const p0 = [56, -10];
    const p1 = [200, 590];
    const p2 = [344, -10];
    const at = (t: number) =>
      [
        (1 - t) ** 2 * p0[0]! + 2 * (1 - t) * t * p1[0]! + t ** 2 * p2[0]!,
        (1 - t) ** 2 * p0[1]! + 2 * (1 - t) * t * p1[1]! + t ** 2 * p2[1]!,
      ] as const;
    const pearls: string[] = [];
    let last = at(0);
    let travelled = 0;
    for (let i = 1; i <= 2000; i++) {
      const point = at(i / 2000);
      travelled += Math.hypot(point[0] - last[0], point[1] - last[1]);
      last = point;
      if (travelled >= 21.5) {
        travelled = 0;
        pearls.push(pearl(point[0], point[1], 10.5));
      }
    }
    const clasp = at(0.18);
    return {
      focus: [200, 250],
      body: `${shadow(204, 318, 112, 12, 0.1)}
${pearls.join("\n")}
<rect x="${round(clasp[0] - 8)}" y="${round(clasp[1] - 6)}" width="16" height="12" rx="3" fill="url(#m)" transform="rotate(-52 ${round(clasp[0])} ${round(clasp[1])})"/>`,
    };
  },

  braceletBangle: (): Drawing => ({
    focus: [200, 295],
    scale: 1.15,
    body: `${shadow(204, 352, 132, 16)}
<path d="M75 300A125 52 0 0 1 325 300" fill="none" stroke="url(#md)" stroke-width="11"/>
<path d="M325 300A125 52 0 0 1 75 300" fill="none" stroke="url(#m)" stroke-width="17"/>
<path d="M318 306A118 45 0 0 1 82 306" fill="none" stroke="#fff" stroke-opacity="0.35" stroke-width="2"/>`,
  }),

  braceletChain: (): Drawing => {
    const links: string[] = [];
    const count = 38;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const deg = (angle * 180) / Math.PI;
      if (deg > 80 && deg < 100) continue;
      const x = 200 + 122 * Math.cos(angle);
      const y = 290 + 82 * Math.sin(angle);
      const tangent =
        (Math.atan2(82 * Math.cos(angle), -122 * Math.sin(angle)) * 180) /
        Math.PI;
      const flat = i % 2 === 0;
      links.push(
        `<ellipse cx="${round(x)}" cy="${round(y)}" rx="10" ry="${flat ? 5.6 : 2.2}" fill="none" stroke="url(#m)" stroke-width="${flat ? 3 : 2.6}" transform="rotate(${round(tangent)} ${round(x)} ${round(y)})"/>`,
      );
    }
    return {
      focus: [200, 290],
      scale: 1.15,
      body: `${shadow(204, 385, 130, 14, 0.1)}
${links.join("\n")}
<rect x="186" y="364" width="28" height="11" rx="5" fill="url(#m)"/>`,
    };
  },

  watch: (leather: Leather): Drawing => {
    const strap = leathers[leather];
    const ticks: string[] = [];
    for (let h = 0; h < 12; h++) {
      const t = (h / 12) * Math.PI * 2;
      const major = h % 3 === 0;
      const r1 = major ? 46 : 51;
      ticks.push(
        `<line x1="${round(200 + r1 * Math.sin(t))}" y1="${round(260 - r1 * Math.cos(t))}" x2="${round(200 + 56 * Math.sin(t))}" y2="${round(260 - 56 * Math.cos(t))}" stroke="${major ? "url(#md)" : "#16130f"}" stroke-width="${major ? 3 : 1.2}" stroke-linecap="round"/>`,
      );
    }
    const hand = (deg: number, length: number, width: number) => {
      const t = (deg * Math.PI) / 180;
      return `<line x1="200" y1="260" x2="${round(200 + length * Math.sin(t))}" y2="${round(260 - length * Math.cos(t))}" stroke="#16130f" stroke-width="${width}" stroke-linecap="round"/>`;
    };
    return {
      focus: [200, 262],
      body: `${shadow(206, 478, 60, 10, 0.1)}
<linearGradient id="s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${strap.dark}"/><stop offset="0.45" stop-color="${strap.light}"/><stop offset="1" stop-color="${strap.dark}"/></linearGradient>
<rect x="172" y="20" width="56" height="186" rx="6" fill="url(#s)"/>
<rect x="172" y="314" width="56" height="160" rx="6" fill="url(#s)"/>
<path d="M177 24v178M223 24v178M177 318v152M223 318v152" stroke="#fff" stroke-opacity="0.22" stroke-width="1" stroke-dasharray="4 3"/>
<rect x="166" y="180" width="68" height="26" rx="4" fill="url(#md)"/>
<rect x="166" y="314" width="68" height="26" rx="4" fill="url(#md)"/>
<circle cx="200" cy="260" r="74" fill="url(#m)"/>
<rect x="272" y="252" width="10" height="16" rx="2" fill="url(#md)"/>
<circle cx="200" cy="260" r="63" fill="#fbf8f2"/>
<circle cx="200" cy="260" r="63" fill="none" stroke="#000" stroke-opacity="0.12" stroke-width="1"/>
${ticks.join("\n")}
${hand(304, 30, 3.6)}
${hand(62, 47, 2.4)}
<circle cx="200" cy="260" r="3.5" fill="url(#md)"/>`,
    };
  },

  bagTopHandle: (leather: Leather): Drawing => {
    const l = leathers[leather];
    return {
      focus: [200, 300],
      ground: leather === "ivory" ? "sand" : "ivory",
      body: `${shadow(204, 440, 140, 14)}
<linearGradient id="l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${l.light}"/><stop offset="1" stop-color="${l.dark}"/></linearGradient>
<path d="M138 232C138 128 262 128 262 232" fill="none" stroke="${l.dark}" stroke-width="12" stroke-linecap="round"/>
<path d="M95 232h210l20 186q0 12-12 12H87q-12 0-12-12z" fill="url(#l)" stroke="${l.edge}" stroke-opacity="0.35" stroke-width="1.2"/>
<path d="M95 232h210l-4 88q-101 30-202 0z" fill="${l.light}" stroke="${l.edge}" stroke-opacity="0.45" stroke-width="1.2"/>
<path d="M101 316q99 27 198 0" fill="none" stroke="#fff" stroke-opacity="0.18" stroke-width="1" stroke-dasharray="4 3"/>
<circle cx="138" cy="232" r="8" fill="none" stroke="url(#m)" stroke-width="3.5"/>
<circle cx="262" cy="232" r="8" fill="none" stroke="url(#m)" stroke-width="3.5"/>
<rect x="182" y="318" width="36" height="24" rx="4" fill="url(#m)"/>
<circle cx="200" cy="330" r="6" fill="none" stroke="#fff" stroke-opacity="0.5" stroke-width="1.5"/>`,
    };
  },

  clutch: (leather: Leather): Drawing => {
    const l = leathers[leather];
    return {
      focus: [200, 285],
      ground: leather === "ivory" ? "sand" : "ivory",
      body: `${shadow(204, 392, 150, 13)}
<linearGradient id="l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${l.light}"/><stop offset="1" stop-color="${l.dark}"/></linearGradient>
<path d="M78 226C70 110 330 110 322 226" fill="none" stroke="url(#m)" stroke-width="3" stroke-dasharray="6 3"/>
<rect x="70" y="222" width="260" height="156" rx="6" fill="url(#l)" stroke="${l.edge}" stroke-opacity="0.35" stroke-width="1.2"/>
<path d="M70 228q0-6 6-6h248q6 0 6 6v42l-130 34-130-34z" fill="${l.light}" stroke="${l.edge}" stroke-opacity="0.45" stroke-width="1.2"/>
<rect x="160" y="292" width="80" height="9" rx="4.5" fill="url(#m)"/>`,
    };
  },

  hairBarrette: (): Drawing => {
    const pearls: string[] = [];
    for (let i = 0; i < 9; i++) {
      const x = 92 + i * 27;
      pearls.push(pearl(x, 238, i % 2 === 0 ? 13 : 11));
    }
    return {
      focus: [200, 250],
      scale: 1.1,
      body: `${shadow(204, 300, 150, 12, 0.11)}
<g transform="rotate(-8 200 250)">
<rect x="70" y="246" width="260" height="14" rx="7" fill="url(#m)"/>
<rect x="84" y="262" width="232" height="5" rx="2.5" fill="url(#md)"/>
${pearls.join("\n")}
</g>`,
    };
  },

  giftBox: (): Drawing => ({
    focus: [200, 290],
    ground: "ivory",
    body: `${shadow(204, 412, 140, 14)}
<linearGradient id="o" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b261f"/><stop offset="1" stop-color="#16130f"/></linearGradient>
<rect x="95" y="236" width="210" height="168" rx="2" fill="url(#o)"/>
<rect x="85" y="204" width="230" height="40" rx="2" fill="#2b261f"/>
<rect x="85" y="204" width="230" height="3" fill="#fff" opacity="0.08"/>
<rect x="188" y="204" width="24" height="200" fill="url(#m)"/>
<path d="M200 202C168 160 132 176 158 204zM200 202C232 160 268 176 242 204z" fill="url(#m)"/>
<path d="M200 202C176 170 152 180 166 200M200 202C224 170 248 180 234 200" fill="none" stroke="#fff" stroke-opacity="0.35" stroke-width="1"/>
<rect x="190" y="194" width="20" height="16" rx="3" fill="url(#md)"/>`,
  }),

  sunglasses: (frame: Frame): Drawing => {
    const color = frames[frame];
    const lens =
      "M82 262C80 226 116 214 152 218C184 222 192 240 188 262C184 292 160 306 132 304C102 302 84 290 82 262Z";
    return {
      focus: [200, 262],
      scale: 1.15,
      body: `${shadow(204, 340, 140, 10, 0.12)}
<linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a2f26" stop-opacity="0.92"/><stop offset="1" stop-color="#0f0d0b" stop-opacity="0.96"/></linearGradient>
<g>
<path d="${lens}" fill="url(#t)" stroke="${color}" stroke-width="8"/>
<path d="M104 236l34-10-26 46-16-4z" fill="#fff" opacity="0.12"/>
</g>
<g transform="matrix(-1 0 0 1 400 0)">
<path d="${lens}" fill="url(#t)" stroke="${color}" stroke-width="8"/>
<path d="M104 236l34-10-26 46-16-4z" fill="#fff" opacity="0.08"/>
</g>
<path d="M186 246Q200 234 214 246" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round"/>
<circle cx="84" cy="238" r="3.5" fill="url(#m)"/><circle cx="316" cy="238" r="3.5" fill="url(#m)"/>`,
    };
  },

  cardHolder: (leather: Leather): Drawing => {
    const l = leathers[leather];
    return {
      focus: [200, 310],
      ground: leather === "ivory" ? "sand" : "ivory",
      body: `${shadow(212, 436, 104, 12)}
<linearGradient id="l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${l.light}"/><stop offset="1" stop-color="${l.dark}"/></linearGradient>
<g transform="rotate(-6 200 310)">
<rect x="112" y="186" width="176" height="244" rx="7" fill="url(#l)" stroke="${l.edge}" stroke-opacity="0.4" stroke-width="1.2"/>
<path d="M118 246q82 14 164 0M118 284q82 14 164 0" fill="none" stroke="${l.edge}" stroke-opacity="0.5" stroke-width="1.5"/>
<path d="M118 192h164M118 424h164" stroke="#fff" stroke-opacity="0.15" stroke-width="1" stroke-dasharray="4 3"/>
<path d="M194 368h12l8 8v12l-8 8h-12l-8-8v-12z" fill="none" stroke="url(#m)" stroke-width="1.4"/>
</g>`,
    };
  },
} as const;

type Job = { file: string; drawing: Drawing; metal: MetalTone };

/** Every picture the demo catalogue uses: file name (without .svg) → drawing. */
export const demoArt: Job[] = [
  {
    file: "ring-solitaire-gold",
    drawing: drawings.ringSolitaire(),
    metal: "gold",
  },
  {
    file: "ring-solitaire-silver",
    drawing: drawings.ringSolitaire(),
    metal: "silver",
  },
  { file: "ring-twin-gold", drawing: drawings.ringTwin(), metal: "gold" },
  { file: "ring-twin-silver", drawing: drawings.ringTwin(), metal: "silver" },
  { file: "ring-twin-rose", drawing: drawings.ringTwin(), metal: "rose" },
  { file: "ring-pave-gold", drawing: drawings.ringPave(), metal: "gold" },
  {
    file: "earrings-pearl-gold",
    drawing: drawings.earringsPearl(),
    metal: "gold",
  },
  {
    file: "earrings-hoops-gold",
    drawing: drawings.earringsHoops(),
    metal: "gold",
  },
  {
    file: "earrings-hoops-silver",
    drawing: drawings.earringsHoops(),
    metal: "silver",
  },
  {
    file: "necklace-pendant-gold",
    drawing: drawings.necklacePendant(),
    metal: "gold",
  },
  {
    file: "necklace-pearls-gold",
    drawing: drawings.necklacePearls(),
    metal: "gold",
  },
  {
    file: "bracelet-bangle-gold",
    drawing: drawings.braceletBangle(),
    metal: "gold",
  },
  {
    file: "bracelet-bangle-silver",
    drawing: drawings.braceletBangle(),
    metal: "silver",
  },
  {
    file: "bracelet-chain-gold",
    drawing: drawings.braceletChain(),
    metal: "gold",
  },
  { file: "watch-black", drawing: drawings.watch("black"), metal: "gold" },
  { file: "watch-cognac", drawing: drawings.watch("tan"), metal: "gold" },
  {
    file: "bag-top-handle-black",
    drawing: drawings.bagTopHandle("black"),
    metal: "gold",
  },
  {
    file: "bag-top-handle-ivory",
    drawing: drawings.bagTopHandle("ivory"),
    metal: "gold",
  },
  {
    file: "bag-top-handle-champagne",
    drawing: drawings.bagTopHandle("champagne"),
    metal: "gold",
  },
  { file: "clutch-black", drawing: drawings.clutch("black"), metal: "gold" },
  {
    file: "clutch-champagne",
    drawing: drawings.clutch("champagne"),
    metal: "gold",
  },
  {
    file: "barrette-pearl-gold",
    drawing: drawings.hairBarrette(),
    metal: "gold",
  },
  { file: "gift-box", drawing: drawings.giftBox(), metal: "gold" },
  {
    file: "sunglasses-black",
    drawing: drawings.sunglasses("black"),
    metal: "gold",
  },
  {
    file: "sunglasses-cognac",
    drawing: drawings.sunglasses("tortoise"),
    metal: "gold",
  },
  {
    file: "card-holder-black",
    drawing: drawings.cardHolder("black"),
    metal: "gold",
  },
  {
    file: "card-holder-ivory",
    drawing: drawings.cardHolder("ivory"),
    metal: "gold",
  },
  {
    file: "card-holder-champagne",
    drawing: drawings.cardHolder("champagne"),
    metal: "gold",
  },
];

function main() {
  const out = join(process.cwd(), "public", "demo");
  mkdirSync(out, { recursive: true });
  for (const job of demoArt) {
    writeFileSync(join(out, `${job.file}.svg`), svg(job.drawing, job.metal));
    writeFileSync(
      join(out, `${job.file}-detail.svg`),
      svg(job.drawing, job.metal, detailViewBox(job.drawing)),
    );
  }
  console.log(`Drew ${demoArt.length * 2} pictures into public/demo.`);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/demo-art.ts"))
  main();
