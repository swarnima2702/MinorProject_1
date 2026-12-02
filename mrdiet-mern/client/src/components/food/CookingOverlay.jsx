import { useEffect, useState } from "react";
import FoodIcon from "./FoodIcon";

const STEPS = [
  "Picking seasonal vegetables",
  "Balancing protein, carbs and fat",
  "Keeping your allergens out",
  "Matching your calorie target",
  "Plating up your day",
];

const FALLING = [
  { name: "tomato", left: "22%", delay: 0 },
  { name: "carrot", left: "58%", delay: 0.55 },
  { name: "leaf", left: "38%", delay: 1.1 },
  { name: "chili", left: "66%", delay: 1.65 },
  { name: "paneer", left: "30%", delay: 2.2 },
];

/** Shown while the AI writes the day's plan: ingredients drop into a bubbling kadhai. */
const CookingOverlay = () => {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setStep((s) => (s + 1) % STEPS.length), 2400);
    return () => clearInterval(t);
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/85 backdrop-blur-sm px-6"
    >
      <div className="text-center">
        <div className="relative mx-auto h-60 w-64">
          {/* back of the kadhai: curry, bubbles, ladle */}
          <svg viewBox="0 -30 200 150" className="absolute inset-x-0 bottom-0 z-0 w-full" aria-hidden="true">
            <ellipse cx="100" cy="52" rx="70" ry="15" fill="#E39A35" />
            <ellipse cx="88" cy="50" rx="40" ry="7" fill="#F0B24F" opacity="0.7" />
            <circle className="food-bubble" cx="70" cy="52" r="4" fill="#F7C873" style={{ "--delay": "0s" }} />
            <circle className="food-bubble" cx="118" cy="50" r="3" fill="#F7C873" style={{ "--delay": "0.6s" }} />
            <circle className="food-bubble" cx="96" cy="56" r="3.5" fill="#F7C873" style={{ "--delay": "1.1s" }} />
            <g className="food-stir">
              <path d="M150 -26 112 44" stroke="#8B5E34" strokeWidth="6" strokeLinecap="round" />
              <ellipse cx="110" cy="48" rx="12" ry="5" fill="#A8B0BC" />
            </g>
          </svg>

          {/* ingredients falling in */}
          <div className="absolute inset-x-0 top-0 z-[5] h-44" aria-hidden="true">
            {FALLING.map((f) => (
              <div
                key={f.name}
                className="food-into-pot absolute top-6 h-9 w-9"
                style={{ left: f.left, "--delay": `${f.delay}s` }}
              >
                <FoodIcon name={f.name} className="h-full w-full" />
              </div>
            ))}
          </div>

          {/* front of the kadhai + flame */}
          <svg viewBox="0 -30 200 150" className="absolute inset-x-0 bottom-0 z-10 w-full" aria-hidden="true">
            <g className="food-steam text-ink/30" stroke="currentColor" strokeWidth="3.5" fill="none" strokeLinecap="round">
              <path d="M78 30c-6-6 6-11 0-18s6-11 0-17" />
              <path d="M100 26c-6-6 6-11 0-18s6-11 0-17" />
              <path d="M122 30c-6-6 6-11 0-18s6-11 0-17" />
            </g>
            <path d="M30 52a70 15 0 0 0 140 0c-2 34-30 56-70 56S32 86 30 52z" fill="#3D4148" />
            <path d="M40 66c10 22 32 32 60 32" stroke="#5B6069" strokeWidth="4" fill="none" strokeLinecap="round" />
            <path d="M30 52a70 15 0 0 0 140 0" stroke="#6B7078" strokeWidth="5" fill="none" />
            <path d="M31 56c-16-6-22 4-18 10 3 5 11 4 19-1M169 56c16-6 22 4 18 10-3 5-11 4-19-1" stroke="#3D4148" strokeWidth="5" fill="none" strokeLinecap="round" />
            <g className="food-wobble">
              <path d="M78 120c-6-8 0-14 4-20 2 8 8 10 6 20z" fill="#F28C28" />
              <path d="M96 120c-7-10 0-18 5-24 2 10 9 12 7 24z" fill="#F2C82F" />
              <path d="M116 120c-6-8 0-14 4-20 2 8 8 10 6 20z" fill="#F28C28" />
            </g>
          </svg>
        </div>

        <h2 className="mt-4 text-xl font-bold text-ink">Cooking your plan</h2>
        <p key={step} className="food-fade-line mt-2 text-sm text-muted-foreground">
          {STEPS[step]}…
        </p>
        <p className="mt-4 text-xs text-muted-foreground/70">Usually ready in under a minute.</p>
      </div>
    </div>
  );
};

export default CookingOverlay;
