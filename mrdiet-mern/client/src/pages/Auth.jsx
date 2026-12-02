import { useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { useGoogleSignIn } from "@/hooks/useGoogleSignIn";
import GoogleButton from "@/components/GoogleButton";
import FloatingFood from "@/components/food/FloatingFood";
import { AUTH_FOOD } from "@/components/food/foodPresets";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Navbar from "@/components/Navbar";

const AuthPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [authMode, setAuthMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // After auth, always land on dashboard — user starts with the Free Day 1 CTA there.
  const from = "/dashboard";

  // Google = the quickest way in: same email → same account, new email → new account.
  const google = useGoogleSignIn({
    getReferralCode: () => new URLSearchParams(location.search).get("ref") || "",
    onSignedIn: () => navigate(from, { replace: true }),
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      let data;
      if (authMode === "signup") {
        if (!name) {
          toast.error("Name is required");
          setIsLoading(false);
          return;
        }
        const queryParams = new URLSearchParams(location.search);
        const referralCode = queryParams.get("ref") || "";
        data = await api.auth.signup(email, password, name, referralCode);
        toast.success("Account created successfully!");
      } else {
        data = await api.auth.login(email, password);
        toast.success("Logged in successfully!");
      }

      if (data.user) {
        localStorage.setItem("mrdiet_auth_user", JSON.stringify(data.user));
        navigate(from, { replace: true });
      }
    } catch (error) {
      toast.error(error?.message || "Authentication failed");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-background overflow-hidden">
      <Navbar />
      <FloatingFood items={AUTH_FOOD} />
      <div className="container relative z-10 mx-auto px-6 min-h-screen flex items-center justify-center pt-24 pb-10">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CardTitle className="text-2xl font-bold">
              {authMode === "login" ? "Welcome Back" : "Create Account"}
            </CardTitle>
            <CardDescription>
              {authMode === "login"
                ? "Login to access your diet plan"
                : "Join us to start your journey"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs
              value={authMode}
              onValueChange={(v) => setAuthMode(v)}
              className="w-full mb-6"
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="login">Login</TabsTrigger>
                <TabsTrigger value="signup">Sign Up</TabsTrigger>
              </TabsList>
            </Tabs>

            <GoogleButton
              onClick={google.start}
              busy={google.busy}
              label={authMode === "login" ? "Continue with Google" : "Sign up with Google"}
            />
            <p className="mt-2 text-center text-[11px] text-muted-foreground">
              Uses your Gmail address — no password to remember. Already signed up
              with the same email? You'll land in that account.
            </p>

            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-card px-2 text-muted-foreground">
                  or use your email
                </span>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {authMode === "signup" && (
                <div className="space-y-2">
                  <Label htmlFor="name">Full Name</Label>
                  <Input
                    id="name"
                    placeholder="John Doe"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="john@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={6}
                    className="pr-10"
                  />

                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
              <Button
                className="w-full"
                type="submit"
                disabled={isLoading}
                variant="luxury"
              >
                {isLoading
                  ? "Processing..."
                  : authMode === "login"
                    ? "Login"
                    : "Create Account"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default AuthPage;
