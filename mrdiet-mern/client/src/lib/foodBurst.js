import { FOOD, FOOD_NAMES } from "@/components/food/foodArt";

/**
 * Celebration: food pieces burst out and tumble down (plan ready, payment done).
 * Skipped for visitors who ask their device to reduce motion.
 */
export function foodBurst({ x, y, count = 28 } = {}) {
  if (typeof window === "undefined" || !document.body) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

  const originX = x ?? window.innerWidth / 2;
  const originY = y ?? window.innerHeight * 0.4;
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: "2147483000", overflow: "hidden" });
  document.body.appendChild(layer);

  let finished = 0;
  const cleanup = () => layer.remove();
  for (let i = 0; i < count; i++) {
    const piece = document.createElement("div");
    const size = 24 + Math.random() * 24;
    piece.innerHTML = FOOD[FOOD_NAMES[i % FOOD_NAMES.length]]; // fixed SVG strings from foodArt.js
    Object.assign(piece.style, {
      position: "absolute",
      left: `${originX - size / 2}px`,
      top: `${originY - size / 2}px`,
      width: `${size}px`,
      height: `${size}px`,
    });
    const svg = piece.firstElementChild;
    if (svg) Object.assign(svg.style, { width: "100%", height: "100%" });
    layer.appendChild(piece);

    const angle = Math.random() * Math.PI * 2;
    const distance = 110 + Math.random() * 230;
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance * 0.75 - 140;
    const spin = (Math.random() * 2 - 1) * 540;
    const animation = piece.animate(
      [
        { transform: "translate(0, 0) rotate(0deg) scale(0.3)", opacity: 0 },
        { transform: `translate(${dx * 0.6}px, ${dy * 0.6}px) rotate(${spin * 0.4}deg) scale(1)`, opacity: 1, offset: 0.28 },
        { transform: `translate(${dx}px, ${dy + 300}px) rotate(${spin}deg) scale(0.9)`, opacity: 0 },
      ],
      { duration: 1700 + Math.random() * 900, delay: Math.random() * 120, easing: "cubic-bezier(0.2, 0.6, 0.4, 1)", fill: "forwards" },
    );
    animation.onfinish = () => {
      finished += 1;
      if (finished === count) cleanup();
    };
  }
  setTimeout(cleanup, 4000); // in case an animation never reports back
}
