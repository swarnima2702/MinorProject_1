import { FOOD } from "./foodArt";

/** <FoodIcon name="tomato" className="h-8 w-8" /> — decorative, hidden from screen readers. */
const FoodIcon = ({ name, className = "", style }) => (
  <span
    aria-hidden="true"
    className={`inline-block [&>svg]:h-full [&>svg]:w-full ${className}`}
    style={style}
    // FOOD holds fixed SVG strings from this codebase (no user input)
    dangerouslySetInnerHTML={{ __html: FOOD[name] ?? "" }}
  />
);

export default FoodIcon;
