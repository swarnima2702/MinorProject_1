import FoodIcon from "./FoodIcon";
import { HERO_FOOD } from "./foodPresets";

/** Ingredients drifting slowly around a section. Decorative; sits behind the content. */
const FloatingFood = ({ items = HERO_FOOD, className = "" }) => (
  <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
    {items.map((f, i) => (
      <div
        key={`${f.name}-${i}`}
        className={`absolute food-float drop-shadow-[0_6px_10px_rgba(0,0,0,0.18)] ${f.hideSm ? "hidden md:block" : ""}`}
        style={{
          top: f.top,
          left: f.left,
          right: f.right,
          width: f.size,
          height: f.size,
          "--dur": `${f.dur}s`,
          "--delay": `${-f.delay}s`, // negative delay: already mid-float on load
          "--rot": `${f.rot}deg`,
          "--dx": `${i % 2 ? -8 : 8}px`,
        }}
      >
        <FoodIcon name={f.name} className="h-full w-full" />
      </div>
    ))}
  </div>
);

export default FloatingFood;
