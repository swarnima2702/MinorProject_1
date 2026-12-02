import FoodIcon from "./FoodIcon";

/** A slow strip of dishes the AI plans every day. Pauses on hover. */
const DISHES = [
  ["dal", "Palak dal"],
  ["roti", "Jowar roti"],
  ["paneer", "Paneer bhurji"],
  ["lemon", "Nimbu pani"],
  ["brinjal", "Baingan bharta"],
  ["broccoli", "Veg poriyal"],
  ["tomato", "Tomato rasam"],
  ["carrot", "Gajar kosambari"],
  ["chili", "Masala sprouts"],
  ["leaf", "Pudina chaas"],
  ["banana", "Banana oats"],
  ["apple", "Apple chaat"],
];

const Row = ({ hidden }) => (
  <ul className="flex shrink-0 items-center gap-10 pr-10" aria-hidden={hidden || undefined}>
    {DISHES.map(([icon, name]) => (
      <li key={name} className="flex items-center gap-3 whitespace-nowrap">
        <FoodIcon name={icon} className="h-9 w-9" />
        <span className="text-sm font-semibold text-ink/80">{name}</span>
      </li>
    ))}
  </ul>
);

const FoodMarquee = () => (
  <section
    aria-label="Dishes from our meal plans"
    className="food-marquee relative overflow-hidden border-y border-ink/10 bg-surface py-5"
  >
    <div className="food-marquee-track flex w-max">
      <Row />
      <Row hidden />
    </div>
    {/* soft fade at both edges */}
    <div className="pointer-events-none absolute inset-y-0 left-0 w-16 bg-gradient-to-r from-surface to-transparent" />
    <div className="pointer-events-none absolute inset-y-0 right-0 w-16 bg-gradient-to-l from-surface to-transparent" />
  </section>
);

export default FoodMarquee;
