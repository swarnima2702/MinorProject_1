import HeroThali from "./HeroThali";

/**
 * "AI Nutrition Visualization" for the landing page: a thali under a scanning
 * line while a protein / carbs / fat ring draws around it and nutrient labels
 * pop up. Drawn in code (no image file to download, nothing to fail to load).
 */
const RING = [
  { label: "Protein", share: 28, start: 0, color: "#34D399", delay: "0s" },
  { label: "Carbs", share: 46, start: 30, color: "#FACC15", delay: "0.5s" },
  { label: "Fat", share: 20, start: 78, color: "#FB923C", delay: "1s" },
];

// colours match the ring: protein green, carbs yellow, fat orange
const CALLOUTS = [
  { x: 6, y: 64, w: 120, text: "Protein 28g", dot: "#34D399", to: [150, 152], delay: "0.8s" },
  { x: 278, y: 96, w: 112, text: "Carbs 62g", dot: "#FACC15", to: [240, 160], delay: "1.6s" },
  { x: 270, y: 298, w: 100, text: "Fat 14g", dot: "#FB923C", to: [232, 236], delay: "2.4s" },
];

const AiPlateScan = () => (
  <svg viewBox="0 0 400 500" preserveAspectRatio="xMidYMin meet" className="h-full w-full overflow-visible" aria-hidden="true">
    <defs>
      <linearGradient id="aiScanBg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#1B1A14" />
        <stop offset="1" stopColor="#0E0E0C" />
      </linearGradient>
      <radialGradient id="aiScanGlow" cx="50%" cy="38%" r="55%">
        <stop offset="0" stopColor="#FACC15" stopOpacity="0.18" />
        <stop offset="1" stopColor="#FACC15" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="aiScanBeam" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#FACC15" stopOpacity="0" />
        <stop offset="1" stopColor="#FACC15" stopOpacity="0.35" />
      </linearGradient>
      <pattern id="aiScanGrid" width="24" height="24" patternUnits="userSpaceOnUse">
        <path d="M24 0H0v24" fill="none" stroke="#FFFFFF" strokeOpacity="0.05" />
      </pattern>
    </defs>

    {/* background runs past the viewBox so wide cards are filled edge to edge */}
    <rect x="-600" y="-200" width="1600" height="900" fill="url(#aiScanBg)" />
    <rect x="-600" y="-200" width="1600" height="900" fill="url(#aiScanGrid)" />
    <rect width="400" height="500" fill="url(#aiScanGlow)" />

    {/* macro ring around the plate */}
    <circle cx="200" cy="190" r="150" fill="none" stroke="#FFFFFF" strokeOpacity="0.08" strokeWidth="10" />
    {RING.map((r) => (
      <circle
        key={r.label}
        className="ai-ring"
        cx="200"
        cy="190"
        r="150"
        fill="none"
        stroke={r.color}
        strokeWidth="10"
        strokeLinecap="round"
        pathLength="100"
        strokeDasharray={`${r.share} 100`}
        transform={`rotate(${-90 + r.start * 3.6} 200 190)`}
        style={{ "--share": r.share, "--delay": r.delay }}
      />
    ))}

    {/* scanner corners */}
    <g stroke="#FACC15" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.8">
      <path d="M78 92V70h22M322 92V70h-22M78 288v22h22M322 288v22h-22" />
    </g>

    {/* the plate */}
    <HeroThali x="84" y="74" width="232" height="232" />

    {/* scan line sweeping over the plate */}
    <g className="ai-scan-line">
      <rect x="84" y="40" width="232" height="34" fill="url(#aiScanBeam)" />
      <rect x="84" y="72" width="232" height="3" rx="1.5" fill="#FACC15" />
    </g>

    {/* nutrient labels */}
    {CALLOUTS.map((c) => (
      <g key={c.text} className="ai-callout" style={{ "--delay": c.delay }}>
        <path
          d={`M${c.x + c.w / 2} ${c.y + 30}L${c.to[0]} ${c.to[1]}`}
          stroke="#FFFFFF"
          strokeOpacity="0.35"
          strokeWidth="1.5"
          strokeDasharray="4 4"
        />
        <circle cx={c.to[0]} cy={c.to[1]} r="4" fill={c.dot} />
        <rect x={c.x} y={c.y} width={c.w} height="30" rx="15" fill="#000000" fillOpacity="0.65" stroke={c.dot} strokeOpacity="0.6" />
        <circle cx={c.x + 16} cy={c.y + 15} r="4" fill={c.dot} />
        <text x={c.x + 28} y={c.y + 20} fill="#FFFFFF" fontSize="13" fontWeight="600" fontFamily="Poppins, system-ui, sans-serif">
          {c.text}
        </text>
      </g>
    ))}

  </svg>
);

export default AiPlateScan;
