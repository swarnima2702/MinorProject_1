import { useId } from "react";

/**
 * A steel thali that fills itself on page load — katoris of dal and sabzi,
 * roti, rice, salad — then the dal keeps steaming. Decorative.
 */
const Drop = ({ x, y, delay, children }) => (
  <g transform={`translate(${x} ${y})`}>
    <g className="food-drop" style={{ "--delay": `${delay}s` }}>
      {children}
    </g>
  </g>
);

const Katori = ({ r, fill, steel, children }) => (
  <>
    <circle r={r + 6} fill={`url(#${steel})`} stroke="#97A0AD" strokeWidth="1.5" />
    <circle r={r} fill={fill} />
    {children}
  </>
);

const HeroThali = ({ className = "", ...svgProps }) => {
  // unique gradient ids, so two thalis on one page don't share them
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const steel = `thaliSteel${uid}`;
  const well = `thaliWell${uid}`;
  return (
  <svg
    viewBox="0 0 240 240"
    className={`overflow-visible drop-shadow-[0_18px_30px_rgba(0,0,0,0.28)] ${className}`}
    aria-hidden="true"
    {...svgProps}
  >
    <defs>
      <radialGradient id={steel} cx="38%" cy="32%" r="75%">
        <stop offset="0" stopColor="#FAFBFC" />
        <stop offset="0.55" stopColor="#D5DAE1" />
        <stop offset="1" stopColor="#9CA5B2" />
      </radialGradient>
      <radialGradient id={well} cx="45%" cy="40%" r="70%">
        <stop offset="0" stopColor="#F1F3F6" />
        <stop offset="1" stopColor="#C5CCD5" />
      </radialGradient>
    </defs>

    {/* plate */}
    <g className="plate-in">
      <circle cx="120" cy="120" r="116" fill={`url(#${steel})`} stroke="#8E97A4" strokeWidth="2" />
      <circle cx="120" cy="120" r="98" fill={`url(#${well})`} />
      <circle cx="120" cy="120" r="107" fill="none" stroke="#FFFFFF" strokeOpacity="0.55" strokeWidth="1.5" />
    </g>

    {/* dal katori + steam */}
    <Drop x={72} y={70} delay={0.55}>
      <Katori r={24} fill="#F2B63D" steel={steel}>
        <g fill="#8A4F1C">
          <circle cx="-7" cy="-3" r="2" />
          <circle cx="5" cy="4" r="1.8" />
          <circle cx="8" cy="-7" r="1.6" />
        </g>
        <path d="M-2 -10l4 -3 2 4z M-10 6l3 -3 2 3z" fill="#3E9B4F" />
      </Katori>
    </Drop>
    <g className="food-steam text-ink/35" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round">
      <path d="M62 38c-6-6 6-11 0-18s6-11 0-17" />
      <path d="M74 36c-6-6 6-11 0-18s6-11 0-17" />
      <path d="M86 38c-6-6 6-11 0-18s6-11 0-17" />
    </g>

    {/* sabzi katori */}
    <Drop x={152} y={58} delay={0.8}>
      <Katori r={22} fill="#7DB343" steel={steel}>
        <g fill="#4E8A2A">
          <rect x="-12" y="-6" width="7" height="5" rx="1.5" />
          <rect x="3" y="-12" width="6" height="5" rx="1.5" />
          <rect x="5" y="4" width="7" height="5" rx="1.5" />
        </g>
        <g fill="#F28C28">
          <circle cx="-4" cy="8" r="3" />
          <circle cx="10" cy="-3" r="2.5" />
        </g>
      </Katori>
    </Drop>

    {/* rice */}
    <Drop x={196} y={122} delay={1.05}>
      <ellipse rx="25" ry="19" fill="#FBFBF6" stroke="#E6E3D6" strokeWidth="1.5" />
      <g fill="#E3E0D2">
        <ellipse cx="-9" cy="-5" rx="3" ry="1.3" />
        <ellipse cx="5" cy="-9" rx="3" ry="1.3" transform="rotate(30 5 -9)" />
        <ellipse cx="9" cy="4" rx="3" ry="1.3" transform="rotate(-20 9 4)" />
        <ellipse cx="-4" cy="7" rx="3" ry="1.3" />
      </g>
      <path d="M-4 -14l3 -4 2 4z" fill="#3E9B4F" />
    </Drop>

    {/* rotis */}
    <Drop x={118} y={124} delay={1.3}>
      <circle cx="-6" cy="4" r="30" fill="#E3B676" stroke="#C99A5B" strokeWidth="1.5" />
      <circle r="30" fill="#EBC58E" stroke="#D4A464" strokeWidth="1.5" />
      <g fill="#B57C3C" opacity="0.5">
        <ellipse cx="-11" cy="-8" rx="5" ry="3" />
        <ellipse cx="10" cy="-12" rx="4" ry="2.4" />
        <ellipse cx="8" cy="10" rx="5.5" ry="3" />
        <circle cx="-8" cy="12" r="2" />
      </g>
    </Drop>

    {/* salad: cucumber + tomato slices */}
    <Drop x={46} y={130} delay={1.55}>
      <circle cx="-6" cy="-6" r="12" fill="#5FA444" />
      <circle cx="-6" cy="-6" r="9" fill="#DDEFC6" />
      <circle cx="10" cy="8" r="11" fill="#E5483B" />
      <circle cx="10" cy="8" r="7.5" fill="#F27A6E" />
      <circle cx="-4" cy="14" r="9" fill="#5FA444" />
      <circle cx="-4" cy="14" r="6.5" fill="#DDEFC6" />
    </Drop>

    {/* lemon wedge + chilli */}
    <Drop x={112} y={36} delay={1.75}>
      <path d="M-14 4a14 14 0 0 1 28 0z" fill="#F2C82F" />
      <path d="M-10 4a10 10 0 0 1 20 0z" fill="#FBE58A" />
    </Drop>
    <Drop x={200} y={78} delay={1.9}>
      <path d="M-12 -8c10 1 18 7 20 20-5-7-12-11-20-14-3-1-3-6 0-6z" fill="#D93A2B" />
      <path d="M-12 -7c-1-4 1-6 4-8" stroke="#3E9B4F" strokeWidth="2.5" fill="none" strokeLinecap="round" />
    </Drop>
  </svg>
  );
};

export default HeroThali;
