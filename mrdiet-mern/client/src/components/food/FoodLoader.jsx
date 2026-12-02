import FoodIcon from "./FoodIcon";

/** Page-loading state: a tomato, a roti and a lemon hopping in turn. */
const FoodLoader = ({ label = "Loading…", fullScreen = true }) => (
  <div
    role="status"
    className={`${fullScreen ? "min-h-screen" : "py-16"} bg-surface-deep flex items-center justify-center`}
  >
    <div className="text-center">
      <div className="food-hop mb-6 flex items-end justify-center gap-4">
        <FoodIcon name="tomato" className="h-11 w-11" />
        <FoodIcon name="roti" className="h-12 w-12" />
        <FoodIcon name="lemon" className="h-10 w-10" />
      </div>
      <p className="text-sm text-muted-foreground">{label}</p>
    </div>
  </div>
);

export default FoodLoader;
