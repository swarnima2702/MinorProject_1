import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, Loader2, MousePointerClick } from "lucide-react";
import { api } from "@/lib/api";
import { foodBurst } from "@/lib/foodBurst";

const PLAN_NAMES = { daily: "Daily plan", weekly: "Weekly plan", monthly: "Monthly plan" };

/**
 * Test checkout for demos: click or tap anywhere (or press Enter) and the
 * payment goes through. It only works while an admin has "Test payments"
 * switched on — the server checks that before activating anything — and it
 * says clearly that no real money is involved.
 */
const TestPayment = () => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const orderId = params.get("order_id") || "";
  const amount = Number(params.get("amount")) || 0;
  const plan = PLAN_NAMES[params.get("plan")] || "Your plan";

  const [state, setState] = useState("ready"); // ready | paying | paid | failed
  const [error, setError] = useState("");
  const surface = useRef(null);

  useEffect(() => {
    surface.current?.focus();
  }, []);

  const pay = async () => {
    if (!orderId || state === "paying" || state === "paid") return;
    setState("paying");
    setError("");
    try {
      const r = await api.payment.verifyTest(orderId);
      if (r?.order_status !== "PAID") throw new Error(r?.error || "Payment didn't go through");
      setState("paid");
      foodBurst();
      setTimeout(() => navigate(`/dashboard?order_id=${encodeURIComponent(orderId)}&gateway=test`, { replace: true }), 1600);
    } catch (e) {
      setState("failed");
      setError(e?.message || "Payment didn't go through");
    }
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pay();
    }
  };

  if (!orderId) {
    return (
      <main className="min-h-screen bg-surface-deep flex items-center justify-center p-6 text-center">
        <div>
          <p className="text-ink font-semibold mb-2">No payment to confirm</p>
          <button className="text-gold underline" onClick={() => navigate("/pricing")}>
            Choose a plan
          </button>
        </div>
      </main>
    );
  }

  return (
    <main
      ref={surface}
      role="button"
      tabIndex={0}
      aria-label={`Test payment of ₹${amount} for ${plan}. Click or press Enter anywhere to pay.`}
      onClick={pay}
      onKeyDown={onKeyDown}
      className={`relative min-h-screen bg-surface-deep text-foreground flex items-center justify-center p-6 select-none outline-none ${
        state === "ready" || state === "failed" ? "cursor-pointer" : "cursor-default"
      }`}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          navigate(-1);
        }}
        disabled={state === "paying" || state === "paid"}
        className="absolute left-4 top-4 sm:left-8 sm:top-8 flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:text-ink hover:bg-ink/5 disabled:opacity-40"
      >
        <ArrowLeft className="h-4 w-4" /> Cancel
      </button>

      <div className="w-full max-w-sm text-center">
        <span className="inline-block rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
          Test payment, no real money
        </span>

        <p className="mt-8 text-sm text-muted-foreground">{plan}</p>
        <p className="mt-1 text-5xl font-black text-ink tracking-tight">₹{amount}</p>

        <div className="relative mx-auto my-12 flex h-40 w-40 items-center justify-center">
          {state === "ready" && (
            <>
              <span className="absolute inset-0 rounded-full bg-gold/20 animate-ping" />
              <span className="absolute inset-4 rounded-full bg-gold/25" />
            </>
          )}
          <span
            className={`relative flex h-24 w-24 items-center justify-center rounded-full shadow-lg transition-colors duration-300 ${
              state === "paid" ? "bg-emerald-500" : state === "failed" ? "bg-red-500" : "bg-gold"
            }`}
          >
            {state === "paying" ? (
              <Loader2 className="h-10 w-10 animate-spin text-black" />
            ) : state === "paid" ? (
              <Check className="h-12 w-12 text-white" strokeWidth={3} />
            ) : (
              <MousePointerClick className="h-10 w-10 text-black" />
            )}
          </span>
        </div>

        <p className="text-lg font-bold text-ink" aria-live="polite">
          {state === "ready" && "Tap anywhere to pay"}
          {state === "paying" && "Confirming payment…"}
          {state === "paid" && "Payment successful"}
          {state === "failed" && "Payment didn't go through"}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {state === "ready" && "Click, tap or press Enter anywhere on this page."}
          {state === "paying" && "Hold on a second."}
          {state === "paid" && "Taking you to your dashboard."}
          {state === "failed" && `${error}. Tap anywhere to try again.`}
        </p>
      </div>
    </main>
  );
};

export default TestPayment;
