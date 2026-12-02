import { useEffect, useState } from "react";
import { useLogoUrl } from "@/hooks/useLogoUrl";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { api, getLogoUrl } from "@/lib/api";
import UserSidebar from "@/components/UserSidebar";
import FoodLoader from "@/components/food/FoodLoader";
import { load } from "@cashfreepayments/cashfree-js";

const Checkout = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const planParam = searchParams.get("plan") || "weekly";

  const settings = JSON.parse(
    window.localStorage.getItem("app_public_settings") || "{}",
  );
  const logoUrl = useLogoUrl(settings);

  const planMap = {
    daily: {
      name: "Daily",
      price: Number(settings.priceDaily) || 99,
      original: Number(settings.originalPriceDaily) || 199,
      days: 1,
    },
    weekly: {
      name: "Weekly",
      price: Number(settings.priceWeekly) || 599,
      original: Number(settings.originalPriceWeekly) || 1399,
      days: 7,
    },
    monthly: {
      name: "Monthly",
      price: Number(settings.priceMonthly) || 1999,
      original: Number(settings.originalPriceMonthly) || 5999,
      days: 30,
    },
  };
  const plan = planMap[planParam] || planMap.weekly;

  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [paying, setPaying] = useState(false);
  const [preview, setPreview] = useState(null); // upgrade/renew/downgrade preview
  const [previewLoading, setPreviewLoading] = useState(true);

  const credit = Number(preview?.credit) || 0;
  const subtotal = plan.price;
  const finalAmount = Math.max(
    0,
    Math.round((subtotal - credit) * 100) / 100,
  );
  const isBlocked = preview?.mode === "downgrade";

  useEffect(() => {
    const stored = localStorage.getItem("mrdiet_auth_user");
    if (!stored) {
      navigate("/auth?plan=" + planParam);
      return;
    }
    const u = JSON.parse(stored);
    setUser(u);
    // Profile is optional for checkout — user can pay first, fill metrics later from dashboard.
    // We just load whatever exists (might have null id if never filled).
    api.profiles
      .getByUserId(u.id)
      .then((p) => {
        setProfile(p || null);
      })
      .catch(() => setProfile(null));
    api.subscriptions
      .previewChange(String(u.id), planParam)
      .then((res) => setPreview(res))
      .catch(() =>
        setPreview({ mode: "new", final_amount: plan.price, credit: 0 }),
      )
      .finally(() => setPreviewLoading(false));
    // eslint-disable-next-line
  }, []);

  const loadRazorpayScript = () =>
    new Promise((resolve) => {
      if (window.Razorpay) return resolve(true);
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.body.appendChild(s);
    });

  const handlePay = async () => {
    if (!user?.id) return;
    if (isBlocked) {
      toast.error(preview?.message || "Plan change not allowed");
      return;
    }
    setPaying(true);
    try {
      // Ensure a profile row exists. If user hasn't filled health metrics yet,
      // create a minimal placeholder so subscription.profile_id is valid.
      // User can complete metrics from /dashboard → /health-metrics later.
      let activeProfile = profile;
      if (!activeProfile || !activeProfile.id) {
        const created = await api.profiles.create({
          user_id: user.id,
          name: user.name || "User",
          email: user.email || "",
          age: 0,
          gender: "",
          height: 0,
          weight: 0,
          goal: "",
          activity_level: "",
          dietary_restrictions: [],
          allergies: "",
          meal_preference: "",
          extended_data: {},
        });
        // Re-fetch to get the row id
        activeProfile = await api.profiles.getByUserId(user.id);
        if (!activeProfile?.id && created?.id)
          activeProfile = { ...activeProfile, id: created.id };
        setProfile(activeProfile);
      }
      const cfg = JSON.parse(
        window.localStorage.getItem("app_public_settings") || "{}",
      );
      const gateway =
        cfg.enable_test_payments === "1"
          ? "test"
          : cfg.enable_razorpay === "1"
            ? "razorpay"
            : "cashfree";

      // For RENEW: extend from current end_date. For UPGRADE/NEW: from today.
      let startBase = new Date();
      if (preview?.mode === "renew" && preview?.current_end) {
        const currentEnd = new Date(preview.current_end);
        if (currentEnd > startBase) startBase = currentEnd;
      }
      const endDate = new Date(startBase);
      endDate.setDate(endDate.getDate() + plan.days);

      const replacesId =
        preview?.mode === "upgrade" ? preview?.current_sub_id : null;

      const subscription = await api.subscriptions.create({
        user_id: user.id,
        profile_id: activeProfile.id,
        plan_type: planParam,
        plan_days: plan.days,
        end_date: endDate.toISOString().split("T")[0],
        amount: finalAmount,
        payment_method: gateway,
        payment_status: finalAmount === 0 ? "completed" : "pending",
        replaces_subscription_id: replacesId,
      });

      const dayPlanEntries = [];
      for (let i = 1; i <= plan.days; i++) {
        const pd = new Date();
        pd.setDate(pd.getDate() + i - 1);
        dayPlanEntries.push({
          subscription_id: subscription.id,
          day_number: i,
          plan_date: pd.toISOString().split("T")[0],
          is_unlocked: false,
          user_name: user.name || activeProfile.name,
        });
      }
      await api.dietPlans.createBatch(dayPlanEntries);

      // FREE checkout (₹0 due — upgrade credit covered everything)
      if (finalAmount === 0) {
        toast.success("Plan activated — no payment needed!");
        window.location.href = "/dashboard";
        return;
      }

      localStorage.setItem(
        "mrdiet_pending_payment",
        JSON.stringify({
          selectedPlan: planParam,
          currentUser: user,
          profileId: activeProfile.id,
          subscriptionId: subscription.id,
          gateway,
        }),
      );

      const phone = activeProfile.extended_data?.phone || "9999999999";
      const orderData = await api.payment.createOrder(
        finalAmount,
        { ...user, phone },
        gateway,
        { plan_type: planParam },
      );

      if (orderData?.gateway === "test") {
        navigate(
          `/pay/test?order_id=${encodeURIComponent(orderData.order_id)}&amount=${orderData.amount}&plan=${planParam}`,
        );
        return;
      }

      if (gateway === "razorpay") {
        if (!orderData?.order_id || !orderData?.key_id) {
          throw new Error(orderData?.error || "Razorpay order failed");
        }
        const ok = await loadRazorpayScript();
        if (!ok) throw new Error("Could not load Razorpay");

        const rzp = new window.Razorpay({
          key: orderData.key_id,
          order_id: orderData.order_id,
          amount: orderData.amount,
          currency: orderData.currency || "INR",
          name: cfg.brand_name || "MRDiet",
          description: `${plan.name} Plan`,
          prefill: orderData.prefill || {
            name: user?.name,
            email: user?.email,
            contact: phone,
          },
          theme: { color: "#d4af37" },
          handler: async (response) => {
            try {
              const verify = await api.payment.verifyRazorpay({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              });
              if (verify.order_status === "PAID") {
                toast.success("Payment successful!");
                window.location.href = `/dashboard?order_id=${response.razorpay_order_id}&gateway=razorpay`;
              } else {
                toast.error("Payment verification failed");
                setPaying(false);
              }
            } catch (e) {
              toast.error(e?.message || "Verification error");
              setPaying(false);
            }
          },
          modal: {
            ondismiss: () => {
              toast.info("Payment cancelled");
              setPaying(false);
            },
          },
        });
        rzp.on("payment.failed", (resp) => {
          toast.error(resp?.error?.description || "Payment failed");
          setPaying(false);
        });
        rzp.open();
        return;
      }

      // Cashfree — use mode returned by backend (auto-detects TEST keys → sandbox)
      const cashfree = await load({ mode: orderData.cf_mode || "production" });
      if (orderData.payment_session_id) {
        toast.info("Redirecting to Secure Payment...");
        cashfree.checkout({
          paymentSessionId: orderData.payment_session_id,
          redirectTarget: "_self",
        });
      } else {
        throw new Error("Failed to initiate payment gateway");
      }
    } catch (e) {
      console.error("Checkout error:", e);
      toast.error(e?.message || "Payment initiation failed");
      setPaying(false);
    }
  };

  const handleSignOut = () => {
    localStorage.removeItem("mrdiet_auth_user");
    window.location.href = "/auth";
  };

  if (!user) return <FoodLoader label="Loading checkout…" />;

  return (
    <div className="min-h-screen bg-surface-deep text-foreground flex">
      <UserSidebar logoUrl={logoUrl} onSignOut={handleSignOut} />
      <main className="flex-1 min-h-screen overflow-y-auto overflow-x-hidden px-3 sm:px-4 md:px-8 py-6 md:py-10 pt-20 sm:pt-24 lg:pt-10">
        <div className="max-w-2xl mx-auto">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate("/pricing")}
            className="mb-4 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4 mr-2" /> Back to plans
          </Button>

          <Card variant="luxury">
            <CardHeader>
              <CardTitle className="text-2xl">Checkout</CardTitle>
              <p className="text-xs text-muted-foreground">
                Review your order and pay securely.
              </p>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Plan summary */}
              <div className="rounded-xl border border-gold/20 bg-gold/5 p-5 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-gold mb-1">
                    {plan.name} Plan
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {plan.days} day{plan.days > 1 ? "s" : ""} access
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-xs text-muted-foreground line-through mr-2">
                    ₹{plan.original}
                  </span>
                  <span className="text-2xl font-black text-ink">
                    ₹{plan.price}
                  </span>
                </div>
              </div>

              {/* Upgrade / renew / downgrade banner */}
              {!previewLoading && preview && preview.mode !== "new" && (
                <div
                  className={`rounded-xl border p-4 text-xs leading-relaxed ${
                    preview.mode === "upgrade"
                      ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300"
                      : preview.mode === "renew"
                        ? "border-blue-500/30 bg-blue-500/5 text-blue-700 dark:text-blue-300"
                        : "border-red-500/30 bg-red-500/5 text-red-700 dark:text-red-300"
                  }`}
                >
                  <p className="font-bold uppercase text-[10px] tracking-[0.2em] mb-1">
                    {preview.mode === "upgrade"
                      ? "Upgrade"
                      : preview.mode === "renew"
                        ? "Renewal"
                        : "Not allowed"}
                  </p>
                  <p>{preview.message}</p>
                </div>
              )}

              {/* Totals */}
              <div className="bg-secondary/30 rounded-xl p-5 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span>₹{subtotal}</span>
                </div>
                {credit > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">
                      Loyalty credit (upgrade)
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400">−₹{credit}</span>
                  </div>
                )}
                <div className="border-t border-border pt-3 mt-3 flex justify-between font-bold text-lg">
                  <span>Total</span>
                  <span className="gold-text text-gold">₹{finalAmount}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <Lock className="h-3.5 w-3.5" />
                <span>Secured by PCI-DSS compliant payment gateways</span>
              </div>

              <Button
                variant="luxury"
                onClick={handlePay}
                disabled={paying || isBlocked || previewLoading}
                className="w-full h-12 rounded-xl font-black text-xs uppercase tracking-[0.2em]"
              >
                {paying
                  ? "Processing…"
                  : isBlocked
                    ? "Plan change blocked"
                    : finalAmount === 0
                      ? "Activate Plan (₹0)"
                      : `Pay ₹${finalAmount}`}
              </Button>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
};

export default Checkout;
