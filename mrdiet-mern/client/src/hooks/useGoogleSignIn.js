import { useState } from "react";
import { useGoogleLogin } from "@react-oauth/google";
import { toast } from "sonner";
import { api } from "@/lib/api";

const AUTH_KEY = "mrdiet_auth_user";

/**
 * "Continue with Google" for both login and sign-up. Google picks the account;
 * the server checks the token with Google and signs the person into the account
 * with that email — creating it the first time, or linking to an account they
 * already made with email + password.
 *
 * @param {object} opts
 * @param {() => string} [opts.getReferralCode]  ?ref=… code to credit on first sign-up
 * @param {(user) => void} [opts.onSignedIn]
 */
export function useGoogleSignIn({ getReferralCode, onSignedIn } = {}) {
  const [busy, setBusy] = useState(false);

  const start = useGoogleLogin({
    scope: "openid email profile",
    onSuccess: async (tokenResponse) => {
      setBusy(true);
      try {
        const data = await api.auth.googleLoginManual({
          access_token: tokenResponse.access_token,
          referral_code: getReferralCode?.() || "",
        });
        if (!data?.user) throw new Error("Google sign-in failed");
        localStorage.setItem(AUTH_KEY, JSON.stringify(data.user));
        toast.success(`Signed in as ${data.user.email}`);
        onSignedIn?.(data.user);
      } catch (error) {
        toast.error(error?.message || "Google sign-in failed. Please try again.");
      } finally {
        setBusy(false);
      }
    },
    onError: () => toast.error("Google sign-in was cancelled."),
    // popup blocked or closed before choosing an account
    onNonOAuthError: (err) => {
      if (err?.type === "popup_closed") return;
      toast.error("Couldn't open Google sign-in. Allow pop-ups for this site, or use your email below.");
    },
  });

  return { start: () => start(), busy };
}
