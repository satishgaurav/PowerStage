import type { ReactNode } from "react";
import type { Analysis } from "../types";
import { Panel } from "./Panel";

type S = Analysis["schematic"];
type P = [number, number];

// -- drawing helpers (all coordinates in the 1000 × 380 viewBox) ------------------------------------------

const W = ({ pts }: { pts: P[] }) => (
  <polyline className="w" points={pts.map((p) => p.join(",")).join(" ")} />
);
const Dot = ({ x, y }: { x: number; y: number }) => <circle className="dot" cx={x} cy={y} r={3} />;

function Label({
  x,
  y,
  name,
  value,
  anchor = "start",
}: {
  x: number;
  y: number;
  name: string;
  value?: string | null;
  anchor?: "start" | "end" | "middle";
}) {
  return (
    <>
      <text className="nm" x={x} y={y} textAnchor={anchor}>
        {name}
      </text>
      {value && (
        <text className="vv" x={x} y={y + 13} textAnchor={anchor}>
          {value}
        </text>
      )}
    </>
  );
}

/** Vertical resistor between y1 and y2, label on the side given. */
function ResV({
  x,
  y1,
  y2,
  name,
  value,
  side = 1,
  at,
}: {
  x: number;
  y1: number;
  y2: number;
  name: string;
  value?: string | null;
  side?: 1 | -1;
  at?: number;
}) {
  const m = at ?? (y1 + y2) / 2;
  return (
    <g>
      <W
        pts={[
          [x, y1],
          [x, m - 14],
        ]}
      />
      <W
        pts={[
          [x, m + 14],
          [x, y2],
        ]}
      />
      <rect className="body" x={x - 6} y={m - 14} width={12} height={28} rx={1} />
      <Label
        x={x + side * 11}
        y={m - 3}
        name={name}
        value={value}
        anchor={side > 0 ? "start" : "end"}
      />
    </g>
  );
}

/** Vertical capacitor between y1 and y2 with plates at m. */
function CapV({
  x,
  y1,
  y2,
  name,
  value,
  side = 1,
  m = (y1 + y2) / 2,
}: {
  x: number;
  y1: number;
  y2: number;
  name: string;
  value?: string | null;
  side?: 1 | -1;
  m?: number;
}) {
  return (
    <g>
      <W
        pts={[
          [x, y1],
          [x, m - 4],
        ]}
      />
      <W
        pts={[
          [x, m + 4],
          [x, y2],
        ]}
      />
      <line className="w" x1={x - 11} y1={m - 4} x2={x + 11} y2={m - 4} />
      <line className="w" x1={x - 11} y1={m + 4} x2={x + 11} y2={m + 4} />
      <Label
        x={x + side * 15}
        y={m - 3}
        name={name}
        value={value}
        anchor={side > 0 ? "start" : "end"}
      />
    </g>
  );
}

/** Horizontal inductor from x1 to x1 + 70 at y, label above. */
function Ind({ x1, y, value }: { x1: number; y: number; value: string }) {
  let d = `M${x1} ${y}`;
  for (let i = 0; i < 4; i++) d += " a8.75 8.75 0 0 1 17.5 0";
  return (
    <g>
      <path className="w" d={d} />
      <Label x={x1 + 35} y={y - 26} name="L" value={value} anchor="middle" />
    </g>
  );
}

/** Horizontal diode, anode at x1, cathode at x1 + 40. */
function DiodeH({ x1, y, name }: { x1: number; y: number; name: string }) {
  return (
    <g>
      <path className="body" d={`M${x1 + 12} ${y - 9} L${x1 + 28} ${y} L${x1 + 12} ${y + 9} Z`} />
      <line className="w" x1={x1 + 28} y1={y - 9} x2={x1 + 28} y2={y + 9} />
      <W
        pts={[
          [x1, y],
          [x1 + 12, y],
        ]}
      />
      <W
        pts={[
          [x1 + 28, y],
          [x1 + 40, y],
        ]}
      />
      <Label x={x1 + 20} y={y - 16} name={name} anchor="middle" />
    </g>
  );
}

function Ground({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <line className="w" x1={x - 12} y1={y} x2={x + 12} y2={y} />
      <line className="w" x1={x - 7} y1={y + 5} x2={x + 7} y2={y + 5} />
      <line className="w" x1={x - 3} y1={y + 10} x2={x + 3} y2={y + 10} />
    </g>
  );
}

const Pin = ({
  x,
  y,
  t,
  anchor,
}: {
  x: number;
  y: number;
  t: string;
  anchor: "start" | "end" | "middle";
}) => (
  <text className="pin" x={x} y={y} textAnchor={anchor}>
    {t}
  </text>
);

const Net = ({
  x,
  y,
  t,
  anchor = "start",
}: {
  x: number;
  y: number;
  t: string;
  anchor?: "start" | "end";
}) => (
  <text className="net" x={x} y={y} textAnchor={anchor}>
    {t}
  </text>
);

// IC box and the pins every topology shares
const IC = { x1: 380, x2: 610, y1: 70, y2: 240 };

/** RT, compensation, soft-start and slope resistors hanging off the IC's bottom edge to the reference rail. */
function BottomPins({ s, rail }: { s: S; rail: number }) {
  const items: { pin: string; node: (x: number) => ReactNode }[] = [];
  if (s.rt)
    items.push({
      pin: "RT",
      node: (x) => <ResV x={x} y1={IC.y2} y2={rail} name="RT" value={s.rt} at={IC.y2 + 34} />,
    });
  if (s.r3)
    items.push({
      pin: "COMP",
      node: (x) => (
        <g>
          <W
            pts={[
              [x, IC.y2],
              [x, IC.y2 + 8],
            ]}
          />
          <rect className="body" x={x - 6} y={IC.y2 + 8} width={12} height={24} rx={1} />
          <W
            pts={[
              [x, IC.y2 + 32],
              [x, rail - 18],
            ]}
          />
          <line className="w" x1={x - 10} y1={rail - 18} x2={x + 10} y2={rail - 18} />
          <line className="w" x1={x - 10} y1={rail - 11} x2={x + 10} y2={rail - 11} />
          <W
            pts={[
              [x, rail - 11],
              [x, rail],
            ]}
          />
          <Label x={x + 10} y={IC.y2 + 20} name="R3" value={s.r3} />
          <Label x={x + 14} y={rail - 22} name={s.c2 ? "C1 (+C2)" : "C1"} value={s.c1} />
        </g>
      ),
    });
  if (s.css)
    items.push({
      pin: "SS",
      node: (x) => <CapV x={x} y1={IC.y2} y2={rail} name="CSS" value={s.css} m={IC.y2 + 34} />,
    });
  if (s.rset)
    items.push({
      pin: "VSET",
      node: (x) =>
        s.rset === "GND" ? (
          <g>
            <W
              pts={[
                [x, IC.y2],
                [x, rail],
              ]}
            />
            <Label x={x + 6} y={IC.y2 + 30} name="RSET" value="0 Ω (GND)" />
          </g>
        ) : (
          <ResV x={x} y1={IC.y2} y2={rail} name="RSET" value={s.rset} at={IC.y2 + 34} />
        ),
    });
  if (s.rsc)
    items.push({
      pin: "RSC",
      node: (x) => <ResV x={x} y1={IC.y2} y2={rail} name="RSC" value={s.rsc} at={IC.y2 + 34} />,
    });
  const step = 72;
  return (
    <>
      {items.map((it, i) => {
        const x = IC.x1 + 22 + step * i;
        return (
          <g key={it.pin}>
            <Pin x={x} y={IC.y2 - 6} t={it.pin} anchor="middle" />
            {it.node(x)}
            <Dot x={x} y={rail} />
          </g>
        );
      })}
    </>
  );
}

/** The output divider (and C_FF) from the output node at (x, yOut) to the reference rail, FB tapped at yFb. */
function Divider({
  s,
  x,
  yTop,
  yFb,
  rail,
  topFrom,
}: {
  s: S;
  x: number;
  yTop: number;
  yFb: number;
  rail: number;
  topFrom?: P;
}) {
  return (
    <g>
      {topFrom && <W pts={[topFrom, [topFrom[0], yTop], [x, yTop]]} />}
      <ResV x={x} y1={yTop} y2={yFb} name="RFBT" value={s.rfbt} side={-1} />
      <ResV x={x} y1={yFb} y2={rail} name="RFBB" value={s.rfbb} side={-1} />
      <Dot x={x} y={yFb} />
      <Dot x={x} y={rail} />
      <W
        pts={[
          [IC.x2, yFb],
          [x, yFb],
        ]}
      />
      <Pin x={IC.x2 - 6} y={yFb + 4} t="FB" anchor="end" />
      {s.cff && (
        <g>
          <W
            pts={[
              [x, yTop],
              [x + 50, yTop],
              [x + 50, (yTop + yFb) / 2 - 4],
            ]}
          />
          <line
            className="w"
            x1={x + 40}
            y1={(yTop + yFb) / 2 - 4}
            x2={x + 60}
            y2={(yTop + yFb) / 2 - 4}
          />
          <line
            className="w"
            x1={x + 40}
            y1={(yTop + yFb) / 2 + 4}
            x2={x + 60}
            y2={(yTop + yFb) / 2 + 4}
          />
          <W
            pts={[
              [x + 50, (yTop + yFb) / 2 + 4],
              [x + 50, yFb],
              [x, yFb],
            ]}
          />
          <Label x={x + 64} y={(yTop + yFb) / 2 - 3} name="CFF" value={s.cff} />
          <Dot x={x} y={yTop} />
        </g>
      )}
    </g>
  );
}

/** Output sensed directly on a VOS pin (fixed-output parts with no divider). */
function Vos({ x, yOut, y }: { x: number; yOut: number; y: number }) {
  return (
    <g>
      <W
        pts={[
          [x, yOut],
          [x, y],
          [IC.x2, y],
        ]}
      />
      <Dot x={x} y={yOut} />
      <Pin x={IC.x2 - 6} y={y + 4} t="VOS" anchor="end" />
    </g>
  );
}

function EnDivider({ s, x, rail }: { s: S; x: number; rail: number }) {
  return (
    <g>
      <ResV x={x} y1={95} y2={150} name="RENT" value={s.rent} />
      <ResV x={x} y1={150} y2={rail} name="RENB" value={s.renb} />
      <Dot x={x} y={95} />
      <Dot x={x} y={150} />
      <Dot x={x} y={rail} />
      <W
        pts={[
          [x, 150],
          [IC.x1, 150],
        ]}
      />
      <Pin x={IC.x1 + 6} y={154} t="EN" anchor="start" />
    </g>
  );
}

function Buck({ s }: { s: S }) {
  const G = 320;
  return (
    <>
      <Net x={20} y={88} t={`VIN ${s.vin}`} />
      <W
        pts={[
          [20, 95],
          [IC.x1, 95],
        ]}
      />
      <Pin x={IC.x1 + 6} y={99} t="VIN" anchor="start" />
      <CapV x={90} y1={95} y2={G} name="CIN" value={s.cin} />
      <Dot x={90} y={95} />
      {s.rent && <EnDivider s={s} x={280} rail={G} />}
      <W
        pts={[
          [IC.x2, 135],
          [640, 135],
        ]}
      />
      <Pin x={IC.x2 - 6} y={139} t="SW" anchor="end" />
      <Ind x1={640} y={135} value={s.l} />
      <W
        pts={[
          [710, 135],
          [940, 135],
        ]}
      />
      <Net x={940} y={125} t={`VOUT ${s.vout}`} anchor="end" />
      <CapV x={750} y1={135} y2={G} name="COUT" value={s.cout} side={-1} m={272} />
      <Dot x={750} y={135} />
      {s.rfbt ? (
        <Divider s={s} x={840} yTop={135} yFb={195} rail={G} />
      ) : (
        <Vos x={840} yOut={135} y={195} />
      )}
      <BottomPins s={s} rail={G} />
      <W
        pts={[
          [50, G],
          [920, G],
        ]}
      />
      <Ground x={50} y={G} />
    </>
  );
}

function Boost({ s }: { s: S }) {
  const G = 320;
  return (
    <>
      <Net x={20} y={88} t={`VIN ${s.vin}`} />
      <W
        pts={[
          [20, 95],
          [IC.x1, 95],
        ]}
      />
      <Pin x={IC.x1 + 6} y={99} t="VIN" anchor="start" />
      <CapV x={90} y1={95} y2={G} name="CIN" value={s.cin} />
      <Dot x={90} y={95} />
      {s.rent && <EnDivider s={s} x={280} rail={G} />}
      {/* power path along the top: L, switch node into the IC's SW pin, diode to VOUT */}
      <W
        pts={[
          [180, 95],
          [180, 40],
          [215, 40],
        ]}
      />
      <Dot x={180} y={95} />
      <Ind x1={215} y={40} value={s.l} />
      {/* diode boost: SW node → D1 → VOUT. Synchronous: SW stops at the pin; the rectifier FET inside the
          controller feeds a separate VOUT pin, so the switch node never touches the output rail. */}
      <W
        pts={[
          [285, 40],
          [s.diode ? 600 : 470, 40],
        ]}
      />
      <W
        pts={[
          [470, 40],
          [470, IC.y1],
        ]}
      />
      {s.diode && <Dot x={470} y={40} />}
      <Pin x={470} y={IC.y1 + 14} t="SW" anchor="middle" />
      {s.diode ? (
        <>
          <DiodeH x1={600} y={40} name="D1" />
          <W
            pts={[
              [640, 40],
              [940, 40],
            ]}
          />
        </>
      ) : (
        <>
          <W
            pts={[
              [570, IC.y1],
              [570, 40],
              [940, 40],
            ]}
          />
          <Pin x={570} y={IC.y1 + 14} t="VOUT" anchor="middle" />
        </>
      )}
      <Net x={940} y={30} t={`VOUT ${s.vout}`} anchor="end" />
      <CapV x={750} y1={40} y2={G} name="COUT" value={s.cout} side={-1} m={272} />
      <Dot x={750} y={40} />
      <Divider s={s} x={840} yTop={40} yFb={195} rail={G} />
      <BottomPins s={s} rail={G} />
      <W
        pts={[
          [50, G],
          [920, G],
        ]}
      />
      <Ground x={50} y={G} />
    </>
  );
}

function InvertingBuckBoost({ s }: { s: S }) {
  const G = 290; // system ground (the output's positive side)
  const N = 352; // −VOUT: the IC's own ground
  return (
    <>
      <Net x={20} y={88} t={`VIN ${s.vin}`} />
      <W
        pts={[
          [20, 95],
          [IC.x1, 95],
        ]}
      />
      <Pin x={IC.x1 + 6} y={99} t="VIN" anchor="start" />
      <CapV x={90} y1={95} y2={G} name="CIN" value={s.cin} />
      <Dot x={90} y={95} />
      {s.rent && <EnDivider s={s} x={280} rail={N} />}
      <W
        pts={[
          [IC.x2, 135],
          [640, 135],
        ]}
      />
      <Pin x={IC.x2 - 6} y={139} t="SW" anchor="end" />
      <Ind x1={640} y={135} value={s.l} />
      <W
        pts={[
          [710, 135],
          [740, 135],
          [740, G],
        ]}
      />
      <Dot x={740} y={G} />
      <CapV x={800} y1={G} y2={N} name="COUT" value={s.cout} side={-1} m={321} />
      <Dot x={800} y={G} />
      <Dot x={800} y={N} />
      <Divider s={s} x={880} yTop={150} yFb={200} rail={N} topFrom={[960, G]} />
      <Dot x={960} y={G} />
      <W
        pts={[
          [IC.x1 + 150, IC.y2],
          [IC.x1 + 150, N],
        ]}
      />
      <Pin x={IC.x1 + 150} y={IC.y2 - 6} t="GND" anchor="middle" />
      <Dot x={IC.x1 + 150} y={N} />
      <BottomPins s={{ ...s, rsc: s.rsc }} rail={N} />
      <W
        pts={[
          [50, G],
          [975, G],
        ]}
      />
      <Ground x={50} y={G} />
      <Net x={60} y={G - 8} t="GND" />
      <W
        pts={[
          [200, N],
          [975, N],
        ]}
      />
      <Net x={975} y={N + 18} t={`VOUT ${s.vout} (IC ground)`} anchor="end" />
    </>
  );
}

export function SchematicPanel({ r }: { r: Analysis }) {
  const s = r.schematic;
  const body =
    s.topology === "boost" ? (
      <Boost s={s} />
    ) : s.topology === "ibb" ? (
      <InvertingBuckBoost s={s} />
    ) : (
      <Buck s={s} />
    );
  return (
    <Panel
      id="schem"
      title="Schematic"
      sub="The application circuit with the current values. Decoupling, bootstrap and power-good parts are in the bill of materials."
    >
      <div className="schem overflow-x-auto">
        <svg
          viewBox="0 0 1000 380"
          role="img"
          aria-label={`${s.part} ${s.topology} application schematic`}
          className="block h-auto w-full min-w-[680px]"
        >
          <rect
            className="ic"
            x={IC.x1}
            y={IC.y1}
            width={IC.x2 - IC.x1}
            height={IC.y2 - IC.y1}
            rx={4}
          />
          <text
            className="part"
            x={(IC.x1 + IC.x2) / 2}
            y={(IC.y1 + IC.y2) / 2 + 2}
            textAnchor="middle"
          >
            {s.part.split(" ")[0]}
          </text>
          {body}
        </svg>
      </div>
    </Panel>
  );
}
