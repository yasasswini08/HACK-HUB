import { useEffect, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { authApi } from "@/api/auth";

// Guard against React StrictMode double-invoking the one-time OAuth nonce exchange in dev
const inFlightOAuthExchanges = new Map<string, Promise<any>>();

export function GithubOAuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Verifying your GitHub identity with HackHub AI...");

  useEffect(() => {
    const code = searchParams.get("code");
    const state = searchParams.get("state");
    const githubOAuth = searchParams.get("githubOAuth");
    const error = searchParams.get("error");
    const errorDescription = searchParams.get("error_description");
    const ticket = searchParams.get("ticket");
    const username = searchParams.get("username");
    const id = searchParams.get("id");
    const avatarUrl = searchParams.get("avatarUrl");

    if (error || githubOAuth === "error") {
      setStatus("error");
      setMessage(errorDescription || searchParams.get("message") || `GitHub authorization failed (${error || "verification_failed"}).`);
      if (window.opener) {
        window.opener.postMessage(
          { type: "GITHUB_OAUTH_ERROR", message: errorDescription || error || "verification_failed" },
          window.location.origin
        );
        setTimeout(() => window.close(), 2500);
      }
      return;
    }

    if (githubOAuth === "connected") {
      setStatus("success");
      setMessage(
        username
          ? `Successfully connected GitHub repository access for @${username}!`
          : "GitHub private repository access connected successfully!"
      );
      if (window.opener) {
        window.opener.postMessage(
          {
            type: "GITHUB_REPO_OAUTH_CONNECTED",
            username: username || "",
            hasRepoAccessToken: searchParams.get("hasRepoAccessToken") === "true",
          },
          window.location.origin
        );
        setTimeout(() => window.close(), 1200);
      } else {
        setTimeout(() => navigate("/student/hackathons", { replace: true }), 1500);
      }
      return;
    }

    // Direct redirect from backend callback containing signed verification ticket
    if (ticket && username) {
      const githubUser = {
        id: id || "",
        username,
        avatarUrl: avatarUrl || "",
        profileUrl: `https://github.com/${username}`,
        verified: true,
      };

      setStatus("success");
      setMessage(`Successfully verified @${username}!`);
      if (window.opener) {
        window.opener.postMessage(
          {
            type: "GITHUB_OAUTH_SUCCESS",
            ticket,
            githubUser,
          },
          window.location.origin
        );
        setTimeout(() => window.close(), 1200);
      } else {
        sessionStorage.setItem("github_verification_ticket", ticket);
        sessionStorage.setItem("github_verified_user", JSON.stringify(githubUser));
        setTimeout(() => navigate("/register"), 1500);
      }
      return;
    }

    if (!code || !state) {
      setStatus("error");
      setMessage("Missing authorization code or state token. Please retry authorization.");
      return;
    }

    const cacheKey = `${code}:${state}`;
    let exchangePromise = inFlightOAuthExchanges.get(cacheKey);
    if (!exchangePromise) {
      exchangePromise = authApi.handleGithubCallback(code, state);
      inFlightOAuthExchanges.set(cacheKey, exchangePromise);
    }

    exchangePromise
      .then((res) => {
        setStatus("success");
        setMessage(`Successfully verified @${res.githubUser.username}!`);
        if (window.opener) {
          window.opener.postMessage(
            {
              type: "GITHUB_OAUTH_SUCCESS",
              ticket: res.verificationTicket,
              githubUser: res.githubUser,
            },
            window.location.origin
          );
          setTimeout(() => window.close(), 1200);
        } else {
          // Fallback if not opened in popup: save ticket in sessionStorage and navigate back
          sessionStorage.setItem("github_verification_ticket", res.verificationTicket);
          sessionStorage.setItem("github_verified_user", JSON.stringify(res.githubUser));
          setTimeout(() => navigate("/register"), 1500);
        }
      })
      .catch((err) => {
        setStatus("error");
        const msg = err instanceof Error ? err.message : "GitHub verification failed";
        setMessage(msg);
        if (window.opener) {
          window.opener.postMessage(
            { type: "GITHUB_OAUTH_ERROR", message: msg },
            window.location.origin
          );
        }
      });
  }, [searchParams, navigate]);

  return (
    <div className="min-h-screen bg-[var(--hackhub-cream)] flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border-3 border-[var(--hackhub-ink)] rounded-[24px] p-8 text-center shadow-[0_8px_0_var(--hackhub-ink)] space-y-4">
        {status === "loading" && (
          <>
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-100 text-[var(--hackhub-orange)]">
              <Loader2 className="h-7 w-7 animate-spin" />
            </div>
            <h2 className="text-xl font-bold font-[var(--font-display)] text-[var(--hackhub-ink)]">
              Verifying GitHub Identity
            </h2>
            <p className="text-sm text-[var(--hackhub-ink)]/70">{message}</p>
          </>
        )}

        {status === "success" && (
          <>
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h2 className="text-xl font-bold font-[var(--font-display)] text-[var(--hackhub-ink)]">
              Verification Successful
            </h2>
            <p className="text-sm text-emerald-800 font-medium">{message}</p>
            <p className="text-xs text-[var(--hackhub-ink)]/50">Closing window...</p>
          </>
        )}

        {status === "error" && (
          <>
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-100 text-red-600">
              <AlertCircle className="h-7 w-7" />
            </div>
            <h2 className="text-xl font-bold font-[var(--font-display)] text-[var(--hackhub-ink)]">
              GitHub Verification Issue
            </h2>
            <p className="text-sm text-red-700 font-medium">{message}</p>
            <button
              onClick={() => (window.opener ? window.close() : navigate(-1))}
              className="mt-4 px-4 py-2 rounded-xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-orange)] text-white text-xs font-bold shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              Close and Return
            </button>
          </>
        )}
      </div>
    </div>
  );
}
