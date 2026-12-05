export { placements, tiers } from "./venue-geometry";
export function VenueStage() {
  return (
    <>
      <rect
        x="58"
        y="12"
        width="1084"
        height="735"
        rx="30"
        fill="#162333"
        stroke="#34455b"
      />
      <text x="600" y="755" textAnchor="middle" fill="#8b9eb5" fontSize="11">
        QSNCC · EXHIBITION HALL 1–2
      </text>
      <rect
        x="515"
        y="30"
        width="170"
        height="83"
        rx="8"
        fill="#243447"
        stroke="#66768a"
        strokeDasharray="5 4"
      />
      <text
        x="600"
        y="67"
        textAnchor="middle"
        fill="#c8d3e0"
        fontSize="19"
        fontWeight="600"
      >
        FOH
      </text>
      <text x="600" y="88" textAnchor="middle" fill="#8b9eb5" fontSize="11">
        CONTROL
      </text>
      <path
        d="M315 132H885 M315 630H885"
        stroke="#41546a"
        strokeDasharray="4 8"
      />
      <rect x="188" y="349" width="824" height="62" rx="9" fill="#e2e7ed" />
      <text
        x="600"
        y="387"
        textAnchor="middle"
        fill="#233348"
        fontSize="23"
        fontWeight="700"
        letterSpacing="5"
      >
        RUNWAY STAGE
      </text>
      {[78, 1010].map((x) => (
        <g key={x}>
          <rect
            x={x}
            y="307"
            width="112"
            height="146"
            rx="12"
            fill="#d7dee6"
            stroke="#f3f6fa"
          />
          <text
            x={x + 56}
            y="385"
            textAnchor="middle"
            fill="#233348"
            fontSize="18"
            fontWeight="700"
          >
            STAGE
          </text>
        </g>
      ))}
      {[64, 1128].map((x) => (
        <g key={x}>
          <rect x={x} y="303" width="8" height="154" rx="3" fill="#9cb3cb" />
          <text
            transform={`translate(${x < 500 ? x - 9 : x + 23} 380) rotate(-90)`}
            textAnchor="middle"
            fill="#9cb3cb"
            fontSize="12"
            letterSpacing="2"
          >
            SCREEN
          </text>
        </g>
      ))}
    </>
  );
}
